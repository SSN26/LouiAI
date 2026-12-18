# LouiAI — NVIDIA AI, Riva Voice & Banking Integration Requirements

## 1. NVIDIA AI Infrastructure Requirements

LouiAI uses **NVIDIA NIM**, **NVIDIA NeMo**, **NVIDIA NeMo Guardrails**, and **NVIDIA Riva** as the primary AI & Voice infrastructure.

### Production GPU & Model Requirements
- **Conversational LLM (NVIDIA NIM):** `meta/llama-3.1-70b-instruct` or `nvidia/nemotron-4-340b-instruct` (or `meta/llama-3.1-8b-instruct` for low-latency edge deployments). Recommended hardware: `1x–4x NVIDIA L40S (48GB)` or `NVIDIA H100 (80GB)` with NVIDIA Driver >= 550 and NVIDIA Container Toolkit.
- **NeMo Guardrails:** Self-hosted NeMo Guardrails server enforcing topical banking boundaries, anti-hallucination output verification, and PII protection.
- **NVIDIA Riva Speech (STT & TTS):** Conformer-CTC / Parakeet ASR + FastPitch / HiFi-GAN TTS running on `1x NVIDIA T4` or `L4`.

### Development / Offline Sandbox Fallback
When NVIDIA GPUs or `NGC_API_KEY` are absent in local dev or CI:
- `AI_SANDBOX_FALLBACK=true` activates `SandboxNluProvider` (`provider: "nvidia-nemo-sandbox-fallback"`).
- Responses explicitly tag `inferenceMode: "sandbox-fallback"` and never fabricate balances, transactions, or confirmations.

## 2. Multilingual Language Pack Readiness Matrix

| Code | Language | Text NLU | Voice STT/TTS Status | Notes |
| --- | --- | --- | --- | --- |
| `en` | English | Supported | Ready (Riva Conformer + FastPitch) | Primary production voice pack |
| `fr` | French | Supported | Riva Multilingual Pack Ready | Requires Riva `fr-FR` model container |
| `pt` | Portuguese | Supported | Riva Multilingual Pack Ready | Requires Riva `pt-BR`/`pt-PT` model container |
| `sw` | Swahili | Supported (extensible lexicon) | Experimental / Custom Acoustic Fine-Tuning Required | Do not market as GA voice until institution WER test passes |
| `sn` | ChiShona | Supported (banking intent pack) | Experimental / Custom NeMo Acoustic Training Required | NLU text pack active; voice uses configurable Riva custom acoustic endpoint |
| `nd` | isiNdebele | Supported (banking intent pack) | Experimental / Custom NeMo Acoustic Training Required | NLU text pack active; voice uses configurable Riva custom acoustic endpoint |
| `zu` | isiZulu | Supported (banking intent pack) | Experimental / Custom NeMo Acoustic Training Required | Extensible language pack ready for Riva ASR fine-tuning |
| `xh` | isiXhosa | Supported (banking intent pack) | Experimental / Custom NeMo Acoustic Training Required | Extensible language pack ready for Riva ASR fine-tuning |

## 3. Banking Integration Layer

Every institution configures its own `ProviderIntegration` implementing:
- `BankingProviderInterface`
- `AccountProviderInterface`
- `PaymentProviderInterface`
- `BeneficiaryProviderInterface`
- `TransactionProviderInterface`
- `IdentityVerificationProviderInterface`

A stateful **Sandbox Core Banking Provider** is built in for end-to-end sandbox testing without external bank credentials. Production bank connectivity requires institutional REST/ISO20022 endpoints, mTLS certificates, and bilateral sandbox certification.
