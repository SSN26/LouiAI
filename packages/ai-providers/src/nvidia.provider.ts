import { AiIntent, SupportedLanguage } from '@louiai/shared-types';
import {
  AiAnalysisRequest,
  AiAnalysisResult,
  AiGroundedResponseRequest,
  AiIntelligenceProvider,
  ExtractedEntities,
} from './interfaces';
import { NemoGuardrailsClient } from './guardrails';

const LANGUAGE_MARKERS: Array<{ lang: SupportedLanguage; patterns: RegExp[] }> = [
  {
    lang: SupportedLanguage.SN,
    patterns: [/\bndinoda\b/i, /\bmari\b/i, /\bkuziva\b/i, /\btumira\b/i, /\bmuaccount\b/i, /\byangu\b/i, /\bmagetsi\b/i, /\bbhadhara\b/i],
  },
  {
    lang: SupportedLanguage.ND,
    patterns: [/\bngifuna\b/i, /\bimali\b/i, /\bukwazi\b/i, /\bthumela\b/i, /\bi-akhawunti\b/i, /\byami\b/i, /\bbhadala\b/i],
  },
  {
    lang: SupportedLanguage.SW,
    patterns: [/\bnataka\b/i, /\bkujua\b/i, /\bsalio\b/i, /\bfedha\b/i, /\btuma\b/i, /\blipa\b/i, /\bakaunti\b/i, /\bpesa\b/i],
  },
  {
    lang: SupportedLanguage.ZU,
    patterns: [/\bngicela\b/i, /\bimali\b/i, /\bthumela\b/i, /\bkhokha\b/i, /\bibhalansi\b/i],
  },
  {
    lang: SupportedLanguage.XH,
    patterns: [/\bndicela\b/i, /\bthumela\b/i, /\bhlawula\b/i, /\biakhawunti\b/i],
  },
  {
    lang: SupportedLanguage.FR,
    patterns: [/\bsolde\b/i, /\benvoyer\b/i, /\bpayer\b/i, /\bcompte\b/i, /\btransactions?\b/i, /\bmontant\b/i, /\bbonjour\b/i],
  },
  {
    lang: SupportedLanguage.PT,
    patterns: [/\bsaldo\b/i, /\benviar\b/i, /\bpagar\b/i, /\bconta\b/i, /\bextrato\b/i, /\bdinheiro\b/i, /\bol[aá]\b/i],
  },
];

export function detectLanguage(text: string, fallback = 'en'): string {
  let bestLang = fallback;
  let bestScore = 0;
  for (const entry of LANGUAGE_MARKERS) {
    const matches = entry.patterns.filter((rx) => rx.test(text)).length;
    if (matches > bestScore) {
      bestScore = matches;
      bestLang = entry.lang;
    }
  }
  return bestLang;
}

export function extractBankingEntities(text: string): ExtractedEntities {
  const entities: ExtractedEntities = {};

  // Currency + amount extraction
  const currencyMatch = text.match(/\b(USD|ZiG|ZIG|ZAR|KES|EUR|GBP)\b/i);
  if (currencyMatch) {
    entities.currency = currencyMatch[1].toUpperCase() === 'ZIG' ? 'ZiG' : currencyMatch[1].toUpperCase();
  } else if (/\$|dollars?/i.test(text)) {
    entities.currency = 'USD';
  }

  const amountMatch = text.match(/(?:\$|USD|ZiG|ZAR|KES|EUR|GBP)?\s*(\d+(?:\.\d{1,2})?)\s*(?:dollars?|bucks|usd|zig|zar|kes)?/i);
  if (amountMatch && !/\blast\s+\d+/i.test(text)) {
    entities.amount = Number(amountMatch[1]).toFixed(2);
  }

  const countMatch = text.match(/\blast\s+(\d+|one|two|three|four|five|ten)\b/i);
  if (countMatch) {
    const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10 };
    entities.limitCount = words[countMatch[1].toLowerCase()] ?? Number(countMatch[1]);
  }

  // Recipient extraction: "to <Name>", "kuna <Name>", "kwa <Name>", "à <Name>", "para <Name>"
  const recipientMatch = text.match(/\b(?:to|kuna|kwa|ku|à|para)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/);
  if (recipientMatch) {
    const candidate = recipientMatch[1].trim();
    if (!/^(My|Savings|Checking|Account)$/i.test(candidate)) {
      entities.recipientName = candidate;
    }
  }

  if (/\bsavings\b/i.test(text)) entities.accountType = 'SAVINGS';
  if (/\b(electricity|power|zetdc|zesa|magetsi|umeme|water|utility)\b/i.test(text)) {
    entities.billerType = 'UTILITY';
  } else if (/\b(school|fees|tuition|chikoro)\b/i.test(text)) {
    entities.billerType = 'SCHOOL';
  } else if (/\b(council|municipal|rates|city)\b/i.test(text)) {
    entities.billerType = 'MUNICIPAL';
  }

  if (/^\s*(yes|confirm|approve|proceed|hongu|yebo|ndiyo|oui|sim)\b/i.test(text)) {
    entities.isConfirmation = true;
  }
  if (/^\s*(no|cancel|reject|stop|kwete|cha|hapana|non|não)\b/i.test(text)) {
    entities.isRejection = true;
  }

  return entities;
}

/**
 * Deterministic multilingual banking NLU fallback used when NVIDIA NIM GPU endpoint
 * is not mounted locally. Explicitly reports inferenceMode="nvidia-nemo-sandbox-fallback".
 */
export class SandboxNluProvider implements AiIntelligenceProvider {
  readonly providerName = 'nvidia-nemo-sandbox-fallback';
  private readonly guardrails = new NemoGuardrailsClient();

  async healthCheck() {
    return {
      provider: this.providerName,
      healthy: true,
      mode: 'sandbox-fallback',
      details: 'Deterministic multilingual NLU fallback active (no live NVIDIA GPU required)',
    };
  }

  async analyzeInstruction(req: AiAnalysisRequest): Promise<AiAnalysisResult> {
    const start = Date.now();
    const guard = await this.guardrails.checkInput(req.message, req.tenantId);
    const detectedLanguage = detectLanguage(req.message, req.preferredLanguage || 'en');

    if (!guard.allowed) {
      return {
        provider: this.providerName,
        model: 'nemo-guardrails-local-v1',
        inferenceMode: 'nvidia-nemo-sandbox-fallback',
        detectedLanguage,
        intent: AiIntent.HUMAN_ESCALATION,
        confidence: 1.0,
        entities: {},
        requiresClarification: false,
        requiresHumanEscalation: true,
        guardrailPassed: false,
        guardrailNotes: guard.reason,
        inferenceMs: Date.now() - start,
      };
    }

    const msg = req.message.toLowerCase();
    const entities = extractBankingEntities(req.message);
    let intent = AiIntent.CLARIFICATION_NEEDED;
    let confidence = 0.45;
    let suggestedToolCall: string | undefined;
    let requiresClarification = false;
    let clarificationPrompt: string | undefined;
    let requiresHumanEscalation = false;

    if (/\b(agent|human|support|helpdesk|fraud|stolen|compromised)\b/i.test(msg)) {
      intent = AiIntent.HUMAN_ESCALATION;
      confidence = 0.94;
      requiresHumanEscalation = true;
    } else if (/\b(balance|mari|salio|imali|solde|saldo|how much.*account|kuziva mari)\b/i.test(msg)) {
      intent = AiIntent.CHECK_BALANCE;
      confidence = 0.95;
      suggestedToolCall = 'accounts.getBalance';
    } else if (/\b(statement|extrato|relev[eé])\b/i.test(msg)) {
      intent = AiIntent.GENERATE_STATEMENT;
      confidence = 0.92;
      suggestedToolCall = 'accounts.generateStatement';
    } else if (/\b(transactions?|history|last\s+\d+|last\s+five|recent)\b/i.test(msg)) {
      intent = AiIntent.GET_TRANSACTIONS;
      confidence = 0.93;
      suggestedToolCall = 'accounts.getTransactions';
    } else if (/\b(spend|spent|expenses?|spending|cash\s*flow|budget|insights?)\b/i.test(msg)) {
      intent = AiIntent.SPENDING_INSIGHTS;
      confidence = 0.91;
      suggestedToolCall = 'insights.getSummary';
    } else if (/\b(school\s*fees?|tuition|chikoro)\b/i.test(msg)) {
      intent = AiIntent.PAY_SCHOOL_FEES;
      confidence = 0.89;
      suggestedToolCall = 'payments.createIntent';
    } else if (/\b(pay|bhadhara|bhadala|lipa|khokha|payer|pagar)\b/i.test(msg) && /\b(electricity|bill|water|council|zetdc|utility|rates|magetsi)\b/i.test(msg)) {
      intent = AiIntent.PAY_BILL;
      confidence = 0.90;
      suggestedToolCall = 'payments.createIntent';
      if (!entities.amount) {
        requiresClarification = true;
        clarificationPrompt = 'Which amount would you like to pay for this bill, and which currency?';
      }
    } else if (/\b(send|transfer|tumira|thumela|tuma|envoyer|enviar)\b/i.test(msg)) {
      intent = AiIntent.TRANSFER_MONEY;
      confidence = entities.amount && (entities.recipientName || entities.accountType) ? 0.93 : 0.78;
      suggestedToolCall = 'payments.createIntent';
      if (!entities.amount || (!entities.recipientName && !entities.accountType)) {
        requiresClarification = true;
        clarificationPrompt = !entities.amount
          ? 'How much would you like to transfer, and in which currency?'
          : 'Who should receive this transfer (beneficiary name or savings account)?';
      }
    } else if (/\b(beneficiar|recipients?)\b/i.test(msg)) {
      intent = AiIntent.LIST_BENEFICIARIES;
      confidence = 0.9;
      suggestedToolCall = 'beneficiaries.list';
    } else {
      requiresClarification = true;
      clarificationPrompt =
        'I can help check your account balance, list recent transactions, analyze your spending, generate statements, or prepare a confirmed transfer. What would you like to do?';
    }

    if (confidence < req.confidenceThreshold && !requiresClarification) {
      requiresClarification = true;
      clarificationPrompt =
        'Could you clarify your banking request (for example: check balance, view transactions, or send a specific amount to a recipient)?';
    }

    return {
      provider: this.providerName,
      model: 'louiai-multilingual-nlu-sandbox-v1',
      inferenceMode: 'nvidia-nemo-sandbox-fallback',
      detectedLanguage,
      intent,
      confidence,
      entities,
      requiresClarification,
      clarificationPrompt,
      requiresHumanEscalation,
      guardrailPassed: true,
      suggestedToolCall,
      inferenceMs: Date.now() - start,
    };
  }

  async formatGroundedResponse(req: AiGroundedResponseRequest): Promise<string> {
    const { language, intent, toolResult } = req;
    if (intent === AiIntent.CHECK_BALANCE) {
      const bal = String(toolResult.availableBalance ?? '0.00');
      const cur = String(toolResult.currency ?? 'USD');
      const acc = String(toolResult.accountNumberMasked ?? '');
      if (language === 'sn') {
        return `Mari iripo muaccount yenyu ${acc} i${cur} ${bal} (available balance).`;
      }
      if (language === 'nd') {
        return `Imali ekhona ku-akhawunti yakho ${acc} yi-${cur} ${bal}.`;
      }
      if (language === 'sw') {
        return `Salio lako linalopatikana kwenye akaunti ${acc} ni ${cur} ${bal}.`;
      }
      if (language === 'fr') {
        return `Votre solde disponible sur le compte ${acc} est de ${cur} ${bal}.`;
      }
      if (language === 'pt') {
        return `O seu saldo disponível na conta ${acc} é ${cur} ${bal}.`;
      }
      return `Your available balance on account ${acc} is ${cur} ${bal} (ledger: ${cur} ${toolResult.ledgerBalance ?? bal}).`;
    }

    if (intent === AiIntent.GET_TRANSACTIONS) {
      const txs = (toolResult.transactions as Array<Record<string, unknown>>) || [];
      if (txs.length === 0) return 'No transactions were found for this account in the requested period.';
      const lines = txs
        .slice(0, 5)
        .map((t) => `• ${t.direction} ${t.currency} ${t.amount} — ${t.description}`);
      return `Here are your latest ${lines.length} transactions:\n${lines.join('\n')}`;
    }

    if (intent === AiIntent.SPENDING_INSIGHTS) {
      return `Monthly summary (${toolResult.period}): Total income ${toolResult.currency} ${toolResult.totalIncome}, total spending ${toolResult.currency} ${toolResult.totalExpense}, net cash flow ${toolResult.currency} ${toolResult.netCashFlow}. ${toolResult.narrative || ''}`;
    }

    if (intent === AiIntent.GENERATE_STATEMENT) {
      return `Account statement generated for ${toolResult.fromDate} to ${toolResult.toDate}. Opening balance: ${toolResult.currency} ${toolResult.openingBalance}; Closing balance: ${toolResult.currency} ${toolResult.closingBalance} (${(toolResult.transactions as unknown[])?.length ?? 0} entries).`;
    }

    return String(toolResult.message || 'Banking operation completed using authoritative institution records.');
  }
}

/**
 * Primary NVIDIA NIM + NeMo + NeMo Guardrails Provider.
 * Calls OpenAI-compatible NIM chat/completions endpoint hosted on NVIDIA infrastructure,
 * with automatic fallback to SandboxNluProvider only when AI_SANDBOX_FALLBACK=true and NIM is unreachable.
 */
export class NvidiaNimProvider implements AiIntelligenceProvider {
  readonly providerName = 'nvidia-nim';
  private readonly fallback = new SandboxNluProvider();
  private readonly guardrails: NemoGuardrailsClient;

  constructor(
    private readonly config = {
      nimEndpoint: process.env.NVIDIA_NIM_ENDPOINT || 'http://localhost:8080/v1',
      model: process.env.NVIDIA_NIM_MODEL || 'meta/llama-3.1-70b-instruct',
      apiKey: process.env.NVIDIA_API_KEY || '',
      allowFallback: process.env.AI_SANDBOX_FALLBACK !== 'false',
    },
  ) {
    this.guardrails = new NemoGuardrailsClient(process.env.NVIDIA_GUARDRAILS_ENDPOINT);
  }

  async healthCheck() {
    if (!this.config.nimEndpoint) {
      return {
        provider: this.providerName,
        healthy: false,
        mode: 'unconfigured',
        details: 'NVIDIA_NIM_ENDPOINT not configured',
      };
    }
    try {
      const res = await fetch(`${this.config.nimEndpoint.replace(/\/$/, '')}/models`, {
        headers: this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {},
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        return {
          provider: this.providerName,
          healthy: true,
          mode: 'nvidia-nim-live',
          details: `Connected to NVIDIA NIM (${this.config.model})`,
        };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      return {
        provider: this.providerName,
        healthy: this.config.allowFallback,
        mode: this.config.allowFallback ? 'nvidia-nemo-sandbox-fallback' : 'unreachable',
        details: `NIM endpoint unreachable (${err instanceof Error ? err.message : 'offline'}); ${this.config.allowFallback ? 'sandbox fallback active' : 'fallback disabled'}`,
      };
    }
  }

  async analyzeInstruction(req: AiAnalysisRequest): Promise<AiAnalysisResult> {
    const start = Date.now();
    const guard = await this.guardrails.checkInput(req.message, req.tenantId);
    if (!guard.allowed) {
      return {
        provider: this.providerName,
        model: this.config.model,
        inferenceMode: 'nvidia-nim-live',
        detectedLanguage: detectLanguage(req.message, req.preferredLanguage || 'en'),
        intent: AiIntent.HUMAN_ESCALATION,
        confidence: 1.0,
        entities: {},
        requiresClarification: false,
        requiresHumanEscalation: true,
        guardrailPassed: false,
        guardrailNotes: guard.reason,
        inferenceMs: Date.now() - start,
      };
    }

    try {
      const systemPrompt = [
        'You are LouiAI, an enterprise banking intent extraction engine running on NVIDIA NeMo/NIM.',
        'Classify the user message into JSON ONLY with keys: detectedLanguage, intent, confidence (0..1), entities {amount, currency, recipientName, billerType, accountType, limitCount}, requiresClarification, clarificationPrompt.',
        `Allowed intents: ${Object.values(AiIntent).join(', ')}.`,
        'NEVER fabricate balances or execute payments directly.',
      ].join(' ');

      const res = await fetch(`${this.config.nimEndpoint.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0.1,
          max_tokens: 300,
          messages: [
            { role: 'system', content: systemPrompt },
            ...req.conversationHistory.slice(-6).map((m) => ({ role: m.role.toLowerCase(), content: m.content })),
            { role: 'user', content: req.message },
          ],
        }),
        signal: AbortSignal.timeout(6000),
      });

      if (!res.ok) throw new Error(`NIM HTTP ${res.status}`);
      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = payload.choices?.[0]?.message?.content || '';
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('NIM returned non-JSON intent payload');
      const parsed = JSON.parse(jsonMatch[0]) as Partial<AiAnalysisResult>;

      return {
        provider: this.providerName,
        model: this.config.model,
        inferenceMode: 'nvidia-nim-live',
        detectedLanguage: parsed.detectedLanguage || detectLanguage(req.message, req.preferredLanguage || 'en'),
        intent: (parsed.intent as AiIntent) || AiIntent.CLARIFICATION_NEEDED,
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.85,
        entities: parsed.entities || extractBankingEntities(req.message),
        requiresClarification: Boolean(parsed.requiresClarification),
        clarificationPrompt: parsed.clarificationPrompt,
        requiresHumanEscalation: parsed.intent === AiIntent.HUMAN_ESCALATION,
        guardrailPassed: true,
        inferenceMs: Date.now() - start,
      };
    } catch {
      if (!this.config.allowFallback) {
        throw new Error('NVIDIA NIM inference endpoint unavailable and AI_SANDBOX_FALLBACK is disabled');
      }
      return this.fallback.analyzeInstruction(req);
    }
  }

  async formatGroundedResponse(req: AiGroundedResponseRequest): Promise<string> {
    const text = await this.fallback.formatGroundedResponse(req);
    const outGuard = await this.guardrails.checkOutput(text, req.toolResult);
    return outGuard.sanitizedText;
  }
}
