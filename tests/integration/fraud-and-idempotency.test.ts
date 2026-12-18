import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword } from '../../packages/security/src/index';
import { createLouiAIApp } from '../../apps/core-api/dist/main';
import { PrismaService } from '../../apps/core-api/dist/common/prisma.service';
import { InMemoryPrismaHarness } from '../helpers/in-memory-prisma';

function bindInMemoryHarness(prisma: any, harness: InMemoryPrismaHarness) {
  for (const k of Object.keys(harness) as Array<keyof InMemoryPrismaHarness>) {
    Object.defineProperty(prisma, k, { value: (harness as any)[k], writable: true, configurable: true });
  }
  prisma.$transaction = harness.$transaction.bind(harness);
  prisma.isHealthy = harness.isHealthy.bind(harness);
}

test('Integration: Idempotency, Refresh Token Reuse Detection, Key Revocation, Fraud Block & Reversal', async () => {
  process.env.NODE_ENV = 'test';
  const harness = new InMemoryPrismaHarness();

  const perms = [
    'accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute',
    'payments:read', 'developer:manage', 'fraud:review',
  ];
  const role = await harness.role.create({ data: { code: 'INSTITUTION_ADMIN', name: 'Admin' } });
  for (const code of perms) {
    const p = await harness.permission.create({ data: { code, resource: 'res', action: 'act' } });
    await harness.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
  }

  const tenant = await harness.tenant.create({
    data: {
      slug: 'sec-bank',
      name: 'SecBank',
      status: 'ACTIVE',
      environment: 'SANDBOX',
      supportedCurrencies: ['USD'],
      supportedLanguages: ['en'],
      paymentPermissions: ['BANK_TO_BANK', 'MOBILE_MONEY'],
      dailyTransactionLimit: '50000.0000',
      singleTransactionLimit: '5000.0000',
    },
  });

  const user = await harness.user.create({
    data: {
      tenantId: tenant.id,
      email: 'admin@secbank.io',
      passwordHash: await hashPassword('SecBank2026!'),
      fullName: 'Sec Admin',
      isPlatformAdmin: false,
      isActive: true,
    },
  });
  await harness.userRole.create({ data: { userId: user.id, roleId: role.id } });

  await harness.fraudRule.create({
    data: {
      tenantId: tenant.id,
      code: 'CRITICAL_HIGH_VALUE',
      name: 'Block >= 4500',
      description: 'Block single transfer > 4500',
      ruleType: 'AMOUNT_ANOMALY',
      threshold: { maxAmount: '4500.0000', currency: 'USD' },
      riskWeight: 85,
      action: 'BLOCK',
      isActive: true,
    },
  });

  const customer = await harness.customer.create({
    data: {
      tenantId: tenant.id,
      externalCustomerId: 'CUST-SEC-1',
      fullName: 'Nyasha Moyo',
      pinHash: await hashPassword('4321'),
    },
  });

  const account = await harness.customerAccount.create({
    data: {
      tenantId: tenant.id,
      customerId: customer.id,
      externalAccountId: 'ACC-SEC-1',
      accountNumberMasked: '****9001',
      accountName: 'Nyasha Checking',
      accountType: 'CHECKING',
      currency: 'USD',
      availableBalance: '10000.0000',
      ledgerBalance: '10000.0000',
      status: 'ACTIVE',
    },
  });

  const app = await createLouiAIApp();
  bindInMemoryHarness(app.get(PrismaService), harness);
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;

  const req = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${url}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} };
  };

  try {
    // 1. Refresh Token Rotation + Reuse Detection
    const login = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@secbank.io', password: 'SecBank2026!', tenantSlug: 'sec-bank' }),
    });
    assert.equal(login.status, 200);
    const rt1 = login.body.refreshToken;
    const jwt = login.body.accessToken;

    const rot1 = await req('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: rt1 }),
    });
    assert.equal(rot1.status, 200);
    const rt2 = rot1.body.refreshToken;
    assert.notEqual(rt1, rt2);

    // Reusing old rt1 triggers family revocation -> rt2 also becomes invalid!
    const reuseAttempt = await req('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: rt1 }),
    });
    assert.equal(reuseAttempt.status, 401);

    const revokedFamilyAttempt = await req('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: rt2 }),
    });
    assert.equal(revokedFamilyAttempt.status, 401);

    // 2. API Key Generation & Immediate Revocation Enforcement
    const appRes = await req('/api/v1/developer/apps', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ name: 'Revocation Test App' }),
    });
    const keyRes = await req(`/api/v1/developer/apps/${appRes.body.id}/keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    });
    const apiKey = keyRes.body.rawApiKey;
    const credId = keyRes.body.credentialId;

    const beforeRevoke = await req('/api/v1/accounts', { headers: { 'X-API-Key': apiKey } });
    assert.equal(beforeRevoke.status, 200);

    await req(`/api/v1/developer/keys/${credId}/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    });
    const afterRevoke = await req('/api/v1/accounts', { headers: { 'X-API-Key': apiKey } });
    assert.equal(afterRevoke.status, 401);

    // 3. Fraud BLOCK rule enforcement (4600 > 4500 threshold)
    const blockedPay = await req('/api/v1/payments/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Idempotency-Key': 'idemp-fraud-block-1' },
      body: JSON.stringify({
        customerId: customer.id,
        sourceAccountId: account.id,
        rail: 'BANK_TO_BANK',
        amount: '4600.00',
        currency: 'USD',
        destinationAccount: '99887766',
        destinationName: 'High Risk Acct',
        destinationProvider: 'ZIMSWITCH_BANK',
      }),
    });
    assert.equal(blockedPay.status, 201);
    assert.equal(blockedPay.body.paymentIntent.status, 'REJECTED');
    assert.equal(blockedPay.body.paymentIntent.riskOutcome, 'BLOCK');

    // 4. Idempotency replay on validate + Reversal workflow
    const val1 = await req('/api/v1/payments/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Idempotency-Key': 'idemp-valid-100' },
      body: JSON.stringify({
        customerId: customer.id,
        sourceAccountId: account.id,
        rail: 'BANK_TO_BANK',
        amount: '200.00',
        currency: 'USD',
        destinationAccount: '0772999888',
        destinationName: 'Tendai Moyo',
        destinationProvider: 'ECOCASH',
      }),
    });
    assert.equal(val1.status, 201);
    assert.equal(val1.body.idempotentReplay, false);

    const valReplay = await req('/api/v1/payments/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Idempotency-Key': 'idemp-valid-100' },
      body: JSON.stringify({
        customerId: customer.id,
        sourceAccountId: account.id,
        rail: 'BANK_TO_BANK',
        amount: '200.00',
        currency: 'USD',
        destinationAccount: '0772999888',
        destinationName: 'Tendai Moyo',
        destinationProvider: 'ECOCASH',
      }),
    });
    assert.equal(valReplay.body.idempotentReplay, true);
    assert.equal(valReplay.body.paymentIntent.id, val1.body.paymentIntent.id);

    const intentId = val1.body.paymentIntent.id;
    await req('/api/v1/payments/authorize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ paymentIntentId: intentId, customerId: customer.id, pin: '4321', explicitConfirmation: true }),
    });
    await req('/api/v1/payments/execute', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ paymentIntentId: intentId }),
    });

    const revRes = await req(`/api/v1/payments/${intentId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ reason: 'Customer disputed transfer' }),
    });
    assert.equal(revRes.status, 201);
    assert.equal(revRes.body.status, 'REVERSED');

    const balAfterRev = await req(`/api/v1/accounts/${account.id}/balance`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(balAfterRev.body.availableBalance, '10000.0000');
  } finally {
    await app.close();
  }
});
