'use client';

import React, { useEffect, useState } from 'react';
import { Building2, Cpu, ShieldAlert, Webhook } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { apiFetch } from '@/lib/api';

interface InstitutionDashboardData {
  tenant: {
    id: string;
    name: string;
    slug: string;
    environment: string;
    supportedCurrencies: string[];
    supportedLanguages: string[];
    dailyTransactionLimit: string;
    singleTransactionLimit: string;
    aiConfig: Record<string, unknown>;
    voiceConfig: Record<string, unknown>;
  };
  integrations: Array<{
    id: string;
    providerCode: string;
    providerName: string;
    providerCategory: string;
    baseUrl: string;
    healthStatus: string;
    circuitBreakerState: string;
  }>;
  recentPayments: Array<{
    id: string;
    reference: string;
    rail: string;
    amount: string;
    currency: string;
    destinationName: string;
    status: string;
    riskScore: number;
  }>;
  recentAlerts: Array<{
    id: string;
    severity: string;
    alertType: string;
    outcome: string;
    riskScore: number;
    explanation: string;
  }>;
  usageSummary: Array<{ metricType: string; total: string }>;
}

export default function InstitutionDashboardPage() {
  const [data, setData] = useState<InstitutionDashboardData | null>(null);
  const [error, setError] = useState('');
  const [singleLimit, setSingleLimit] = useState('');
  const [dailyLimit, setDailyLimit] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  async function load() {
    setError('');
    try {
      const res = await apiFetch<InstitutionDashboardData>('/api/v1/institution/dashboard');
      setData(res);
      setSingleLimit(res.tenant.singleTransactionLimit);
      setDailyLimit(res.tenant.dailyTransactionLimit);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in as Institution Admin to view this isolated tenant dashboard.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function updateLimits(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg('');
    try {
      await apiFetch('/api/v1/institution/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          singleTransactionLimit: singleLimit,
          dailyTransactionLimit: dailyLimit,
        }),
      });
      setStatusMsg('Institution transaction limits updated.');
      await load();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function registerWebhook(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg('');
    try {
      const res = await apiFetch<{ signingSecret: string }>('/api/v1/webhooks', {
        method: 'POST',
        body: JSON.stringify({ url: webhookUrl }),
      });
      setWebhookUrl('');
      setStatusMsg(`Webhook created. Signing secret (save once): ${res.signingSecret}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Webhook creation failed');
    }
  }

  async function resolveAlert(id: string, outcome: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE') {
    await apiFetch(`/api/v1/fraud/alerts/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ outcome, resolutionNotes: `Reviewed in Institution Dashboard (${outcome})` }),
    });
    await load();
  }

  return (
    <PortalShell
      title="Financial Institution Dashboard"
      subtitle="Tenant-isolated banking integration config, AI & voice policies, transaction limits, webhooks, and fraud monitoring."
    >
      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300 mb-6">
          {error}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-300 mb-6 break-all">
          {statusMsg}
        </div>
      )}

      {data && (
        <div className="space-y-8">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Institution</div>
              <div className="text-lg font-bold mt-1 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-400" />
                {data.tenant.name}
              </div>
              <div className="text-xs text-emerald-400 mt-1">{data.tenant.environment}</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Supported Currencies</div>
              <div className="text-lg font-bold mt-1">{data.tenant.supportedCurrencies.join(', ')}</div>
              <div className="text-xs text-[var(--muted)] mt-1">Languages: {data.tenant.supportedLanguages.join(', ')}</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Recent Payments</div>
              <div className="text-2xl font-bold mt-1">{data.recentPayments.length}</div>
              <div className="text-xs text-[var(--muted)] mt-1">Single Limit: {data.tenant.singleTransactionLimit}</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Metered Usage</div>
              <div className="mt-1 space-y-0.5 text-xs">
                {data.usageSummary.map((u) => (
                  <div key={u.metricType} className="flex justify-between">
                    <span className="text-[var(--muted)]">{u.metricType}</span>
                    <span className="font-mono font-semibold">{Number(u.total).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Limits & AI Config */}
            <form onSubmit={updateLimits} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
              <h2 className="font-bold flex items-center gap-2 text-sm">
                <Cpu className="w-4 h-4 text-emerald-400" />
                Transaction Limits & AI/Voice Policy
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--muted)] mb-1">Single Tx Limit</label>
                  <input
                    value={singleLimit}
                    onChange={(e) => setSingleLimit(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--muted)] mb-1">Daily Tx Limit</label>
                  <input
                    value={dailyLimit}
                    onChange={(e) => setDailyLimit(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-sm font-mono"
                  />
                </div>
              </div>
              <pre className="text-[11px] bg-slate-500/5 p-3 rounded-lg border border-[var(--border)] overflow-x-auto">
                {JSON.stringify({ aiConfig: data.tenant.aiConfig, voiceConfig: data.tenant.voiceConfig }, null, 2)}
              </pre>
              <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold">
                Save Policy Limits
              </button>
            </form>

            {/* Banking Integrations & Webhooks */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
              <h2 className="font-bold flex items-center gap-2 text-sm">
                <Webhook className="w-4 h-4 text-emerald-400" />
                Banking Integrations & Webhooks
              </h2>
              <div className="space-y-2">
                {data.integrations.map((intg) => (
                  <div key={intg.id} className="p-3 rounded-xl border border-[var(--border)] flex items-center justify-between text-xs">
                    <div>
                      <div className="font-semibold">{intg.providerName}</div>
                      <div className="text-[var(--muted)] font-mono">{intg.baseUrl}</div>
                    </div>
                    <span className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-400 font-semibold">
                      {intg.healthStatus} ({intg.circuitBreakerState})
                    </span>
                  </div>
                ))}
              </div>
              <form onSubmit={registerWebhook} className="flex gap-2 pt-2">
                <input
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://bank.example.com/webhooks/louiai"
                  required
                  className="flex-1 px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
                />
                <button type="submit" className="px-4 py-2 rounded-lg border border-[var(--border)] text-xs font-semibold hover:bg-slate-500/10">
                  Add Webhook
                </button>
              </form>
            </div>
          </div>

          {/* Payment Activity */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6">
            <h2 className="font-bold text-sm mb-3">Payment Orchestration Ledger</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-[var(--muted)] border-b border-[var(--border)]">
                  <tr>
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Rail</th>
                    <th className="py-2 pr-4">Recipient</th>
                    <th className="py-2 pr-4">Amount</th>
                    <th className="py-2 pr-4">Risk Score</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {data.recentPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-4 font-mono">{p.reference}</td>
                      <td className="py-2 pr-4">{p.rail}</td>
                      <td className="py-2 pr-4">{p.destinationName}</td>
                      <td className="py-2 pr-4 font-mono">
                        {p.currency} {Number(p.amount).toFixed(2)}
                      </td>
                      <td className="py-2 pr-4">{p.riskScore}/100</td>
                      <td className="py-2 font-semibold text-emerald-400">{p.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Fraud Alerts */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6">
            <h2 className="font-bold text-sm mb-3 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              Fraud & Risk Alerts
            </h2>
            {data.recentAlerts.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">No fraud alerts recorded for this institution.</p>
            ) : (
              <div className="space-y-2">
                {data.recentAlerts.map((a) => (
                  <div key={a.id} className="p-3 rounded-xl border border-[var(--border)] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-semibold text-amber-400">[{a.severity}] {a.alertType}</span> — Score {a.riskScore} ({a.outcome})
                      <div className="text-[var(--muted)] mt-0.5">{a.explanation}</div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => resolveAlert(a.id, 'CONFIRMED_FRAUD')}
                        className="px-2.5 py-1 rounded bg-rose-500/15 text-rose-400 font-medium"
                      >
                        Confirm Fraud
                      </button>
                      <button
                        onClick={() => resolveAlert(a.id, 'FALSE_POSITIVE')}
                        className="px-2.5 py-1 rounded border border-[var(--border)]"
                      >
                        Mark Safe
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </PortalShell>
  );
}
