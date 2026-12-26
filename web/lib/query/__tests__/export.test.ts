// web/lib/query/__tests__/export.test.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { describe, expect, it } from 'vitest';
import {
  EXPORT_PDF_ROW_LIMIT,
  EXPORT_ROW_LIMIT,
  ExportTooLargeError,
  queryAlertsExport,
  queryHostsExport,
} from '@/lib/query/export';
import type { QueryDb } from '@/lib/query/db-rows';
import type { SQL } from 'drizzle-orm';

function fakeDb(rows: unknown[]): QueryDb {
  return { execute: (_query: SQL) => Promise.resolve({ rows }) };
}

describe('export row limit', () => {
  it('fija el límite en 10000', () => {
    expect(EXPORT_ROW_LIMIT).toBe(10_000);
  });
  it('devuelve vacío sin device_id sin tocar la base', async () => {
    const failing: QueryDb = { execute: () => Promise.reject(new Error('no debe llamar')) };
    await expect(queryHostsExport('1h', null, failing)).resolves.toEqual({ rows: 0, hosts: [] });
  });
  it('mapea filas del fake DB', async () => {
    const result = await queryHostsExport('1h', 'dev_1', fakeDb([
      { host_key: 'hk_1', ip: '10.0.0.5', country: 'AR', bytes_in: 100, bytes_out: 50, packets: 12, risk_score: '0.9', first_seen: '2026-01-01T00:00:00.000Z', last_seen: '2026-01-01T01:00:00.000Z' },
    ]));
    expect(result).toMatchObject({ rows: 1, hosts: [{ host_key: 'hk_1', bytes_in: 100 }] });
  });
});

describe('export PDF row limit', () => {
  const alertRows = (count: number) => Array.from({ length: count }, (_, index) => ({
    id: `al_${index}`,
    window_id: 'w_1',
    rule_id: 'r_1',
    severity: 'high',
    title: 't',
    description: null,
    evidence: null,
    created_at: '2026-12-25T12:00:00.000Z',
    status: 'open',
  }));

  it('fija el límite PDF en 2000, separado del tabular', () => {
    expect(EXPORT_PDF_ROW_LIMIT).toBe(2_000);
    expect(EXPORT_PDF_ROW_LIMIT).not.toBe(EXPORT_ROW_LIMIT);
  });

  it('queryAlertsExport devuelve vacío sin device_id sin tocar la base', async () => {
    const failing: QueryDb = { execute: () => Promise.reject(new Error('no debe llamar')) };
    await expect(queryAlertsExport('1h', null, failing)).resolves.toEqual({ rows: 0, alerts: [] });
  });

  it('queryAlertsExport incluye el estado de la alerta', async () => {
    const result = await queryAlertsExport('1h', 'dev_1', fakeDb(alertRows(1)));
    expect(result).toEqual({
      rows: 1,
      alerts: [{
        id: 'al_0',
        window_id: 'w_1',
        rule_id: 'r_1',
        severity: 'high',
        title: 't',
        description: null,
        evidence: null,
        created_at: '2026-12-25T12:00:00.000Z',
        status: 'open',
      }],
    });
  });

  it('acepta hasta el límite PDF (2000) y rechaza 2001', async () => {
    await expect(queryAlertsExport('1h', 'dev_1', fakeDb(alertRows(EXPORT_PDF_ROW_LIMIT)), undefined, undefined, EXPORT_PDF_ROW_LIMIT))
      .resolves.toMatchObject({ rows: 2_000 });
    await expect(queryAlertsExport('1h', 'dev_1', fakeDb(alertRows(EXPORT_PDF_ROW_LIMIT + 1)), undefined, undefined, EXPORT_PDF_ROW_LIMIT))
      .rejects.toBeInstanceOf(ExportTooLargeError);
  });

  it('mantiene el límite tabular de 10000 por defecto', async () => {
    await expect(queryAlertsExport('1h', 'dev_1', fakeDb(alertRows(EXPORT_ROW_LIMIT))))
      .resolves.toMatchObject({ rows: 10_000 });
    await expect(queryAlertsExport('1h', 'dev_1', fakeDb(alertRows(EXPORT_ROW_LIMIT + 1))))
      .rejects.toBeInstanceOf(ExportTooLargeError);
  });
});
