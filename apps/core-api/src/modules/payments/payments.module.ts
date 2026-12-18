import crypto from 'crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNumberString, IsOptional, IsString } from 'class-validator';
import { verifyPassword } from '@louiai/security';
import {
  canTransitionPayment,
  MoneyDecimal,
  PaymentIntentStatus,
  PaymentRail,
  RiskOutcome,
} from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { AuditService } from '../../common/audit.service';
import { RequirePermissions } from '../../common/auth.guard';
import { paymentExecutionsTotal } from '../../common/observability.interceptor';
import { BankingIntegrationModule, BankingIntegrationService } from '../banking-integration/banking-integration.module';
import { FraudModule, FraudService } from '../fraud/fraud.module';
import { WebhooksModule, WebhooksService } from '../webhooks/webhooks.module';

class ValidatePaymentDto {
  @IsString()
  customerId!: string;

  @IsString()
  sourceAccountId!: string;

  @IsOptional()
  @IsString()
  beneficiaryId?: string;

  @IsEnum(PaymentRail)
  rail!: PaymentRail;

  @IsNumberString()
  amount!: string;

  @IsString()
  currency!: string;

  @IsString()
  destinationAccount!: string;

  @IsString()
  destinationName!: string;

  @IsString()
  destinationProvider!: string;

  @IsOptional()
  @IsString()
  narration?: string;

  @IsOptional()
  @IsString()
  initiatedBy?: 'API' | 'AI_AGENT' | 'VOICE_AGENT';

  @IsOptional()
  @IsString()
  aiSessionId?: string;
}

class AuthorizePaymentDto {
  @IsString()
  paymentIntentId!: string;

  @IsString()
  customerId!: string;

  @IsString()
  pin!: string;

  @IsBoolean()
  explicitConfirmation!: boolean;

  @IsOptional()
  @IsString()
  deviceId?: string;
}

class ExecutePaymentDto {
  @IsString()
  paymentIntentId!: string;
}

class CancelOrReverseDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly bankingIntegration: BankingIntegrationService,
    private readonly fraudService: FraudService,
    private readonly webhooksService: WebhooksService,
  ) {}

  async validatePayment(tenantId: string, dto: ValidatePaymentDto, idempotencyKey: string, actorUserId?: string) {
    if (!idempotencyKey || idempotencyKey.trim().length < 6) {
      throw new BadRequestException('Idempotency-Key header (min 6 chars) is required');
    }
    if (MoneyDecimal.compare(dto.amount, '0.01') < 0) {
      throw new BadRequestException('Payment amount must be at least 0.01');
    }

    // Idempotency check
    const existing = await this.prisma.paymentIntent.findUnique({
      where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } },
      include: { riskAssessment: true, events: true },
    });
    if (existing) {
      return { idempotentReplay: true, paymentIntent: existing };
    }

    const [tenant, customer, account] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId } }),
      this.prisma.customer.findFirst({ where: { id: dto.customerId, tenantId } }),
      this.prisma.customerAccount.findFirst({
        where: { tenantId, OR: [{ id: dto.sourceAccountId }, { externalAccountId: dto.sourceAccountId }] },
      }),
    ]);

    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new ForbiddenException('Tenant is not active');
    }
    if (!customer) throw new NotFoundException('Customer not found in tenant');
    if (!account || account.customerId !== customer.id) {
      throw new ForbiddenException('Source account does not belong to customer in this tenant');
    }
    if (!tenant.supportedCurrencies.includes(dto.currency) || account.currency !== dto.currency) {
      throw new BadRequestException(`Currency ${dto.currency} is unsupported or mismatches account (${account.currency})`);
    }
    if (!tenant.paymentPermissions.includes(dto.rail)) {
      throw new ForbiddenException(`Payment rail ${dto.rail} is disabled for this institution`);
    }
    if (MoneyDecimal.compare(dto.amount, String(tenant.singleTransactionLimit)) > 0) {
      throw new BadRequestException(`Amount exceeds single transaction limit (${tenant.singleTransactionLimit} ${dto.currency})`);
    }

    // Verify daily cumulative limit
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const todaySuccessful = await this.prisma.paymentIntent.findMany({
      where: { tenantId, status: { in: ['SUCCESSFUL', 'PROCESSING', 'AUTHORIZED'] }, createdAt: { gte: dayStart } },
      select: { amount: true },
    });
    const todayTotal = todaySuccessful.reduce((acc, p) => MoneyDecimal.add(acc, String(p.amount)), '0.0000');
    if (MoneyDecimal.compare(MoneyDecimal.add(todayTotal, dto.amount), String(tenant.dailyTransactionLimit)) > 0) {
      throw new BadRequestException(`Daily transaction limit (${tenant.dailyTransactionLimit}) would be exceeded`);
    }

    // Balance check via authoritative banking adapter
    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    const balance = await provider.getBalance(tenantId, account.externalAccountId);
    if (MoneyDecimal.compare(balance.availableBalance, dto.amount) < 0) {
      throw new BadRequestException('Insufficient available balance for requested payment');
    }

    // Verify beneficiary via banking provider
    const benVerification = await provider.verifyBeneficiary({
      tenantId,
      accountIdentifier: dto.destinationAccount,
      bankOrProvider: dto.destinationProvider,
      beneficiaryType: dto.rail,
    });
    if (!benVerification.verified) {
      throw new BadRequestException(benVerification.reason || 'Beneficiary verification failed');
    }

    // Fraud & Risk scoring
    const risk = await this.fraudService.evaluatePaymentRisk({
      tenantId,
      customerId: customer.id,
      amount: dto.amount,
      currency: dto.currency,
      destinationAccount: dto.destinationAccount,
      beneficiaryId: dto.beneficiaryId,
    });

    const initialStatus =
      risk.outcome === RiskOutcome.BLOCK ? PaymentIntentStatus.REJECTED : PaymentIntentStatus.VALIDATED;
    const reference = `LOU-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const intent = await this.prisma.paymentIntent.create({
      data: {
        tenantId,
        customerId: customer.id,
        sourceAccountId: account.id,
        beneficiaryId: dto.beneficiaryId,
        idempotencyKey,
        reference,
        rail: dto.rail,
        amount: dto.amount,
        feeAmount: '0.0000',
        currency: dto.currency,
        destinationAccount: dto.destinationAccount,
        destinationName: benVerification.accountName || dto.destinationName,
        destinationProvider: dto.destinationProvider,
        narration: dto.narration,
        status: initialStatus,
        initiatedBy: dto.initiatedBy || 'API',
        aiSessionId: dto.aiSessionId,
        riskScore: risk.score,
        riskOutcome: risk.outcome,
        failureReason: risk.outcome === RiskOutcome.BLOCK ? `Blocked by fraud risk engine: ${risk.explanation}` : null,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      },
    });

    await this.prisma.riskAssessment.create({
      data: {
        tenantId,
        paymentIntentId: intent.id,
        score: risk.score,
        outcome: risk.outcome,
        triggeredRules: risk.triggeredRules as object,
        mlAnomalyScore: risk.mlAnomalyScore,
        explanation: risk.explanation,
      },
    });

    await this.prisma.paymentEvent.create({
      data: {
        tenantId,
        paymentIntentId: intent.id,
        fromStatus: 'PENDING',
        toStatus: initialStatus,
        actor: actorUserId || dto.initiatedBy || 'API',
        reason: risk.outcome === RiskOutcome.BLOCK ? 'Blocked by risk policy' : 'Validated against limits & beneficiary',
      },
    });

    await this.fraudService.recordAlertIfNeeded({
      tenantId,
      paymentIntentId: intent.id,
      customerId: customer.id,
      score: risk.score,
      outcome: risk.outcome,
      explanation: risk.explanation,
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'PAYMENT_VALIDATED',
      resourceType: 'PaymentIntent',
      resourceId: intent.id,
      details: { reference, amount: dto.amount, currency: dto.currency, status: initialStatus, riskScore: risk.score },
    });

    if (risk.outcome === RiskOutcome.BLOCK) {
      await this.webhooksService.dispatchEvent(tenantId, 'fraud.alert', {
        paymentIntentId: intent.id,
        reference,
        riskScore: risk.score,
        outcome: risk.outcome,
        explanation: risk.explanation,
      });
    }

    return {
      idempotentReplay: false,
      paymentIntent: await this.prisma.paymentIntent.findUnique({
        where: { id: intent.id },
        include: { riskAssessment: true, events: true },
      }),
    };
  }

  async authorizePayment(tenantId: string, dto: AuthorizePaymentDto, ipAddress?: string) {
    if (!dto.explicitConfirmation) {
      throw new BadRequestException('Explicit customer confirmation (explicitConfirmation=true) is mandatory');
    }

    const intent = await this.prisma.paymentIntent.findFirst({
      where: { id: dto.paymentIntentId, tenantId },
    });
    if (!intent) throw new NotFoundException('PaymentIntent not found in tenant');
    if (intent.customerId !== dto.customerId) {
      throw new ForbiddenException('Customer mismatch on PaymentIntent');
    }
    if (new Date(intent.expiresAt) < new Date()) {
      await this.prisma.paymentIntent.update({ where: { id: intent.id }, data: { status: PaymentIntentStatus.EXPIRED } });
      throw new BadRequestException('PaymentIntent has expired');
    }
    if (!canTransitionPayment(intent.status as PaymentIntentStatus, PaymentIntentStatus.AUTHORIZED)) {
      throw new ConflictException(`Cannot authorize payment from state ${intent.status}`);
    }

    const customer = await this.prisma.customer.findFirst({ where: { id: dto.customerId, tenantId } });
    if (!customer || !customer.pinHash) {
      throw new ForbiddenException('Customer authentication credentials not configured');
    }

    const pinValid = await verifyPassword(dto.pin, customer.pinHash);
    if (!pinValid) {
      await this.audit.log({
        tenantId,
        actorUserId: customer.id,
        actorType: 'USER',
        action: 'PAYMENT_AUTH_PIN_FAILED',
        resourceType: 'PaymentIntent',
        resourceId: intent.id,
        ipAddress,
        outcome: 'DENIED',
      });
      throw new ForbiddenException('Invalid customer authorization PIN');
    }

    const [updated] = await this.prisma.$transaction([
      this.prisma.paymentIntent.update({
        where: { id: intent.id },
        data: { status: PaymentIntentStatus.AUTHORIZED, confirmedAt: new Date() },
      }),
      this.prisma.paymentAuthorisation.create({
        data: {
          tenantId,
          paymentIntentId: intent.id,
          authMethod: 'PIN_AND_CONFIRMATION',
          explicitConfirm: true,
          authorizedBy: customer.id,
          deviceId: dto.deviceId,
          ipAddress,
          status: 'APPROVED',
        },
      }),
      this.prisma.paymentEvent.create({
        data: {
          tenantId,
          paymentIntentId: intent.id,
          fromStatus: intent.status,
          toStatus: PaymentIntentStatus.AUTHORIZED,
          actor: customer.id,
          reason: 'Customer PIN verified and explicit confirmation recorded',
        },
      }),
    ]);

    await this.audit.log({
      tenantId,
      actorUserId: customer.id,
      actorType: 'USER',
      action: 'PAYMENT_AUTHORIZED',
      resourceType: 'PaymentIntent',
      resourceId: intent.id,
      ipAddress,
    });

    return updated;
  }

  async executePayment(tenantId: string, paymentIntentId: string, actorUserId?: string) {
    const lockKey = `payment-exec:${tenantId}:${paymentIntentId}`;
    const lockToken = await this.redis.acquireLock(lockKey, 20);
    if (!lockToken) {
      throw new ConflictException('Payment execution already in progress');
    }

    try {
      const intent = await this.prisma.paymentIntent.findFirst({
        where: { id: paymentIntentId, tenantId },
        include: { sourceAccount: true, authorisations: true },
      });
      if (!intent) throw new NotFoundException('PaymentIntent not found in tenant');

      if (intent.status === PaymentIntentStatus.SUCCESSFUL) {
        return { idempotentReplay: true, paymentIntent: intent };
      }
      if (!canTransitionPayment(intent.status as PaymentIntentStatus, PaymentIntentStatus.PROCESSING)) {
        throw new ConflictException(`PaymentIntent must be AUTHORIZED before execution (current: ${intent.status})`);
      }
      if (!intent.authorisations.some((a) => a.status === 'APPROVED' && a.explicitConfirm)) {
        throw new ForbiddenException('Missing approved explicit customer authorisation');
      }

      await this.prisma.paymentIntent.update({
        where: { id: intent.id },
        data: { status: PaymentIntentStatus.PROCESSING },
      });
      await this.prisma.paymentEvent.create({
        data: {
          tenantId,
          paymentIntentId: intent.id,
          fromStatus: PaymentIntentStatus.AUTHORIZED,
          toStatus: PaymentIntentStatus.PROCESSING,
          actor: actorUserId || 'PAYMENT_ENGINE',
          reason: 'Dispatched to institution banking adapter',
        },
      });

      const provider = await this.bankingIntegration.resolveProvider(tenantId);
      const execResult = await provider.executePayment({
        tenantId,
        reference: intent.reference,
        idempotencyKey: intent.idempotencyKey,
        sourceExternalAccountId: intent.sourceAccount.externalAccountId,
        destinationAccount: intent.destinationAccount,
        destinationName: intent.destinationName,
        destinationProvider: intent.destinationProvider,
        rail: intent.rail as PaymentRail,
        amount: String(intent.amount),
        currency: intent.currency,
        narration: intent.narration || undefined,
      });

      const finalStatus =
        execResult.status === 'SUCCESSFUL' ? PaymentIntentStatus.SUCCESSFUL : PaymentIntentStatus.FAILED;

      const updated = await this.prisma.paymentIntent.update({
        where: { id: intent.id },
        data: {
          status: finalStatus,
          providerTxRef: execResult.providerTxRef || null,
          failureReason: execResult.failureReason || null,
          executedAt: new Date(),
        },
        include: { events: true, authorisations: true, riskAssessment: true },
      });

      await this.prisma.paymentEvent.create({
        data: {
          tenantId,
          paymentIntentId: intent.id,
          fromStatus: PaymentIntentStatus.PROCESSING,
          toStatus: finalStatus,
          actor: provider.providerCode,
          reason: execResult.failureReason || `Settled via ${provider.providerCode} (${execResult.providerTxRef})`,
        },
      });

      // Record metered transaction usage & Prometheus counter
      paymentExecutionsTotal.inc({ status: finalStatus, rail: intent.rail });
      await this.prisma.usageRecord.create({
        data: {
          tenantId,
          metricType: 'PAYMENT_EXECUTION',
          quantity: '1.0000',
          unit: 'TRANSACTION',
          endpoint: '/api/v1/payments/execute',
        },
      });

      await this.audit.log({
        tenantId,
        actorUserId,
        actorType: 'USER',
        action: `PAYMENT_${finalStatus}`,
        resourceType: 'PaymentIntent',
        resourceId: intent.id,
        details: {
          reference: intent.reference,
          providerTxRef: execResult.providerTxRef,
          amount: String(intent.amount),
          currency: intent.currency,
        },
      });

      const eventType = finalStatus === PaymentIntentStatus.SUCCESSFUL ? 'payment.successful' : 'payment.failed';
      const webhookDeliveries = await this.webhooksService.dispatchEvent(tenantId, eventType, {
        paymentIntentId: intent.id,
        reference: intent.reference,
        providerTxRef: execResult.providerTxRef,
        amount: String(intent.amount),
        currency: intent.currency,
        status: finalStatus,
      });

      return {
        idempotentReplay: false,
        paymentIntent: updated,
        newAvailableBalance: execResult.newAvailableBalance,
        webhookDeliveriesCount: webhookDeliveries.length,
      };
    } finally {
      await this.redis.releaseLock(lockKey, lockToken);
    }
  }

  async cancelPayment(tenantId: string, id: string, reason?: string, actorUserId?: string) {
    const intent = await this.prisma.paymentIntent.findFirst({ where: { id, tenantId } });
    if (!intent) throw new NotFoundException('PaymentIntent not found');
    if (!canTransitionPayment(intent.status as PaymentIntentStatus, PaymentIntentStatus.REJECTED)) {
      throw new ConflictException(`Cannot cancel payment in state ${intent.status}`);
    }
    const updated = await this.prisma.paymentIntent.update({
      where: { id: intent.id },
      data: { status: PaymentIntentStatus.REJECTED, failureReason: reason || 'Cancelled by requester' },
    });
    await this.prisma.paymentEvent.create({
      data: {
        tenantId,
        paymentIntentId: intent.id,
        fromStatus: intent.status,
        toStatus: PaymentIntentStatus.REJECTED,
        actor: actorUserId || 'USER',
        reason: reason || 'Cancelled',
      },
    });
    return updated;
  }

  async reversePayment(tenantId: string, id: string, reason?: string, actorUserId?: string) {
    const intent = await this.prisma.paymentIntent.findFirst({ where: { id, tenantId } });
    if (!intent) throw new NotFoundException('PaymentIntent not found');
    if (!canTransitionPayment(intent.status as PaymentIntentStatus, PaymentIntentStatus.REVERSED) || !intent.providerTxRef) {
      throw new ConflictException(`Cannot reverse payment in state ${intent.status}`);
    }
    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    const rev = await provider.reversePayment(tenantId, intent.providerTxRef, reason || 'Institutional reversal');
    if (rev.status !== 'SUCCESSFUL') {
      throw new BadRequestException(rev.failureReason || 'Reversal failed at provider');
    }
    const updated = await this.prisma.paymentIntent.update({
      where: { id: intent.id },
      data: { status: PaymentIntentStatus.REVERSED },
    });
    await this.prisma.paymentEvent.create({
      data: {
        tenantId,
        paymentIntentId: intent.id,
        fromStatus: PaymentIntentStatus.SUCCESSFUL,
        toStatus: PaymentIntentStatus.REVERSED,
        actor: actorUserId || 'INSTITUTION',
        reason: reason || 'Reversed',
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'PAYMENT_REVERSED',
      resourceType: 'PaymentIntent',
      resourceId: intent.id,
    });
    return updated;
  }

  async getById(tenantId: string, id: string) {
    const intent = await this.prisma.paymentIntent.findFirst({
      where: { id, tenantId },
      include: { events: { orderBy: { createdAt: 'asc' } }, authorisations: true, riskAssessment: true },
    });
    if (!intent) throw new NotFoundException('PaymentIntent not found in tenant');
    return intent;
  }

  async history(tenantId: string, customerId?: string, limit = 50) {
    return this.prisma.paymentIntent.findMany({
      where: { tenantId, ...(customerId ? { customerId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { riskAssessment: { select: { score: true, outcome: true } } },
    });
  }
}

@ApiTags('Payments Orchestration API')
@ApiBearerAuth()
@Controller('api/v1/payments')
export class PaymentsController {
  constructor(private readonly service: PaymentsService) {}

  @Post('validate')
  @RequirePermissions('payments:validate')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Validate limits, balance, beneficiary, and risk policy to create a PaymentIntent' })
  validate(
    @Req() req: any,
    @Body() dto: ValidatePaymentDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    return this.service.validatePayment(
      req.louiaiContext.tenantId,
      dto,
      idempotencyKey,
      req.louiaiContext.userId,
    );
  }

  @Post('authorize')
  @RequirePermissions('payments:authorize')
  @ApiOperation({ summary: 'Authenticate customer PIN and record explicit confirmation' })
  authorize(@Req() req: any, @Body() dto: AuthorizePaymentDto) {
    return this.service.authorizePayment(req.louiaiContext.tenantId, dto, req.ip);
  }

  @Post('execute')
  @RequirePermissions('payments:execute')
  @ApiOperation({ summary: 'Execute an explicitly authorized PaymentIntent through institution adapter' })
  execute(@Req() req: any, @Body() dto: ExecutePaymentDto) {
    return this.service.executePayment(req.louiaiContext.tenantId, dto.paymentIntentId, req.louiaiContext.userId);
  }

  @Get('history')
  @RequirePermissions('payments:read')
  history(@Req() req: any, @Query('customerId') customerId?: string, @Query('limit') limit?: string) {
    return this.service.history(req.louiaiContext.tenantId, customerId, limit ? Number(limit) : 50);
  }

  @Get(':id')
  @RequirePermissions('payments:read')
  getOne(@Req() req: any, @Param('id') id: string) {
    return this.service.getById(req.louiaiContext.tenantId, id);
  }

  @Post(':id/cancel')
  @RequirePermissions('payments:validate')
  cancel(@Req() req: any, @Param('id') id: string, @Body() dto: CancelOrReverseDto) {
    return this.service.cancelPayment(req.louiaiContext.tenantId, id, dto.reason, req.louiaiContext.userId);
  }

  @Post(':id/reverse')
  @RequirePermissions('payments:execute')
  reverse(@Req() req: any, @Param('id') id: string, @Body() dto: CancelOrReverseDto) {
    return this.service.reversePayment(req.louiaiContext.tenantId, id, dto.reason, req.louiaiContext.userId);
  }
}

@Module({
  imports: [BankingIntegrationModule, FraudModule, WebhooksModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
