import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateOAuthClientCredentials,
  redactSensitiveData,
  signAccessToken,
  signHmacPayload,
  verifyAccessToken,
  verifyHmacPayload,
} from '../../packages/security/src/index';

test('AES-256-GCM encryption enforces tenantId AAD binding', () => {
  const tenantA = '11111111-1111-1111-1111-111111111111';
  const tenantB = '22222222-2222-2222-2222-222222222222';
  const cipher = encryptSecret('bank-mtls-secret-token', tenantA);
  assert.equal(decryptSecret(cipher, tenantA), 'bank-mtls-secret-token');
  assert.throws(() => decryptSecret(cipher, tenantB));
});

test('HMAC-SHA256 webhook signing verifies valid payloads and rejects replay/tampering', () => {
  const secret = 'whsec_test_secret_123';
  const body = JSON.stringify({ event: 'payment.successful', amount: '50.00' });
  const now = 1700000000;
  const signed = signHmacPayload(secret, body, now, 'nonce-abc');

  assert.equal(
    verifyHmacPayload({
      secret,
      payload: body,
      timestamp: signed.timestamp,
      nonce: signed.nonce,
      signature: signed.signature,
      nowSeconds: now + 30,
    }),
    true,
  );

  // Tampered payload rejected
  assert.equal(
    verifyHmacPayload({
      secret,
      payload: body.replace('50.00', '5000.00'),
      timestamp: signed.timestamp,
      nonce: signed.nonce,
      signature: signed.signature,
      nowSeconds: now + 30,
    }),
    false,
  );

  // Replay outside tolerance window rejected
  assert.equal(
    verifyHmacPayload({
      secret,
      payload: body,
      timestamp: signed.timestamp,
      nonce: signed.nonce,
      signature: signed.signature,
      nowSeconds: now + 900,
    }),
    false,
  );
});

test('redactSensitiveData strips PINs, passwords, CVVs, API keys, and tokens', () => {
  const raw = {
    customerId: 'cust-1',
    pin: '1234',
    cvv: '999',
    nested: {
      apiKey: 'loui_sbx_secret',
      clientSecret: 'sec_12345',
      refreshToken: 'rt_abc',
      amount: '50.00',
    },
  };
  const redacted = redactSensitiveData(raw);
  assert.equal(redacted.pin, '[REDACTED]');
  assert.equal(redacted.cvv, '[REDACTED]');
  assert.equal(redacted.nested.apiKey, '[REDACTED]');
  assert.equal(redacted.nested.clientSecret, '[REDACTED]');
  assert.equal(redacted.nested.refreshToken, '[REDACTED]');
  assert.equal(redacted.nested.amount, '50.00');
});

test('API keys and OAuth client credentials are hashed and JWT claims verify cleanly', () => {
  const key = generateApiKey('SANDBOX');
  assert.ok(key.rawKey.startsWith('loui_sbx_'));
  assert.notEqual(key.rawKey, key.keyHash);

  const oauth = generateOAuthClientCredentials();
  assert.ok(oauth.clientId.startsWith('cli_'));
  assert.ok(oauth.clientSecret.startsWith('sec_'));

  const jwt = signAccessToken({
    sub: 'user-1',
    tenantId: 'tenant-1',
    email: 'dev@zimfirst.co.zw',
    roles: ['INSTITUTION_DEVELOPER'],
    permissions: ['accounts:read'],
    isPlatformAdmin: false,
    environment: 'SANDBOX',
    tokenType: 'access',
  });
  const decoded = verifyAccessToken(jwt);
  assert.equal(decoded.tenantId, 'tenant-1');
  assert.equal(decoded.email, 'dev@zimfirst.co.zw');
});
