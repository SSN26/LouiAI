import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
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

test('API Contracts: OpenAPI JSON, Prometheus /metrics, OIDC, Kong Parity, Beneficiaries CRUD & WebSocket Voice Streaming', async () => {
  process.env.NODE_ENV = 'test';
  const harness = new InMemoryPrismaHarness();

  const perms = ['accounts:read', 'beneficiaries:manage', 'voice:stream', 'ai:chat'];
  const role = await harness.role.create({ data: { code: 'INSTITUTION_ADMIN', name: 'Admin' } });
  for (const code of perms) {
    const p = await harness.permission.create({ data: { code, resource: 'res', action: 'act' } });
    await harness.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
  }

  const tenant = await harness.tenant.create({
    data: { slug: 'ws-bank', name: 'WS Bank', status: 'ACTIVE', environment: 'SANDBOX' },
  });
  const user = await harness.user.create({
    data: {
      tenantId: tenant.id,
      email: 'admin@wsbank.io',
      passwordHash: await hashPassword('WsBank2026!'),
      fullName: 'WS Admin',
    },
  });
  await harness.userRole.create({ data: { userId: user.id, roleId: role.id } });

  const customer = await harness.customer.create({
    data: { tenantId: tenant.id, externalCustomerId: 'C-WS-1', fullName: 'Tatenda' },
  });
  const account = await harness.customerAccount.create({
    data: {
      tenantId: tenant.id,
      customerId: customer.id,
      externalAccountId: 'ACC-WS-1',
      accountNumberMasked: '****3001',
      accountName: 'Tatenda USD',
      accountType: 'CHECKING',
      currency: 'USD',
      availableBalance: '750.0000',
      ledgerBalance: '750.0000',
    },
  });

  const app = await createLouiAIApp();
  bindInMemoryHarness(app.get(PrismaService), harness);
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. OpenAPI JSON contract check
    const openapiRes = await fetch(`${baseUrl}/api/openapi.json`);
    assert.equal(openapiRes.status, 200);
    const openapi = (await openapiRes.json()) as { paths: Record<string, unknown> };
    for (const expectedPath of [
      '/api/v1/accounts',
      '/api/v1/accounts/{id}/balance',
      '/api/v1/accounts/{id}/statement',
      '/api/v1/payments/validate',
      '/api/v1/payments/authorize',
      '/api/v1/payments/execute',
      '/api/v1/beneficiaries',
      '/api/v1/ai/chat',
      '/api/v1/voice/interact',
      '/api/v1/insights/summary',
      '/api/v1/billing/plans',
      '/api/v1/admin/tenants',
    ]) {
      assert.ok(openapi.paths[expectedPath], `Missing OpenAPI route: ${expectedPath}`);
    }

    // 2. Kong declarative config parity check
    const kongYaml = fs.readFileSync(
      path.resolve(__dirname, '../../infrastructure/kong/kong.yml'),
      'utf8',
    );
    assert.ok(kongYaml.includes('/api/v1'));
    assert.ok(kongYaml.includes('/ws/voice'));
    assert.ok(kongYaml.includes('rate-limiting'));
    assert.ok(kongYaml.includes('prometheus'));

    // 3. OIDC Discovery & Health
    const oidcRes = await fetch(`${baseUrl}/.well-known/openid-configuration`);
    assert.equal(oidcRes.status, 200);
    const oidc = (await oidcRes.json()) as { grant_types_supported: string[] };
    assert.ok(oidc.grant_types_supported.includes('client_credentials'));

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);

    // 4. Login + Beneficiaries CRUD + Statement + Metrics
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@wsbank.io', password: 'WsBank2026!', tenantSlug: 'ws-bank' }),
    });
    const loginData = (await loginRes.json()) as { accessToken: string };
    const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${loginData.accessToken}` };

    const benCreate = await fetch(`${baseUrl}/api/v1/beneficiaries`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        customerId: customer.id,
        name: 'ZETDC Prepaid',
        accountIdentifier: 'ZETDC-37104829104',
        bankOrProvider: 'ZETDC',
        beneficiaryType: 'UTILITY',
        currency: 'USD',
      }),
    });
    assert.equal(benCreate.status, 201);
    const ben = (await benCreate.json()) as { id: string; isVerified: boolean };
    assert.equal(ben.isVerified, true);

    const benDel = await fetch(`${baseUrl}/api/v1/beneficiaries/${ben.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(benDel.status, 200);

    const stmtRes = await fetch(`${baseUrl}/api/v1/accounts/${account.id}/statement`, { headers: authHeaders });
    assert.equal(stmtRes.status, 200);
    const stmt = (await stmtRes.json()) as { closingBalance: string };
    assert.equal(stmt.closingBalance, '750.0000');

    const metricsRes = await fetch(`${baseUrl}/metrics`);
    assert.equal(metricsRes.status, 200);
    const metricsText = await metricsRes.text();
    assert.ok(metricsText.includes('louiai_http_requests_total'));

    // 5. Real-time WebSocket /ws/voice test
    const wsEvents: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/voice`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('WebSocket voice test timed out'));
      }, 5000);

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        wsEvents.push(msg);
        if (msg.event === 'voice.ready') {
          const samplePcm = Buffer.alloc(64);
          samplePcm.writeInt16LE(1200, 0);
          ws.send(JSON.stringify({ event: 'audio.chunk', data: { audioBase64: samplePcm.toString('base64') } }));
        } else if (msg.event === 'voice.vad') {
          ws.send(JSON.stringify({ event: 'session.interrupt', data: {} }));
        } else if (msg.event === 'voice.interrupted') {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.ok(wsEvents.some((e) => e.event === 'voice.ready'));
    assert.ok(wsEvents.some((e) => e.event === 'voice.vad'));
    assert.ok(wsEvents.some((e) => e.event === 'voice.interrupted' && e.recovered === true));
  } finally {
    await app.close();
  }
});
