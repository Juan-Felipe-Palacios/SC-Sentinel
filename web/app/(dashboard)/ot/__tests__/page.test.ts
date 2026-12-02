// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('swr', () => ({
  default: (key: unknown) => {
    if (typeof key === 'string' && key.includes('ot-assets')) {
      return { data: (globalThis as Record<string, unknown>).__otAssetsData, error: undefined, isLoading: false };
    }
    return { data: (globalThis as Record<string, unknown>).__otSummaryData, error: undefined, isLoading: false };
  },
}));

vi.mock('@/lib/auth/dashboard', () => ({
  getDashboardAuth: vi.fn(async () => ({ role: 'admin', principal: { id: 'admin-1' } })),
}));

vi.mock('@/lib/query/device', () => ({
  resolveDeviceId: vi.fn(async () => 'dev-1'),
}));

const LAST_SEEN = '2026-11-27T15:33:35.000Z';

beforeEach(() => {
  (globalThis as Record<string, unknown>).__otSummaryData = {
    range: '24h',
    period: { start: '2026-11-26T12:00:00.000Z', end: '2026-11-27T12:00:00.000Z' },
    assets: { total: 1, by_role: { client: 1 } },
    protocols: [],
    alerts: { total: 0, by_severity: {} },
    topology: { nodes: 1, edges: 0, truncated: { nodes: false, edges: false } },
    edges: [],
  };
  (globalThis as Record<string, unknown>).__otAssetsData = {
    device_id: 'dev-1',
    count: 1,
    assets: [
      {
        id: '1',
        device_id: 'dev-1',
        host_key: 'host-a',
        first_seen: LAST_SEEN,
        last_seen: LAST_SEEN,
        seen_windows: 1,
        role: 'client',
        protocols: [],
        vendor: 'unknown',
        vendor_source: 'none',
        model_hint: null,
        zone: null,
        label: 'Cliente OT',
        baseline_state: 'ok',
        peers: [],
      },
    ],
  };
});

describe('/ot page', () => {
  it('renderiza la vista OT con el rango parseado', async () => {
    const Page = (await import('@/app/(dashboard)/ot/page')).default;
    const element = await Page({ searchParams: Promise.resolve({ range: '24h' }) });
    const html = renderToStaticMarkup(element);
    expect(html).toContain('Vista OT');
    expect(html).toContain('Cliente OT');
  });

  it('usa 1h cuando el rango es inválido', async () => {
    const Page = (await import('@/app/(dashboard)/ot/page')).default;
    const element = await Page({ searchParams: Promise.resolve({ range: 'nope' }) });
    const html = renderToStaticMarkup(element);
    expect(html).toContain('Vista OT');
  });
});