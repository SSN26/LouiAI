'use client';

import React, { useEffect, useState } from 'react';
import { Building, CheckCircle2, PauseCircle, PlusCircle, Shield } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { apiFetch } from '@/lib/api';

interface PlatformOverview {
  tenantCount: number;
  activeTenants: number;
  totalPayments: number;
  successfulPaymentCount: number;
  totalPaymentVolume: string;
  fraudAlertsCount: number;
  aiMessageCount: number;
  voiceSessionCount: number;
  totalInvoicedRevenue: string;
}

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  environment: string;
  institution?: { legalName: string; institutionType: string; jurisdictionCountry: string };
  _count: { customers: number; paymentIntents: number; apiApplications: number; fraudAlerts: number };
}

export default function PlatformAdminPage() {
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [error, setError] = useState('');
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [institutionType, setInstitutionType] = useState('COMMERCIAL_BANK');
  const [contactEmail, setContactEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  async function load() {
    setError('');
    try {
      const [ov, t] = await Promise.all([
        apiFetch<PlatformOverview>('/api/v1/admin/overview'),
        apiFetch<TenantRow[]>('/api/v1/admin/tenants'),
      ]);
      setOverview(ov);
      setTenants(t);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Platform Super Admin privileges required.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function createTenant(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/admin/tenants', {
        method: 'POST',
        body: JSON.stringify({ slug, name, legalName, institutionType, contactEmail, adminPassword }),
      });
      setSlug('');
      setName('');
      setLegalName('');
      setContactEmail('');
      setAdminPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tenant');
    }
  }

  async function toggleStatus(id: string, action: 'approve' | 'suspend' | 'reactivate') {
    await apiFetch(`/api/v1/admin/tenants/${id}/${action}`, { method: 'POST' });
    await load();
  }

  return (
    <PortalShell
      title="Platform Administration Dashboard"
      subtitle="Super-admin control plane for institution onboarding, tenant lifecycle, global AI/voice telemetry, fraud oversight, and SaaS revenue."
    >
      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300 mb-6">
          {error}
        </div>
      )}

      {overview && (
        <div className="space-y-8">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Onboarded Institutions</div>
              <div className="text-2xl font-bold mt-1">
                {overview.activeTenants} / {overview.tenantCount}
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Settled Payment Volume</div>
              <div className="text-2xl font-bold mt-1 text-emerald-400">
                USD {Number(overview.totalPaymentVolume).toLocaleString()}
              </div>
              <div className="text-xs text-[var(--muted)] mt-1">{overview.successfulPaymentCount} successful txns</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">AI & Voice Usage</div>
              <div className="text-2xl font-bold mt-1">{overview.aiMessageCount} AI msgs</div>
              <div className="text-xs text-[var(--muted)] mt-1">{overview.voiceSessionCount} voice sessions</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
              <div className="text-xs text-[var(--muted)]">Invoiced SaaS Revenue</div>
              <div className="text-2xl font-bold mt-1">USD {Number(overview.totalInvoicedRevenue).toLocaleString()}</div>
              <div className="text-xs text-amber-400 mt-1">{overview.fraudAlertsCount} fraud alerts logged</div>
            </div>
          </div>

          {/* Create Tenant Form */}
          <form onSubmit={createTenant} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
            <h2 className="font-bold text-sm flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-emerald-400" />
              Onboard New Financial Institution Tenant
            </h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="Slug (e.g. ubuntu-mfi)"
                required
                className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Display Name"
                required
                className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <input
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder="Registered Legal Name"
                required
                className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <select
                value={institutionType}
                onChange={(e) => setInstitutionType(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--card)] text-xs"
              >
                <option value="COMMERCIAL_BANK">Commercial Bank</option>
                <option value="MICROFINANCE">Microfinance (MFI)</option>
                <option value="SACCO">SACCO</option>
                <option value="DIGITAL_WALLET">Digital Wallet</option>
                <option value="MOBILE_MONEY_OPERATOR">Mobile Money Operator</option>
                <option value="FINTECH">Fintech</option>
              </select>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="Institution Admin Email"
                required
                className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Initial Admin Password"
                required
                className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold">
              Provision Tenant & Sandbox Core Bank
            </button>
          </form>

          {/* Tenant Table */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6">
            <h2 className="font-bold text-sm mb-3 flex items-center gap-2">
              <Building className="w-4 h-4 text-emerald-400" />
              Registered Financial Institutions
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-[var(--muted)] border-b border-[var(--border)]">
                  <tr>
                    <th className="py-2 pr-4">Tenant</th>
                    <th className="py-2 pr-4">Type</th>
                    <th className="py-2 pr-4">Env</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Activity</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 pr-4">
                        <div className="font-semibold">{t.name}</div>
                        <div className="text-[11px] text-[var(--muted)] font-mono">{t.slug}</div>
                      </td>
                      <td className="py-2.5 pr-4">{t.institution?.institutionType}</td>
                      <td className="py-2.5 pr-4">{t.environment}</td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            t.status === 'ACTIVE'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-rose-500/15 text-rose-400'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-[var(--muted)]">
                        {t._count.customers} cust • {t._count.paymentIntents} txns • {t._count.apiApplications} apps
                      </td>
                      <td className="py-2.5 flex gap-2">
                        {t.status === 'ACTIVE' ? (
                          <button
                            onClick={() => toggleStatus(t.id, 'suspend')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-500/40 text-rose-400"
                          >
                            <PauseCircle className="w-3 h-3" /> Suspend
                          </button>
                        ) : (
                          <button
                            onClick={() => toggleStatus(t.id, 'reactivate')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-400"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Activate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
