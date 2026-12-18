# LouiAI — Security, Financial Governance & Threat Model

## 1. Authentication, Authorization & Identity

- **OAuth 2.0 & OIDC:** Supports `client_credentials` for server-to-server institutional APIs and user JWT sessions with OIDC claims.
- **Token Lifecycle:** Short-lived access JWTs (`15m` default) + opaque rotating refresh tokens (`7d`). Refresh token reuse automatically revokes the token family and logs a security audit event.
- **API Keys:** Generated with a visible prefix (`loui_sbx_...` / `loui_live_...`), stored exclusively as Argon2id/SHA-256 salted hashes; raw keys are shown once at creation and never stored or logged.
- **Mutual TLS (mTLS):** Institutional production endpoints and banking provider outbound adapters enforce client certificate verification (`X-SSL-Client-Verify`, `X-SSL-Client-Fingerprint` at Kong / Ingress + TLS client certs in adapter HTTP clients).
- **RBAC & Tenant Isolation:** Roles (`PLATFORM_SUPER_ADMIN`, `PLATFORM_SECURITY_ADMIN`, `INSTITUTION_ADMIN`, `INSTITUTION_COMPLIANCE`, `INSTITUTION_DEVELOPER`, `CUSTOMER`) bound to fine-grained permissions and scoped to `tenantId`. Platform-owner endpoints reject institution tokens (`403 Forbidden`).

## 2. Cryptography, Signing & Data Protection

- **At Rest:** Provider credentials, webhook secrets, and sensitive integration tokens are encrypted using AES-256-GCM with authenticated associated data (`tenantId`) before database persistence.
- **In Transit:** TLS 1.3 enforced at Kong Gateway and Kubernetes Ingress.
- **Request & Webhook Signing:** Outbound webhooks and signed transaction requests carry `X-LouiAI-Timestamp`, `X-LouiAI-Nonce`, and `X-LouiAI-Signature` (HMAC-SHA256 over `timestamp.nonce.body`), rejecting stale requests beyond 300s (replay protection).
- **Log Redaction:** Centralized logger automatically masks `pin`, `password`, `cvv`, `cardNumber`, `secret`, `apiKey`, `authorization`, `refreshToken`, and `otp` fields across HTTP logs, error traces, and audit payloads.

## 3. Regulatory & Compliance Controls (Configurable by Jurisdiction)

LouiAI implements a configurable `ComplianceRule` engine supporting:
- **Reserve Bank of Zimbabwe (RBZ) & Local AML/CFT Controls:** Configurable daily/monthly/single-transaction KYC tier limits (`USD`, `ZiG`, `ZAR`, `KES`, `EUR`, `GBP`), PEP/sanctions screening hooks, suspicious transaction reporting (`STR`) escalation flags, and dual-control maker-checker thresholds.
- **Data Protection & Privacy:** Tenant data residency metadata, configurable retention policies (`AuditLog` 7-year immutability, AI conversation anonymization windows), and explicit consent records.
- **PCI DSS Exposure Minimization:** No storage of raw PAN, CVV/CVC, or PINs; card/switch adapters operate purely on tokenized payment references.

## 4. Threat Model Summary

| Threat | Mitigation |
| --- | --- |
| Cross-tenant data leakage | Mandatory `tenantId` scoping in Prisma repository wrapper + Kong consumer binding + automated cross-tenant isolation test suite |
| Prompt injection forcing unauthorized payment | AI has zero payment execution capability; NeMo Guardrails + deterministic `PaymentIntent` state machine require independent customer auth + explicit confirmation |
| Duplicate / replay payment execution | Mandatory `Idempotency-Key` locked in Redis (`SET NX EX`) + unique DB constraint `(tenantId, idempotencyKey)` + HMAC timestamp/nonce validation |
| Compromised banking partner / downtime | Per-institution Circuit Breaker (`OPEN` on consecutive failures), strict timeouts, immutable audit log, zero fabricated fallback balances |
| Insider / log secret exposure | AES-256-GCM secret storage, hashed API keys, automated log sanitizer verified in security unit tests |
