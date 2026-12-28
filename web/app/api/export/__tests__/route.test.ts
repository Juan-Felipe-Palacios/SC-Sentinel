// web/app/api/export/__tests__/route.test.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { authorize, type Authorization } from '@/lib/auth/resolve';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import { resolveDeviceId } from '@/lib/query/device';
import { queryOverview, type OverviewResult } from '@/lib/query/overview';
import {
  EXPORT_PDF_ROW_LIMIT,
  ExportTooLargeError,
  queryAlertsExport,
  queryHostsExport,
  queryWindowsExport,
} from '@/lib/query/export';
import type { AlertExportItem } from '@/lib/query/alerts';
import { renderPdf } from '@/lib/export/pdf';
import { logExport } from '@/lib/export/log';
import { logServerError } from '@/lib/logging/error';
import { buildXlsxBufferMulti } from '@/lib/export/xlsx';
import { GET } from '../route';

vi.mock('@/lib/auth/resolve', () => ({
  authorize: vi.fn(),
  clientIp: vi.fn(() => '203.0.113.10'),
}));

vi.mock('@/lib/rate-limit/guest', () => ({
  checkGuestRequestLimit: vi.fn(),
  guestRateLimitResponse: vi.fn(),
}));

vi.mock('@/lib/query/device', () => ({
  resolveDeviceId: vi.fn(),
}));

vi.mock('@/lib/query/overview', () => ({
  queryOverview: vi.fn(),
}));

vi.mock('@/lib/query/export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/query/export')>();
  return {
    ...actual,
    queryAlertsExport: vi.fn(),
    queryHostsExport: vi.fn(),
    queryWindowsExport: vi.fn(),
  };
});

vi.mock('@/lib/export/csv', () => ({
  escapeCsvCell: (value: string | number | null | undefined) =>
    value === null || value === undefined ? '' : String(value),
  overviewToCsv: vi.fn(() => 'metric,value\nrange,1h\ntotal,1\n'),
}));

vi.mock('@/lib/export/stream', () => ({
  csvStreamFromRows: vi.fn((header: string, rows: string[]) => [header, ...rows].join('\n') + '\n'),
}));

vi.mock('@/lib/export/xlsx', () => ({
  buildXlsxBufferMulti: vi.fn(() => Buffer.from('xlsx-bytes')),
  rowsFromAlerts: vi.fn((alerts: unknown[]) => alerts),
  rowsFromHosts: vi.fn((hosts: unknown[]) => hosts),
  rowsFromOverview: vi.fn((overview: unknown) => overview),
  rowsFromWindows: vi.fn((windows: unknown[]) => windows),
}));

vi.mock('@/lib/export/pdf', () => ({
  renderPdf: vi.fn(),
}));

vi.mock('@/lib/export/log', () => ({
  logExport: vi.fn(),
}));

vi.mock('@/lib/logging/error', () => ({
  logServerError: vi.fn(),
}));

const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\ncontenido-de-prueba');
const GENERATED_PDF_BYTES = { byteLength: PDF_BYTES.byteLength };

const ADMIN_AUTH: Authorization = {
  ok: true,
  auth: {
    role: 'admin',
    principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
  },
};

const GUEST_AUTH: Authorization = {
  ok: true,
  auth: {
    role: 'guest',
    guest: { deviceId: 'dev_demo', expiresAt: Date.now() + 60_000, tokenId: 'token' },
  },
};

const OVERVIEW = {
  range: '1h',
  period: { start: '2026-12-25T11:00:00.000Z', end: '2026-12-25T12:00:00.000Z' },
  totals: {
    bytes_in: 1234,
    bytes_out: 5678,
    packets_in: 12,
    packets_out: 34,
    windows_count: 2,
    alerts_count: 3,
    hosts_count: 4,
    countries_count: 1,
    alerts_by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  },
  series: [],
  top_hosts: [],
  top_countries: [],
  top_asns: [],
  top_ports: [],
  protocols: [],
  risk: {},
} as unknown as OverviewResult;

const ALERTS = [
  {
    id: 'al_secret',
    window_id: 'win_secret',
    rule_id: 'r_ot_1',
    severity: 'high',
    title: 'Anomalía OT',
    description: 'descripcion sensible',
    evidence: { host: 'secret' },
    created_at: '2026-12-25T12:00:00.000Z',
    status: 'open',
    host_key: 'host-secret',
    ip: '10.9.8.7',
    mac: 'aa:bb:cc:dd:ee:ff',
    device_id: 'dev_secret',
    event_type: 'ot_cmd',
  },
  {
    id: 'al_2',
    window_id: 'win_2',
    rule_id: 'r_ot_2',
    severity: 'medium',
    title: 'Cambio de setpoint',
    description: null,
    evidence: null,
    created_at: '2026-12-25T12:05:00.000Z',
    status: 'acknowledged',
  },
] as unknown as AlertExportItem[];

function request(query: string): NextRequest {
  return new NextRequest(`http://localhost/api/export?${query}`);
}

function stampUtc(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 16).replace(':', '')}`;
}

beforeEach(() => {
  vi.stubEnv('FEATURE_PDF', '1');
  vi.mocked(authorize).mockReset();
  vi.mocked(checkGuestRequestLimit).mockReset();
  vi.mocked(guestRateLimitResponse).mockReset();
  vi.mocked(resolveDeviceId).mockReset();
  vi.mocked(queryOverview).mockReset();
  vi.mocked(queryAlertsExport).mockReset();
  vi.mocked(queryHostsExport).mockReset();
  vi.mocked(queryWindowsExport).mockReset();
  vi.mocked(renderPdf).mockReset();
  vi.mocked(logExport).mockReset();
  vi.mocked(logServerError).mockReset();
  vi.mocked(buildXlsxBufferMulti).mockClear();

  vi.mocked(authorize).mockResolvedValue(ADMIN_AUTH);
  vi.mocked(checkGuestRequestLimit).mockReturnValue({ allowed: true });
  vi.mocked(guestRateLimitResponse).mockReturnValue(
    new NextResponse(JSON.stringify({ error: 'rate_limited' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })
  );
  vi.mocked(resolveDeviceId).mockResolvedValue('dev_default');
  vi.mocked(queryOverview).mockResolvedValue(OVERVIEW);
  vi.mocked(queryAlertsExport).mockResolvedValue({ rows: 0, alerts: [] });
  vi.mocked(queryHostsExport).mockResolvedValue({ rows: 0, hosts: [] });
  vi.mocked(queryWindowsExport).mockResolvedValue({ rows: 0, windows: [] });
  vi.mocked(renderPdf).mockResolvedValue(PDF_BYTES);
  vi.mocked(logExport).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/export?format=pdf', () => {
  it('genera el PDF de overview con columnas exactas, filas, cabeceras y log reales', async () => {
    const res = await GET(request('metric=overview&range=1h&format=pdf'));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0');

    const body = new Uint8Array(await res.arrayBuffer());
    expect(body).toEqual(PDF_BYTES);
    expect(new TextDecoder().decode(body.slice(0, 5))).toBe('%PDF-');

    expect(renderPdf).toHaveBeenCalledTimes(1);
    const input = vi.mocked(renderPdf).mock.calls[0][0];
    expect(input.title).toBe('SC-Sentinel — Resumen (1h)');
    expect(input.columns).toEqual([
      { key: 'period', label: 'Periodo (UTC)', width: 300 },
      { key: 'bytes_in', label: 'Bytes in', width: 90, align: 'right' },
      { key: 'bytes_out', label: 'Bytes out', width: 90, align: 'right' },
      { key: 'packets_in', label: 'Paquetes in', width: 90, align: 'right' },
      { key: 'packets_out', label: 'Paquetes out', width: 90, align: 'right' },
      { key: 'hosts_count', label: 'Hosts', width: 70, align: 'right' },
      { key: 'alerts_count', label: 'Alertas', width: 70, align: 'right' },
    ]);
    expect(input.rows).toEqual([{
      period: '2026-12-25T11:00:00.000Z a 2026-12-25T12:00:00.000Z',
      bytes_in: 1234,
      bytes_out: 5678,
      packets_in: 12,
      packets_out: 34,
      hosts_count: 4,
      alerts_count: 3,
    }]);

    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="sc-sentinel-overview-${stampUtc(input.generatedAt)}.pdf"`
    );
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="sc-sentinel-overview-\d{8}-\d{4}\.pdf"$/
    );
    expect(queryOverview).toHaveBeenCalledTimes(1);
    expect(queryOverview).toHaveBeenCalledWith('1h', 'dev_default', undefined, undefined, undefined);
    expect(queryAlertsExport).not.toHaveBeenCalled();
    expect(logExport).toHaveBeenCalledWith({
      role: 'admin',
      deviceId: 'dev_default',
      metric: 'overview',
      range: '1h',
      format: 'pdf',
      rowCount: 1,
      bytes: GENERATED_PDF_BYTES.byteLength,
    });
  });

  it('genera el PDF de alerts solo con las columnas permitidas y sin host/IP/MAC/device_id/event_type', async () => {
    vi.mocked(queryAlertsExport).mockResolvedValue({ rows: ALERTS.length, alerts: ALERTS });

    const res = await GET(request('metric=alerts&range=24h&format=pdf'));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body).toEqual(PDF_BYTES);
    expect(new TextDecoder().decode(body.slice(0, 5))).toBe('%PDF-');

    expect(queryAlertsExport).toHaveBeenCalledTimes(1);
    expect(queryAlertsExport).toHaveBeenCalledWith(
      '24h',
      'dev_default',
      undefined,
      undefined,
      undefined,
      EXPORT_PDF_ROW_LIMIT
    );

    expect(renderPdf).toHaveBeenCalledTimes(1);
    const input = vi.mocked(renderPdf).mock.calls[0][0];
    expect(input.title).toBe('SC-Sentinel — Alertas (24h)');
    expect(input.columns).toEqual([
      { key: 'created_at', label: 'Creado (UTC)', width: 130 },
      { key: 'severity', label: 'Severidad', width: 70 },
      { key: 'rule_id', label: 'Regla', width: 150 },
      { key: 'title', label: 'Título', width: 320 },
      { key: 'status', label: 'Estado', width: 90 },
    ]);
    expect(input.rows).toEqual([
      {
        created_at: '2026-12-25T12:00:00.000Z',
        severity: 'high',
        rule_id: 'r_ot_1',
        title: 'Anomalía OT',
        status: 'open',
      },
      {
        created_at: '2026-12-25T12:05:00.000Z',
        severity: 'medium',
        rule_id: 'r_ot_2',
        title: 'Cambio de setpoint',
        status: 'acknowledged',
      },
    ]);
    for (const row of input.rows) {
      expect(Object.keys(row).sort()).toEqual(['created_at', 'rule_id', 'severity', 'status', 'title']);
    }
    const serialized = JSON.stringify(input);
    for (const forbidden of [
      'host-secret', '10.9.8.7', 'aa:bb:cc:dd:ee:ff', 'dev_secret', 'ot_cmd',
      'descripcion sensible', 'win_secret', 'al_secret',
      'host_key', 'device_id', 'event_type', 'description', 'evidence', 'window_id', 'id',
    ]) {
      expect(serialized).not.toContain(`"${forbidden}"`);
    }
    expect(serialized).not.toContain('host-secret');
    expect(serialized).not.toContain('10.9.8.7');
    expect(serialized).not.toContain('aa:bb:cc:dd:ee:ff');
    expect(serialized).not.toContain('dev_secret');
    expect(serialized).not.toContain('ot_cmd');
    expect(serialized).not.toContain('descripcion sensible');

    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="sc-sentinel-alerts-${stampUtc(input.generatedAt)}.pdf"`
    );
    expect(logExport).toHaveBeenCalledWith({
      role: 'admin',
      deviceId: 'dev_default',
      metric: 'alerts',
      range: '24h',
      format: 'pdf',
      rowCount: 2,
      bytes: GENERATED_PDF_BYTES.byteLength,
    });
  });

  it('rechaza hosts+pdf con 400 por clase C y sin consultar la base', async () => {
    const res = await GET(request('metric=hosts&range=1h&format=pdf'));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'bad_request',
      message: 'El PDF no exporta nombres de host; usa CSV o XLSX.',
    });
    expect(queryHostsExport).not.toHaveBeenCalled();
    expect(queryOverview).not.toHaveBeenCalled();
    expect(queryAlertsExport).not.toHaveBeenCalled();
    expect(queryWindowsExport).not.toHaveBeenCalled();
    expect(renderPdf).not.toHaveBeenCalled();
    expect(logExport).not.toHaveBeenCalled();
  });

  it.each(['overview', 'alerts', 'hosts'])('responde 404 para metric=%s con FEATURE_PDF apagada', async (metric) => {
    vi.stubEnv('FEATURE_PDF', '0');

    const res = await GET(request(`metric=${metric}&range=1h&format=pdf`));

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: 'not_found', feature: 'FEATURE_PDF' });
    expect(queryOverview).not.toHaveBeenCalled();
    expect(queryAlertsExport).not.toHaveBeenCalled();
    expect(queryHostsExport).not.toHaveBeenCalled();
    expect(queryWindowsExport).not.toHaveBeenCalled();
    expect(renderPdf).not.toHaveBeenCalled();
    expect(logExport).not.toHaveBeenCalled();
  });

  it('responde 413 si se supera el tope PDF de 2000 filas con mensaje de límite PDF', async () => {
    vi.mocked(queryAlertsExport).mockRejectedValue(new ExportTooLargeError());

    const res = await GET(request('metric=alerts&range=7d&format=pdf'));

    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toEqual({
      error: 'dataset_too_large',
      message: 'Dataset demasiado grande, filtra por fecha (limit 2000 filas).',
    });
    expect(renderPdf).not.toHaveBeenCalled();
    expect(logExport).not.toHaveBeenCalled();
    expect(logServerError).not.toHaveBeenCalled();
  });

  it('mantiene el tope tabular de 10000 filas para CSV/XLSX', async () => {
    vi.mocked(queryHostsExport).mockRejectedValue(new ExportTooLargeError());

    const res = await GET(request('metric=hosts&range=7d&format=csv'));

    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toEqual({
      error: 'dataset_too_large',
      message: 'Dataset demasiado grande, filtra por fecha (limit 10000 filas).',
    });
    expect(logServerError).not.toHaveBeenCalled();
  });
});

describe('GET /api/export restricciones guest', () => {
  beforeEach(() => {
    vi.mocked(authorize).mockResolvedValue(GUEST_AUTH);
  });

  it('usa solo el device de la sesión guest y registra role guest', async () => {
    vi.mocked(queryAlertsExport).mockResolvedValue({ rows: 2, alerts: ALERTS });

    const res = await GET(request('metric=alerts&range=1h&format=pdf'));

    expect(res.status).toBe(200);
    expect(checkGuestRequestLimit).toHaveBeenCalledWith('203.0.113.10');
    expect(resolveDeviceId).not.toHaveBeenCalled();
    expect(queryAlertsExport).toHaveBeenCalledWith(
      '1h',
      'dev_demo',
      undefined,
      undefined,
      undefined,
      EXPORT_PDF_ROW_LIMIT
    );
    expect(logExport).toHaveBeenCalledWith(expect.objectContaining({
      role: 'guest',
      deviceId: 'dev_demo',
      format: 'pdf',
      rowCount: 2,
      bytes: PDF_BYTES.byteLength,
    }));
  });

  it('acepta su propio device_id explícito', async () => {
    const res = await GET(request('metric=overview&range=1h&format=pdf&device_id=dev_demo'));
    expect(res.status).toBe(200);
  });

  it('rechaza con 403 un device_id ajeno sin consultar la base', async () => {
    const res = await GET(request('metric=alerts&range=1h&format=pdf&device_id=dev_other'));

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      error: 'forbidden',
      message: 'El visitante solo puede exportar su device de demostración.',
    });
    expect(checkGuestRequestLimit).toHaveBeenCalledWith('203.0.113.10');
    expect(resolveDeviceId).not.toHaveBeenCalled();
    expect(queryAlertsExport).not.toHaveBeenCalled();
    expect(renderPdf).not.toHaveBeenCalled();
    expect(logExport).not.toHaveBeenCalled();
  });

  it('corta con el rate limit guest antes de generar el PDF', async () => {
    vi.mocked(checkGuestRequestLimit).mockReturnValue({ allowed: false, retryAfterSeconds: 30 });

    const res = await GET(request('metric=overview&range=1h&format=pdf'));

    expect(res.status).toBe(429);
    expect(guestRateLimitResponse).toHaveBeenCalledWith(30);
    expect(queryOverview).not.toHaveBeenCalled();
    expect(renderPdf).not.toHaveBeenCalled();
  });
});

describe('GET /api/export sin regresión CSV/XLSX', () => {
  it('alerts CSV mantiene las columnas previas sin status', async () => {
    vi.mocked(queryAlertsExport).mockResolvedValue({ rows: 1, alerts: [ALERTS[0]] });

    const res = await GET(request('metric=alerts&range=1h&format=csv'));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="sc-sentinel-alerts-1h.csv"');
    const body = await res.text();
    expect(body).toBe(
      'id,window_id,rule_id,severity,title,created_at\n' +
      'al_secret,win_secret,r_ot_1,high,Anomalía OT,2026-12-25T12:00:00.000Z\n'
    );
    expect(body).not.toContain('status');
    expect(queryAlertsExport).toHaveBeenCalledWith('1h', 'dev_default', undefined, undefined, undefined, 10_000);
    expect(logExport).toHaveBeenCalledWith(expect.objectContaining({
      format: 'csv',
      rowCount: 1,
      bytes: Buffer.byteLength(body, 'utf8'),
    }));
  });

  it('overview CSV sigue usando overviewToCsv y registra filas/bytes reales', async () => {
    const res = await GET(request('metric=overview&range=1h&format=csv'));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="sc-sentinel-overview-1h.csv"');
    const body = await res.text();
    expect(body).toBe('metric,value\nrange,1h\ntotal,1\n');
    expect(logExport).toHaveBeenCalledWith(expect.objectContaining({
      role: 'admin',
      format: 'csv',
      rowCount: 2,
      bytes: Buffer.byteLength(body, 'utf8'),
    }));
  });

  it('hosts XLSX sigue generando el libro multi-sheet con sus bytes/filas', async () => {
    vi.mocked(queryWindowsExport).mockResolvedValue({
      rows: 1,
      windows: [{ window_id: 'w_1' }],
    } as unknown as Awaited<ReturnType<typeof queryWindowsExport>>);
    vi.mocked(queryHostsExport).mockResolvedValue({
      rows: 1,
      hosts: [{ host_key: 'hk_1' }],
    } as unknown as Awaited<ReturnType<typeof queryHostsExport>>);

    const res = await GET(request('metric=hosts&range=1h&format=xlsx'));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="sc-sentinel-hosts-1h.xlsx"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(Buffer.from('xlsx-bytes')));
    expect(buildXlsxBufferMulti).toHaveBeenCalledWith({
      Hosts: [{ host_key: 'hk_1' }],
      Windows: [{ window_id: 'w_1' }],
    });
    expect(queryAlertsExport).toHaveBeenCalledTimes(0);
    expect(logExport).toHaveBeenCalledWith({
      role: 'admin',
      deviceId: 'dev_default',
      metric: 'hosts',
      range: '1h',
      format: 'xlsx',
      rowCount: 2,
      bytes: Buffer.byteLength('xlsx-bytes'),
    });
  });
});
