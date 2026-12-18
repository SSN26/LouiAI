'use client';

import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { apiFetch, getSavedSession } from '@/lib/api';

export default function SecurityAuditPage() {
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const session = getSavedSession();
    const path = session?.user.isPlatformAdmin ? '/api/v1/admin/audit-logs' : '/api/v1/institution/audit-logs';
    apiFetch<Array<Record<string, unknown>>>(path)
      .then(setLogs)
      .catch((err) => setError(err instanceof Error ? err.message : 'Sign in to inspect security audit logs.'));
  }, []);

  return (
    <PortalShell
      title="Security, Governance & Immutable Audit Trail"
      subtitle="OAuth 2.0 / OIDC, mTLS enforcement, AES-256-GCM encrypted credentials, HMAC-SHA256 webhooks, and redacted audit events."
    >
      <div className="grid sm:grid-cols-3 gap-4 mb-8">
        {[
          { title: 'Transport & Edge', detail: 'Kong Gateway + TLS 1.3 + Production mTLS certificate verification' },
          { title: 'Token & Key Hygiene', detail: '15m JWTs + Rotating Refresh Tokens (reuse revocation) + Hashed API Keys' },
          { title: 'Compliance & Redaction', detail: 'Configurable RBZ/AML rules + Zero PIN/CVV/Secret logging' },
        ].map((card) => (
          <div key={card.title} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Lock className="w-4 h-4 text-emerald-400" />
              {card.title}
            </div>
            <p className="text-xs text-[var(--muted)] mt-2">{card.detail}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300 mb-6">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6">
        <h2 className="font-bold text-sm mb-4 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Live Audit Events (Sensitive Fields Automatically Redacted)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-[var(--muted)] border-b border-[var(--border)]">
              <tr>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Actor Type</th>
                <th className="py-2 pr-4">Resource</th>
                <th className="py-2 pr-4">Outcome</th>
                <th className="py-2">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {logs.map((l, idx) => (
                <tr key={String(l.id || idx)}>
                  <td className="py-2 pr-4 font-mono">{String(l.action)}</td>
                  <td className="py-2 pr-4">{String(l.actorType)}</td>
                  <td className="py-2 pr-4">{String(l.resourceType)}</td>
                  <td className="py-2 pr-4 font-semibold text-emerald-400">{String(l.outcome)}</td>
                  <td className="py-2 text-[var(--muted)]">{String(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </PortalShell>
  );
}
