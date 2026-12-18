import { PrismaClient } from '@prisma/client';
import {
  encryptSecret,
  generateApiKey,
  generateOAuthClientCredentials,
  hashPassword,
} from '@louiai/security';

const prisma = new PrismaClient();

async function seed() {
  console.log('Seeding LouiAI iBaaS PostgreSQL database...');

  // 1. Permissions & Roles
  const permissionDefs = [
    { code: 'accounts:read', resource: 'accounts', action: 'read', description: 'Read customer accounts, balances and statements' },
    { code: 'payments:validate', resource: 'payments', action: 'validate', description: 'Validate payment intents' },
    { code: 'payments:authorize', resource: 'payments', action: 'authorize', description: 'Authorize confirmed payment intents' },
    { code: 'payments:execute', resource: 'payments', action: 'execute', description: 'Execute authorized payments' },
    { code: 'payments:read', resource: 'payments', action: 'read', description: 'Read payment history and status' },
    { code: 'beneficiaries:manage', resource: 'beneficiaries', action: 'manage', description: 'Create, verify and delete beneficiaries' },
    { code: 'ai:chat', resource: 'ai', action: 'chat', description: 'Interact with AI banking agent' },
    { code: 'voice:stream', resource: 'voice', action: 'stream', description: 'Use multilingual voice banking' },
    { code: 'insights:read', resource: 'insights', action: 'read', description: 'Read financial insights and analytics' },
    { code: 'institution:manage', resource: 'institution', action: 'manage', description: 'Manage institution configuration, integrations and webhooks' },
    { code: 'developer:manage', resource: 'developer', action: 'manage', description: 'Manage API applications and credentials' },
    { code: 'fraud:review', resource: 'fraud', action: 'review', description: 'Review fraud alerts and risk assessments' },
    { code: 'billing:manage', resource: 'billing', action: 'manage', description: 'Manage subscriptions and view invoices' },
    { code: 'platform:tenants:manage', resource: 'platform_tenants', action: 'manage', description: 'Platform super-admin tenant management' },
    { code: 'platform:plans:manage', resource: 'platform_plans', action: 'manage', description: 'Configure SaaS pricing plans' },
    { code: 'platform:audit:read', resource: 'platform_audit', action: 'read', description: 'View global platform audit logs' },
  ];

  const permissionMap = new Map<string, string>();
  for (const p of permissionDefs) {
    const row = await prisma.permission.upsert({
      where: { code: p.code },
      update: p,
      create: p,
    });
    permissionMap.set(p.code, row.id);
  }

  const roleDefs: Array<{ code: string; name: string; permissions: string[] }> = [
    {
      code: 'PLATFORM_SUPER_ADMIN',
      name: 'Platform Super Administrator',
      permissions: permissionDefs.map((p) => p.code),
    },
    {
      code: 'PLATFORM_SECURITY_ADMIN',
      name: 'Platform Security & Audit Administrator',
      permissions: ['platform:audit:read', 'fraud:review', 'accounts:read', 'payments:read'],
    },
    {
      code: 'INSTITUTION_ADMIN',
      name: 'Institution Administrator',
      permissions: [
        'accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute', 'payments:read',
        'beneficiaries:manage', 'ai:chat', 'voice:stream', 'insights:read',
        'institution:manage', 'developer:manage', 'fraud:review', 'billing:manage',
      ],
    },
    {
      code: 'INSTITUTION_COMPLIANCE',
      name: 'Institution Compliance & Fraud Officer',
      permissions: ['accounts:read', 'payments:read', 'fraud:review', 'insights:read'],
    },
    {
      code: 'INSTITUTION_DEVELOPER',
      name: 'Institution Developer',
      permissions: [
        'accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute', 'payments:read',
        'beneficiaries:manage', 'ai:chat', 'voice:stream', 'insights:read', 'developer:manage',
      ],
    },
    {
      code: 'CUSTOMER',
      name: 'Banking Customer',
      permissions: [
        'accounts:read', 'payments:validate', 'payments:authorize', 'payments:read',
        'beneficiaries:manage', 'ai:chat', 'voice:stream', 'insights:read',
      ],
    },
  ];

  const roleMap = new Map<string, string>();
  for (const r of roleDefs) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name },
      create: { code: r.code, name: r.name, isSystem: true },
    });
    roleMap.set(r.code, role.id);

    for (const permCode of r.permissions) {
      const permissionId = permissionMap.get(permCode)!;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  // 2. Subscription Plans
  const plans = [
    {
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
    },
    {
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
    },
    {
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
    },
  ];

  const planMap = new Map<string, string>();
  for (const plan of plans) {
    const row = await prisma.subscriptionPlan.upsert({
      where: { code: plan.code },
      update: plan,
      create: plan,
    });
    planMap.set(plan.code, row.id);
  }

  // 3. Platform Super Admin
  const superAdminEmail = 'admin@louiai.io';
  const superAdminHash = await hashPassword('LouiAIAdmin2026!');
  let superAdmin = await prisma.user.findFirst({ where: { email: superAdminEmail, tenantId: null } });
  if (!superAdmin) {
    superAdmin = await prisma.user.create({
      data: {
        email: superAdminEmail,
        passwordHash: superAdminHash,
        fullName: 'LouiAI Platform Super Admin',
        isPlatformAdmin: true,
        mfaEnabled: true,
      },
    });
  }
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: superAdmin.id, roleId: roleMap.get('PLATFORM_SUPER_ADMIN')! } },
    update: {},
    create: { userId: superAdmin.id, roleId: roleMap.get('PLATFORM_SUPER_ADMIN')! },
  });

  // 4. Tenant 1: ZimFirst Commercial Bank (Sandbox)
  const tenant1 = await prisma.tenant.upsert({
    where: { slug: 'zimfirst-bank' },
    update: {},
    create: {
      slug: 'zimfirst-bank',
      name: 'ZimFirst Commercial Bank',
      status: 'ACTIVE',
      environment: 'SANDBOX',
      supportedCurrencies: ['USD', 'ZiG', 'ZAR'],
      supportedLanguages: ['en', 'sn', 'nd'],
      dailyTransactionLimit: '50000.0000',
      singleTransactionLimit: '5000.0000',
      monthlyApiQuota: 500000,
      aiConfig: { provider: 'nvidia-nim', model: 'meta/llama-3.1-70b-instruct', guardrails: true },
      voiceConfig: { provider: 'nvidia-riva', vapiEnabled: false, defaultLanguage: 'en' },
    },
  });

  await prisma.institution.upsert({
    where: { tenantId: tenant1.id },
    update: {},
    create: {
      tenantId: tenant1.id,
      legalName: 'ZimFirst Commercial Bank Limited',
      tradingName: 'ZimFirst Bank',
      institutionType: 'COMMERCIAL_BANK',
      registrationNumber: 'ZW-BANK-1042',
      regulatorLicenseId: 'RBZ-COM-2026-01',
      jurisdictionCountry: 'ZW',
      contactEmail: 'platform@zimfirst.co.zw',
      contactPhone: '+263242700100',
      website: 'https://zimfirst.example.co.zw',
      approvedAt: new Date(),
      approvedByUserId: superAdmin.id,
    },
  });

  // Tenant 2: AfriSacco Microfinance (for strict multi-tenant isolation)
  const tenant2 = await prisma.tenant.upsert({
    where: { slug: 'afrisacco-mfi' },
    update: {},
    create: {
      slug: 'afrisacco-mfi',
      name: 'AfriSACCO Microfinance',
      status: 'ACTIVE',
      environment: 'SANDBOX',
      supportedCurrencies: ['USD', 'KES'],
      supportedLanguages: ['en', 'sw'],
      dailyTransactionLimit: '15000.0000',
      singleTransactionLimit: '1500.0000',
      monthlyApiQuota: 50000,
    },
  });

  await prisma.institution.upsert({
    where: { tenantId: tenant2.id },
    update: {},
    create: {
      tenantId: tenant2.id,
      legalName: 'AfriSACCO Cooperative Credit Society',
      tradingName: 'AfriSACCO',
      institutionType: 'SACCO',
      registrationNumber: 'KE-SACCO-882',
      regulatorLicenseId: 'SASRA-2026-09',
      jurisdictionCountry: 'KE',
      contactEmail: 'tech@afrisacco.example.ke',
      approvedAt: new Date(),
      approvedByUserId: superAdmin.id,
    },
  });

  // Institution Admins & Developers
  const bankAdminHash = await hashPassword('ZimFirstAdmin2026!');
  const bankAdmin = await prisma.user.upsert({
    where: { tenantId_email: { tenantId: tenant1.id, email: 'admin@zimfirst.co.zw' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      email: 'admin@zimfirst.co.zw',
      passwordHash: bankAdminHash,
      fullName: 'Rumbidzai Chikwanda',
      isPlatformAdmin: false,
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: bankAdmin.id, roleId: roleMap.get('INSTITUTION_ADMIN')! } },
    update: {},
    create: { userId: bankAdmin.id, roleId: roleMap.get('INSTITUTION_ADMIN')! },
  });

  const devHash = await hashPassword('DevPortal2026!');
  const devUser = await prisma.user.upsert({
    where: { tenantId_email: { tenantId: tenant1.id, email: 'dev@zimfirst.co.zw' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      email: 'dev@zimfirst.co.zw',
      passwordHash: devHash,
      fullName: 'Tinashe Mupfumi',
      isPlatformAdmin: false,
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: devUser.id, roleId: roleMap.get('INSTITUTION_DEVELOPER')! } },
    update: {},
    create: { userId: devUser.id, roleId: roleMap.get('INSTITUTION_DEVELOPER')! },
  });

  const devAccount = await prisma.developerAccount.upsert({
    where: { userId: devUser.id },
    update: {},
    create: {
      tenantId: tenant1.id,
      userId: devUser.id,
      organizationName: 'ZimFirst Digital Channels',
      tier: 'SANDBOX',
    },
  });

  // Sandbox API Application + deterministic test credential for local developer console demo
  const existingApp = await prisma.apiApplication.findFirst({
    where: { tenantId: tenant1.id, name: 'ZimFirst Mobile & AI Channel' },
  });
  if (!existingApp) {
    const app = await prisma.apiApplication.create({
      data: {
        tenantId: tenant1.id,
        developerAccountId: devAccount.id,
        name: 'ZimFirst Mobile & AI Channel',
        description: 'Primary sandbox integration for conversational & voice banking',
        environment: 'SANDBOX',
      },
    });
    const apiKey = generateApiKey('SANDBOX');
    await prisma.apiCredential.create({
      data: {
        tenantId: tenant1.id,
        apiApplicationId: app.id,
        keyPrefix: apiKey.keyPrefix,
        keyHash: apiKey.keyHash,
        environment: 'SANDBOX',
      },
    });
    const oauth = generateOAuthClientCredentials();
    await prisma.oAuthClient.create({
      data: {
        tenantId: tenant1.id,
        apiApplicationId: app.id,
        clientId: oauth.clientId,
        clientSecretHash: oauth.clientSecretHash,
        environment: 'SANDBOX',
      },
    });
    console.log(`[SEED] ZimFirst Sandbox API Key (save once): ${apiKey.rawKey}`);
    console.log(`[SEED] ZimFirst Sandbox OAuth Client: ${oauth.clientId} / ${oauth.clientSecret}`);
  }

  // Provider Integrations
  await prisma.providerIntegration.upsert({
    where: { tenantId_providerCode: { tenantId: tenant1.id, providerCode: 'SANDBOX_CORE_BANK' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      providerCode: 'SANDBOX_CORE_BANK',
      providerName: 'LouiAI Stateful Sandbox Core Bank',
      providerCategory: 'CORE_BANKING',
      baseUrl: 'internal://sandbox-core-bank',
      authType: 'HMAC',
      encryptedCredentials: encryptSecret(JSON.stringify({ mode: 'sandbox', institution: 'ZIMFIRST' }), tenant1.id),
      isDefault: true,
      healthStatus: 'HEALTHY',
      lastHealthCheckAt: new Date(),
    },
  });

  await prisma.providerIntegration.upsert({
    where: { tenantId_providerCode: { tenantId: tenant2.id, providerCode: 'SANDBOX_CORE_BANK' } },
    update: {},
    create: {
      tenantId: tenant2.id,
      providerCode: 'SANDBOX_CORE_BANK',
      providerName: 'LouiAI Stateful Sandbox Core Bank',
      providerCategory: 'CORE_BANKING',
      baseUrl: 'internal://sandbox-core-bank',
      authType: 'HMAC',
      encryptedCredentials: encryptSecret(JSON.stringify({ mode: 'sandbox', institution: 'AFRISACCO' }), tenant2.id),
      isDefault: true,
      healthStatus: 'HEALTHY',
      lastHealthCheckAt: new Date(),
    },
  });

  // Customers & Accounts for Tenant 1
  const pinHash = await hashPassword('1234');
  const customer1 = await prisma.customer.upsert({
    where: { tenantId_externalCustomerId: { tenantId: tenant1.id, externalCustomerId: 'CUST-ZW-001' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      externalCustomerId: 'CUST-ZW-001',
      fullName: 'Farai Ncube',
      email: 'farai.ncube@example.co.zw',
      phoneNumber: '+263771234567',
      kycTier: 'TIER_3',
      preferredLanguage: 'en',
      pinHash,
    },
  });

  const checkingAcc = await prisma.customerAccount.upsert({
    where: { tenantId_externalAccountId: { tenantId: tenant1.id, externalAccountId: 'ACC-ZW-CHK-1001' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      customerId: customer1.id,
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

  await prisma.customerAccount.upsert({
    where: { tenantId_externalAccountId: { tenantId: tenant1.id, externalAccountId: 'ACC-ZW-SAV-1002' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      customerId: customer1.id,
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

  // Customer for Tenant 2 (isolation verification)
  const customer2 = await prisma.customer.upsert({
    where: { tenantId_externalCustomerId: { tenantId: tenant2.id, externalCustomerId: 'CUST-KE-001' } },
    update: {},
    create: {
      tenantId: tenant2.id,
      externalCustomerId: 'CUST-KE-001',
      fullName: 'Amina Ochieng',
      email: 'amina@example.ke',
      phoneNumber: '+254712345678',
      kycTier: 'TIER_2',
      preferredLanguage: 'sw',
      pinHash,
    },
  });

  await prisma.customerAccount.upsert({
    where: { tenantId_externalAccountId: { tenantId: tenant2.id, externalAccountId: 'ACC-KE-SAC-2001' } },
    update: {},
    create: {
      tenantId: tenant2.id,
      customerId: customer2.id,
      externalAccountId: 'ACC-KE-SAC-2001',
      accountNumberMasked: '****2001',
      accountName: 'Amina SACCO Shares',
      accountType: 'SACCO_SHARE',
      currency: 'USD',
      availableBalance: '4200.0000',
      ledgerBalance: '4200.0000',
      status: 'ACTIVE',
    },
  });

  // Beneficiaries for Customer 1
  await prisma.beneficiary.upsert({
    where: {
      tenantId_customerId_accountIdentifier_bankOrProvider: {
        tenantId: tenant1.id,
        customerId: customer1.id,
        accountIdentifier: '0772999888',
        bankOrProvider: 'ECOCASH',
      },
    },
    update: {},
    create: {
      tenantId: tenant1.id,
      customerId: customer1.id,
      name: 'Tendai Moyo',
      accountIdentifier: '0772999888',
      bankOrProvider: 'ECOCASH',
      beneficiaryType: 'MOBILE_MONEY',
      currency: 'USD',
      isVerified: true,
      verificationRef: 'VER-ECOCASH-99888',
      verifiedAt: new Date(),
    },
  });

  await prisma.beneficiary.upsert({
    where: {
      tenantId_customerId_accountIdentifier_bankOrProvider: {
        tenantId: tenant1.id,
        customerId: customer1.id,
        accountIdentifier: 'ZETDC-37104829104',
        bankOrProvider: 'ZETDC',
      },
    },
    update: {},
    create: {
      tenantId: tenant1.id,
      customerId: customer1.id,
      name: 'ZETDC Prepaid Electricity',
      accountIdentifier: 'ZETDC-37104829104',
      bankOrProvider: 'ZETDC',
      beneficiaryType: 'UTILITY',
      currency: 'USD',
      isVerified: true,
      verificationRef: 'VER-ZETDC-48291',
      verifiedAt: new Date(),
    },
  });

  // Seed historical transactions for realistic balance/statement/insights
  const seedTxs = [
    {
      externalTxId: 'TX-SEED-001',
      reference: 'REF-SAL-20261201',
      direction: 'CREDIT',
      category: 'SALARY',
      amount: '3200.0000',
      balanceAfter: '3200.0000',
      description: 'Monthly Salary Credit - TechServe Pvt Ltd',
      counterparty: 'TechServe Pvt Ltd',
      occurredAt: new Date(Date.now() - 15 * 86400_000),
    },
    {
      externalTxId: 'TX-SEED-002',
      reference: 'REF-UTL-20261205',
      direction: 'DEBIT',
      category: 'UTILITIES',
      amount: '120.0000',
      balanceAfter: '3080.0000',
      description: 'ZETDC Electricity Token Purchase',
      counterparty: 'ZETDC',
      occurredAt: new Date(Date.now() - 11 * 86400_000),
    },
    {
      externalTxId: 'TX-SEED-003',
      reference: 'REF-GRO-20261208',
      direction: 'DEBIT',
      category: 'GROCERIES',
      amount: '185.0000',
      balanceAfter: '2895.0000',
      description: 'Pick n Pay Harare Supermarket',
      counterparty: 'Pick n Pay',
      occurredAt: new Date(Date.now() - 8 * 86400_000),
    },
    {
      externalTxId: 'TX-SEED-004',
      reference: 'REF-EDU-20261210',
      direction: 'DEBIT',
      category: 'EDUCATION',
      amount: '350.0000',
      balanceAfter: '2545.0000',
      description: 'St Georges Term Fees Installment',
      counterparty: 'St Georges College',
      occurredAt: new Date(Date.now() - 5 * 86400_000),
    },
    {
      externalTxId: 'TX-SEED-005',
      reference: 'REF-MUN-20261214',
      direction: 'DEBIT',
      category: 'MUNICIPAL',
      amount: '95.0000',
      balanceAfter: '2450.0000',
      description: 'City of Harare Water & Rates',
      counterparty: 'City of Harare',
      occurredAt: new Date(Date.now() - 2 * 86400_000),
    },
  ];

  for (const tx of seedTxs) {
    await prisma.transaction.upsert({
      where: { tenantId_externalTxId: { tenantId: tenant1.id, externalTxId: tx.externalTxId } },
      update: {},
      create: {
        tenantId: tenant1.id,
        accountId: checkingAcc.id,
        currency: 'USD',
        ...tx,
      },
    });
  }

  // Fraud Rules, Compliance Rules, AI Agent & Subscriptions
  const fraudRules = [
    {
      code: 'HIGH_VELOCITY_10M',
      name: 'High Payment Velocity (10 min)',
      description: 'Flags >3 payment attempts within 10 minutes',
      ruleType: 'VELOCITY',
      threshold: { maxCount: 3, windowMinutes: 10 },
      riskWeight: 35,
      action: 'ALERT',
    },
    {
      code: 'LARGE_AMOUNT_SINGLE',
      name: 'Unusually Large Single Transfer',
      description: 'Flags transfers exceeding 3000 USD',
      ruleType: 'AMOUNT_ANOMALY',
      threshold: { maxAmount: '3000.0000', currency: 'USD' },
      riskWeight: 45,
      action: 'ALERT',
    },
    {
      code: 'CRITICAL_AMOUNT_BLOCK',
      name: 'Critical Unverified High-Value Block',
      description: 'Blocks transfers exceeding tenant single transaction limit',
      ruleType: 'AMOUNT_ANOMALY',
      threshold: { maxAmount: '5000.0000', currency: 'USD' },
      riskWeight: 85,
      action: 'BLOCK',
    },
  ];
  for (const rule of fraudRules) {
    await prisma.fraudRule.upsert({
      where: { tenantId_code: { tenantId: tenant1.id, code: rule.code } },
      update: {},
      create: { tenantId: tenant1.id, ...rule },
    });
  }

  await prisma.complianceRule.upsert({
    where: { tenantId_ruleCode: { tenantId: tenant1.id, ruleCode: 'RBZ_TIER3_AML' } },
    update: {},
    create: {
      tenantId: tenant1.id,
      jurisdiction: 'ZW_RBZ',
      ruleCode: 'RBZ_TIER3_AML',
      name: 'RBZ Tier-3 AML & STR Thresholds',
      config: { strReportThresholdUsd: '5000.00', dailyKycCapUsd: '50000.00', requireExplicitConfirm: true },
    },
  });

  const existingAgent = await prisma.aiAgent.findFirst({ where: { tenantId: tenant1.id } });
  if (!existingAgent) {
    await prisma.aiAgent.create({
      data: {
        tenantId: tenant1.id,
        name: 'LouiAI ZimFirst Banking Concierge',
        provider: 'nvidia-nim',
        modelName: 'meta/llama-3.1-70b-instruct',
        guardrailsEnabled: true,
        confidenceThreshold: 0.72,
        supportedLanguages: ['en', 'sn', 'nd'],
        systemPromptPolicy: 'Never invent balances or execute unconfirmed payments.',
      },
    });
  }

  const existingSub = await prisma.subscription.findFirst({ where: { tenantId: tenant1.id } });
  if (!existingSub) {
    await prisma.subscription.create({
      data: {
        tenantId: tenant1.id,
        planId: planMap.get('GROWTH')!,
        billingCycle: 'MONTHLY',
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 86400_000),
      },
    });
  }

  console.log('LouiAI seed complete.');
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
