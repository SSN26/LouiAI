import crypto from 'crypto';
import { hashPassword, encryptSecret, generateApiKey, generateOAuthClientCredentials } from '@louiai/security';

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
      if ('in' in cond && Array.isArray(cond.in) && !cond.in.includes(val)) return false;
      if ('not' in cond && val === cond.not) return false;
      if ('gte' in cond && new Date(val).getTime() < new Date(cond.gte).getTime()) return false;
      if ('lte' in cond && new Date(val).getTime() > new Date(cond.lte).getTime()) return false;
      if ('contains' in cond && !String(val || '').toLowerCase().includes(String(cond.contains).toLowerCase())) {
        return false;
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
 * In-memory Prisma-compatible harness for isolated testing and local UI demo runs without PostgreSQL.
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
    if (model === 'user') {
      if (include.tenant) out.tenant = this.table('tenant').find((t) => t.id === row.tenantId) || null;
      if (include.userRoles) {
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
    }
    if (model === 'refreshToken' && include.user) {
      const u = this.table('user').find((usr) => usr.id === row.userId);
      out.user = u ? this.hydrate('user', u, include.user.include) : null;
    }
    if (model === 'transaction' && include.account) {
      out.account = this.table('customerAccount').find((a) => a.id === row.accountId) || null;
    }
    if (model === 'apiCredential') {
      if (include.apiApplication) out.apiApplication = this.table('apiApplication').find((a) => a.id === row.apiApplicationId) || null;
      if (include.tenant) out.tenant = this.table('tenant').find((t) => t.id === row.tenantId) || null;
    }
    if (model === 'oAuthClient') {
      if (include.apiApplication) out.apiApplication = this.table('apiApplication').find((a) => a.id === row.apiApplicationId) || null;
      if (include.tenant) out.tenant = this.table('tenant').find((t) => t.id === row.tenantId) || null;
    }
    if (model === 'customerAccount' && include.customer) {
      out.customer = this.table('customer').find((c) => c.id === row.customerId) || null;
    }
    if (model === 'paymentIntent') {
      if (include.sourceAccount) out.sourceAccount = this.table('customerAccount').find((a) => a.id === row.sourceAccountId) || null;
      if (include.authorisations) out.authorisations = this.table('paymentAuthorisation').filter((a) => a.paymentIntentId === row.id);
      if (include.events) out.events = this.table('paymentEvent').filter((e) => e.paymentIntentId === row.id);
      if (include.riskAssessment) out.riskAssessment = this.table('riskAssessment').find((r) => r.paymentIntentId === row.id) || null;
    }
    if (model === 'subscription' && include.plan) {
      out.plan = this.table('subscriptionPlan').find((p) => p.id === row.planId) || null;
    }
    if (model === 'aiSession' && include.messages) {
      out.messages = this.table('aiMessage').filter((m) => m.aiSessionId === row.id);
    }
    if (model === 'apiApplication') {
      if (include.apiCredentials) out.apiCredentials = this.table('apiCredential').filter((c) => c.apiApplicationId === row.id);
      if (include.oauthClients) out.oauthClients = this.table('oAuthClient').filter((o) => o.apiApplicationId === row.id);
    }
    if (model === 'webhook' && include.deliveries) {
      out.deliveries = this.table('webhookDelivery').filter((d) => d.webhookId === row.id);
    }
    if (model === 'tenant') {
      if (include.institution) out.institution = this.table('institution').find((i) => i.tenantId === row.id) || null;
      if (include.providerIntegrations) out.providerIntegrations = this.table('providerIntegration').filter((p) => p.tenantId === row.id);
      if (include.aiAgents) out.aiAgents = this.table('aiAgent').filter((a) => a.tenantId === row.id);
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
        if (args.orderBy?.createdAt === 'desc' || args.orderBy?.occurredAt === 'desc') {
          filtered = [...filtered].reverse();
        }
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

export async function seedSandboxHarness(harness: InMemoryPrismaHarness) {
  const perms = [
    'accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute', 'payments:read',
    'beneficiaries:manage', 'ai:chat', 'voice:stream', 'insights:read', 'institution:manage',
    'developer:manage', 'fraud:review', 'billing:manage', 'platform:tenants:manage',
    'platform:plans:manage', 'platform:audit:read',
  ];
  const permIds: Record<string, string> = {};
  for (const code of perms) {
    const p = await harness.permission.create({
      data: { code, resource: code.split(':')[0], action: code.split(':')[1] || 'all' },
    });
    permIds[code] = p.id;
  }

  const superRole = await harness.role.create({ data: { code: 'PLATFORM_SUPER_ADMIN', name: 'Platform Super Admin' } });
  const instRole = await harness.role.create({ data: { code: 'INSTITUTION_ADMIN', name: 'Institution Admin' } });
  const devRole = await harness.role.create({ data: { code: 'INSTITUTION_DEVELOPER', name: 'Institution Developer' } });

  for (const code of perms) {
    await harness.rolePermission.create({ data: { roleId: superRole.id, permissionId: permIds[code] } });
    if (!code.startsWith('platform:')) {
      await harness.rolePermission.create({ data: { roleId: instRole.id, permissionId: permIds[code] } });
      if (!['institution:manage', 'billing:manage'].includes(code)) {
        await harness.rolePermission.create({ data: { roleId: devRole.id, permissionId: permIds[code] } });
      }
    }
  }

  const starterPlan = await harness.subscriptionPlan.create({
    data: {
      code: 'STARTER',
      name: 'Starter iBaaS',
      description: 'For emerging fintechs, SACCOs, and pilot deployments.',
      monthlyPrice: '499.0000',
      annualPrice: '4990.0000',
      currency: 'USD',
      includedApiCalls: 50000,
      includedAiTokens: 1000000,
      includedVoiceMins: 500,
      overageApiPer1k: '1.5000',
      overageAiPer1k: '0.0200',
      overageVoicePerMin: '0.0800',
      features: ['Sandbox Core Banking', 'Up to 3 Languages', 'Kong Rate Limiting', 'Standard Webhooks'],
      isActive: true,
    },
  });

  const growthPlan = await harness.subscriptionPlan.create({
    data: {
      code: 'GROWTH',
      name: 'Growth iBaaS',
      description: 'For commercial MFIs, digital wallets, and regional fintechs.',
      monthlyPrice: '1999.0000',
      annualPrice: '19990.0000',
      currency: 'USD',
      includedApiCalls: 500000,
      includedAiTokens: 10000000,
      includedVoiceMins: 5000,
      overageApiPer1k: '0.9000',
      overageAiPer1k: '0.0150',
      overageVoicePerMin: '0.0500',
      features: ['Dedicated NIM Inference', 'Riva Multilingual Voice', 'Fraud Anomaly Engine', 'mTLS Integrations'],
      isActive: true,
    },
  });

  await harness.subscriptionPlan.create({
    data: {
      code: 'ENTERPRISE',
      name: 'Enterprise Bank',
      description: 'Full institutional deployment for tier-1 banks and MNOs.',
      monthlyPrice: '6500.0000',
      annualPrice: '65000.0000',
      currency: 'USD',
      includedApiCalls: 5000000,
      includedAiTokens: 100000000,
      includedVoiceMins: 50000,
      overageApiPer1k: '0.4500',
      overageAiPer1k: '0.0100',
      overageVoicePerMin: '0.0300',
      features: ['Dedicated NVIDIA GPU Pool', 'Custom Riva Acoustic Packs', '99.99% SLA', 'RBZ/AML Regulatory Pack'],
      isActive: true,
    },
  });

  const superAdmin = await harness.user.create({
    data: {
      tenantId: null,
      email: 'admin@louiai.io',
      passwordHash: await hashPassword('LouiAIAdmin2026!'),
      fullName: 'LouiAI Platform Super Admin',
      isPlatformAdmin: true,
      isActive: true,
    },
  });
  await harness.userRole.create({ data: { userId: superAdmin.id, roleId: superRole.id } });

  // Tenant 1: ZimFirst Commercial Bank
  const t1 = await harness.tenant.create({
    data: {
      slug: 'zimfirst-bank',
      name: 'ZimFirst Commercial Bank',
      status: 'ACTIVE',
      environment: 'SANDBOX',
      supportedCurrencies: ['USD', 'ZiG', 'ZAR'],
      supportedLanguages: ['en', 'sn', 'nd', 'sw', 'zu', 'xh', 'fr', 'pt'],
      dailyTransactionLimit: '50000.0000',
      singleTransactionLimit: '5000.0000',
      aiConfig: { provider: 'nvidia-nim', model: 'meta/llama-3.1-70b-instruct', guardrails: true },
      voiceConfig: { provider: 'nvidia-riva', vapiEnabled: false, defaultLanguage: 'en' },
    },
  });
  await harness.institution.create({
    data: {
      tenantId: t1.id,
      legalName: 'ZimFirst Commercial Bank Limited',
      tradingName: 'ZimFirst Bank',
      institutionType: 'COMMERCIAL_BANK',
      jurisdictionCountry: 'ZW',
      contactEmail: 'platform@zimfirst.co.zw',
    },
  });
  await harness.providerIntegration.create({
    data: {
      tenantId: t1.id,
      providerCode: 'SANDBOX_CORE_BANK',
      providerName: 'LouiAI Stateful Sandbox Core Bank',
      providerCategory: 'CORE_BANKING',
      baseUrl: 'internal://sandbox-core-bank',
      authType: 'HMAC',
      encryptedCredentials: encryptSecret(JSON.stringify({ mode: 'sandbox', institution: 'ZIMFIRST' }), t1.id),
      isDefault: true,
      healthStatus: 'HEALTHY',
      circuitBreakerState: 'CLOSED',
    },
  });
  await harness.subscription.create({
    data: {
      tenantId: t1.id,
      planId: growthPlan.id,
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 86400_000),
    },
  });

  const bankAdmin = await harness.user.create({
    data: {
      tenantId: t1.id,
      email: 'admin@zimfirst.co.zw',
      passwordHash: await hashPassword('ZimFirstAdmin2026!'),
      fullName: 'Rumbidzai Chikwanda',
    },
  });
  await harness.userRole.create({ data: { userId: bankAdmin.id, roleId: instRole.id } });

  const devUser = await harness.user.create({
    data: {
      tenantId: t1.id,
      email: 'dev@zimfirst.co.zw',
      passwordHash: await hashPassword('DevPortal2026!'),
      fullName: 'Tinashe Mupfumi',
    },
  });
  await harness.userRole.create({ data: { userId: devUser.id, roleId: devRole.id } });
  const devAcc = await harness.developerAccount.create({
    data: { tenantId: t1.id, userId: devUser.id, organizationName: 'ZimFirst Digital Channels', tier: 'SANDBOX' },
  });
  const app = await harness.apiApplication.create({
    data: {
      tenantId: t1.id,
      developerAccountId: devAcc.id,
      name: 'ZimFirst Mobile & AI Channel',
      description: 'Sandbox integration for AI & voice banking',
      environment: 'SANDBOX',
    },
  });
  const apiKey = generateApiKey('SANDBOX');
  await harness.apiCredential.create({
    data: { tenantId: t1.id, apiApplicationId: app.id, keyPrefix: apiKey.keyPrefix, keyHash: apiKey.keyHash, environment: 'SANDBOX' },
  });
  const oauth = generateOAuthClientCredentials();
  await harness.oAuthClient.create({
    data: { tenantId: t1.id, apiApplicationId: app.id, clientId: oauth.clientId, clientSecretHash: oauth.clientSecretHash, environment: 'SANDBOX', scopes: app.allowedScopes },
  });

  // Tenant 2: AfriSACCO
  const t2 = await harness.tenant.create({
    data: {
      slug: 'afrisacco-mfi',
      name: 'AfriSACCO Microfinance',
      status: 'ACTIVE',
      environment: 'SANDBOX',
      supportedCurrencies: ['USD', 'KES'],
      supportedLanguages: ['en', 'sw'],
      dailyTransactionLimit: '15000.0000',
      singleTransactionLimit: '1500.0000',
    },
  });
  await harness.institution.create({
    data: {
      tenantId: t2.id,
      legalName: 'AfriSACCO Cooperative Credit Society',
      tradingName: 'AfriSACCO',
      institutionType: 'SACCO',
      jurisdictionCountry: 'KE',
      contactEmail: 'tech@afrisacco.example.ke',
    },
  });
  await harness.subscription.create({
    data: {
      tenantId: t2.id,
      planId: starterPlan.id,
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 86400_000),
    },
  });

  const pinHash = await hashPassword('1234');
  const cust1 = await harness.customer.create({
    data: {
      tenantId: t1.id,
      externalCustomerId: 'CUST-ZW-001',
      fullName: 'Farai Ncube',
      email: 'farai.ncube@example.co.zw',
      phoneNumber: '+263771234567',
      kycTier: 'TIER_3',
      preferredLanguage: 'en',
      pinHash,
    },
  });
  const chk = await harness.customerAccount.create({
    data: {
      tenantId: t1.id,
      customerId: cust1.id,
      externalAccountId: 'ACC-ZW-CHK-1001',
      accountNumberMasked: '****1001',
      accountName: 'Farai Ncube USD Current',
      accountType: 'CHECKING',
      currency: 'USD',
      availableBalance: '2450.0000',
      ledgerBalance: '2500.0000',
      status: 'ACTIVE',
    },
  });
  await harness.customerAccount.create({
    data: {
      tenantId: t1.id,
      customerId: cust1.id,
      externalAccountId: 'ACC-ZW-SAV-1002',
      accountNumberMasked: '****1002',
      accountName: 'Farai Ncube Savings Vault',
      accountType: 'SAVINGS',
      currency: 'USD',
      availableBalance: '8900.0000',
      ledgerBalance: '8900.0000',
      status: 'ACTIVE',
    },
  });

  await harness.beneficiary.create({
    data: {
      tenantId: t1.id,
      customerId: cust1.id,
      name: 'Tendai Moyo',
      accountIdentifier: '0772999888',
      bankOrProvider: 'ECOCASH',
      beneficiaryType: 'MOBILE_MONEY',
      currency: 'USD',
      isVerified: true,
    },
  });
  await harness.beneficiary.create({
    data: {
      tenantId: t1.id,
      customerId: cust1.id,
      name: 'ZETDC Prepaid Electricity',
      accountIdentifier: 'ZETDC-37104829104',
      bankOrProvider: 'ZETDC',
      beneficiaryType: 'UTILITY',
      currency: 'USD',
      isVerified: true,
    },
  });

  const cust2 = await harness.customer.create({
    data: {
      tenantId: t2.id,
      externalCustomerId: 'CUST-KE-001',
      fullName: 'Amina Ochieng',
      kycTier: 'TIER_2',
      preferredLanguage: 'sw',
      pinHash,
    },
  });
  const acc2 = await harness.customerAccount.create({
    data: {
      tenantId: t2.id,
      customerId: cust2.id,
      externalAccountId: 'ACC-KE-SAC-2001',
      accountNumberMasked: '****2001',
      accountName: 'Amina SACCO Shares (Other Tenant)',
      accountType: 'SACCO_SHARE',
      currency: 'USD',
      availableBalance: '4200.0000',
      ledgerBalance: '4200.0000',
      status: 'ACTIVE',
    },
  });

  for (const tx of [
    { externalTxId: 'TX-001', reference: 'REF-SAL-01', direction: 'CREDIT', category: 'SALARY', amount: '3200.0000', balanceAfter: '3200.0000', description: 'Monthly Salary Credit - TechServe Pvt Ltd', counterparty: 'TechServe Pvt Ltd' },
    { externalTxId: 'TX-002', reference: 'REF-UTL-02', direction: 'DEBIT', category: 'UTILITIES', amount: '120.0000', balanceAfter: '3080.0000', description: 'ZETDC Electricity Token Purchase', counterparty: 'ZETDC' },
    { externalTxId: 'TX-003', reference: 'REF-GRO-03', direction: 'DEBIT', category: 'GROCERIES', amount: '185.0000', balanceAfter: '2895.0000', description: 'Pick n Pay Harare Supermarket', counterparty: 'Pick n Pay' },
    { externalTxId: 'TX-004', reference: 'REF-EDU-04', direction: 'DEBIT', category: 'EDUCATION', amount: '350.0000', balanceAfter: '2545.0000', description: 'St Georges Term Fees Installment', counterparty: 'St Georges College' },
    { externalTxId: 'TX-005', reference: 'REF-MUN-05', direction: 'DEBIT', category: 'MUNICIPAL', amount: '95.0000', balanceAfter: '2450.0000', description: 'City of Harare Water & Rates', counterparty: 'City of Harare' },
  ]) {
    await harness.transaction.create({
      data: { tenantId: t1.id, accountId: chk.id, currency: 'USD', status: 'POSTED', ...tx },
    });
  }

  await harness.fraudRule.create({
    data: {
      tenantId: t1.id,
      code: 'HIGH_VELOCITY_10M',
      name: 'High Payment Velocity (10 min)',
      description: 'Flags >3 payment attempts within 10 minutes',
      ruleType: 'VELOCITY',
      threshold: { maxCount: 3, windowMinutes: 10 },
      riskWeight: 35,
      action: 'ALERT',
      isActive: true,
    },
  });
  await harness.fraudRule.create({
    data: {
      tenantId: t1.id,
      code: 'CRITICAL_AMOUNT_BLOCK',
      name: 'Critical Unverified High-Value Block',
      description: 'Blocks transfers above 4500 USD',
      ruleType: 'AMOUNT_ANOMALY',
      threshold: { maxAmount: '4500.0000', currency: 'USD' },
      riskWeight: 85,
      action: 'BLOCK',
      isActive: true,
    },
  });

  await harness.aiAgent.create({
    data: {
      tenantId: t1.id,
      name: 'LouiAI ZimFirst Banking Concierge',
      provider: 'nvidia-nim',
      modelName: 'meta/llama-3.1-70b-instruct',
      guardrailsEnabled: true,
      confidenceThreshold: 0.72,
      supportedLanguages: ['en', 'sn', 'nd', 'sw', 'zu', 'xh', 'fr', 'pt'],
    },
  });

  return {
    tenant1Id: t1.id,
    tenant2Id: t2.id,
    customer1Id: cust1.id,
    checkingAccountId: chk.id,
    otherTenantAccountId: acc2.id,
    sandboxApiKey: apiKey.rawKey,
    oauthClientId: oauth.clientId,
    oauthClientSecret: oauth.clientSecret,
  };
}
