import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { MoneyDecimal, RiskOutcome, RiskSeverity } from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { RequirePermissions } from '../../common/auth.guard';

class ResolveFraudAlertDto {
  @IsString()
  outcome!: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE';

  @IsOptional()
  @IsString()
  resolutionNotes?: string;
}

@Injectable()
export class FraudService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Hybrid rules + statistical anomaly scorer.
   * Produces explainable RiskAssessment and distinguishes ALLOW vs ALERT vs BLOCK.
   */
  async evaluatePaymentRisk(params: {
    tenantId: string;
    customerId: string;
    amount: string;
    currency: string;
    destinationAccount: string;
    beneficiaryId?: string | null;
  }): Promise<{
    score: number;
    outcome: RiskOutcome;
    triggeredRules: Array<{ code: string; reason: string; weight: number }>;
    mlAnomalyScore: number;
    explanation: string;
  }> {
    const [rules, recentIntents, historicalTxs] = await Promise.all([
      this.prisma.fraudRule.findMany({ where: { tenantId: params.tenantId, isActive: true } }),
      this.prisma.paymentIntent.findMany({
        where: {
          tenantId: params.tenantId,
          customerId: params.customerId,
          createdAt: { gte: new Date(Date.now() - 10 * 60_000) },
        },
      }),
      this.prisma.transaction.findMany({
        where: { tenantId: params.tenantId, direction: 'DEBIT', account: { customerId: params.customerId } },
        take: 30,
        orderBy: { occurredAt: 'desc' },
      }),
    ]);

    let score = 0;
    const triggeredRules: Array<{ code: string; reason: string; weight: number }> = [];
    let hardBlock = false;

    // 1. Duplicate payment check (same destination & exact amount within 2 minutes)
    const duplicate = recentIntents.find(
      (p) =>
        p.destinationAccount === params.destinationAccount &&
        MoneyDecimal.compare(String(p.amount), params.amount) === 0 &&
        Date.now() - p.createdAt.getTime() < 120_000,
    );
    if (duplicate) {
      score += 30;
      triggeredRules.push({
        code: 'DUPLICATE_PATTERN_2M',
        reason: 'Identical amount to same destination within 2 minutes',
        weight: 30,
      });
    }

    // 2. Configurable FraudRule evaluation
    for (const rule of rules) {
      const thresh = rule.threshold as Record<string, unknown>;
      if (rule.ruleType === 'VELOCITY') {
        const maxCount = Number(thresh.maxCount || 3);
        if (recentIntents.length >= maxCount) {
          score += rule.riskWeight;
          triggeredRules.push({
            code: rule.code,
            reason: `Velocity ${recentIntents.length} payments in 10m exceeds threshold ${maxCount}`,
            weight: rule.riskWeight,
          });
          if (rule.action === 'BLOCK') hardBlock = true;
        }
      } else if (rule.ruleType === 'AMOUNT_ANOMALY') {
        const maxAmount = String(thresh.maxAmount || '3000.0000');
        if (MoneyDecimal.compare(params.amount, maxAmount) > 0) {
          score += rule.riskWeight;
          triggeredRules.push({
            code: rule.code,
            reason: `Amount ${params.currency} ${params.amount} exceeds rule threshold ${maxAmount}`,
            weight: rule.riskWeight,
          });
          if (rule.action === 'BLOCK') hardBlock = true;
        }
      }
    }

    // 3. Statistical z-score anomaly against customer historical debits
    let mlAnomalyScore = 0;
    if (historicalTxs.length >= 3) {
      const amounts = historicalTxs.map((t) => Number(t.amount));
      const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
      const variance = amounts.reduce((a, b) => a + (b - mean) ** 2, 0) / amounts.length;
      const stdDev = Math.sqrt(variance) || 1;
      const zScore = (Number(params.amount) - mean) / stdDev;
      mlAnomalyScore = Number(Math.max(0, Math.min(1, zScore / 4)).toFixed(3));
      if (zScore >= 2.5) {
        score += 20;
        triggeredRules.push({
          code: 'STATISTICAL_ZSCORE_ANOMALY',
          reason: `Transfer is ${zScore.toFixed(2)} std-dev above customer historical mean (${mean.toFixed(2)})`,
          weight: 20,
        });
      }
    }

    score = Math.min(100, score);
    const outcome = hardBlock || score >= 80 ? RiskOutcome.BLOCK : score >= 35 ? RiskOutcome.ALERT : RiskOutcome.ALLOW;

    const explanation =
      triggeredRules.length === 0
        ? 'Transaction aligns with normal customer velocity and amount baseline.'
        : triggeredRules.map((r) => `[${r.code}] ${r.reason}`).join('; ');

    return { score, outcome, triggeredRules, mlAnomalyScore, explanation };
  }

  async recordAlertIfNeeded(params: {
    tenantId: string;
    paymentIntentId: string;
    customerId: string;
    score: number;
    outcome: RiskOutcome;
    explanation: string;
  }) {
    if (params.outcome === RiskOutcome.ALLOW) return null;
    const severity =
      params.score >= 80 ? RiskSeverity.CRITICAL : params.score >= 55 ? RiskSeverity.HIGH : RiskSeverity.MEDIUM;
    return this.prisma.fraudAlert.create({
      data: {
        tenantId: params.tenantId,
        paymentIntentId: params.paymentIntentId,
        customerId: params.customerId,
        severity,
        alertType: params.outcome === RiskOutcome.BLOCK ? 'HIGH_RISK_PAYMENT_BLOCKED' : 'SUSPICIOUS_PAYMENT_ALERT',
        outcome: params.outcome,
        riskScore: params.score,
        explanation: params.explanation,
      },
    });
  }

  async listAlerts(tenantId: string) {
    return this.prisma.fraudAlert.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async resolveAlert(tenantId: string, alertId: string, dto: ResolveFraudAlertDto, reviewerId?: string) {
    const alert = await this.prisma.fraudAlert.findFirst({ where: { id: alertId, tenantId } });
    if (!alert) throw new NotFoundException('Fraud alert not found in tenant');

    const updated = await this.prisma.fraudAlert.update({
      where: { id: alert.id },
      data: {
        outcome: dto.outcome,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        resolutionNotes: dto.resolutionNotes,
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId: reviewerId,
      actorType: 'USER',
      action: `FRAUD_ALERT_${dto.outcome}`,
      resourceType: 'FraudAlert',
      resourceId: alert.id,
    });

    return updated;
  }
}

@ApiTags('Fraud & Risk Intelligence')
@ApiBearerAuth()
@Controller('api/v1/fraud')
export class FraudController {
  constructor(
    private readonly fraudService: FraudService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('alerts')
  @RequirePermissions('fraud:review')
  listAlerts(@Req() req: any) {
    return this.fraudService.listAlerts(req.louiaiContext.tenantId);
  }

  @Post('alerts/:id/resolve')
  @RequirePermissions('fraud:review')
  resolve(@Req() req: any, @Param('id') id: string, @Body() dto: ResolveFraudAlertDto) {
    return this.fraudService.resolveAlert(req.louiaiContext.tenantId, id, dto, req.louiaiContext.userId);
  }

  @Get('rules')
  @RequirePermissions('fraud:review')
  listRules(@Req() req: any) {
    return this.prisma.fraudRule.findMany({ where: { tenantId: req.louiaiContext.tenantId } });
  }
}

@Module({
  controllers: [FraudController],
  providers: [FraudService],
  exports: [FraudService],
})
export class FraudModule {}
