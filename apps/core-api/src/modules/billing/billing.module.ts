import crypto from 'crypto';
import { Body, Controller, Get, Injectable, Module, NotFoundException, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { MoneyDecimal } from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Public, RequirePermissions } from '../../common/auth.guard';

class SubscribeDto {
  @IsString()
  planCode!: string;

  @IsOptional()
  @IsString()
  billingCycle?: 'MONTHLY' | 'ANNUAL';
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  listPlans() {
    return this.prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { monthlyPrice: 'asc' } });
  }

  async getSubscriptionAndUsage(tenantId: string) {
    const [subscription, usageRows, invoices] = await Promise.all([
      this.prisma.subscription.findFirst({
        where: { tenantId },
        include: { plan: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.usageRecord.groupBy({
        by: ['metricType'],
        where: { tenantId },
        _sum: { quantity: true },
      }),
      this.prisma.invoice.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' } }),
    ]);

    const usage: Record<string, string> = {};
    for (const row of usageRows) {
      usage[row.metricType] = String(row._sum.quantity || '0');
    }

    return { subscription, usage, invoices };
  }

  async subscribe(tenantId: string, dto: SubscribeDto, actorUserId?: string) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: dto.planCode } });
    if (!plan) throw new NotFoundException(`Plan ${dto.planCode} not found`);

    const cycle = dto.billingCycle === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
    const days = cycle === 'ANNUAL' ? 365 : 30;
    const sub = await this.prisma.subscription.create({
      data: {
        tenantId,
        planId: plan.id,
        billingCycle: cycle,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + days * 86400_000),
      },
      include: { plan: true },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'SUBSCRIPTION_UPDATED',
      resourceType: 'Subscription',
      resourceId: sub.id,
      details: { planCode: plan.code, cycle },
    });

    return sub;
  }

  async generateInvoice(tenantId: string, actorUserId?: string) {
    const { subscription, usage } = await this.getSubscriptionAndUsage(tenantId);
    if (!subscription) throw new NotFoundException('Active subscription not found for tenant');

    const plan = subscription.plan;
    const baseAmount =
      subscription.customMonthlyPrice != null
        ? String(subscription.customMonthlyPrice)
        : subscription.billingCycle === 'ANNUAL'
          ? String(plan.annualPrice)
          : String(plan.monthlyPrice);

    const apiCalls = Number(usage.API_CALL || 0);
    const aiTokens = Number(usage.AI_INFERENCE || 0);
    const voiceSecs = Number(usage.VOICE_SECOND || 0);

    const overageApi = Math.max(0, apiCalls - plan.includedApiCalls);
    const overageAi = Math.max(0, aiTokens - plan.includedAiTokens);
    const overageVoiceMins = Math.max(0, Math.ceil(voiceSecs / 60) - plan.includedVoiceMins);

    let usageAmount = '0.0000';
    if (overageApi > 0) {
      const units = (overageApi / 1000).toFixed(4);
      const line = ((Number(units) * Number(plan.overageApiPer1k))).toFixed(4);
      usageAmount = MoneyDecimal.add(usageAmount, line);
    }
    if (overageAi > 0) {
      const line = ((overageAi / 1000) * Number(plan.overageAiPer1k)).toFixed(4);
      usageAmount = MoneyDecimal.add(usageAmount, line);
    }
    if (overageVoiceMins > 0) {
      const line = (overageVoiceMins * Number(plan.overageVoicePerMin)).toFixed(4);
      usageAmount = MoneyDecimal.add(usageAmount, line);
    }

    const totalAmount = MoneyDecimal.add(baseAmount, usageAmount);
    const invoiceNumber = `INV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const invoice = await this.prisma.invoice.create({
      data: {
        tenantId,
        subscriptionId: subscription.id,
        invoiceNumber,
        currency: plan.currency,
        baseAmount,
        usageAmount,
        totalAmount,
        lineItems: [
          { description: `${plan.name} (${subscription.billingCycle})`, amount: baseAmount },
          { description: `Metered Overage (API:${overageApi}, AI:${overageAi}, VoiceMins:${overageVoiceMins})`, amount: usageAmount },
        ],
        status: 'ISSUED',
        dueDate: new Date(Date.now() + 14 * 86400_000),
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'INVOICE_GENERATED',
      resourceType: 'Invoice',
      resourceId: invoice.id,
      details: { invoiceNumber, totalAmount },
    });

    return invoice;
  }
}

@ApiTags('Subscription & Billing Engine')
@Controller('api/v1/billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Public()
  @Get('plans')
  @ApiOperation({ summary: 'List commercial iBaaS subscription plans' })
  plans() {
    return this.billingService.listPlans();
  }

  @ApiBearerAuth()
  @Get('subscription')
  @RequirePermissions('billing:manage')
  subscription(@Req() req: any) {
    return this.billingService.getSubscriptionAndUsage(req.louiaiContext.tenantId);
  }

  @ApiBearerAuth()
  @Get('usage')
  @RequirePermissions('billing:manage')
  usage(@Req() req: any) {
    return this.billingService.getSubscriptionAndUsage(req.louiaiContext.tenantId);
  }

  @ApiBearerAuth()
  @Post('subscribe')
  @RequirePermissions('billing:manage')
  subscribe(@Req() req: any, @Body() dto: SubscribeDto) {
    return this.billingService.subscribe(req.louiaiContext.tenantId, dto, req.louiaiContext.userId);
  }

  @ApiBearerAuth()
  @Post('invoices/generate')
  @RequirePermissions('billing:manage')
  generateInvoice(@Req() req: any) {
    return this.billingService.generateInvoice(req.louiaiContext.tenantId, req.louiaiContext.userId);
  }
}

@Module({
  controllers: [BillingController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
