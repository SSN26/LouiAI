import { AiIntent, SupportedLanguage } from '@louiai/shared-types';

export interface AiAnalysisRequest {
  tenantId: string;
  customerId: string;
  sessionId: string;
  message: string;
  preferredLanguage?: SupportedLanguage | string;
  conversationHistory: Array<{ role: 'USER' | 'ASSISTANT' | 'TOOL'; content: string }>;
  supportedLanguages: string[];
  confidenceThreshold: number;
}

export interface ExtractedEntities {
  amount?: string;
  currency?: string;
  recipientName?: string;
  recipientIdentifier?: string;
  billerType?: 'UTILITY' | 'SCHOOL' | 'MUNICIPAL' | 'MERCHANT';
  accountType?: string;
  limitCount?: number;
  period?: string;
  isConfirmation?: boolean;
  isRejection?: boolean;
}

export interface AiAnalysisResult {
  provider: string;
  model: string;
  inferenceMode: 'nvidia-nim-live' | 'nvidia-nemo-sandbox-fallback';
  detectedLanguage: string;
  intent: AiIntent;
  confidence: number;
  entities: ExtractedEntities;
  requiresClarification: boolean;
  clarificationPrompt?: string;
  requiresHumanEscalation: boolean;
  guardrailPassed: boolean;
  guardrailNotes?: string;
  suggestedToolCall?: string;
  inferenceMs: number;
}

export interface AiGroundedResponseRequest {
  language: string;
  intent: AiIntent;
  toolResult: Record<string, unknown>;
  customerName?: string;
}

export interface GuardrailCheckResult {
  allowed: boolean;
  reason?: string;
  sanitizedText: string;
}

export interface AiIntelligenceProvider {
  readonly providerName: string;
  analyzeInstruction(req: AiAnalysisRequest): Promise<AiAnalysisResult>;
  formatGroundedResponse(req: AiGroundedResponseRequest): Promise<string>;
  healthCheck(): Promise<{ provider: string; healthy: boolean; mode: string; details: string }>;
}

export interface GuardrailsProvider {
  checkInput(text: string, tenantId: string): Promise<GuardrailCheckResult>;
  checkOutput(text: string, groundedData: Record<string, unknown>): Promise<GuardrailCheckResult>;
}
