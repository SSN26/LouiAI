'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Cpu,
  Globe2,
  KeyRound,
  Layers,
  Lock,
  Mic,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { apiFetch } from '@/lib/api';

interface Plan {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  includedApiCalls: number;
  includedAiTokens: number;
  includedVoiceMins: number;
  features: string[];
}

export default function HomePage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansError, setPlansError] = useState('');

  useEffect(() => {
    apiFetch<Plan[]>('/api/v1/billing/plans')
      .then(setPlans)
      .catch((err) => setPlansError(err instanceof Error ? err.message : 'Unable to load plans'));
  }, []);

  return (
    <PortalShell>
      {/* Hero */}
      <section className="py-10 lg:py-16 grid lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-xs font-semibold">
            <Cpu className="w-3.5 h-3.5" />
            Powered by NVIDIA NIM, NeMo Guardrails & NVIDIA Riva
          </div>

          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight leading-tight">
            Intelligent Banking-as-a-Service Infrastructure for{' '}
            <span className="text-emerald-400">Financial Institutions</span>.
          </h1>

          <p className="text-base sm:text-lg text-[var(--muted)] max-w-2xl">
            LouiAI equips commercial banks, microfinance institutions, SACCOs, digital wallets, and mobile money
            operators with conversational AI banking, multilingual voice orchestration, deterministic payment state
            machines, and real-time fraud intelligence—without replacing core banking systems.
          </p>

          <div className="flex flex-wrap gap-3">
            <Link
              href="/test-lab"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400"
            >
              Open Interactive Test Lab
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/developer"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[var(--border)] bg-[var(--card)] font-semibold text-sm hover:bg-slate-500/10"
            >
              Developer Portal
            </Link>
            <Link
              href="/institution"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[var(--border)] bg-[var(--card)] font-semibold text-sm hover:bg-slate-500/10"
            >
              Institution Dashboard
            </Link>
            <Link
              href="/docs"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[var(--border)] text-sm font-medium hover:bg-slate-500/10"
            >
              Explore OpenAPI Spec
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between text-xs text-[var(--muted)]">
            <span>LOUIAI ARCHITECTURE GUARANTEES</span>
            <span className="text-emerald-400 font-semibold">INSTITUTIONAL GRADE</span>
          </div>
          <div className="space-y-3 text-sm">
            <div className="p-3 rounded-xl border border-[var(--border)] bg-slate-500/5">
              <div className="font-semibold">Zero AI Direct Payment Execution</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">
                AI creates structured PaymentIntents; execution requires deterministic policy validation, risk scoring,
                PIN auth, and explicit customer confirmation.
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)] bg-slate-500/5">
              <div className="font-semibold">Strict Multi-Tenant Isolation</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">
                Kong Gateway consumer policies, tenant-bound JWT/API keys, AES-256-GCM credentials, and PostgreSQL
                tenant-scoped queries.
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)] bg-slate-500/5">
              <div className="font-semibold">Decimal-Only Financial Ledger Math</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">
                PostgreSQL NUMERIC(19,4) + fixed-point BigInt Decimal arithmetic across balances, fees, limits, and
                invoices.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section className="py-10 border-t border-[var(--border)]">
        <h2 className="text-2xl font-bold tracking-tight mb-6">Core Infrastructure Pillars</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[
            {
              icon: Wallet,
              title: 'Account & Payment Orchestration',
              desc: 'Versioned REST APIs for balances, statements, multi-rail transfers, idempotency, state machines, and reversals.',
            },
            {
              icon: Cpu,
              title: 'NVIDIA NeMo & NIM Banking Agent',
              desc: 'Intent classification, entity extraction, confidence thresholds, and NeMo Guardrails grounded strictly in live banking APIs.',
            },
            {
              icon: Mic,
              title: 'NVIDIA Riva Multilingual Voice',
              desc: 'Real-time WebSocket streaming, VAD, English/French/Portuguese ready packs, plus extensible Shona, Ndebele, Swahili, Zulu & Xhosa packs.',
            },
            {
              icon: Layers,
              title: 'Extensible Banking Integration Layer',
              desc: 'Standardised provider interfaces with circuit breakers, retries, mTLS, and stateful Sandbox Core Bank.',
            },
            {
              icon: ShieldAlert,
              title: 'Fraud & Financial Insights Engine',
              desc: 'Hybrid rules + statistical anomaly scoring (ALERT vs BLOCK) plus deterministic cashflow & spending categorization.',
            },
            {
              icon: Lock,
              title: 'Kong Gateway & RBZ/PCI Readiness',
              desc: 'OAuth 2.0, OIDC, refresh-token rotation, HMAC-SHA256 webhooks, Prometheus metrics, and OpenTelemetry tracing.',
            },
          ].map((c) => {
            const Icon = c.icon;
            return (
              <div key={c.title} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 space-y-2">
                <Icon className="w-5 h-5 text-emerald-400" />
                <h3 className="font-semibold text-base">{c.title}</h3>
                <p className="text-xs text-[var(--muted)] leading-relaxed">{c.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Commercial Plans fetched live from backend */}
      <section className="py-10 border-t border-[var(--border)]">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Commercial SaaS Plans</h2>
            <p className="text-xs text-[var(--muted)] mt-1">
              Live subscription tiers configurable by Platform Administration without code changes.
            </p>
          </div>
          <Link href="/billing" className="text-xs text-emerald-400 font-semibold hover:underline">
            View Usage & Metering →
          </Link>
        </div>

        {plansError ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300">
            Live plans unavailable while Core API is offline ({plansError}). Start Core API on port 4000 to load active
            subscription tiers.
          </div>
        ) : (
          <div className="grid md:grid-cols-3 gap-6">
            {plans.map((p) => (
              <div key={p.id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-semibold text-emerald-400">{p.code}</div>
                  <h3 className="text-xl font-bold mt-1">{p.name}</h3>
                  <p className="text-xs text-[var(--muted)] mt-1">{p.description}</p>
                  <div className="mt-4 text-3xl font-extrabold">
                    {p.currency} {Number(p.monthlyPrice).toLocaleString()}
                    <span className="text-xs font-normal text-[var(--muted)]"> / month</span>
                  </div>
                  <ul className="mt-4 space-y-1.5 text-xs text-[var(--muted)]">
                    <li>• {p.includedApiCalls.toLocaleString()} API calls / mo</li>
                    <li>• {p.includedAiTokens.toLocaleString()} AI tokens / mo</li>
                    <li>• {p.includedVoiceMins.toLocaleString()} Voice mins / mo</li>
                    {(p.features || []).map((f) => (
                      <li key={f}>• {f}</li>
                    ))}
                  </ul>
                </div>
                <Link
                  href="/developer"
                  className="mt-6 inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-emerald-500/15 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/25"
                >
                  <KeyRound className="w-3.5 h-3.5" /> Start Sandbox Pilot
                </Link>
              </div>
            ))}
          </div>
        )}
      </section>
    </PortalShell>
  );
}
