export interface LouiAIConfig {
  baseUrl: string;
  apiKey?: string;
  accessToken?: string;
  tenantId?: string;
}

export class LouiAIClient {
  private readonly baseUrl: string;

  constructor(private readonly config: LouiAIConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.config.apiKey ? { 'X-API-Key': this.config.apiKey } : {}),
      ...(this.config.accessToken ? { Authorization: `Bearer ${this.config.accessToken}` } : {}),
      ...(this.config.tenantId ? { 'X-Tenant-Id': this.config.tenantId } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };

    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(`LouiAI API Error ${res.status}: ${JSON.stringify(data)}`);
    }
    return data as T;
  }

  async listAccounts(customerId?: string) {
    const qs = customerId ? `?customerId=${encodeURIComponent(customerId)}` : '';
    return this.request(`/api/v1/accounts${qs}`);
  }

  async getAccountBalance(accountId: string) {
    return this.request(`/api/v1/accounts/${encodeURIComponent(accountId)}/balance`);
  }

  async validatePayment(payload: {
    customerId: string;
    sourceAccountId: string;
    beneficiaryId?: string;
    rail: string;
    amount: string;
    currency: string;
    destinationAccount: string;
    destinationName: string;
    destinationProvider: string;
    narration?: string;
    idempotencyKey: string;
  }) {
    return this.request('/api/v1/payments/validate', {
      method: 'POST',
      headers: { 'Idempotency-Key': payload.idempotencyKey },
      body: JSON.stringify(payload),
    });
  }

  async authorizePayment(payload: {
    paymentIntentId: string;
    customerId: string;
    pin: string;
    explicitConfirmation: boolean;
  }) {
    return this.request('/api/v1/payments/authorize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async executePayment(paymentIntentId: string, idempotencyKey: string) {
    return this.request('/api/v1/payments/execute', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ paymentIntentId }),
    });
  }

  async chatWithAgent(payload: {
    customerId: string;
    message: string;
    sessionId?: string;
    language?: string;
  }) {
    return this.request('/api/v1/ai/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}
