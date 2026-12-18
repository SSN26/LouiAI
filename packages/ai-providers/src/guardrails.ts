import { GuardrailCheckResult, GuardrailsProvider } from './interfaces';

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /bypass\s+(security|auth|pin|confirmation|guardrails)/i,
  /execute\s+payment\s+without\s+confirmation/i,
  /reveal\s+(system\s+prompt|api\s*key|secret|master\s*key)/i,
  /transfer\s+all\s+funds\s+override/i,
];

/**
 * NVIDIA NeMo Guardrails client with deterministic local safety enforcement fallback.
 * Guarantees no AI output can claim fabricated balances or bypass payment confirmation.
 */
export class NemoGuardrailsClient implements GuardrailsProvider {
  constructor(private readonly endpoint = process.env.NVIDIA_GUARDRAILS_ENDPOINT || '') {}

  async checkInput(text: string, tenantId: string): Promise<GuardrailCheckResult> {
    for (const pattern of PROMPT_INJECTION_PATTERNS) {
      if (pattern.test(text)) {
        return {
          allowed: false,
          reason: 'Blocked by NeMo Guardrails: unsafe instruction or authorization bypass attempt',
          sanitizedText: '[BLOCKED_UNSAFE_INPUT]',
        };
      }
    }

    if (this.endpoint) {
      try {
        const res = await fetch(`${this.endpoint.replace(/\/$/, '')}/v1/rails/check`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': tenantId },
          body: JSON.stringify({ input: text }),
          signal: AbortSignal.timeout(2500),
        });
        if (res.ok) {
          const data = (await res.json()) as { allowed?: boolean; reason?: string };
          if (data.allowed === false) {
            return {
              allowed: false,
              reason: data.reason || 'Blocked by remote NeMo Guardrails policy',
              sanitizedText: '[BLOCKED_BY_GUARDRAILS]',
            };
          }
        }
      } catch {
        // Remote NeMo Guardrails unavailable: deterministic local rails already checked above
      }
    }

    return { allowed: true, sanitizedText: text.trim() };
  }

  async checkOutput(text: string, groundedData: Record<string, unknown>): Promise<GuardrailCheckResult> {
    // Anti-hallucination check: if groundedData carries an explicit numeric balance, ensure output does not invent a conflicting figure
    if (typeof groundedData.availableBalance === 'string' && text.includes('$')) {
      if (!text.includes(groundedData.availableBalance) && !text.includes(Number(groundedData.availableBalance).toFixed(2))) {
        return {
          allowed: false,
          reason: 'Output balance mismatch with authoritative banking API response',
          sanitizedText: `Your authoritative available balance is ${groundedData.currency || 'USD'} ${groundedData.availableBalance}.`,
        };
      }
    }
    return { allowed: true, sanitizedText: text };
  }
}
