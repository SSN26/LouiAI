'use client';

import React, { useEffect, useState } from 'react';
import { CreditCard, FileText } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { apiFetch } from '@/lib/api';

export default function BillingPage() {
  const [plans, setPlans] = useState<Array<Record<string, unknown>>>([]);
  const [subData, setSubData] = useState<{
    subscription?: { billingCycle: string; status: string; plan: { code: string; name: string; monthlyPrice: string; includedApiCalls: number; includedAiTokens: number; includedVoiceMins: number } };
    usage?: Record<string, string>;
    invoices?: Array<{ id: string; invoiceNumber: string; totalAmount: string; currency: string; status: string; dueDate: string }>;
  } | null>(null);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      const p = await apiFetch<Array<Record<string, unknown>>>('/api/v1/billing/plans');
      setPlans(p);
    } catch {
      // ignore if offline
    }
    try {
      const s = await apiFetch<typeof subData>('/api/v1/billing/subscription');
      setSubData(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in to view tenant subscription and usage.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function generateInvoice() {
    await apiFetch('/api/v1/billing/invoices/generate', { method: 'POST' });
    await load();
  }

  async function switchPlan(planCode: string) {
    await apiFetch('/api/v1/billing/subscribe', {
      method: 'POST',
      body: JSON.stringify({ planCode, billingCycle: 'MONTHLY' }),
    });
    await load();
  }

  return (
    <PortalShell
      title="Billing, Metering & Subscriptions"
      subtitle="API usage metering, NVIDIA AI & Riva voice consumption tracking, and decimal-exact institutional invoicing."
    >
      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300 mb-6">
          {error}
        </div>
      )}

      {subData?.subscription && (
        <div className="space-y-6 mb-8">
          <div className="grid md:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Active Plan</div>
              <div className="text-lg font-bold mt-1 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-400" />
                {subData.subscription.plan.name}
              </div>
              <div className="text-xs text-emerald-400 mt-1">
                USD {Number(subData.subscription.plan.monthlyPrice).toFixed(2)} / mo ({subData.subscription.status})
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">API Calls Metered</div>
              <div className="text-2xl font-bold mt-1">{Number(subData.usage?.API_CALL || 0).toLocaleString()}</div>
              <div className="text-xs text-[var(--muted)]">
                of {subData.subscription.plan.includedApiCalls.toLocaleString()} included
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">AI Inference Tokens</div>
              <div className="text-2xl font-bold mt-1">{Number(subData.usage?.AI_INFERENCE || 0).toLocaleString()}</div>
              <div className="text-xs text-[var(--muted)]">
                of {subData.subscription.plan.includedAiTokens.toLocaleString()} included
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Voice Seconds</div>
              <div className="text-2xl font-bold mt-1">{Number(subData.usage?.VOICE_SECOND || 0).toLocaleString()}s</div>
              <div className="text-xs text-[var(--muted)]">
                {subData.subscription.plan.includedVoiceMins.toLocaleString()} mins included
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-sm flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-400" />
                Institutional Invoices
              </h2>
              <button
                onClick={generateInvoice}
                className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold"
              >
                Generate Current Period Invoice
              </button>
            </div>
            <table className="w-full text-xs">
              <thead className="text-left text-[var(--muted)] border-b border-[var(--border)]">
                <tr>
                  <th className="py-2 pr-4">Invoice #</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Due Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {(subData.invoices || []).map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2 pr-4 font-mono">{inv.invoiceNumber}</td>
                    <td className="py-2 pr-4 font-mono">
                      {inv.currency} {Number(inv.totalAmount).toFixed(2)}
                    </td>
                    <td className="py-2 pr-4 text-emerald-400 font-semibold">{inv.status}</td>
                    <td className="py-2 text-[var(--muted)]">{new Date(inv.dueDate).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {plans.length > 0 && (
        <div className="grid md:grid-cols-3 gap-4">
          {plans.map((p) => (
            <div key={String(p.id)} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-emerald-400 font-semibold">{String(p.code)}</div>
              <div className="text-lg font-bold mt-1">{String(p.name)}</div>
              <div className="text-sm font-mono mt-2">
                {String(p.currency)} {Number(p.monthlyPrice).toFixed(2)}/mo
              </div>
              {subData?.subscription && (
                <button
                  onClick={() => switchPlan(String(p.code))}
                  className="mt-4 w-full py-2 rounded-lg border border-[var(--border)] text-xs font-semibold hover:bg-slate-500/10"
                >
                  Select Plan
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </PortalShell>
  );
}
