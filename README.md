# LouiAI — Intelligent Banking-as-a-Service (iBaaS) API Platform

**LouiAI** is a multi-tenant Intelligent Banking-as-a-Service (iBaaS) API infrastructure platform enabling Banks, Microfinance Institutions (MFIs), SACCOs, Digital Wallets, and Mobile Money Operators to embed conversational AI banking, multilingual voice orchestration, intelligent payment state machines, fraud detection, and financial insights into their existing channels.

## Architecture Highlights
- **Backend Core API (`apps/core-api`):** NestJS + TypeScript, OpenAPI/Swagger (`/api/docs`), WebSockets (`/ws/voice`), Prometheus (`/metrics`), OpenTelemetry correlation tracing, and redacted structured logging.
- **API Gateway (`infrastructure/kong/kong.yml`):** Kong 3.8 declarative configuration with rate limiting (Redis-backed), CORS, correlation IDs, request-size limits, and Prometheus metrics.
- **Database (`packages/database`):** PostgreSQL 16 + Prisma ORM (35 normalized models), `DECIMAL(19,4)` fixed-point financial precision, strict tenant isolation, initial migration SQL, and realistic sandbox seed data.
- **AI Intelligence (`packages/ai-providers`):** NVIDIA NIM, NVIDIA NeMo, and NVIDIA NeMo Guardrails primary architecture with deterministic multilingual NLU sandbox fallback (`en`, `sn`, `nd`, `sw`, `zu`, `xh`, `fr`, `pt`) — zero OpenAI mandatory dependency, and AI never executes payments directly.
- **Multilingual Voice (`packages/voice-providers`):** NVIDIA Riva STT/TTS + RMS VAD + WebSocket real-time streaming + strictly optional Vapi adapter.
- **Banking Integration Layer (`packages/banking-adapters`):** `BankingProviderInterface` + sub-interfaces, Circuit Breaker, exponential backoff retries, timeouts, REST mTLS adapter, and stateful Sandbox Core Banking Provider.
- **Enterprise Web Portals (`apps/web-portal`):** Next.js 16 + React 19 + Tailwind CSS v4 with Public Corporate Site (`/`), Developer Portal & Sandbox Console (`/developer`), Institution Dashboard (`/institution`), Platform Admin Dashboard (`/admin`), Billing & Usage (`/billing`), Security & Audit (`/security`), and OpenAPI Explorer (`/docs`).
- **SDKs (`packages/sdk`):** TypeScript/JavaScript, Python, and Java SDK packages.

## Quick Start

### Docker Full Stack (PostgreSQL, Redis, Kong, Core API, Web Portal, Prometheus, Grafana, OTel)
```bash
docker compose up --build
```
- Kong Gateway Proxy: `http://localhost:8000`
- Core API Swagger Docs: `http://localhost:4000/api/docs`
- Web Portals: `http://localhost:3005`
- Grafana Dashboards: `http://localhost:3001` (`admin` / `louiai_grafana_dev`)
- Prometheus: `http://localhost:9090`

### Local Development
```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
npm run build:packages
npm run dev:api
npm run dev:web
```

### Automated Tests
```bash
npm run test:unit
npm run test:security
npm run test:integration
npm run test:e2e
```
