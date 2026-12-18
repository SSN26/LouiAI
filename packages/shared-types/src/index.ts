export enum TenantEnvironment {
  SANDBOX = 'SANDBOX',
  PRODUCTION = 'PRODUCTION',
}

export enum TenantStatus {
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  REJECTED = 'REJECTED',
}

export enum InstitutionType {
  COMMERCIAL_BANK = 'COMMERCIAL_BANK',
  MICROFINANCE = 'MICROFINANCE',
  SACCO = 'SACCO',
  DIGITAL_WALLET = 'DIGITAL_WALLET',
  MOBILE_MONEY_OPERATOR = 'MOBILE_MONEY_OPERATOR',
  FINTECH = 'FINTECH',
}

export enum UserRoleCode {
  PLATFORM_SUPER_ADMIN = 'PLATFORM_SUPER_ADMIN',
  PLATFORM_SECURITY_ADMIN = 'PLATFORM_SECURITY_ADMIN',
  INSTITUTION_ADMIN = 'INSTITUTION_ADMIN',
  INSTITUTION_COMPLIANCE = 'INSTITUTION_COMPLIANCE',
  INSTITUTION_DEVELOPER = 'INSTITUTION_DEVELOPER',
  CUSTOMER = 'CUSTOMER',
}

export enum PaymentIntentStatus {
  PENDING = 'PENDING',
  VALIDATED = 'VALIDATED',
  AUTHORIZED = 'AUTHORIZED',
  PROCESSING = 'PROCESSING',
  SUCCESSFUL = 'SUCCESSFUL',
  FAILED = 'FAILED',
  REJECTED = 'REJECTED',
  REVERSED = 'REVERSED',
  EXPIRED = 'EXPIRED',
}

export enum PaymentRail {
  INTERNAL_TRANSFER = 'INTERNAL_TRANSFER',
  BANK_TO_BANK = 'BANK_TO_BANK',
  MOBILE_MONEY = 'MOBILE_MONEY',
  MERCHANT_PAYMENT = 'MERCHANT_PAYMENT',
  SCHOOL_FEE = 'SCHOOL_FEE',
  UTILITY_BILL = 'UTILITY_BILL',
  MUNICIPAL_BILL = 'MUNICIPAL_BILL',
  INTERNATIONAL_TRANSFER = 'INTERNATIONAL_TRANSFER',
}

export enum RiskOutcome {
  ALLOW = 'ALLOW',
  ALERT = 'ALERT',
  BLOCK = 'BLOCK',
  CONFIRMED_FRAUD = 'CONFIRMED_FRAUD',
}

export enum RiskSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export enum SupportedLanguage {
  EN = 'en',
  SN = 'sn',
  ND = 'nd',
  SW = 'sw',
  ZU = 'zu',
  XH = 'xh',
  FR = 'fr',
  PT = 'pt',
}

export enum AiIntent {
  CHECK_BALANCE = 'CHECK_BALANCE',
  GET_TRANSACTIONS = 'GET_TRANSACTIONS',
  TRANSFER_MONEY = 'TRANSFER_MONEY',
  PAY_BILL = 'PAY_BILL',
  PAY_SCHOOL_FEES = 'PAY_SCHOOL_FEES',
  SPENDING_INSIGHTS = 'SPENDING_INSIGHTS',
  GENERATE_STATEMENT = 'GENERATE_STATEMENT',
  LIST_BENEFICIARIES = 'LIST_BENEFICIARIES',
  HUMAN_ESCALATION = 'HUMAN_ESCALATION',
  CLARIFICATION_NEEDED = 'CLARIFICATION_NEEDED',
  GENERAL_BANKING_QA = 'GENERAL_BANKING_QA',
}

/**
 * Deterministic finite state machine transitions for PaymentIntent.
 * Prevents invalid state transitions at runtime.
 */
export const PAYMENT_TRANSITIONS: Record<PaymentIntentStatus, PaymentIntentStatus[]> = {
  [PaymentIntentStatus.PENDING]: [
    PaymentIntentStatus.VALIDATED,
    PaymentIntentStatus.REJECTED,
    PaymentIntentStatus.EXPIRED,
  ],
  [PaymentIntentStatus.VALIDATED]: [
    PaymentIntentStatus.AUTHORIZED,
    PaymentIntentStatus.REJECTED,
    PaymentIntentStatus.EXPIRED,
  ],
  [PaymentIntentStatus.AUTHORIZED]: [
    PaymentIntentStatus.PROCESSING,
    PaymentIntentStatus.REJECTED,
    PaymentIntentStatus.EXPIRED,
  ],
  [PaymentIntentStatus.PROCESSING]: [
    PaymentIntentStatus.SUCCESSFUL,
    PaymentIntentStatus.FAILED,
  ],
  [PaymentIntentStatus.SUCCESSFUL]: [
    PaymentIntentStatus.REVERSED,
  ],
  [PaymentIntentStatus.FAILED]: [],
  [PaymentIntentStatus.REJECTED]: [],
  [PaymentIntentStatus.REVERSED]: [],
  [PaymentIntentStatus.EXPIRED]: [],
};

export function canTransitionPayment(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
): boolean {
  return PAYMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Fixed-point decimal math utility (4 decimal places, zero floating-point money arithmetic).
 */
export class MoneyDecimal {
  private static readonly SCALE = 10000n;

  static parseToMicros(value: string | number | bigint): bigint {
    if (typeof value === 'bigint') return value;
    const str = String(value).trim();
    if (!/^-?\d+(\.\d+)?$/.test(str)) {
      throw new Error(`Invalid monetary amount: ${value}`);
    }
    const negative = str.startsWith('-');
    const clean = negative ? str.slice(1) : str;
    const [whole, frac = ''] = clean.split('.');
    const paddedFrac = (frac + '0000').slice(0, 4);
    const micros = BigInt(whole) * MoneyDecimal.SCALE + BigInt(paddedFrac);
    return negative ? -micros : micros;
  }

  static formatFromMicros(micros: bigint, decimals = 2): string {
    const negative = micros < 0n;
    const abs = negative ? -micros : micros;
    const whole = abs / MoneyDecimal.SCALE;
    const fracMicros = abs % MoneyDecimal.SCALE;
    const fullFrac = fracMicros.toString().padStart(4, '0');
    const trimmed = decimals === 4 ? fullFrac : fullFrac.slice(0, decimals);
    return `${negative ? '-' : ''}${whole.toString()}.${trimmed}`;
  }

  static add(a: string, b: string): string {
    return MoneyDecimal.formatFromMicros(
      MoneyDecimal.parseToMicros(a) + MoneyDecimal.parseToMicros(b),
      4,
    );
  }

  static sub(a: string, b: string): string {
    return MoneyDecimal.formatFromMicros(
      MoneyDecimal.parseToMicros(a) - MoneyDecimal.parseToMicros(b),
      4,
    );
  }

  static compare(a: string, b: string): number {
    const ma = MoneyDecimal.parseToMicros(a);
    const mb = MoneyDecimal.parseToMicros(b);
    if (ma < mb) return -1;
    if (ma > mb) return 1;
    return 0;
  }

  static multiplyPercent(amount: string, percent: string): string {
    const ma = MoneyDecimal.parseToMicros(amount);
    const mp = MoneyDecimal.parseToMicros(percent);
    // percent is e.g. "1.50" meaning 1.50% -> divide by 100 * SCALE
    const res = (ma * mp) / (100n * MoneyDecimal.SCALE);
    return MoneyDecimal.formatFromMicros(res, 4);
  }
}

export interface RequestContext {
  correlationId: string;
  tenantId: string;
  environment: TenantEnvironment;
  userId?: string;
  roleCodes: string[];
  permissions: string[];
  apiApplicationId?: string;
  authType: 'jwt' | 'api_key' | 'oauth_client' | 'system';
  ipAddress?: string;
  userAgent?: string;
}
