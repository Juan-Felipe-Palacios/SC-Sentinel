// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// SSR puro: se mockea useSWR para inyectar datos y verificar que las aristas
// del resumen se pasan a OtNetworkMap (línea dibujada).

import { createElement } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { OtSummaryView } from '@/components/dashboard/OtSummaryView';

vi.mock('swr', () => ({
  default: (key: unknown) => {
    if (typeof key === 'string' && key.includes('ot-assets')) {
      return { data: (globalThis as any).__otAssetsData, error: undefined, isLoading: false };
    }
    return { data: (globalThis as any).__otSummaryData, error: undefined, isLoading: false };
  },
}));

const LAST_SEEN = '2026-11-27T15:33:35.000Z';

beforeEach(() => {
  (globalThis as any).__otSummaryData = {
    range: '24h',
    period: { start: '2026-11-26T12:00:00.000Z', end: '2026-11-27T12:00:00.000Z' },
    assets: { total: 2, by_role: { client: 1, server: 1 } },
    protocols: [],
    alerts: { total: 0, by_severity: {} },
    topology: { nodes: 2, edges: 1, truncated: { nodes: false, edges: false } },
    edges: [{ client: 'host-a', server: 'host-b', rule_id: 'ot_client_server', count: 1 }],
  };
  (globalThis as any).__otAssetsData = {
    device_id: 'dev-1',
    count: 2,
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
        label: 'Cliente',
        baseline_state: 'ok',
        peers: [],
      },
      {
        id: '2',
        device_id: 'dev-1',
        host_key: 'host-b',
        first_seen: LAST_SEEN,
        last_seen: LAST_SEEN,
        seen_windows: 1,
        role: 'server',
        protocols: [],
        vendor: 'unknown',
        vendor_source: 'none',
        model_hint: null,
        zone: null,
        label: 'Servidor',
        baseline_state: 'ok',
        peers: [],
      },
    ],
  };
});

describe('OtSummaryView', () => {
  it('dibuja las aristas del resumen en el mapa OT', () => {
    const html = renderToStaticMarkup(
      createElement(OtSummaryView, { range: '24h' as any, deviceId: 'dev-1' })
    );
    expect(html).toContain('Cliente');
    expect(html).toContain('Servidor');
    expect(html.match(/stroke="rgba\(56,189,248,0.55\)"/g)).toHaveLength(1);
  });

  it('muestra el aviso de truncamiento cuando el mapa está truncado', () => {
    (globalThis as any).__otAssetsData = {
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
          label: 'Cliente',
          baseline_state: 'ok',
          peers: [],
        },
      ],
    };
    (globalThis as any).__otSummaryData = {
      ...(globalThis as any).__otSummaryData,
      topology: { nodes: 40, edges: 80, truncated: { nodes: true, edges: true } },
    };
    const html = renderToStaticMarkup(
      createElement(OtSummaryView, { range: '24h' as any, deviceId: 'dev-1' })
    );
    expect(html).toContain('Mapa truncado');
  });

  it('muestra el aviso de sin activos cuando no hay assets', () => {
    (globalThis as any).__otAssetsData = { device_id: 'dev-1', count: 0, assets: [] };
    (globalThis as any).__otSummaryData = {
      ...(globalThis as any).__otSummaryData,
      edges: [],
      topology: { nodes: 0, edges: 0, truncated: { nodes: false, edges: false } },
    };
    const html = renderToStaticMarkup(
      createElement(OtSummaryView, { range: '24h' as any, deviceId: 'dev-1' })
    );
    expect(html).toContain('Sin activos OT observados.');
  });
});