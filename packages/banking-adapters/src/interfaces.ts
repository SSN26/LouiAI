import { PaymentRail } from '@louiai/shared-types';

export interface ProviderAccount {
  externalAccountId: string;
  accountNumberMasked: string;
  accountName: string;
  accountType: string;
  currency: string;
  availableBalance: string;
  ledgerBalance: string;
  status: 'ACTIVE' | 'FROZEN' | 'CLOSED';
  ownerCustomerId: string;
}

export interface ProviderTransaction {
  externalTxId: string;
  reference: string;
  direction: 'DEBIT' | 'CREDIT';
  category: string;
  amount: string;
  currency: string;
  balanceAfter: string;
  description: string;
  counterparty?: string;
  occurredAt: string;
  status: 'POSTED' | 'REVERSED' | 'PENDING';
}

export interface ProviderStatement {
  accountId: string;
  currency: string;
  fromDate: string;
  toDate: string;
  openingBalance: string;
  closingBalance: string;
  transactions: ProviderTransaction[];
}

export interface ProviderPaymentRequest {
  tenantId: string;
  reference: string;
  idempotencyKey: string;
  sourceExternalAccountId: string;
  destinationAccount: string;
  destinationName: string;
  destinationProvider: string;
  rail: PaymentRail;
  amount: string;
  currency: string;
  narration?: string;
}

export interface ProviderPaymentResult {
  providerTxRef: string;
  status: 'SUCCESSFUL' | 'FAILED';
  settledAt: string;
  newAvailableBalance?: string;
  failureReason?: string;
}

export interface BeneficiaryVerificationResult {
  verified: boolean;
  accountName?: string;
  verificationRef?: string;
  reason?: string;
}

export interface ProviderHealthStatus {
  providerCode: string;
  isSandbox: boolean;
  healthy: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  latencyMs: number;
  checkedAt: string;
  message?: string;
}

export interface AccountProviderInterface {
  listAccounts(tenantId: string, externalCustomerId: string): Promise<ProviderAccount[]>;
  getAccount(tenantId: string, externalAccountId: string): Promise<ProviderAccount | null>;
  getBalance(tenantId: string, externalAccountId: string): Promise<{
    availableBalance: string;
    ledgerBalance: string;
    currency: string;
    status: string;
  }>;
  verifyOwnership(tenantId: string, externalAccountId: string, externalCustomerId: string): Promise<boolean>;
}

export interface TransactionProviderInterface {
  getTransactions(
    tenantId: string,
    externalAccountId: string,
    options?: { limit?: number; fromDate?: string; toDate?: string },
  ): Promise<ProviderTransaction[]>;
  generateStatement(
    tenantId: string,
    externalAccountId: string,
    fromDate: string,
    toDate: string,
  ): Promise<ProviderStatement>;
}

export interface PaymentProviderInterface {
  executePayment(req: ProviderPaymentRequest): Promise<ProviderPaymentResult>;
  reversePayment(tenantId: string, providerTxRef: string, reason: string): Promise<ProviderPaymentResult>;
  reconcilePayment(tenantId: string, reference: string): Promise<{ found: boolean; status: string; providerTxRef?: string }>;
}

export interface BeneficiaryProviderInterface {
  verifyBeneficiary(params: {
    tenantId: string;
    accountIdentifier: string;
    bankOrProvider: string;
    beneficiaryType: string;
  }): Promise<BeneficiaryVerificationResult>;
}

export interface IdentityVerificationProviderInterface {
  verifyCustomerIdentity(params: {
    tenantId: string;
    externalCustomerId: string;
    nationalIdOrRef?: string;
  }): Promise<{ verified: boolean; kycTier: string; providerRef: string }>;
}

export interface BankingProviderInterface
  extends AccountProviderInterface,
    TransactionProviderInterface,
    PaymentProviderInterface,
    BeneficiaryProviderInterface,
    IdentityVerificationProviderInterface {
  readonly providerCode: string;
  readonly isSandbox: boolean;
  healthCheck(): Promise<ProviderHealthStatus>;
}
