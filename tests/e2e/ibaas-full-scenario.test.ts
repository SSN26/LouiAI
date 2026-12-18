import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { hashPassword, verifyHmacPayload } from '../../packages/security/src/index';
import { createLouiAIApp } from '../../apps/core-api/dist/main';
import { PrismaService } from '../../apps/core-api/dist/common/prisma.service';
import { InMemoryPrismaHarness } from '../helpers/in-memory-prisma';

function bindInMemoryHarness(prisma: any, harness: InMemoryPrismaHarness) {
  const keys = Object.keys(harness) as Array<keyof InMemoryPrismaHarness>;
  for (const k of keys) {
    Object.defineProperty(prisma, k, { value: (harness as any)[k], writable: true, configurable: true });
  }
  prisma.$transaction = harness.$transaction.bind(harness);
  prisma.isHealthy = harness.isHealthy.bind(harness);
}

async function bootstrapTestServer() {
  const harness = new InMemoryPrismaHarness();

  // Seed roles & permissions & starter plan + super admin in harness
  const perms = [
    'accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute', 'payments:read',
    'beneficiaries:manage', 'ai:chat', 'voice:stream', 'insights:read', 'institution:manage',
    'developer:manage', 'fraud:review', 'billing:manage', 'platform:tenants:manage',
  ];
  const permIds: Record<string, string> = {};
  for (const code of perms) {
    const p = await harness.permission.create({ data: { code, resource: code.split(':')[0], action: code.split(':')[1] || 'all' } });
    permIds[code] = p.id;
  }
  const superRole = await harness.role.create({ data: { code: 'PLATFORM_SUPER_ADMIN', name: 'Super Admin' } });
  const instRole = await harness.role.create({ data: { code: 'INSTITUTION_ADMIN', name: 'Institution Admin' } });
  const devRole = await harness.role.create({ data: { code: 'INSTITUTION_DEVELOPER', name: 'Developer' } });

  for (const code of perms) {
    await harness.rolePermission.create({ data: { roleId: superRole.id, permissionId: permIds[code] } });
    if (!code.startsWith('platform:')) {
      await harness.rolePermission.create({ data: { roleId: instRole.id, permissionId: permIds[code] } });
      if (code !== 'institution:manage') {
        await harness.rolePermission.create({ data: { roleId: devRole.id, permissionId: permIds[code] } });
      }
    }
  }

  await harness.subscriptionPlan.create({
    data: {
      code: 'STARTER',
      name: 'Starter iBaaS',
      description: 'Pilot plan',
      monthlyPrice: '499.0000',
      annualPrice: '4990.0000',
      currency: 'USD',
      includedApiCalls: 1000,
      includedAiTokens: 10000,
      includedVoiceMins: 100,
      overageApiPer1k: '1.5000',
      overageAiPer1k: '0.0200',
      overageVoicePerMin: '0.0800',
      isActive: true,
    },
  });

  const superAdmin = await harness.user.create({
    data: {
      tenantId: null,
      email: 'admin@louiai.io',
      passwordHash: await hashPassword('LouiAIAdmin2026!'),
      fullName: 'Super Admin',
      isPlatformAdmin: true,
      isActive: true,
    },
  });
  await harness.userRole.create({ data: { userId: superAdmin.id, roleId: superRole.id } });

  const app = await createLouiAIApp();
  bindInMemoryHarness(app.get(PrismaService), harness);
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;

  return { app, url, harness };
}

async function api(url: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${url}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}

test('End-to-End 17-Stage iBaaS Flow + Strict Multi-Tenant Isolation + Webhook HMAC + Idempotency', async () => {
  process.env.NODE_ENV = 'test';
  process.env.AI_SANDBOX_FALLBACK = 'true';
  const { app, url, harness } = await bootstrapTestServer();

  // Start local webhook receiver to verify HMAC-SHA256 delivery
  const receivedWebhooks: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
  const webhookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      receivedWebhooks.push({ headers: req.headers, body });
      res.writeHead(200).end('OK');
    });
  });
  await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
  const whPort = (webhookServer.address() as { port: number }).port;

  try {
    // 1. Super Admin logs in and creates Bank Tenant A (ZimTest Bank) & Tenant B (OtherBank)
    const superLogin = await api(url, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@louiai.io', password: 'LouiAIAdmin2026!' }),
    });
    assert.equal(superLogin.status, 200);
    const superJwt = superLogin.body.accessToken;

    const createTenantA = await api(url, '/api/v1/admin/tenants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superJwt}` },
      body: JSON.stringify({
        slug: 'zimtest-bank',
        name: 'ZimTest Bank',
        legalName: 'ZimTest Commercial Bank Ltd',
        institutionType: 'COMMERCIAL_BANK',
        contactEmail: 'admin@zimtest.co.zw',
        adminPassword: 'BankPassword2026!',
        supportedCurrencies: ['USD', 'ZiG'],
        supportedLanguages: ['en', 'sn', 'nd'],
      }),
    });
    assert.equal(createTenantA.status, 201);
    const tenantAId = createTenantA.body.id;

    const createTenantB = await api(url, '/api/v1/admin/tenants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superJwt}` },
      body: JSON.stringify({
        slug: 'other-sacco',
        name: 'Other SACCO',
        legalName: 'Other SACCO Ltd',
        institutionType: 'SACCO',
        contactEmail: 'admin@othersacco.co.ke',
        adminPassword: 'OtherPassword2026!',
      }),
    });
    assert.equal(createTenantB.status, 201);
    const tenantBId = createTenantB.body.id;

    // 2. Bank Administrator logs in (and cannot access /api/v1/admin/*!)
    const bankLogin = await api(url, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@zimtest.co.zw', password: 'BankPassword2026!', tenantSlug: 'zimtest-bank' }),
    });
    assert.equal(bankLogin.status, 200);
    const bankJwt = bankLogin.body.accessToken;

    const forbiddenAdmin = await api(url, '/api/v1/admin/tenants', {
      headers: { Authorization: `Bearer ${bankJwt}` },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // Configure Webhook for Tenant A
    const whReg = await api(url, '/api/v1/webhooks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bankJwt}` },
      body: JSON.stringify({ url: `http://127.0.0.1:${whPort}/hook`, events: ['payment.successful', 'fraud.alert'] }),
    });
    assert.equal(whReg.status, 201);
    const webhookSecret = whReg.body.signingSecret;

    // Bank Admin configures its Sandbox Core Banking Integration
    const intgRes = await api(url, '/api/v1/institution/integrations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bankJwt}` },
      body: JSON.stringify({
        providerCode: 'SANDBOX_CORE_BANK',
        providerName: 'ZimTest Sandbox Core Bank',
        providerCategory: 'CORE_BANKING',
        baseUrl: 'internal://sandbox-core-bank',
      }),
    });
    assert.equal(intgRes.status, 201);

    // 3 & 4. Developer registers, creates an API application, receives sandbox API key & OAuth2 client
    const devReg = await api(url, '/api/v1/developer/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'dev@zimtest.co.zw',
        password: 'DevPassword2026!',
        fullName: 'Kudzai Dev',
        organizationName: 'ZimTest Channels',
        tenantSlug: 'zimtest-bank',
      }),
    });
    assert.equal(devReg.status, 201);

    const devLogin = await api(url, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'dev@zimtest.co.zw', password: 'DevPassword2026!', tenantSlug: 'zimtest-bank' }),
    });
    assert.equal(devLogin.status, 200);
    const devJwt = devLogin.body.accessToken;

    const appCreate = await api(url, '/api/v1/developer/apps', {
      method: 'POST',
      headers: { Authorization: `Bearer ${devJwt}` },
      body: JSON.stringify({ name: 'ZimTest Conversational Banking App', environment: 'SANDBOX' }),
    });
    assert.equal(appCreate.status, 201);
    const appId = appCreate.body.id;

    const keyRes = await api(url, `/api/v1/developer/apps/${appId}/keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devJwt}` },
    });
    assert.equal(keyRes.status, 201);
    const sandboxApiKey = keyRes.body.rawApiKey;
    assert.ok(sandboxApiKey.startsWith('loui_sbx_'));

    const oauthRes = await api(url, `/api/v1/developer/apps/${appId}/oauth-clients`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devJwt}` },
    });
    assert.equal(oauthRes.status, 201);

    // Verify OAuth 2.0 client_credentials grant works
    const tokenRes = await api(url, '/api/v1/oauth/token', {
      method: 'POST',
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: oauthRes.body.clientId,
        client_secret: oauthRes.body.clientSecret,
      }),
    });
    assert.equal(tokenRes.status, 200);
    assert.ok(tokenRes.body.access_token);

    // Seed Customer + Accounts + Beneficiary in Tenant A and Tenant B
    const custA = await harness.customer.create({
      data: {
        tenantId: tenantAId,
        externalCustomerId: 'CUST-A-1',
        fullName: 'Farai Ncube',
        preferredLanguage: 'en',
        pinHash: await hashPassword('1234'),
      },
    });
    const accA = await harness.customerAccount.create({
      data: {
        tenantId: tenantAId,
        customerId: custA.id,
        externalAccountId: 'ACC-A-1001',
        accountNumberMasked: '****1001',
        accountName: 'Farai USD Checking',
        accountType: 'CHECKING',
        currency: 'USD',
        availableBalance: '1000.0000',
        ledgerBalance: '1000.0000',
        status: 'ACTIVE',
      },
    });
    await harness.beneficiary.create({
      data: {
        tenantId: tenantAId,
        customerId: custA.id,
        name: 'Tendai',
        accountIdentifier: '0772999888',
        bankOrProvider: 'ECOCASH',
        beneficiaryType: 'MOBILE_MONEY',
        currency: 'USD',
        isVerified: true,
      },
    });

    const custB = await harness.customer.create({
      data: {
        tenantId: tenantBId,
        externalCustomerId: 'CUST-B-1',
        fullName: 'Tenant B Customer',
        pinHash: await hashPassword('9999'),
      },
    });
    const accB = await harness.customerAccount.create({
      data: {
        tenantId: tenantBId,
        customerId: custB.id,
        externalAccountId: 'ACC-B-2001',
        accountNumberMasked: '****2001',
        accountName: 'Secret Tenant B Account',
        accountType: 'SAVINGS',
        currency: 'USD',
        availableBalance: '99999.0000',
        ledgerBalance: '99999.0000',
        status: 'ACTIVE',
      },
    });

    // 5. Application retrieves account balance using Sandbox API key
    const balRes = await api(url, `/api/v1/accounts/${accA.id}/balance`, {
      headers: { 'X-API-Key': sandboxApiKey },
    });
    assert.equal(balRes.status, 200);
    assert.equal(balRes.body.availableBalance, '1000.0000');
    assert.equal(balRes.body.isSandboxProvider, true);

    // STRICT MULTI-TENANT ISOLATION TEST: Tenant A's API key MUST NOT read Tenant B's account or use X-Tenant-Id spoofing
    const crossTenantGet = await api(url, `/api/v1/accounts/${accB.id}/balance`, {
      headers: { 'X-API-Key': sandboxApiKey },
    });
    assert.equal(crossTenantGet.status, 404);

    const crossTenantSpoof = await api(url, `/api/v1/accounts/${accB.id}/balance`, {
      headers: { 'X-API-Key': sandboxApiKey, 'X-Tenant-Id': tenantBId },
    });
    assert.equal(crossTenantSpoof.status, 403);

    // 6-8. Customer asks AI agent to transfer money -> AI identifies intent & creates VALIDATED PaymentIntent (NOT executed!)
    const aiChat = await api(url, '/api/v1/ai/chat', {
      method: 'POST',
      headers: { 'X-API-Key': sandboxApiKey },
      body: JSON.stringify({
        customerId: custA.id,
        message: 'Send 50 dollars to Tendai',
        language: 'en',
      }),
    });
    assert.equal(aiChat.status, 201);
    assert.equal(aiChat.body.analysis.intent, 'TRANSFER_MONEY');
    assert.equal(aiChat.body.requiresCustomerAuthorization, true);
    const intentId = aiChat.body.paymentIntent.id;
    assert.equal(aiChat.body.paymentIntent.status, 'VALIDATED');

    // Verify AI did NOT change balance yet
    const balBeforeConfirm = await api(url, `/api/v1/accounts/${accA.id}/balance`, {
      headers: { 'X-API-Key': sandboxApiKey },
    });
    assert.equal(balBeforeConfirm.body.availableBalance, '1000.0000');

    // Attempting to execute BEFORE explicit confirmation must fail (409 Conflict)
    const unauthExec = await api(url, '/api/v1/payments/execute', {
      method: 'POST',
      headers: { 'X-API-Key': sandboxApiKey },
      body: JSON.stringify({ paymentIntentId: intentId }),
    });
    assert.equal(unauthExec.status, 409);

    // 10 & 11. Customer authenticates with PIN and explicitly confirms payment
    const authPay = await api(url, '/api/v1/payments/authorize', {
      method: 'POST',
      headers: { 'X-API-Key': sandboxApiKey },
      body: JSON.stringify({
        paymentIntentId: intentId,
        customerId: custA.id,
        pin: '1234',
        explicitConfirmation: true,
      }),
    });
    assert.equal(authPay.status, 201);
    assert.equal(authPay.body.status, 'AUTHORIZED');

    // 12-14. Payment service executes through sandbox banking provider & returns status
    const execPay = await api(url, '/api/v1/payments/execute', {
      method: 'POST',
      headers: { 'X-API-Key': sandboxApiKey },
      body: JSON.stringify({ paymentIntentId: intentId }),
    });
    assert.equal(execPay.status, 201);
    assert.equal(execPay.body.paymentIntent.status, 'SUCCESSFUL');
    assert.equal(execPay.body.newAvailableBalance, '950.0000');

    // Idempotent duplicate execution replay does NOT double-debit!
    const execReplay = await api(url, '/api/v1/payments/execute', {
      method: 'POST',
      headers: { 'X-API-Key': sandboxApiKey },
      body: JSON.stringify({ paymentIntentId: intentId }),
    });
    assert.equal(execReplay.status, 201);
    assert.equal(execReplay.body.idempotentReplay, true);

    const balAfter = await api(url, `/api/v1/accounts/${accA.id}/balance`, {
      headers: { 'X-API-Key': sandboxApiKey },
    });
    assert.equal(balAfter.body.availableBalance, '950.0000');

    // 15. Verify Webhook notification was delivered & HMAC-SHA256 signature validates!
    assert.equal(receivedWebhooks.length, 1);
    const wh = receivedWebhooks[0];
    const sigValid = verifyHmacPayload({
      secret: webhookSecret,
      payload: wh.body,
      timestamp: Number(wh.headers['x-louiai-timestamp']),
      nonce: String(wh.headers['x-louiai-nonce']),
      signature: String(wh.headers['x-louiai-signature']),
    });
    assert.equal(sigValid, true);

    // Voice banking check (Shona input via NVIDIA Riva sandbox bridge)
    const voiceRes = await api(url, '/api/v1/voice/interact', {
      method: 'POST',
      headers: { 'X-API-Key': sandboxApiKey },
      body: JSON.stringify({
        customerId: custA.id,
        sandboxTranscript: 'Ndinoda kuziva mari iri muaccount yangu.',
        languageHint: 'sn',
      }),
    });
    assert.equal(voiceRes.status, 201);
    assert.equal(voiceRes.body.ai.analysis.intent, 'CHECK_BALANCE');
    assert.ok(voiceRes.body.ai.reply.includes('950.00'));
    assert.equal(voiceRes.body.voiceAuthSignal.sufficientForPaymentAuth, false);

    // Financial insights deterministic calculation check
    const insights = await api(url, `/api/v1/insights/summary?customerId=${custA.id}`, {
      headers: { 'X-API-Key': sandboxApiKey },
    });
    assert.equal(insights.status, 200);
    assert.equal(insights.body.totalExpense, '50.00');

    // 16 & 17. Audit records and API usage metering + Invoice generation
    const billing = await api(url, '/api/v1/billing/subscription', {
      headers: { Authorization: `Bearer ${bankJwt}` },
    });
    assert.equal(billing.status, 200);
    assert.ok(Number(billing.body.usage.PAYMENT_EXECUTION) >= 1);
    assert.ok(Number(billing.body.usage.AI_INFERENCE) >= 1);
    assert.ok(Number(billing.body.usage.VOICE_SECOND) >= 1);

    const inv = await api(url, '/api/v1/billing/invoices/generate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bankJwt}` },
    });
    assert.equal(inv.status, 201);
    assert.equal(inv.body.totalAmount, '499.0000');

    const auditLogs = await api(url, '/api/v1/institution/audit-logs', {
      headers: { Authorization: `Bearer ${bankJwt}` },
    });
    assert.equal(auditLogs.status, 200);
    assert.ok(auditLogs.body.some((a: { action: string }) => a.action === 'PAYMENT_SUCCESSFUL'));
  } finally {
    webhookServer.close();
    await app.close();
  }
});
