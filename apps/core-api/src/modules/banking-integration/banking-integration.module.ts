import { Injectable, Module, NotFoundException } from '@nestjs/common';
import {
  BankingProviderInterface,
  RestBankingAdapter,
  SandboxCoreBankingProvider,
  SandboxLedgerStore,
} from '@louiai/banking-adapters';
import { decryptSecret } from '@louiai/security';
import { MoneyDecimal } from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';

@Injectable()
export class BankingIntegrationService {
  private readonly sandboxProvider: SandboxCoreBankingProvider;

  constructor(private readonly prisma: PrismaService) {
    const store: SandboxLedgerStore = {
      listAccounts: async (tenantId, externalCustomerId) => {
        const rows = await this.prisma.customerAccount.findMany({
          where: { tenantId, customer: { externalCustomerId } },
          include: { customer: true },
        });
        return rows.map((r) => ({
          externalAccountId: r.externalAccountId,
          accountNumberMasked: r.accountNumberMasked,
          accountName: r.accountName,
          accountType: r.accountType,
          currency: r.currency,
          availableBalance: String(r.availableBalance),
          ledgerBalance: String(r.ledgerBalance),
          status: r.status as 'ACTIVE' | 'FROZEN' | 'CLOSED',
          ownerCustomerId: r.customer.externalCustomerId,
        }));
      },
      getAccount: async (tenantId, externalAccountId) => {
        const r = await this.prisma.customerAccount.findFirst({
          where: {
            tenantId,
            OR: [{ externalAccountId }, { id: externalAccountId }],
          },
          include: { customer: true },
        });
        if (!r) return null;
        return {
          externalAccountId: r.externalAccountId,
          accountNumberMasked: r.accountNumberMasked,
          accountName: r.accountName,
          accountType: r.accountType,
          currency: r.currency,
          availableBalance: String(r.availableBalance),
          ledgerBalance: String(r.ledgerBalance),
          status: r.status as 'ACTIVE' | 'FROZEN' | 'CLOSED',
          ownerCustomerId: r.customer.externalCustomerId,
        };
      },
      getTransactions: async (tenantId, externalAccountId, limit = 50, fromDate, toDate) => {
        const acc = await this.prisma.customerAccount.findFirst({
          where: { tenantId, OR: [{ externalAccountId }, { id: externalAccountId }] },
        });
        if (!acc) return [];
        const txs = await this.prisma.transaction.findMany({
          where: {
            tenantId,
            accountId: acc.id,
            ...(fromDate || toDate
              ? {
                  occurredAt: {
                    ...(fromDate ? { gte: new Date(fromDate) } : {}),
                    ...(toDate ? { lte: new Date(toDate) } : {}),
                  },
                }
              : {}),
          },
          orderBy: { occurredAt: 'desc' },
          take: limit,
        });
        return txs.map((t) => ({
          externalTxId: t.externalTxId,
          reference: t.reference,
          direction: t.direction as 'DEBIT' | 'CREDIT',
          category: t.category,
          amount: String(t.amount),
          currency: t.currency,
          balanceAfter: String(t.balanceAfter),
          description: t.description,
          counterparty: t.counterparty || undefined,
          occurredAt: new Date(t.occurredAt).toISOString(),
          status: t.status as 'POSTED' | 'REVERSED' | 'PENDING',
        }));
      },
      applyDebitAndRecordTx: async (params) => {
        return this.prisma.$transaction(async (tx) => {
          const acc = await tx.customerAccount.findFirst({
            where: {
              tenantId: params.tenantId,
              OR: [{ externalAccountId: params.externalAccountId }, { id: params.externalAccountId }],
            },
          });
          if (!acc) throw new NotFoundException('Source account not found');
          const newAvail = MoneyDecimal.sub(String(acc.availableBalance), params.amount);
          const newLedger = MoneyDecimal.sub(String(acc.ledgerBalance), params.amount);
          if (MoneyDecimal.compare(newAvail, '0') < 0) {
            throw new Error('Insufficient available balance');
          }
          await tx.customerAccount.update({
            where: { id: acc.id },
            data: { availableBalance: newAvail, ledgerBalance: newLedger, lastSyncedAt: new Date() },
          });
          await tx.transaction.create({
            data: {
              tenantId: params.tenantId,
              accountId: acc.id,
              externalTxId: params.providerTxRef,
              reference: params.reference,
              direction: 'DEBIT',
              category: params.category,
              amount: params.amount,
              currency: params.currency,
              balanceAfter: newAvail,
              description: params.description,
              counterparty: params.counterparty,
              status: 'POSTED',
            },
          });
          return { newAvailableBalance: newAvail };
        });
      },
      applyReversal: async (params) => {
        return this.prisma.$transaction(async (tx) => {
          const orig = await tx.transaction.findFirst({
            where: { tenantId: params.tenantId, externalTxId: params.providerTxRef, direction: 'DEBIT' },
            include: { account: true },
          });
          if (!orig || orig.status === 'REVERSED') {
            return { reversed: false, reason: 'Transaction not found or already reversed' };
          }
          const newAvail = MoneyDecimal.add(String(orig.account.availableBalance), String(orig.amount));
          const newLedger = MoneyDecimal.add(String(orig.account.ledgerBalance), String(orig.amount));
          await tx.customerAccount.update({
            where: { id: orig.accountId },
            data: { availableBalance: newAvail, ledgerBalance: newLedger },
          });
          await tx.transaction.update({
            where: { id: orig.id },
            data: { status: 'REVERSED' },
          });
          await tx.transaction.create({
            data: {
              tenantId: params.tenantId,
              accountId: orig.accountId,
              externalTxId: `REV-${params.providerTxRef}`,
              reference: `REV-${orig.reference}`,
              direction: 'CREDIT',
              category: 'REVERSAL',
              amount: orig.amount,
              currency: orig.currency,
              balanceAfter: newAvail,
              description: `Reversal: ${params.reason}`,
              counterparty: orig.counterparty,
              status: 'POSTED',
            },
          });
          return { reversed: true, newAvailableBalance: newAvail };
        });
      },
    };
    this.sandboxProvider = new SandboxCoreBankingProvider(store);
  }

  async resolveProvider(tenantId: string): Promise<BankingProviderInterface> {
    const integration = await this.prisma.providerIntegration.findFirst({
      where: { tenantId, isActive: true },
      orderBy: { isDefault: 'desc' },
    });

    if (!integration || integration.providerCode === 'SANDBOX_CORE_BANK' || integration.baseUrl.startsWith('internal://')) {
      return this.sandboxProvider;
    }

    let headers: Record<string, string> = {};
    try {
      const creds = JSON.parse(decryptSecret(integration.encryptedCredentials, tenantId)) as {
        apiKey?: string;
        bearerToken?: string;
      };
      if (creds.apiKey) headers['X-API-Key'] = creds.apiKey;
      if (creds.bearerToken) headers['Authorization'] = `Bearer ${creds.bearerToken}`;
    } catch {
      // ignore malformed secret in health inspection
    }

    return new RestBankingAdapter({
      providerCode: integration.providerCode,
      baseUrl: integration.baseUrl,
      timeoutMs: integration.timeoutMs,
      retryCount: integration.retryCount,
      headers,
    });
  }

  async checkTenantIntegrationsHealth(tenantId: string) {
    const provider = await this.resolveProvider(tenantId);
    const status = await provider.healthCheck();
    await this.prisma.providerIntegration.updateMany({
      where: { tenantId, providerCode: provider.providerCode },
      data: {
        healthStatus: status.healthy ? 'HEALTHY' : 'DOWN',
        circuitBreakerState: status.circuitState,
        lastHealthCheckAt: new Date(),
      },
    });
    return status;
  }
}

@Module({
  providers: [BankingIntegrationService],
  exports: [BankingIntegrationService],
})
export class BankingIntegrationModule {}
