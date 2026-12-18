import { Controller, Get, Injectable, Module, NotFoundException, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MoneyDecimal } from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';
import { RequirePermissions } from '../../common/auth.guard';

@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Computes deterministic financial analytics strictly from persisted ledger transactions.
   */
  async computeMonthlySummary(tenantId: string, customerId?: string, period?: string) {
    const customer = customerId
      ? await this.prisma.customer.findFirst({ where: { id: customerId, tenantId } })
      : await this.prisma.customer.findFirst({ where: { tenantId } });

    if (!customer) throw new NotFoundException('Customer not found in tenant');

    const targetPeriod = period || new Date().toISOString().slice(0, 7);
    const txs = await this.prisma.transaction.findMany({
      where: {
        tenantId,
        account: { customerId: customer.id },
        status: 'POSTED',
      },
      orderBy: { occurredAt: 'desc' },
    });

    let totalIncome = '0.0000';
    let totalExpense = '0.0000';
    const categoryMicros = new Map<string, bigint>();
    const currency = txs[0]?.currency || 'USD';

    for (const tx of txs) {
      const amt = String(tx.amount);
      if (tx.direction === 'CREDIT') {
        totalIncome = MoneyDecimal.add(totalIncome, amt);
      } else {
        totalExpense = MoneyDecimal.add(totalExpense, amt);
        const prev = categoryMicros.get(tx.category) ?? 0n;
        categoryMicros.set(tx.category, prev + MoneyDecimal.parseToMicros(amt));
      }
    }

    const netCashFlow = MoneyDecimal.sub(totalIncome, totalExpense);
    const categoryTotals = Array.from(categoryMicros.entries())
      .map(([category, micros]) => ({
        category,
        amount: MoneyDecimal.formatFromMicros(micros, 2),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount));

    const topCategory = categoryTotals[0];
    const recommendations: string[] = [];
    if (topCategory) {
      recommendations.push(
        `Your highest expenditure category is ${topCategory.category} (${currency} ${topCategory.amount}).`,
      );
    }
    if (MoneyDecimal.compare(netCashFlow, '0') > 0) {
      recommendations.push(
        `Positive net cash flow of ${currency} ${MoneyDecimal.formatFromMicros(MoneyDecimal.parseToMicros(netCashFlow), 2)} — consider sweeping surplus into your savings account.`,
      );
    } else {
      recommendations.push('Monthly outflows exceed inflows; review discretionary merchant and utility spend.');
    }

    const narrative = `Based on ${txs.length} posted ledger entries, income was ${currency} ${MoneyDecimal.formatFromMicros(MoneyDecimal.parseToMicros(totalIncome), 2)} and spending was ${currency} ${MoneyDecimal.formatFromMicros(MoneyDecimal.parseToMicros(totalExpense), 2)}.`;

    const saved = await this.prisma.financialInsight.create({
      data: {
        tenantId,
        customerId: customer.id,
        period: targetPeriod,
        currency,
        totalIncome,
        totalExpense,
        netCashFlow,
        categoryTotals: categoryTotals as object,
        recommendations: recommendations as object,
        narrative,
      },
    });

    return {
      id: saved.id,
      customerId: customer.id,
      period: targetPeriod,
      currency,
      totalIncome: MoneyDecimal.formatFromMicros(MoneyDecimal.parseToMicros(totalIncome), 2),
      totalExpense: MoneyDecimal.formatFromMicros(MoneyDecimal.parseToMicros(totalExpense), 2),
      netCashFlow: MoneyDecimal.formatFromMicros(MoneyDecimal.parseToMicros(netCashFlow), 2),
      categoryTotals,
      recommendations,
      narrative,
      transactionCount: txs.length,
    };
  }
}

@ApiTags('Financial Insights Engine')
@ApiBearerAuth()
@Controller('api/v1/insights')
export class InsightsController {
  constructor(private readonly service: InsightsService) {}

  @Get('summary')
  @RequirePermissions('insights:read')
  @ApiOperation({ summary: 'Deterministic spending categorization, cashflow, and AI-grounded financial insights' })
  summary(
    @Req() req: any,
    @Query('customerId') customerId?: string,
    @Query('period') period?: string,
  ) {
    return this.service.computeMonthlySummary(req.louiaiContext.tenantId, customerId, period);
  }
}

@Module({
  controllers: [InsightsController],
  providers: [InsightsService],
  exports: [InsightsService],
})
export class InsightsModule {}
