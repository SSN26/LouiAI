import crypto from 'crypto';
import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { NvidiaNimProvider } from '@louiai/ai-providers';
import { AiIntent, PaymentRail } from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { RequirePermissions } from '../../common/auth.guard';
import { aiInferencesTotal } from '../../common/observability.interceptor';
import { AccountsModule, AccountsService } from '../accounts/accounts.module';
import { InsightsModule, InsightsService } from '../insights/insights.module';
import { PaymentsModule, PaymentsService } from '../payments/payments.module';

class AiChatDto {
  @IsString()
  customerId!: string;

  @IsString()
  message!: string;

  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsString()
  channel?: 'TEXT' | 'VOICE' | 'API';
}

@Injectable()
export class AiService {
  private readonly provider = new NvidiaNimProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accountsService: AccountsService,
    private readonly insightsService: InsightsService,
    private readonly paymentsService: PaymentsService,
  ) {}

  healthCheck() {
    return this.provider.healthCheck();
  }

  async chat(tenantId: string, dto: AiChatDto, actorUserId?: string) {
    const [tenant, customer, agent] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId } }),
      this.prisma.customer.findFirst({ where: { id: dto.customerId, tenantId } }),
      this.prisma.aiAgent.findFirst({ where: { tenantId, isActive: true } }),
    ]);

    if (!tenant) throw new NotFoundException('Tenant not found');
    if (!customer) throw new NotFoundException('Customer not found in tenant');

    let session = dto.sessionId
      ? await this.prisma.aiSession.findFirst({
          where: { id: dto.sessionId, tenantId },
          include: { messages: { orderBy: { createdAt: 'asc' }, take: 12 } },
        })
      : null;

    if (!session) {
      session = await this.prisma.aiSession.create({
        data: {
          tenantId,
          customerId: customer.id,
          aiAgentId: agent?.id,
          channel: dto.channel || 'TEXT',
          language: dto.language || customer.preferredLanguage || 'en',
        },
        include: { messages: true },
      });
    }

    await this.prisma.aiMessage.create({
      data: {
        tenantId,
        aiSessionId: session.id,
        role: 'USER',
        content: dto.message,
        language: dto.language || session.language,
      },
    });

    const analysis = await this.provider.analyzeInstruction({
      tenantId,
      customerId: customer.id,
      sessionId: session.id,
      message: dto.message,
      preferredLanguage: dto.language || session.language,
      conversationHistory: session.messages.map((m) => ({
        role: m.role as 'USER' | 'ASSISTANT' | 'TOOL',
        content: m.content,
      })),
      supportedLanguages: tenant.supportedLanguages,
      confidenceThreshold: agent?.confidenceThreshold ?? 0.72,
    });

    aiInferencesTotal.inc({ mode: analysis.inferenceMode, intent: analysis.intent });
    await this.prisma.usageRecord.create({
      data: {
        tenantId,
        metricType: 'AI_INFERENCE',
        quantity: String(Math.max(120, dto.message.length * 4)),
        unit: 'TOKEN',
        endpoint: '/api/v1/ai/chat',
      },
    });

    let reply = '';
    let toolResult: Record<string, unknown> | null = null;
    let paymentIntentCreated: Record<string, unknown> | null = null;

    if (!analysis.guardrailPassed || analysis.requiresHumanEscalation) {
      await this.prisma.aiSession.update({ where: { id: session.id }, data: { status: 'ESCALATED' } });
      reply = analysis.guardrailNotes
        ? `This request was blocked by security guardrails and flagged for human review (${analysis.guardrailNotes}).`
        : 'I am escalating your request to a human banking specialist right away.';
    } else if (analysis.requiresClarification) {
      reply = analysis.clarificationPrompt || 'Could you please clarify your banking instruction?';
    } else {
      const accountsRes = await this.accountsService.listAccounts(tenantId, customer.id);
      const primaryAccount = accountsRes.accounts[0];

      if (!primaryAccount) {
        reply = 'No active bank account was found for your customer profile.';
      } else if (analysis.intent === AiIntent.CHECK_BALANCE) {
        const bal = await this.accountsService.getBalance(tenantId, primaryAccount.id);
        toolResult = bal as unknown as Record<string, unknown>;
        reply = await this.provider.formatGroundedResponse({
          language: analysis.detectedLanguage,
          intent: analysis.intent,
          toolResult,
          customerName: customer.fullName,
        });
      } else if (analysis.intent === AiIntent.GET_TRANSACTIONS) {
        const txData = await this.accountsService.getTransactions(
          tenantId,
          primaryAccount.id,
          analysis.entities.limitCount || 5,
        );
        toolResult = txData as unknown as Record<string, unknown>;
        reply = await this.provider.formatGroundedResponse({
          language: analysis.detectedLanguage,
          intent: analysis.intent,
          toolResult,
        });
      } else if (analysis.intent === AiIntent.GENERATE_STATEMENT) {
        const stmt = await this.accountsService.generateStatement(tenantId, primaryAccount.id);
        toolResult = stmt as unknown as Record<string, unknown>;
        reply = await this.provider.formatGroundedResponse({
          language: analysis.detectedLanguage,
          intent: analysis.intent,
          toolResult,
        });
      } else if (analysis.intent === AiIntent.SPENDING_INSIGHTS) {
        const summary = await this.insightsService.computeMonthlySummary(tenantId, customer.id);
        toolResult = summary as unknown as Record<string, unknown>;
        reply = await this.provider.formatGroundedResponse({
          language: analysis.detectedLanguage,
          intent: analysis.intent,
          toolResult,
        });
      } else if (analysis.intent === AiIntent.LIST_BENEFICIARIES) {
        const bens = await this.prisma.beneficiary.findMany({ where: { tenantId, customerId: customer.id } });
        toolResult = { beneficiaries: bens };
        reply =
          bens.length === 0
            ? 'You have no registered beneficiaries yet.'
            : `Your registered beneficiaries: ${bens.map((b) => `${b.name} (${b.bankOrProvider} ${b.accountIdentifier})`).join(', ')}.`;
      } else if (
        analysis.intent === AiIntent.TRANSFER_MONEY ||
        analysis.intent === AiIntent.PAY_BILL ||
        analysis.intent === AiIntent.PAY_SCHOOL_FEES
      ) {
        // AI NEVER executes payments directly! It creates a validated PaymentIntent requiring explicit authorization + PIN.
        const amount = analysis.entities.amount;
        if (!amount) {
          reply = 'Please specify the exact amount you would like to send so I can prepare a payment intent.';
        } else {
          let destAccount = 'SAVINGS-INTERNAL';
          let destName = analysis.entities.recipientName || 'Recipient';
          let destProvider = 'SANDBOX_CORE_BANK';
          let beneficiaryId: string | undefined;
          let rail = PaymentRail.BANK_TO_BANK;

          if (analysis.entities.accountType === 'SAVINGS') {
            const savings = accountsRes.accounts.find((a) => a.accountType === 'SAVINGS');
            if (savings) {
              destAccount = savings.externalAccountId;
              destName = savings.accountName;
              rail = PaymentRail.INTERNAL_TRANSFER;
            }
          } else if (analysis.intent === AiIntent.PAY_BILL || analysis.entities.billerType === 'UTILITY') {
            const biller = await this.prisma.beneficiary.findFirst({
              where: { tenantId, customerId: customer.id, beneficiaryType: 'UTILITY' },
            });
            destAccount = biller?.accountIdentifier || 'ZETDC-37104829104';
            destName = biller?.name || 'ZETDC Prepaid Electricity';
            destProvider = biller?.bankOrProvider || 'ZETDC';
            beneficiaryId = biller?.id;
            rail = PaymentRail.UTILITY_BILL;
          } else if (analysis.entities.recipientName) {
            const matched = await this.prisma.beneficiary.findFirst({
              where: {
                tenantId,
                customerId: customer.id,
                name: { contains: analysis.entities.recipientName, mode: 'insensitive' },
              },
            });
            if (matched) {
              destAccount = matched.accountIdentifier;
              destName = matched.name;
              destProvider = matched.bankOrProvider;
              beneficiaryId = matched.id;
              rail =
                matched.beneficiaryType === 'MOBILE_MONEY'
                  ? PaymentRail.MOBILE_MONEY
                  : PaymentRail.BANK_TO_BANK;
            } else {
              destAccount = `EXT-${analysis.entities.recipientName.toUpperCase().replace(/\s+/g, '')}`;
            }
          }

          const currency = analysis.entities.currency || primaryAccount.currency;
          const idempotencyKey = `ai_${session.id}_${crypto.randomBytes(6).toString('hex')}`;
          const validated = await this.paymentsService.validatePayment(
            tenantId,
            {
              customerId: customer.id,
              sourceAccountId: primaryAccount.id,
              beneficiaryId,
              rail,
              amount,
              currency,
              destinationAccount: destAccount,
              destinationName: destName,
              destinationProvider: destProvider,
              narration: `AI-prepared ${rail}: ${destName}`,
              initiatedBy: dto.channel === 'VOICE' ? 'VOICE_AGENT' : 'AI_AGENT',
              aiSessionId: session.id,
            },
            idempotencyKey,
            actorUserId,
          );

          paymentIntentCreated = validated.paymentIntent as unknown as Record<string, unknown>;
          const pi = validated.paymentIntent!;
          if (pi.status === 'REJECTED') {
            reply = `Payment validation blocked by risk controls: ${pi.failureReason}`;
          } else {
            reply = `I have prepared and validated a payment intent (${pi.reference}) to send ${pi.currency} ${pi.amount} to ${pi.destinationName} (${pi.destinationProvider}). Please confirm and authorize with your PIN to execute.`;
          }
        }
      }
    }

    await this.prisma.aiMessage.create({
      data: {
        tenantId,
        aiSessionId: session.id,
        role: 'ASSISTANT',
        content: reply,
        language: analysis.detectedLanguage,
        intent: analysis.intent,
        confidence: analysis.confidence,
        entities: analysis.entities as object,
        toolCalled: analysis.suggestedToolCall,
        inferenceMs: analysis.inferenceMs,
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'AI_AGENT_INTERACTION',
      resourceType: 'AiSession',
      resourceId: session.id,
      details: {
        intent: analysis.intent,
        language: analysis.detectedLanguage,
        inferenceMode: analysis.inferenceMode,
        guardrailPassed: analysis.guardrailPassed,
      },
    });

    return {
      sessionId: session.id,
      reply,
      analysis,
      toolResult,
      paymentIntent: paymentIntentCreated,
      requiresCustomerAuthorization: Boolean(
        paymentIntentCreated && (paymentIntentCreated as { status?: string }).status === 'VALIDATED',
      ),
    };
  }

  async getSession(tenantId: string, sessionId: string) {
    const s = await this.prisma.aiSession.findFirst({
      where: { id: sessionId, tenantId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!s) throw new NotFoundException('AI session not found in tenant');
    return s;
  }
}

@ApiTags('AI Banking Agent (NVIDIA NeMo / NIM)')
@Controller('api/v1/ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Get('health')
  @ApiOperation({ summary: 'Check NVIDIA NIM / NeMo / Guardrails inference readiness' })
  health() {
    return this.aiService.healthCheck();
  }

  @ApiBearerAuth()
  @Post('chat')
  @RequirePermissions('ai:chat')
  @ApiOperation({ summary: 'Send natural-language instruction to LouiAI Banking Agent' })
  chat(@Req() req: any, @Body() dto: AiChatDto) {
    return this.aiService.chat(req.louiaiContext.tenantId, dto, req.louiaiContext.userId);
  }

  @ApiBearerAuth()
  @Get('sessions/:id')
  @RequirePermissions('ai:chat')
  session(@Req() req: any, @Param('id') id: string) {
    return this.aiService.getSession(req.louiaiContext.tenantId, id);
  }
}

@Module({
  imports: [AccountsModule, InsightsModule, PaymentsModule],
  controllers: [AiController],
  providers: [AiService],
  exports: [AiService],
})
export class AiModule {}
