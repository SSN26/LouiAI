# LouiAI — Intelligent Banking-as-a-Service (iBaaS) Technical Architecture

## 1. Platform Vision & Boundaries

**LouiAI** is a multi-tenant financial technology infrastructure platform enabling Banks, Microfinance Institutions (MFIs), SACCOs, Digital Wallets, and Mobile Money Operators to embed conversational AI banking, multilingual voice banking, intelligent payment orchestration, fraud intelligence, and financial insights into their existing systems without replacing their core banking platforms.

### Core Architectural Principles

1. **Zero AI Direct Execution:** AI models (NVIDIA NeMo / NIM) NEVER directly debit accounts or execute funds transfers. AI strictly classifies intents, extracts entities, asks clarifying questions when confidence is low, and constructs a structured `PaymentIntent` that must pass deterministic policy validation, risk scoring, customer authentication, and explicit confirmation in the `PaymentService`.
2. **Strict Multi-Tenant Isolation:** Every institutional resource carries `tenantId` + environment (`SANDBOX` | `PRODUCTION`). Isolation is enforced at the Kong gateway (consumer/tenant policy), NestJS `TenantContextGuard`, and database query layer (`tenantId` composite constraints).
3. **Decimal-Only Financial Arithmetic:** No IEEE-754 `number` / `float` arithmetic is permitted on monetary balances, fees, limits, or invoices. PostgreSQL `DECIMAL(19,4)` and string-safe fixed-point decimal utilities are enforced across all services.
4. **Provider Abstraction & Zero Mandatory OpenAI:** AI inference runs primarily on NVIDIA NIM, NVIDIA NeMo, and NVIDIA NeMo Guardrails; speech runs on NVIDIA Riva (with Vapi strictly optional). Every provider sits behind typed interfaces (`AiIntelligenceProvider`, `VoiceSttProvider`, `VoiceTtsProvider`, `BankingProviderInterface`) with explicit sandbox fallbacks that disclose their simulation mode.
5. **Single API Gateway:** **Kong API Gateway** is the sole ingress gateway providing API key authentication, JWT validation, OAuth2 enforcement, tenant rate limiting, API versioning (`/api/v1/*`), request correlation, usage metering, and Prometheus metrics.

---

## 2. System Topology

```mermaid
flowchart LR
  Clients["Bank Apps / Fintechs / Web Portals / Voice Channels"] --> Kong["Kong API Gateway (:8000)"]
  Kong --> CoreAPI["LouiAI Core API (NestJS :4000)"]
  CoreAPI --> PG["PostgreSQL 16 (Tenant-Isolated)"]
  CoreAPI --> Redis["Redis 7 (Locks, Idempotency, Rate Limits)"]
  CoreAPI --> NIM["NVIDIA NIM / NeMo / Guardrails"]
  CoreAPI --> Riva["NVIDIA Riva STT/TTS (gRPC/HTTP)"]
  CoreAPI -. optional .-> Vapi["Vapi Voice Orchestration"]
  CoreAPI --> Adapters["Banking Integration Adapters (Circuit Breaker + mTLS)"]
  Adapters --> CoreBank["Institution Core Banking / Mobile Money / Sandbox Bank"]
  CoreAPI --> OTel["OpenTelemetry + Prometheus + Grafana"]
```

---

## 3. Modular Service Architecture (`apps/core-api`)

While structured with clean domain boundaries so individual modules can be extracted to standalone NestJS microservices on Kubernetes, the core runtime uses modular NestJS domain modules sharing strongly typed contracts in `packages/`:

- **Identity & Auth Module:** OAuth 2.0 (`client_credentials`, `authorization_code`), OIDC discovery, JWT RS256/HS256 short-lived tokens, refresh-token rotation with reuse detection, RBAC, mTLS header verification.
- **Tenant & Institution Module:** Multi-tenant onboarding, approval/suspension workflows, sandbox vs production environment isolation, per-institution currencies, limits, AI/voice/language configs.
- **Account Intelligence Module:** Account listing, available vs ledger balance, transaction history, multi-currency statements, ownership verification—all sourced strictly via `BankingProviderInterface`.
- **Payments Orchestration Module:** 9-state deterministic state machine (`PENDING`, `VALIDATED`, `AUTHORIZED`, `PROCESSING`, `SUCCESSFUL`, `FAILED`, `REJECTED`, `REVERSED`, `EXPIRED`), idempotency keys, beneficiary verification, limit checks, risk scoring, explicit customer confirmation, reconciliation, reversals.
- **Beneficiary Module:** Beneficiary registration, institutional account/wallet lookup verification, risk flagging.
- **Banking Integration Engine:** `BankingProviderInterface` + sub-interfaces, REST adapters, circuit breaker (`CLOSED`/`OPEN`/`HALF_OPEN`), exponential backoff retries, timeout protection, health monitoring, and stateful Sandbox Core Bank.
- **AI Intelligence Engine:** NVIDIA NIM + NeMo + NeMo Guardrails integration, intent classification, entity extraction, multilingual NLU, confidence scoring, human escalation, strict anti-hallucination verification against tool responses.
- **Multilingual Voice Engine:** NVIDIA Riva STT/TTS + VAD + language detection + WebSocket real-time streaming + optional Vapi bridge + 8 language packs (`en`, `sn`, `nd`, `sw`, `zu`, `xh`, `fr`, `pt`) with explicit readiness status.
- **Fraud & Financial Intelligence Module:** Hybrid rules + statistical/ML anomaly scoring (velocity, unusual amounts, duplicate transfers, new beneficiary risk, device/session anomalies) producing explainable `RiskAssessment` records and `ALERT` / `BLOCK` / `CONFIRMED_FRAUD` distinctions.
- **Financial Insights Engine:** Deterministic category totals, monthly cashflow, income vs expense, budget tracking, and grounded AI narrative summaries.
- **Developer Portal & Sandbox Console APIs:** Developer registration, API application creation, API key hashing/rotation, OAuth client provisioning, request/error logs.
- **Webhook & Notification Module:** Signed HMAC-SHA256 webhooks with timestamp replay protection, exponential retry queue, and delivery audit logs.
- **Billing & Commercial Subscription Module:** Starter / Growth / Enterprise / Custom plans, monthly/annual billing, metered API + AI + Voice usage records, invoice generation (`DECIMAL(19,4)`), suspension rules.
- **Observability & Governance Module:** Prometheus `/metrics`, OpenTelemetry trace correlation IDs, redacted structured logging, immutable `AuditLog` append trail.
