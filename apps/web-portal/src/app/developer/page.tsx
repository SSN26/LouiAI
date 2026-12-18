'use client';

import React, { useEffect, useState } from 'react';
import { Code2, KeyRound, Play, Plus, RefreshCw, Terminal, Trash2 } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { apiFetch } from '@/lib/api';

interface ApiApp {
  id: string;
  name: string;
  description: string;
  environment: string;
  apiCredentials: Array<{ id: string; keyPrefix: string; status: string; environment: string }>;
  oauthClients: Array<{ id: string; clientId: string; environment: string; isActive: boolean }>;
}

export default function DeveloperPortalPage() {
  const [apps, setApps] = useState<ApiApp[]>([]);
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [sdks, setSdks] = useState<Array<{ language: string; packageName: string; install: string; path: string }>>([]);
  const [newAppName, setNewAppName] = useState('');
  const [generatedSecret, setGeneratedSecret] = useState('');
  const [error, setError] = useState('');

  // Sandbox Testing Console state
  const [consoleApiKey, setConsoleApiKey] = useState('');
  const [consoleOutput, setConsoleOutput] = useState('');
  const [aiPrompt, setAiPrompt] = useState('What is my account balance?');
  const [aiLang, setAiLang] = useState('en');
  const [customerId, setCustomerId] = useState('');
  const [sourceAccountId, setSourceAccountId] = useState('');
  const [pendingIntentId, setPendingIntentId] = useState('');
  const [pin, setPin] = useState('1234');

  // Registration form
  const [regEmail, setRegEmail] = useState('');
  const [regName, setRegName] = useState('');
  const [regOrg, setRegOrg] = useState('');
  const [regTenant, setRegTenant] = useState('zimfirst-bank');
  const [regPass, setRegPass] = useState('');
  const [regMsg, setRegMsg] = useState('');

  async function loadData() {
    setError('');
    try {
      const sdkData = await apiFetch<{ packages: typeof sdks }>('/api/v1/developer/sdks');
      setSdks(sdkData.packages || []);
    } catch {
      // ignore if API offline
    }
    try {
      const [appList, logList] = await Promise.all([
        apiFetch<ApiApp[]>('/api/v1/developer/apps'),
        apiFetch<Array<Record<string, unknown>>>('/api/v1/developer/logs'),
      ]);
      setApps(appList);
      setLogs(logList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in as Institution Developer/Admin to manage API apps');
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function createApp(e: React.FormEvent) {
    e.preventDefault();
    if (!newAppName.trim()) return;
    try {
      await apiFetch('/api/v1/developer/apps', {
        method: 'POST',
        body: JSON.stringify({ name: newAppName, environment: 'SANDBOX' }),
      });
      setNewAppName('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create app');
    }
  }

  async function generateKey(appId: string) {
    try {
      const res = await apiFetch<{ rawApiKey: string }>(`/api/v1/developer/apps/${appId}/keys`, { method: 'POST' });
      setGeneratedSecret(`API Key (copy once): ${res.rawApiKey}`);
      setConsoleApiKey(res.rawApiKey);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate key');
    }
  }

  async function revokeKey(credId: string) {
    try {
      await apiFetch(`/api/v1/developer/keys/${credId}/revoke`, { method: 'POST' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key');
    }
  }

  async function createOAuth(appId: string) {
    try {
      const res = await apiFetch<{ clientId: string; clientSecret: string }>(
        `/api/v1/developer/apps/${appId}/oauth-clients`,
        { method: 'POST' },
      );
      setGeneratedSecret(`OAuth2 Client: ${res.clientId} / Secret: ${res.clientSecret}`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create OAuth client');
    }
  }

  async function registerDev(e: React.FormEvent) {
    e.preventDefault();
    setRegMsg('');
    try {
      const res = await apiFetch<{ developerId: string }>('/api/v1/developer/register', {
        method: 'POST',
        body: JSON.stringify({
          email: regEmail,
          password: regPass,
          fullName: regName,
          organizationName: regOrg,
          tenantSlug: regTenant,
        }),
      });
      setRegMsg(`Registered Developer ID: ${res.developerId}. You can now Sign In.`);
    } catch (err) {
      setRegMsg(err instanceof Error ? err.message : 'Registration failed');
    }
  }

  async function runConsoleAccounts() {
    try {
      const data = await apiFetch<{ accounts: Array<{ id: string; customerId: string }> }>('/api/v1/accounts', {
        apiKey: consoleApiKey || undefined,
      });
      if (data.accounts?.[0]) {
        setCustomerId(data.accounts[0].customerId);
        setSourceAccountId(data.accounts[0].id);
      }
      setConsoleOutput(JSON.stringify(data, null, 2));
    } catch (err) {
      setConsoleOutput(err instanceof Error ? err.message : 'Request failed');
    }
  }

  async function runConsoleAi() {
    try {
      const data = await apiFetch<{ paymentIntent?: { id: string } }>('/api/v1/ai/chat', {
        method: 'POST',
        apiKey: consoleApiKey || undefined,
        body: JSON.stringify({ customerId, message: aiPrompt, language: aiLang }),
      });
      if (data.paymentIntent?.id) {
        setPendingIntentId(data.paymentIntent.id);
      }
      setConsoleOutput(JSON.stringify(data, null, 2));
    } catch (err) {
      setConsoleOutput(err instanceof Error ? err.message : 'AI request failed');
    }
  }

  async function runAuthorizeAndExecute() {
    try {
      const authRes = await apiFetch('/api/v1/payments/authorize', {
        method: 'POST',
        apiKey: consoleApiKey || undefined,
        body: JSON.stringify({
          paymentIntentId: pendingIntentId,
          customerId,
          pin,
          explicitConfirmation: true,
        }),
      });
      const execRes = await apiFetch('/api/v1/payments/execute', {
        method: 'POST',
        apiKey: consoleApiKey || undefined,
        body: JSON.stringify({ paymentIntentId: pendingIntentId }),
      });
      setConsoleOutput(JSON.stringify({ authorized: authRes, executed: execRes }, null, 2));
    } catch (err) {
      setConsoleOutput(err instanceof Error ? err.message : 'Payment confirmation failed');
    }
  }

  return (
    <PortalShell
      title="Developer Portal & Sandbox Testing Console"
      subtitle="Manage API applications, generate/revoke keys, provision OAuth2 clients, download SDKs, and test live banking + NVIDIA AI flows."
    >
      <div className="space-y-8">
        {error && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300">
            {error}
          </div>
        )}

        {generatedSecret && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs font-mono text-emerald-300 break-all">
            {generatedSecret}
          </div>
        )}

        {/* API Applications & Credentials */}
        <section className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-400" />
                API Applications & Credentials
              </h2>
              <button onClick={loadData} className="text-xs flex items-center gap-1 text-[var(--muted)] hover:text-[var(--fg)]">
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>

            <form onSubmit={createApp} className="flex gap-2">
              <input
                value={newAppName}
                onChange={(e) => setNewAppName(e.target.value)}
                placeholder="New application name (e.g. Core Mobile Channel)"
                className="flex-1 px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> Create App
              </button>
            </form>

            <div className="space-y-3">
              {apps.map((app) => (
                <div key={app.id} className="rounded-xl border border-[var(--border)] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-sm">{app.name}</div>
                      <div className="text-[11px] text-[var(--muted)]">
                        {app.environment} • ID: {app.id}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => generateKey(app.id)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                      >
                        + API Key
                      </button>
                      <button
                        onClick={() => createOAuth(app.id)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-[var(--border)] hover:bg-slate-500/10"
                      >
                        + OAuth Client
                      </button>
                    </div>
                  </div>

                  {app.apiCredentials.map((c) => (
                    <div key={c.id} className="flex items-center justify-between text-xs bg-slate-500/5 px-3 py-2 rounded-lg">
                      <span className="font-mono">
                        {c.keyPrefix}... ({c.status})
                      </span>
                      {c.status === 'ACTIVE' && (
                        <button
                          onClick={() => revokeKey(c.id)}
                          className="text-rose-400 hover:underline inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" /> Revoke
                        </button>
                      )}
                    </div>
                  ))}
                  {app.oauthClients.map((o) => (
                    <div key={o.id} className="text-xs font-mono text-[var(--muted)] bg-slate-500/5 px-3 py-2 rounded-lg">
                      OAuth Client ID: {o.clientId} ({o.environment})
                    </div>
                  ))}
                </div>
              ))}
              {apps.length === 0 && (
                <p className="text-xs text-[var(--muted)]">No applications loaded yet (sign in as Bank Admin or Developer).</p>
              )}
            </div>
          </div>

          {/* Developer Registration */}
          <div className="lg:col-span-5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
            <h2 className="font-bold flex items-center gap-2">
              <Code2 className="w-4 h-4 text-emerald-400" />
              Developer Registration & SDKs
            </h2>
            <form onSubmit={registerDev} className="space-y-2.5">
              <input
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="Full Name"
                required
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <input
                type="email"
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                placeholder="Developer Email"
                required
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <input
                value={regOrg}
                onChange={(e) => setRegOrg(e.target.value)}
                placeholder="Organization / Team Name"
                required
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={regTenant}
                  onChange={(e) => setRegTenant(e.target.value)}
                  placeholder="Tenant Slug (zimfirst-bank)"
                  required
                  className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
                />
                <input
                  type="password"
                  value={regPass}
                  onChange={(e) => setRegPass(e.target.value)}
                  placeholder="Password"
                  required
                  className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 rounded-lg bg-emerald-500/15 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/25"
              >
                Register Sandbox Developer
              </button>
              {regMsg && <p className="text-xs text-emerald-400">{regMsg}</p>}
            </form>

            <div className="pt-3 border-t border-[var(--border)] space-y-2">
              <div className="text-xs font-semibold">Official SDK Packages</div>
              {sdks.map((s) => (
                <div key={s.packageName} className="p-2.5 rounded-lg border border-[var(--border)] text-xs">
                  <div className="font-semibold">{s.language}</div>
                  <div className="font-mono text-[11px] text-emerald-400 mt-0.5">{s.install}</div>
                  <div className="text-[11px] text-[var(--muted)]">{s.path}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive Sandbox Testing Console */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
          <h2 className="font-bold flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-400" />
            Interactive Sandbox API & AI Agent Console
          </h2>
          <div className="grid md:grid-cols-3 gap-3">
            <input
              value={consoleApiKey}
              onChange={(e) => setConsoleApiKey(e.target.value)}
              placeholder="Optional X-API-Key (or uses JWT session)"
              className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs font-mono"
            />
            <input
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              placeholder="Customer UUID (auto-filled on Fetch Accounts)"
              className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs font-mono"
            />
            <input
              value={sourceAccountId}
              onChange={(e) => setSourceAccountId(e.target.value)}
              placeholder="Source Account UUID"
              className="px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs font-mono"
            />
          </div>

          <div className="grid md:grid-cols-4 gap-3">
            <input
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Natural language banking command..."
              className="md:col-span-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-xs"
            />
            <select
              value={aiLang}
              onChange={(e) => setAiLang(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--card)] text-xs"
            >
              <option value="en">English (en)</option>
              <option value="sn">ChiShona (sn)</option>
              <option value="nd">isiNdebele (nd)</option>
              <option value="sw">Swahili (sw)</option>
              <option value="fr">French (fr)</option>
              <option value="pt">Portuguese (pt)</option>
            </select>
            <div className="flex gap-2">
              <button
                onClick={runConsoleAccounts}
                className="flex-1 px-3 py-2 rounded-lg border border-[var(--border)] text-xs font-medium hover:bg-slate-500/10"
              >
                1. Fetch Accounts
              </button>
              <button
                onClick={runConsoleAi}
                className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold"
              >
                <Play className="w-3 h-3" /> 2. Run AI
              </button>
            </div>
          </div>

          {pendingIntentId && (
            <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10">
              <span className="text-xs font-mono">Prepared PaymentIntent: {pendingIntentId}</span>
              <input
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Customer PIN (1234)"
                className="px-2.5 py-1 rounded border border-[var(--border)] bg-[var(--card)] text-xs w-28"
              />
              <button
                onClick={runAuthorizeAndExecute}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold"
              >
                Confirm & Execute Payment
              </button>
            </div>
          )}

          <pre className="rounded-xl bg-slate-950 text-emerald-300 p-4 text-xs overflow-x-auto max-h-80 border border-slate-800">
            {consoleOutput || '// Response output will appear here...'}
          </pre>
        </section>

        {/* Recent Audit / Request Logs */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6">
          <h2 className="font-bold text-sm mb-3">Recent Tenant Request & Security Logs</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-[var(--muted)] border-b border-[var(--border)]">
                <tr>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2 pr-4">Resource</th>
                  <th className="py-2 pr-4">Outcome</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {logs.slice(0, 12).map((l, idx) => (
                  <tr key={String(l.id || idx)}>
                    <td className="py-2 pr-4 font-mono">{String(l.action)}</td>
                    <td className="py-2 pr-4">{String(l.resourceType)}</td>
                    <td className="py-2 pr-4 text-emerald-400">{String(l.outcome)}</td>
                    <td className="py-2 text-[var(--muted)]">{String(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </PortalShell>
  );
}
