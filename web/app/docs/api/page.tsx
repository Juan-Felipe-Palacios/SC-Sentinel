// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Visor del contrato OpenAPI (admin-only, Fase 11). Componente servidor sin JS
// de cliente ni recursos externos; la CSP mínima la aplica middleware.

import type { Metadata } from 'next';
import { forbidden, notFound, redirect } from 'next/navigation';
import { getDashboardAuth } from '@/lib/auth/dashboard';
import { isFeatureEnabled } from '@/lib/config/flags';
import { loadOpenApiDocument, OPENAPI_HTTP_METHODS } from '@/lib/api/openapi';

export const metadata: Metadata = {
  title: 'API · SC-Sentinel',
  description: 'Contrato OpenAPI de usuario de SC-Sentinel.',
};

export const dynamic = 'force-dynamic';

export default async function ApiDocsPage() {
  if (!isFeatureEnabled('FEATURE_OPENAPI')) notFound();
  const auth = await getDashboardAuth();
  if (!auth) redirect('/login');
  if (auth.role !== 'admin') forbidden();

  const doc = loadOpenApiDocument();
  const paths = Object.entries(doc.paths ?? {}).map(([route, item]) => ({
    route,
    operations: OPENAPI_HTTP_METHODS.filter((method) => method in (item ?? {})).map((method) => {
      const op = (item as Record<string, Record<string, unknown>>)[method] ?? {};
      return {
        method,
        summary: typeof op.summary === 'string' ? op.summary : '',
        role: typeof op['x-sc-required-role'] === 'string' ? op['x-sc-required-role'] : '',
        guest: op['x-sc-allow-guest'] === true,
      };
    }),
  }));
  const schemas = Object.entries(doc.components?.schemas ?? {});

  return (
    <main style={{ maxWidth: 960, margin: '0 auto', padding: '2rem 1rem', color: '#e2e8f0', fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ fontSize: 12, color: '#94a3b8' }}>
        <a href="/api/openapi" style={{ color: '#7dd3fc' }}>openapi.yaml</a> · {doc.openapi} · v{doc.info.version}
      </p>
      <h1 style={{ fontSize: 24, fontWeight: 600, margin: '0.5rem 0' }}>{doc.info.title}</h1>
      <p style={{ fontSize: 14, color: '#cbd5e1' }}>{doc.info.summary}</p>

      <h2 style={{ fontSize: 18, fontWeight: 600, marginTop: '2rem' }}>Operaciones</h2>
      {paths.map(({ route, operations }) => (
        <section key={route} style={{ border: '1px solid #334155', borderRadius: 10, padding: '0.75rem 1rem', margin: '0.75rem 0' }}>
          <h3 style={{ fontFamily: 'monospace', fontSize: 14, margin: 0 }}>{route}</h3>
          <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem', fontSize: 13 }}>
            {operations.map((op) => (
              <li key={op.method} style={{ margin: '0.25rem 0' }}>
                <strong style={{ textTransform: 'uppercase' }}>{op.method}</strong> — {op.summary}
                {op.role ? ` · rol ${op.role}` : ''}{op.guest ? ' · visita permitida' : ''}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <h2 style={{ fontSize: 18, fontWeight: 600, marginTop: '2rem' }}>Esquemas</h2>
      {schemas.map(([name, schema]) => (
        <details key={name} style={{ border: '1px solid #334155', borderRadius: 10, padding: '0.5rem 1rem', margin: '0.5rem 0' }}>
          <summary style={{ cursor: 'pointer', fontSize: 14 }}>{name}</summary>
          <pre style={{ overflowX: 'auto', fontSize: 12, color: '#cbd5e1' }}>{JSON.stringify(schema, null, 2)}</pre>
        </details>
      ))}
      <p style={{ fontSize: 12, color: '#94a3b8', marginTop: '2rem' }}>
        Las rutas internas (device, cron y públicas con rate limit) no forman parte de este contrato.
      </p>
    </main>
  );
}
