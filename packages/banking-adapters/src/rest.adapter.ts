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

export interface RestBankingAdapterConfig {
  providerCode: string;
  baseUrl: string;
  timeoutMs: number;
  retryCount: number;
  headers?: Record<string, string>;
  /** Configurable endpoint path mappings so no bank API format is hardcoded */
  endpoints?: {
    health?: string;
    accounts?: string;
    accountById?: string;
    transactions?: string;
    executePayment?: string;
    reversePayment?: string;
    verifyBeneficiary?: string;
  };
}

/**
 * Configurable Institutional REST Banking Adapter with circuit breaker, timeout, and retry.
 * Connects to external core banks, mobile money switches, and Open Banking APIs.
 */
export class RestBankingAdapter implements BankingProviderInterface {
  readonly isSandbox = false;
  readonly providerCode: string;
  private readonly breaker: CircuitBreaker;

  constructor(private readonly config: RestBankingAdapterConfig) {
    this.providerCode = config.providerCode;
    this.breaker = new CircuitBreaker(config.providerCode, 5, 30000);
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.config.baseUrl.replace(/\/$/, '')}${path}`;
    return this.breaker.execute(() =>
      retryWithBackoff(this.config.retryCount, 150, () =>
        withTimeout(this.providerCode, this.config.timeoutMs, async () => {
          const res = await fetch(url, {
            ...init,
            headers: {
              'Content-Type': 'application/json',
              ...(this.config.headers || {}),
              ...(init?.headers || {}),
            },
          });
          if (!res.ok) {
            const text = await res.text();
            throw new Error(`Provider ${this.providerCode} HTTP ${res.status}: ${text.slice(0, 200)}`);
          }
          return (await res.json()) as T;
        }),
      ),
    );
  }

  async healthCheck(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    try {
      await this.requestJson(this.config.endpoints?.health || '/health');
      return {
        providerCode: this.providerCode,
        isSandbox: false,
        healthy: true,
        circuitState: this.breaker.getState(),
        latencyMs: Date.now() - start,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        providerCode: this.providerCode,
        isSandbox: false,
        healthy: false,
        circuitState: this.breaker.getState(),
        latencyMs: Date.now() - start,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : 'Health check failed',
      };
    }
  }

  async listAccounts(tenantId: string, externalCustomerId: string): Promise<ProviderAccount[]> {
    const path = (this.config.endpoints?.accounts || '/accounts?customerId={customerId}').replace(
      '{customerId}',
      encodeURIComponent(externalCustomerId),
    );
    return this.requestJson<ProviderAccount[]>(path, { headers: { 'X-Tenant-Id': tenantId } });
  }

  async getAccount(tenantId: string, externalAccountId: string): Promise<ProviderAccount | null> {
    const path = (this.config.endpoints?.accountById || '/accounts/{accountId}').replace(
      '{accountId}',
      encodeURIComponent(externalAccountId),
    );
    return this.requestJson<ProviderAccount | null>(path, { headers: { 'X-Tenant-Id': tenantId } });
  }

  async getBalance(tenantId: string, externalAccountId: string) {
    const acc = await this.getAccount(tenantId, externalAccountId);
    if (!acc) throw new Error(`External account ${externalAccountId} not found`);
    return {
      availableBalance: acc.availableBalance,
      ledgerBalance: acc.ledgerBalance,
      currency: acc.currency,
      status: acc.status,
    };
  }

  async verifyOwnership(tenantId: string, externalAccountId: string, externalCustomerId: string): Promise<boolean> {
    const acc = await this.getAccount(tenantId, externalAccountId);
    return Boolean(acc && acc.ownerCustomerId === externalCustomerId);
  }

  async getTransactions(
    tenantId: string,
    externalAccountId: string,
    options?: { limit?: number; fromDate?: string; toDate?: string },
  ): Promise<ProviderTransaction[]> {
    const base = (this.config.endpoints?.transactions || '/accounts/{accountId}/transactions').replace(
      '{accountId}',
      encodeURIComponent(externalAccountId),
    );
    const qs = new URLSearchParams();
    if (options?.limit) qs.set('limit', String(options.limit));
    if (options?.fromDate) qs.set('from', options.fromDate);
    if (options?.toDate) qs.set('to', options.toDate);
    const path = qs.toString() ? `${base}?${qs.toString()}` : base;
    return this.requestJson<ProviderTransaction[]>(path, { headers: { 'X-Tenant-Id': tenantId } });
  }

  async generateStatement(
    tenantId: string,
    externalAccountId: string,
    fromDate: string,
    toDate: string,
  ): Promise<ProviderStatement> {
    const acc = await this.getAccount(tenantId, externalAccountId);
    if (!acc) throw new Error(`External account ${externalAccountId} not found`);
    const transactions = await this.getTransactions(tenantId, externalAccountId, { fromDate, toDate, limit: 500 });
    return {
      accountId: externalAccountId,
      currency: acc.currency,
      fromDate,
      toDate,
      openingBalance: transactions.length ? transactions[transactions.length - 1].balanceAfter : acc.availableBalance,
      closingBalance: acc.availableBalance,
      transactions,
    };
  }

  async executePayment(req: ProviderPaymentRequest): Promise<ProviderPaymentResult> {
    return this.requestJson<ProviderPaymentResult>(
      this.config.endpoints?.executePayment || '/payments/execute',
      {
        method: 'POST',
        headers: { 'X-Tenant-Id': req.tenantId, 'Idempotency-Key': req.idempotencyKey },
        body: JSON.stringify(req),
      },
    );
  }

  async reversePayment(tenantId: string, providerTxRef: string, reason: string): Promise<ProviderPaymentResult> {
    return this.requestJson<ProviderPaymentResult>(
      this.config.endpoints?.reversePayment || '/payments/reverse',
      {
        method: 'POST',
        headers: { 'X-Tenant-Id': tenantId },
        body: JSON.stringify({ providerTxRef, reason }),
      },
    );
  }

  async reconcilePayment(tenantId: string, reference: string) {
    return this.requestJson<{ found: boolean; status: string; providerTxRef?: string }>(
      `/payments/reconcile/${encodeURIComponent(reference)}`,
      { headers: { 'X-Tenant-Id': tenantId } },
    );
  }

  async verifyBeneficiary(params: {
    tenantId: string;
    accountIdentifier: string;
    bankOrProvider: string;
    beneficiaryType: string;
  }): Promise<BeneficiaryVerificationResult> {
    return this.requestJson<BeneficiaryVerificationResult>(
      this.config.endpoints?.verifyBeneficiary || '/beneficiaries/verify',
      {
        method: 'POST',
        headers: { 'X-Tenant-Id': params.tenantId },
        body: JSON.stringify(params),
      },
    );
  }

  async verifyCustomerIdentity(params: {
    tenantId: string;
    externalCustomerId: string;
    nationalIdOrRef?: string;
  }) {
    return this.requestJson<{ verified: boolean; kycTier: string; providerRef: string }>(
      '/customers/kyc/verify',
      {
        method: 'POST',
        headers: { 'X-Tenant-Id': params.tenantId },
        body: JSON.stringify(params),
      },
    );
  }
}
