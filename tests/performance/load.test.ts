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

test('Performance & Concurrency: 25 parallel balance queries & 15 parallel payment execution race lock', async () => {
  process.env.NODE_ENV = 'test';
  const harness = new InMemoryPrismaHarness();

  const perms = ['accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute'];
  const role = await harness.role.create({ data: { code: 'INSTITUTION_ADMIN', name: 'Admin' } });
  for (const code of perms) {
    const p = await harness.permission.create({ data: { code, resource: 'res', action: 'act' } });
    await harness.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
  }

  const tenant = await harness.tenant.create({
    data: { slug: 'load-bank', name: 'LoadBank', status: 'ACTIVE', environment: 'SANDBOX' },
  });
  const user = await harness.user.create({
    data: {
      tenantId: tenant.id,
      email: 'load@loadbank.io',
      passwordHash: await hashPassword('LoadBank2026!'),
      fullName: 'Load User',
    },
  });
  await harness.userRole.create({ data: { userId: user.id, roleId: role.id } });

  const customer = await harness.customer.create({
    data: {
      tenantId: tenant.id,
      externalCustomerId: 'C-LOAD-1',
      fullName: 'Load Customer',
      pinHash: await hashPassword('1234'),
    },
  });
  const account = await harness.customerAccount.create({
    data: {
      tenantId: tenant.id,
      customerId: customer.id,
      externalAccountId: 'ACC-LOAD-1',
      accountNumberMasked: '****8001',
      accountName: 'Load Checking',
      accountType: 'CHECKING',
      currency: 'USD',
      availableBalance: '5000.0000',
      ledgerBalance: '5000.0000',
    },
  });

  const app = await createLouiAIApp();
  bindInMemoryHarness(app.get(PrismaService), harness);
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'load@loadbank.io', password: 'LoadBank2026!', tenantSlug: 'load-bank' }),
    });
    const { accessToken } = (await loginRes.json()) as { accessToken: string };
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` };

    // 1. 25 parallel balance queries
    const latencies: number[] = [];
    const results = await Promise.all(
      Array.from({ length: 25 }, async () => {
        const start = Date.now();
        const r = await fetch(`${baseUrl}/api/v1/accounts/${account.id}/balance`, { headers });
        latencies.push(Date.now() - start);
        return r.status;
      }),
    );
    assert.ok(results.every((s) => s === 200));
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)];
    assert.ok(p95 < 1000, `Expected p95 < 1000ms, got ${p95}ms`);

    // 2. Concurrent execution race test: 15 simultaneous execute calls on the same authorized PaymentIntent
    const val = await fetch(`${baseUrl}/api/v1/payments/validate`, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': 'race-test-idemp-1' },
      body: JSON.stringify({
        customerId: customer.id,
        sourceAccountId: account.id,
        rail: 'BANK_TO_BANK',
        amount: '100.00',
        currency: 'USD',
        destinationAccount: '0772999888',
        destinationName: 'Tendai Moyo',
        destinationProvider: 'ECOCASH',
      }),
    });
    const valData = (await val.json()) as { paymentIntent: { id: string; status: string } };
    assert.equal(val.status, 201);
    assert.equal(valData.paymentIntent.status, 'VALIDATED');
    const intentId = valData.paymentIntent.id;

    const authRes = await fetch(`${baseUrl}/api/v1/payments/authorize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ paymentIntentId: intentId, customerId: customer.id, pin: '1234', explicitConfirmation: true }),
    });
    assert.equal(authRes.status, 201);

    const raceResponses = await Promise.all(
      Array.from({ length: 15 }, () =>
        fetch(`${baseUrl}/api/v1/payments/execute`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ paymentIntentId: intentId }),
        }),
      ),
    );

    const successes = raceResponses.filter((r) => r.status === 201);
    assert.ok(successes.length >= 1);
    const firstExec = (await successes[0].json()) as { paymentIntent: { status: string } };
    assert.equal(firstExec.paymentIntent.status, 'SUCCESSFUL');

    // Balance must be debited ONCE (5000 - 100 = 4900)
    const balAfter = await fetch(`${baseUrl}/api/v1/accounts/${account.id}/balance`, { headers });
    const balData = (await balAfter.json()) as { availableBalance: string };
    assert.equal(balData.availableBalance, '4900.0000');
  } finally {
    await app.close();
  }
});
