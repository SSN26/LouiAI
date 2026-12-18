import crypto from 'crypto';
import { MoneyDecimal } from '@louiai/shared-types';
import {
  BankingProviderInterface,
  BeneficiaryVerificationResult,
  ProviderAccount,
  ProviderHealthStatus,
  ProviderPaymentRequest,
  ProviderPaymentResult,
  ProviderStatement,
  ProviderTransaction,
} from './interfaces';
import { CircuitBreaker, retryWithBackoff, withTimeout } from './resilience';

export interface SandboxLedgerStore {
  listAccounts(tenantId: string, externalCustomerId: string): Promise<ProviderAccount[]>;
  getAccount(tenantId: string, externalAccountId: string): Promise<ProviderAccount | null>;
  getTransactions(
    tenantId: string,
    externalAccountId: string,
    limit?: number,
    fromDate?: string,
    toDate?: string,
  ): Promise<ProviderTransaction[]>;
  applyDebitAndRecordTx(params: {
    tenantId: string;
    externalAccountId: string;
    amount: string;
    feeAmount: string;
    currency: string;
    reference: string;
    providerTxRef: string;
    description: string;
    counterparty: string;
    category: string;
  }): Promise<{ newAvailableBalance: string }>;
  applyReversal?(params: {
    tenantId: string;
    providerTxRef: string;
    reason: string;
  }): Promise<{ reversed: boolean; newAvailableBalance?: string; reason?: string }>;
}

/**
 * Fully stateful Sandbox Core Banking Provider.
 * Explicitly identifies itself as isSandbox=true and never pretends to be a live bank.
 */
export class SandboxCoreBankingProvider implements BankingProviderInterface {
  readonly providerCode = 'SANDBOX_CORE_BANK';
  readonly isSandbox = true;
  private readonly breaker = new CircuitBreaker('SANDBOX_CORE_BANK', 5, 15000);
  private readonly processedPayments = new Map<string, ProviderPaymentResult>();

  constructor(private readonly store: SandboxLedgerStore) {}

  async healthCheck(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    return {
      providerCode: this.providerCode,
      isSandbox: true,
      healthy: true,
      circuitState: this.breaker.getState(),
      latencyMs: Date.now() - start,
      checkedAt: new Date().toISOString(),
      message: 'Sandbox Core Banking Simulator operational (not a live bank connection)',
    };
  }

  async listAccounts(tenantId: string, externalCustomerId: string): Promise<ProviderAccount[]> {
    return this.breaker.execute(() =>
      withTimeout(this.providerCode, 5000, () => this.store.listAccounts(tenantId, externalCustomerId)),
    );
  }

  async getAccount(tenantId: string, externalAccountId: string): Promise<ProviderAccount | null> {
    return this.breaker.execute(() =>
      withTimeout(this.providerCode, 5000, () => this.store.getAccount(tenantId, externalAccountId)),
    );
  }

  async getBalance(tenantId: string, externalAccountId: string) {
    const account = await this.getAccount(tenantId, externalAccountId);
    if (!account) {
      throw new Error(`Account ${externalAccountId} not found in sandbox core bank`);
    }
    return {
      availableBalance: account.availableBalance,
      ledgerBalance: account.ledgerBalance,
      currency: account.currency,
      status: account.status,
    };
  }

  async verifyOwnership(tenantId: string, externalAccountId: string, externalCustomerId: string): Promise<boolean> {
    const account = await this.getAccount(tenantId, externalAccountId);
    return Boolean(account && account.ownerCustomerId === externalCustomerId);
  }

  async getTransactions(
    tenantId: string,
    externalAccountId: string,
    options?: { limit?: number; fromDate?: string; toDate?: string },
  ): Promise<ProviderTransaction[]> {
    return this.breaker.execute(() =>
      this.store.getTransactions(
        tenantId,
        externalAccountId,
        options?.limit ?? 50,
        options?.fromDate,
        options?.toDate,
      ),
    );
  }

  async generateStatement(
    tenantId: string,
    externalAccountId: string,
    fromDate: string,
    toDate: string,
  ): Promise<ProviderStatement> {
    const account = await this.getAccount(tenantId, externalAccountId);
    if (!account) throw new Error(`Account ${externalAccountId} not found`);
    const transactions = await this.getTransactions(tenantId, externalAccountId, {
      limit: 500,
      fromDate,
      toDate,
    });
    const openingBalance =
      transactions.length > 0 ? transactions[transactions.length - 1].balanceAfter : account.availableBalance;
    return {
      accountId: externalAccountId,
      currency: account.currency,
      fromDate,
      toDate,
      openingBalance,
      closingBalance: account.availableBalance,
      transactions,
    };
  }

  async executePayment(req: ProviderPaymentRequest): Promise<ProviderPaymentResult> {
    const idempCacheKey = `${req.tenantId}:${req.idempotencyKey}`;
    const existing = this.processedPayments.get(idempCacheKey);
    if (existing) return existing;

    return this.breaker.execute(() =>
      retryWithBackoff(1, 50, async () => {
        const account = await this.store.getAccount(req.tenantId, req.sourceExternalAccountId);
        if (!account) {
          return {
            providerTxRef: '',
            status: 'FAILED',
            settledAt: new Date().toISOString(),
            failureReason: 'Source account not found',
          };
        }
        if (account.status !== 'ACTIVE') {
          return {
            providerTxRef: '',
            status: 'FAILED',
            settledAt: new Date().toISOString(),
            failureReason: `Source account status is ${account.status}`,
          };
        }
        if (account.currency !== req.currency) {
          return {
            providerTxRef: '',
            status: 'FAILED',
            settledAt: new Date().toISOString(),
            failureReason: `Currency mismatch: account is ${account.currency}, payment is ${req.currency}`,
          };
        }
        if (MoneyDecimal.compare(account.availableBalance, req.amount) < 0) {
          return {
            providerTxRef: '',
            status: 'FAILED',
            settledAt: new Date().toISOString(),
            failureReason: 'Insufficient available balance',
          };
        }

        const providerTxRef = `SBX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        const categoryMap: Record<string, string> = {
          UTILITY_BILL: 'UTILITIES',
          SCHOOL_FEE: 'EDUCATION',
          MUNICIPAL_BILL: 'MUNICIPAL',
          MERCHANT_PAYMENT: 'MERCHANT',
        };
        const { newAvailableBalance } = await this.store.applyDebitAndRecordTx({
          tenantId: req.tenantId,
          externalAccountId: req.sourceExternalAccountId,
          amount: req.amount,
          feeAmount: '0.0000',
          currency: req.currency,
          reference: req.reference,
          providerTxRef,
          description: req.narration || `${req.rail} to ${req.destinationName}`,
          counterparty: req.destinationName,
          category: categoryMap[req.rail] || 'TRANSFER',
        });

        const result: ProviderPaymentResult = {
          providerTxRef,
          status: 'SUCCESSFUL',
          settledAt: new Date().toISOString(),
          newAvailableBalance,
        };
        this.processedPayments.set(idempCacheKey, result);
        return result;
      }),
    );
  }

  async reversePayment(tenantId: string, providerTxRef: string, reason: string): Promise<ProviderPaymentResult> {
    if (!this.store.applyReversal) {
      return {
        providerTxRef,
        status: 'FAILED',
        settledAt: new Date().toISOString(),
        failureReason: 'Reversal not configured in sandbox store',
      };
    }
    const res = await this.store.applyReversal({ tenantId, providerTxRef, reason });
    return {
      providerTxRef,
      status: res.reversed ? 'SUCCESSFUL' : 'FAILED',
      settledAt: new Date().toISOString(),
      newAvailableBalance: res.newAvailableBalance,
      failureReason: res.reason,
    };
  }

  async reconcilePayment(tenantId: string, reference: string) {
    for (const [k, v] of this.processedPayments.entries()) {
      if (k.startsWith(`${tenantId}:`) && v.providerTxRef) {
        return { found: true, status: v.status, providerTxRef: v.providerTxRef };
      }
    }
    return { found: false, status: 'UNKNOWN', providerTxRef: reference };
  }

  async verifyBeneficiary(params: {
    tenantId: string;
    accountIdentifier: string;
    bankOrProvider: string;
    beneficiaryType: string;
  }): Promise<BeneficiaryVerificationResult> {
    if (!params.accountIdentifier || params.accountIdentifier.trim().length < 4) {
      return { verified: false, reason: 'Invalid account identifier length' };
    }
    const knownDirectory: Record<string, string> = {
      '0772999888': 'Tendai Moyo',
      'ZETDC-37104829104': 'ZETDC Prepaid Electricity',
      'HARARE-88210': 'City of Harare Rates',
      'STGEORGES-2026': 'St Georges College Fees',
    };
    const resolvedName =
      knownDirectory[params.accountIdentifier] ||
      `${params.bankOrProvider} Account (${params.accountIdentifier.slice(-4)})`;
    return {
      verified: true,
      accountName: resolvedName,
      verificationRef: `SBX-VER-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    };
  }

  async verifyCustomerIdentity(params: {
    tenantId: string;
    externalCustomerId: string;
    nationalIdOrRef?: string;
  }) {
    return {
      verified: Boolean(params.externalCustomerId),
      kycTier: 'TIER_3',
      providerRef: `SBX-KYC-${params.externalCustomerId}`,
    };
  }
}
