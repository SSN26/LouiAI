import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';

export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

/**
 * Enforces explicit tenant scoping for domain queries so no tenant-owned record
 * can be queried without binding tenantId.
 */
export class TenantScopedDatabase {
  constructor(
    private readonly client: PrismaClient,
    private readonly tenantId: string,
  ) {
    if (!tenantId) {
      throw new Error('TenantScopedDatabase requires a non-empty tenantId');
    }
  }

  get id(): string {
    return this.tenantId;
  }

  customerAccounts() {
    const tenantId = this.tenantId;
    return {
      findMany: (customerId?: string) =>
        this.client.customerAccount.findMany({
          where: { tenantId, ...(customerId ? { customerId } : {}) },
          orderBy: { createdAt: 'asc' },
        }),
      findById: (id: string) =>
        this.client.customerAccount.findFirst({
          where: { id, tenantId },
        }),
    };
  }

  beneficiaries() {
    const tenantId = this.tenantId;
    return {
      findMany: (customerId?: string) =>
        this.client.beneficiary.findMany({
          where: { tenantId, ...(customerId ? { customerId } : {}) },
          orderBy: { createdAt: 'desc' },
        }),
      findById: (id: string) =>
        this.client.beneficiary.findFirst({
          where: { id, tenantId },
        }),
    };
  }

  paymentIntents() {
    const tenantId = this.tenantId;
    return {
      findMany: (take = 50) =>
        this.client.paymentIntent.findMany({
          where: { tenantId },
          orderBy: { createdAt: 'desc' },
          take,
        }),
      findById: (id: string) =>
        this.client.paymentIntent.findFirst({
          where: { id, tenantId },
          include: { authorisations: true, events: { orderBy: { createdAt: 'asc' } }, riskAssessment: true },
        }),
    };
  }

  transactions() {
    const tenantId = this.tenantId;
    return {
      findByAccount: (accountId: string, take = 50) =>
        this.client.transaction.findMany({
          where: { tenantId, accountId },
          orderBy: { occurredAt: 'desc' },
          take,
        }),
    };
  }
}
