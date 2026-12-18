import crypto from 'crypto';

type Row = Record<string, any>;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function matchesWhere(row: Row, where?: Row): boolean {
  if (!where) return true;
  for (const [k, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (k === 'OR' && Array.isArray(cond)) {
      if (!cond.some((c) => matchesWhere(row, c))) return false;
      continue;
    }
    if (k === 'AND' && Array.isArray(cond)) {
      if (!cond.every((c) => matchesWhere(row, c))) return false;
      continue;
    }
    if (k === 'tenantId_idempotencyKey' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.idempotencyKey !== cond.idempotencyKey) return false;
      continue;
    }
    if (k === 'tenantId_email' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.email !== cond.email) return false;
      continue;
    }
    if (k === 'tenantId_providerCode' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.providerCode !== cond.providerCode) return false;
      continue;
    }
    if (k === 'tenantId_externalCustomerId' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.externalCustomerId !== cond.externalCustomerId) return false;
      continue;
    }
    if (k === 'tenantId_externalAccountId' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.externalAccountId !== cond.externalAccountId) return false;
      continue;
    }
    if (k === 'tenantId_externalTxId' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.externalTxId !== cond.externalTxId) return false;
      continue;
    }
    if (k === 'tenantId_code' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.code !== cond.code) return false;
      continue;
    }
    if (k === 'tenantId_ruleCode' && typeof cond === 'object' && cond) {
      if (row.tenantId !== cond.tenantId || row.ruleCode !== cond.ruleCode) return false;
      continue;
    }
    if (k === 'roleId_permissionId' && typeof cond === 'object' && cond) {
      if (row.roleId !== cond.roleId || row.permissionId !== cond.permissionId) return false;
      continue;
    }
    if (k === 'userId_roleId' && typeof cond === 'object' && cond) {
      if (row.userId !== cond.userId || row.roleId !== cond.roleId) return false;
      continue;
    }
    if (
      k === 'tenantId_customerId_accountIdentifier_bankOrProvider' &&
      typeof cond === 'object' &&
      cond
    ) {
      if (
        row.tenantId !== cond.tenantId ||
        row.customerId !== cond.customerId ||
        row.accountIdentifier !== cond.accountIdentifier ||
        row.bankOrProvider !== cond.bankOrProvider
      ) {
        return false;
      }
      continue;
    }

    const val = row[k];
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      if ('in' in cond && Array.isArray(cond.in)) {
        if (!cond.in.includes(val)) return false;
      }
      if ('not' in cond) {
        if (val === cond.not) return false;
      }
      if ('gte' in cond) {
        if (new Date(val).getTime() < new Date(cond.gte).getTime()) return false;
      }
      if ('lte' in cond) {
        if (new Date(val).getTime() > new Date(cond.lte).getTime()) return false;
      }
      if ('contains' in cond) {
        if (!String(val || '').toLowerCase().includes(String(cond.contains).toLowerCase())) return false;
      }
      // Relation nested filter e.g. customer: { externalCustomerId }, account: { customerId }
      if (!('in' in cond) && !('not' in cond) && !('gte' in cond) && !('lte' in cond) && !('contains' in cond)) {
        // Handled lazily or ignored for flat in-memory tables
      }
    } else if (cond === null) {
      if (val !== null && val !== undefined) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

/**
 * In-memory Prisma-compatible harness ONLY used when local PostgreSQL is unavailable in offline test runs.
 */
export class InMemoryPrismaHarness {
  private readonly tables = new Map<string, Row[]>();

  private table(name: string): Row[] {
    if (!this.tables.has(name)) this.tables.set(name, []);
    return this.tables.get(name)!;
  }

  private hydrate(model: string, row: Row, include?: Row): Row {
    const out = clone(row);
    if (!include) return out;
    if (model === 'user' && include.tenant) {
      out.tenant = this.table('tenant').find((t) => t.id === row.tenantId) || null;
    }
    if (model === 'user' && include.userRoles) {
      const urs = this.table('userRole').filter((ur) => ur.userId === row.id);
      out.userRoles = urs.map((ur) => {
        const role = this.table('role').find((r) => r.id === ur.roleId);
        const rps = this.table('rolePermission').filter((rp) => rp.roleId === ur.roleId);
        return {
          ...ur,
          role: role
            ? {
                ...role,
                rolePermissions: rps.map((rp) => ({
                  ...rp,
                  permission: this.table('permission').find((p) => p.id === rp.permissionId),
                })),
              }
            : null,
        };
      });
    }
    if (model === 'apiCredential') {
      if (include.apiApplication) {
        out.apiApplication = this.table('apiApplication').find((a) => a.id === row.apiApplicationId) || null;
      }
      if (include.tenant) {
        out.tenant = this.table('tenant').find((t) => t.id === row.tenantId) || null;
      }
    }
    if (model === 'oAuthClient') {
      if (include.apiApplication) {
        out.apiApplication = this.table('apiApplication').find((a) => a.id === row.apiApplicationId) || null;
      }
      if (include.tenant) {
        out.tenant = this.table('tenant').find((t) => t.id === row.tenantId) || null;
      }
    }
    if (model === 'refreshToken' && include.user) {
      const u = this.table('user').find((usr) => usr.id === row.userId);
      out.user = u ? this.hydrate('user', u, include.user.include) : null;
    }
    if (model === 'transaction' && include.account) {
      out.account = this.table('customerAccount').find((a) => a.id === row.accountId) || null;
    }
    if (model === 'customerAccount' && include.customer) {
      out.customer = this.table('customer').find((c) => c.id === row.customerId) || null;
    }
    if (model === 'paymentIntent') {
      if (include.sourceAccount) {
        out.sourceAccount = this.table('customerAccount').find((a) => a.id === row.sourceAccountId) || null;
      }
      if (include.authorisations) {
        out.authorisations = this.table('paymentAuthorisation').filter((a) => a.paymentIntentId === row.id);
      }
      if (include.events) {
        out.events = this.table('paymentEvent').filter((e) => e.paymentIntentId === row.id);
      }
      if (include.riskAssessment) {
        out.riskAssessment = this.table('riskAssessment').find((r) => r.paymentIntentId === row.id) || null;
      }
    }
    if (model === 'subscription' && include.plan) {
      out.plan = this.table('subscriptionPlan').find((p) => p.id === row.planId) || null;
    }
    if (model === 'aiSession' && include.messages) {
      out.messages = this.table('aiMessage').filter((m) => m.aiSessionId === row.id);
    }
    if (model === 'apiApplication') {
      if (include.apiCredentials) {
        out.apiCredentials = this.table('apiCredential').filter((c) => c.apiApplicationId === row.id);
      }
      if (include.oauthClients) {
        out.oauthClients = this.table('oauthClient').filter((o) => o.apiApplicationId === row.id);
      }
    }
    if (model === 'tenant') {
      if (include.institution) {
        out.institution = this.table('institution').find((i) => i.tenantId === row.id) || null;
      }
      if (include.providerIntegrations) {
        out.providerIntegrations = this.table('providerIntegration').filter((p) => p.tenantId === row.id);
      }
      if (include.subscriptions) {
        out.subscriptions = this.table('subscription')
          .filter((s) => s.tenantId === row.id)
          .map((s) => ({ ...s, plan: this.table('subscriptionPlan').find((p) => p.id === s.planId) }));
      }
      if (include._count) {
        out._count = {
          customers: this.table('customer').filter((c) => c.tenantId === row.id).length,
          paymentIntents: this.table('paymentIntent').filter((p) => p.tenantId === row.id).length,
          apiApplications: this.table('apiApplication').filter((a) => a.tenantId === row.id).length,
          fraudAlerts: this.table('fraudAlert').filter((f) => f.tenantId === row.id).length,
        };
      }
    }
    return out;
  }

  private makeModel(model: string) {
    const rows = this.table(model);
    return {
      findMany: async (args: Row = {}) => {
        let filtered = rows.filter((r) => {
          if (model === 'customerAccount' && args.where?.customer?.externalCustomerId) {
            const c = this.table('customer').find((cu) => cu.id === r.customerId);
            if (!c || c.externalCustomerId !== args.where.customer.externalCustomerId) return false;
          }
          if (model === 'transaction' && args.where?.account?.customerId) {
            const a = this.table('customerAccount').find((ac) => ac.id === r.accountId);
            if (!a || a.customerId !== args.where.account.customerId) return false;
          }
          return matchesWhere(r, args.where);
        });
        if (args.take) filtered = filtered.slice(0, args.take);
        return filtered.map((r) => this.hydrate(model, r, args.include));
      },
      findFirst: async (args: Row = {}) => {
        const found = rows.find((r) => matchesWhere(r, args.where));
        return found ? this.hydrate(model, found, args.include) : null;
      },
      findUnique: async (args: Row = {}) => {
        const found = rows.find((r) => matchesWhere(r, args.where));
        return found ? this.hydrate(model, found, args.include) : null;
      },
      create: async (args: Row) => {
        const now = new Date();
        const item: Row = {
          id: args.data.id || crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
          ...clone(args.data),
        };
        if (model === 'apiApplication') {
          if (!item.allowedScopes) {
            item.allowedScopes = [
              'accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute',
              'payments:read', 'beneficiaries:manage', 'ai:chat', 'voice:stream', 'insights:read',
            ];
          }
          if (!item.environment) item.environment = 'SANDBOX';
          if (!item.status) item.status = 'ACTIVE';
        }
        if (model === 'apiCredential' && !item.status) item.status = 'ACTIVE';
        if (model === 'oAuthClient') {
          if (item.isActive === undefined) item.isActive = true;
          if (!item.environment) item.environment = 'SANDBOX';
        }
        if (model === 'tenant') {
          if (!item.supportedCurrencies) item.supportedCurrencies = ['USD', 'ZiG'];
          if (!item.supportedLanguages) item.supportedLanguages = ['en', 'sn', 'nd'];
          if (!item.paymentPermissions) {
            item.paymentPermissions = ['INTERNAL_TRANSFER', 'BANK_TO_BANK', 'MOBILE_MONEY', 'UTILITY_BILL', 'SCHOOL_FEE'];
          }
          if (!item.dailyTransactionLimit) item.dailyTransactionLimit = '100000.0000';
          if (!item.singleTransactionLimit) item.singleTransactionLimit = '10000.0000';
        }
        if (model === 'user') {
          if (item.isActive === undefined) item.isActive = true;
          if (item.isPlatformAdmin === undefined) item.isPlatformAdmin = false;
        }
        if (model === 'webhook' && item.isActive === undefined) item.isActive = true;
        if (model === 'aiAgent' && item.isActive === undefined) item.isActive = true;
        if (model === 'providerIntegration' && item.isActive === undefined) item.isActive = true;
        if (model === 'aiSession' && !item.status) item.status = 'ACTIVE';
        if (model === 'customerAccount' && !item.status) item.status = 'ACTIVE';
        if (model === 'customer' && !item.status) item.status = 'ACTIVE';
        if (model === 'paymentIntent' && !item.status) item.status = 'PENDING';
        if (model === 'transaction' && !item.occurredAt) item.occurredAt = now;
        rows.push(item);
        return this.hydrate(model, item, args.include);
      },
      update: async (args: Row) => {
        const idx = rows.findIndex((r) => matchesWhere(r, args.where));
        if (idx === -1) throw new Error(`${model} not found for update`);
        const updated = { ...rows[idx], ...clone(args.data), updatedAt: new Date() };
        rows[idx] = updated;
        return this.hydrate(model, updated, args.include);
      },
      updateMany: async (args: Row) => {
        let count = 0;
        for (let i = 0; i < rows.length; i += 1) {
          if (matchesWhere(rows[i], args.where)) {
            for (const [k, v] of Object.entries(args.data)) {
              if (v && typeof v === 'object' && 'increment' in (v as any)) {
                rows[i][k] = Number(rows[i][k] || 0) + Number((v as any).increment);
              } else {
                rows[i][k] = v;
              }
            }
            count += 1;
          }
        }
        return { count };
      },
      upsert: async (args: Row) => {
        const existing = rows.find((r) => matchesWhere(r, args.where));
        if (existing) {
          Object.assign(existing, clone(args.update), { updatedAt: new Date() });
          return this.hydrate(model, existing, args.include);
        }
        const now = new Date();
        const created = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...clone(args.create) };
        rows.push(created);
        return this.hydrate(model, created, args.include);
      },
      delete: async (args: Row) => {
        const idx = rows.findIndex((r) => matchesWhere(r, args.where));
        if (idx === -1) throw new Error(`${model} not found`);
        const [removed] = rows.splice(idx, 1);
        return removed;
      },
      count: async (args: Row = {}) => rows.filter((r) => matchesWhere(r, args.where)).length,
      groupBy: async (args: Row) => {
        const filtered = rows.filter((r) => matchesWhere(r, args.where));
        const map = new Map<string, number>();
        for (const r of filtered) {
          const key = String(r[args.by[0]]);
          map.set(key, (map.get(key) || 0) + Number(r.quantity || 0));
        }
        return Array.from(map.entries()).map(([k, sum]) => ({
          [args.by[0]]: k,
          _sum: { quantity: sum.toFixed(4) },
        }));
      },
    };
  }

  tenant = this.makeModel('tenant');
  institution = this.makeModel('institution');
  user = this.makeModel('user');
  role = this.makeModel('role');
  permission = this.makeModel('permission');
  rolePermission = this.makeModel('rolePermission');
  userRole = this.makeModel('userRole');
  refreshToken = this.makeModel('refreshToken');
  developerAccount = this.makeModel('developerAccount');
  apiApplication = this.makeModel('apiApplication');
  apiCredential = this.makeModel('apiCredential');
  oAuthClient = this.makeModel('oAuthClient');
  customer = this.makeModel('customer');
  customerAccount = this.makeModel('customerAccount');
  beneficiary = this.makeModel('beneficiary');
  paymentIntent = this.makeModel('paymentIntent');
  paymentAuthorisation = this.makeModel('paymentAuthorisation');
  paymentEvent = this.makeModel('paymentEvent');
  transaction = this.makeModel('transaction');
  providerIntegration = this.makeModel('providerIntegration');
  webhook = this.makeModel('webhook');
  webhookDelivery = this.makeModel('webhookDelivery');
  aiAgent = this.makeModel('aiAgent');
  aiSession = this.makeModel('aiSession');
  aiMessage = this.makeModel('aiMessage');
  voiceSession = this.makeModel('voiceSession');
  fraudRule = this.makeModel('fraudRule');
  riskAssessment = this.makeModel('riskAssessment');
  fraudAlert = this.makeModel('fraudAlert');
  financialInsight = this.makeModel('financialInsight');
  subscriptionPlan = this.makeModel('subscriptionPlan');
  subscription = this.makeModel('subscription');
  invoice = this.makeModel('invoice');
  usageRecord = this.makeModel('usageRecord');
  auditLog = this.makeModel('auditLog');
  complianceRule = this.makeModel('complianceRule');

  async $connect() {}
  async $disconnect() {}
  async isHealthy() {
    return true;
  }
  async $transaction(fnOrOps: any) {
    if (typeof fnOrOps === 'function') {
      return fnOrOps(this);
    }
    return Promise.all(fnOrOps);
  }
}
