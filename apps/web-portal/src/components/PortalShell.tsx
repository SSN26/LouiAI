'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Building2,
  Code2,
  CreditCard,
  FileCode2,
  Moon,
  ShieldCheck,
  Sun,
  Terminal,
  UserCheck,
} from 'lucide-react';
import { apiFetch, AuthSession, getSavedSession, saveSession } from '@/lib/api';

const NAV_ITEMS = [
  { href: '/', label: 'Platform', icon: Activity },
  { href: '/test-lab', label: 'Test Lab', icon: Terminal },
  { href: '/developer', label: 'Developer Portal', icon: Code2 },
  { href: '/institution', label: 'Institution Portal', icon: Building2 },
  { href: '/admin', label: 'Platform Admin', icon: UserCheck },
  { href: '/billing', label: 'Billing & Usage', icon: CreditCard },
  { href: '/security', label: 'Security & Audit', icon: ShieldCheck },
  { href: '/docs', label: 'API Docs', icon: FileCode2 },
];

export function PortalShell({
  children,
  title,
  subtitle,
}: {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
}) {
  const pathname = usePathname();
  const [dark, setDark] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [healthStatus, setHealthStatus] = useState<'UP' | 'DEGRADED' | 'OFFLINE'>('OFFLINE');
  const [showLogin, setShowLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    setSession(getSavedSession());
    const savedTheme = window.localStorage.getItem('louiai_theme');
    const isDark = savedTheme ? savedTheme === 'dark' : true;
    setDark(isDark);
    document.documentElement.classList.toggle('dark', isDark);

    apiFetch<{ status: string }>('/health')
      .then((res) => setHealthStatus(res.status === 'UP' ? 'UP' : 'DEGRADED'))
      .catch(() => setHealthStatus('OFFLINE'));
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    window.localStorage.setItem('louiai_theme', next ? 'dark' : 'light');
  };

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    try {
      const data = await apiFetch<AuthSession>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          ...(tenantSlug.trim() ? { tenantSlug: tenantSlug.trim() } : {}),
        }),
      });
      saveSession(data);
      setSession(data);
      setShowLogin(false);
      window.location.reload();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  function handleLogout() {
    saveSession(null);
    setSession(null);
    window.location.reload();
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--card)]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 overflow-x-auto">
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <div className="h-8 w-8 rounded-lg bg-emerald-500 text-slate-950 font-black flex items-center justify-center">
                L
              </div>
              <div>
                <span className="font-bold tracking-tight text-base">LouiAI</span>
                <span className="ml-1.5 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-semibold">
                  iBaaS
                </span>
              </div>
            </Link>

            <nav className="hidden lg:flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'text-[var(--muted)] hover:text-[var(--fg)] hover:bg-slate-500/10'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                healthStatus === 'UP'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : healthStatus === 'DEGRADED'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              Core API: {healthStatus}
            </span>

            <button
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-[var(--border)] hover:bg-slate-500/10"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {session ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline text-xs text-[var(--muted)]">
                  {session.user.email} ({session.user.roles[0]})
                </span>
                <button
                  onClick={handleLogout}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] hover:bg-rose-500/10 hover:text-rose-400"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowLogin(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {title && (
        <div className="border-b border-[var(--border)] bg-[var(--card)]/50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h1 className="text-xl font-bold tracking-tight">{title}</h1>
              {subtitle && <p className="text-sm text-[var(--muted)] mt-0.5">{subtitle}</p>}
            </div>
            <Link
              href="/developer"
              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-[var(--border)] hover:bg-slate-500/10 self-start"
            >
              <Terminal className="w-3.5 h-3.5 text-emerald-400" />
              Sandbox Console
            </Link>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">{children}</main>

      {showLogin && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
            <h2 className="text-lg font-bold">Sign in to LouiAI Infrastructure</h2>
            <p className="text-xs text-[var(--muted)] mt-1">
              Authenticate as Platform Super Admin, Institution Admin, or Developer.
            </p>

            <form onSubmit={handleLogin} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@louiai.io"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Institution Tenant Slug (leave blank for Platform Admin)</label>
                <input
                  type="text"
                  value={tenantSlug}
                  onChange={(e) => setTenantSlug(e.target.value)}
                  placeholder="zimfirst-bank"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-transparent text-sm"
                />
              </div>

              {authError && <p className="text-xs text-rose-400">{authError}</p>}

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setEmail('admin@louiai.io');
                    setPassword('LouiAIAdmin2026!');
                    setTenantSlug('');
                  }}
                  className="text-[11px] px-2 py-1 rounded border border-[var(--border)] hover:bg-slate-500/10"
                >
                  Fill Super Admin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmail('admin@zimfirst.co.zw');
                    setPassword('ZimFirstAdmin2026!');
                    setTenantSlug('zimfirst-bank');
                  }}
                  className="text-[11px] px-2 py-1 rounded border border-[var(--border)] hover:bg-slate-500/10"
                >
                  Fill Bank Admin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmail('dev@zimfirst.co.zw');
                    setPassword('DevPortal2026!');
                    setTenantSlug('zimfirst-bank');
                  }}
                  className="text-[11px] px-2 py-1 rounded border border-[var(--border)] hover:bg-slate-500/10"
                >
                  Fill Developer
                </button>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowLogin(false)}
                  className="px-4 py-2 rounded-lg text-xs border border-[var(--border)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                >
                  Authenticate
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
