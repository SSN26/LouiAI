import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const SENSITIVE_KEYS = new Set([
  'pin',
  'pinhash',
  'password',
  'passwordhash',
  'cvv',
  'cvc',
  'cardnumber',
  'pan',
  'secret',
  'clientsecret',
  'apikey',
  'authorization',
  'refreshtoken',
  'accesstoken',
  'token',
  'otp',
  'privatekey',
  'mfasecret',
]);

/**
 * Recursively redacts sensitive secrets, PINs, card data, and credentials before logging or auditing.
 */
export function redactSensitiveData<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const normalized = k.toLowerCase().replace(/[_-]/g, '');
      if (SENSITIVE_KEYS.has(normalized)) {
        out[k] = '[REDACTED]';
      } else if (typeof v === 'object' && v !== null) {
        out[k] = redactSensitiveData(v);
      } else {
        out[k] = v;
      }
    }
    return out as T;
  }
  return input;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateApiKey(environment: 'SANDBOX' | 'PRODUCTION'): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const envPrefix = environment === 'PRODUCTION' ? 'loui_live_' : 'loui_sbx_';
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `${envPrefix}${randomPart}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = sha256Hex(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function generateOAuthClientCredentials(): {
  clientId: string;
  clientSecret: string;
  clientSecretHash: string;
} {
  const clientId = `cli_${crypto.randomBytes(12).toString('hex')}`;
  const clientSecret = `sec_${crypto.randomBytes(28).toString('base64url')}`;
  return {
    clientId,
    clientSecret,
    clientSecretHash: sha256Hex(clientSecret),
  };
}

function resolveAesKey(masterKeyHex?: string): Buffer {
  const hex =
    masterKeyHex ||
    process.env.ENCRYPTION_MASTER_KEY ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const normalized = hex.length === 64 ? hex : sha256Hex(hex);
  return Buffer.from(normalized, 'hex');
}

/**
 * AES-256-GCM encryption bound to tenantId as Additional Authenticated Data (AAD).
 */
export function encryptSecret(plaintext: string, tenantId: string, masterKeyHex?: string): string {
  const key = resolveAesKey(masterKeyHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(tenantId, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string, tenantId: string, masterKeyHex?: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Unsupported encrypted payload format');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = resolveAesKey(masterKeyHex);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAAD(Buffer.from(tenantId, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * HMAC-SHA256 signing for webhooks and institutional signed requests with replay protection.
 */
export function signHmacPayload(
  secret: string,
  payload: string,
  timestampSec = Math.floor(Date.now() / 1000),
  nonce = crypto.randomBytes(12).toString('hex'),
): { timestamp: number; nonce: string; signature: string } {
  const message = `${timestampSec}.${nonce}.${payload}`;
  const sig = crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
  return { timestamp: timestampSec, nonce, signature: `v1=${sig}` };
}

export function verifyHmacPayload(params: {
  secret: string;
  payload: string;
  timestamp: number;
  nonce: string;
  signature: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  const tolerance = params.toleranceSeconds ?? 300;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - params.timestamp) > tolerance) {
    return false;
  }
  const expected = signHmacPayload(params.secret, params.payload, params.timestamp, params.nonce);
  const a = Buffer.from(expected.signature, 'utf8');
  const b = Buffer.from(params.signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface JwtClaims {
  sub: string;
  tenantId: string | null;
  email: string;
  roles: string[];
  permissions: string[];
  isPlatformAdmin: boolean;
  environment: 'SANDBOX' | 'PRODUCTION';
  jti: string;
  tokenType: 'access' | 'oauth_client';
}

export function signAccessToken(
  claims: Omit<JwtClaims, 'jti'>,
  secret = process.env.JWT_ACCESS_SECRET || 'replace-with-dev-only-access-secret-min-32-chars-louiai',
  ttlSeconds = Number(process.env.JWT_ACCESS_TTL_SECONDS || 900),
): string {
  const jti = crypto.randomUUID();
  return jwt.sign({ ...claims, jti }, secret, {
    expiresIn: ttlSeconds,
    issuer: 'https://auth.louiai.io',
    audience: 'louiai-api',
  });
}

export function verifyAccessToken(
  token: string,
  secret = process.env.JWT_ACCESS_SECRET || 'replace-with-dev-only-access-secret-min-32-chars-louiai',
): JwtClaims {
  return jwt.verify(token, secret, {
    issuer: 'https://auth.louiai.io',
    audience: 'louiai-api',
  }) as JwtClaims;
}

export function generateRefreshToken(): { raw: string; hash: string; family: string } {
  const raw = `rt_${crypto.randomBytes(36).toString('base64url')}`;
  return {
    raw,
    hash: sha256Hex(raw),
    family: crypto.randomUUID(),
  };
}
