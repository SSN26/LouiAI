'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, FileCode2 } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { API_BASE_URL, apiFetch } from '@/lib/api';

export default function ApiDocsPage() {
  const [spec, setSpec] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<Record<string, unknown>>('/api/openapi.json')
      .then(setSpec)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to fetch OpenAPI JSON'));
  }, []);

  const paths = spec?.paths ? Object.entries(spec.paths as Record<string, Record<string, { summary?: string }>>) : [];

  return (
    <PortalShell
      title="API Documentation & OpenAPI Explorer"
      subtitle="Live OpenAPI 3.0 specification served from LouiAI Core API."
    >
      <div className="flex flex-wrap gap-3 mb-6">
        <a
          href={`${API_BASE_URL}/api/docs`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold"
        >
          Open Interactive Swagger UI <ExternalLink className="w-3.5 h-3.5" />
        </a>
        <a
          href={`${API_BASE_URL}/api/openapi.json`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[var(--border)] text-xs font-semibold"
        >
          Download OpenAPI JSON <FileCode2 className="w-3.5 h-3.5" />
        </a>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300 mb-6">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)]">
        {paths.map(([routePath, methods]) =>
          Object.entries(methods).map(([method, meta]) => (
            <div key={`${method}-${routePath}`} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                <span className="px-2 py-0.5 rounded font-mono font-bold uppercase bg-emerald-500/15 text-emerald-400">
                  {method}
                </span>
                <span className="font-mono font-semibold">{routePath}</span>
              </div>
              <span className="text-[var(--muted)]">{meta.summary || 'LouiAI endpoint'}</span>
            </div>
          )),
        )}
        {paths.length === 0 && !error && (
          <div className="p-6 text-xs text-[var(--muted)]">Loading OpenAPI endpoints...</div>
        )}
      </div>
    </PortalShell>
  );
}
