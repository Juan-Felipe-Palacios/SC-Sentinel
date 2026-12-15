// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Pruebas del path de ingest por lotes (SYNC-30): el endpoint acepta
// { windows: [...] } o un array de envelopes y devuelve { results: [...] }.
// Cada ventana inválida se marca `rejected` y no se persiste; las válidas
// se procesan en su propia transacción.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const DEVICE_ID = 'dev_batch_fixture';

const h = vi.hoisted(() => {
  const state: { statements: { text: string; values: unknown[] }[] } = { statements: [] };
  const counters = { dedupCalls: 0 };
  const sqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = { text: strings.join('?'), values };
    state.statements.push(statement);
    return statement;
  };
  const sql = Object.assign(sqlTag, {
    transaction: async (queries: unknown[]) => {
      state.statements = queries as { text: string; values: unknown[] }[];
      return [[{ id: 'bat_test' }], [{ id: 'win_test' }]];
    },
  });
  return { state, sql, counters };
});

vi.mock('@neondatabase/serverless', () => ({ neon: () => h.sql }));

const ai = vi.hoisted(() => ({ schedules: [] as string[] }));
vi.mock('@/lib/ai/after-ingest', () => ({
  scheduleAiAfterIngest: (deviceId: string) => {
    ai.schedules.push(deviceId);
  },
}));

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: async () => ({
    valid: true,
    deviceId: DEVICE_ID,
    deviceName: 'fixture',
    deviceStatus: 'active',
  }),
}));

vi.mock('@/lib/db', () => ({
  db: {
    select: () => {
      h.counters.dedupCalls += 1;
      return {
        from: () => ({
          innerJoin: () => ({
            where: () => ({ limit: async () => [] }),
          }),
        }),
      };
    },
  },
  flowWindows: { windowId: 'flow_windows.window_id', deviceId: 'flow_windows.device_id', startAt: 'flow_windows.start_at' },
  alerts: { id: 'alerts.id', ruleId: 'alerts.rule_id', windowId: 'alerts.window_id' },
}));

function makeEnvelope(windowId: string) {
  return {
    v: 1,
    device: { id: DEVICE_ID, agent_version: '0.1.13', boot_id: 'boot-1' },
    window: {
      id: windowId,
      start: '2026-12-11T00:00:00Z',
      end: '2026-12-11T00:00:30Z',
      duration_ms: 30000,
      sequence: 1,
    },
    snapshot: {
      top_hosts: [],
      top_ports: [],
      top_countries: [],
      top_asns: [],
      alerts: [],
      health: {
        capture_status: 'ok',
        packets_seen: 0,
        packets_dropped: 0,
        parse_errors: 0,
      },
    },
  };
}

async function post(body: unknown) {
  const raw = JSON.stringify(body);
  const request = new NextRequest('http://127.0.0.1/api/ingest', {
    method: 'POST',
    headers: {
      authorization: 'Bearer test-token',
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(raw)),
    },
    body: raw,
  });
  const response = await POST(request);
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

let POST: typeof import('../route').POST;

beforeEach(async () => {
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost/placeholder';
  h.state.statements = [];
  h.counters.dedupCalls = 0;
  ai.schedules = [];
  ({ POST } = await import('../route'));
});

afterEach(() => {
  delete process.env.DATABASE_URL;
  vi.restoreAllMocks();
});

describe('POST /api/ingest · lotes', () => {
  it('un lote de dos ventanas válidas responde 200 con results processed', async () => {
    const body = { windows: [makeEnvelope('win_a'), makeEnvelope('win_b')] };
    const { status, json } = await post(body);
    expect(status).toBe(200);
    expect(Array.isArray(json.results)).toBe(true);
    const results = json.results as { window_id: string; status: string }[];
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ window_id: 'win_a', status: 'processed' });
    expect(results[1]).toMatchObject({ window_id: 'win_b', status: 'processed' });
  });

  it('un lote con ventanas nuevas dispara el análisis IA una vez', async () => {
    const { status } = await post({ windows: [makeEnvelope('win_ai1'), makeEnvelope('win_ai2')] });
    expect(status).toBe(200);
    expect(ai.schedules).toEqual([DEVICE_ID]);
  });

  it('un lote solo con ventanas rechazadas no dispara el análisis IA', async () => {
    const invalid = { ...makeEnvelope('win_bad'), v: 2 } as Record<string, unknown>;
    const { status } = await post({ windows: [invalid] });
    expect(status).toBe(200);
    expect(ai.schedules).toEqual([]);
  });

  it('un lote de dos ventanas hace una sola consulta de dedup', async () => {
    const { status } = await post({ windows: [makeEnvelope('win_d1'), makeEnvelope('win_d2')] });
    expect(status).toBe(200);
    expect(h.counters.dedupCalls).toBe(1);
  });

  it('un array de envelopes (sin wrapper) también se trata como lote', async () => {
    const body = [makeEnvelope('win_x'), makeEnvelope('win_y')];
    const { status, json } = await post(body);
    expect(status).toBe(200);
    const results = json.results as { window_id: string; status: string }[];
    expect(results).toHaveLength(2);
  });

  it('una ventana inválida se marca rejected y las válidas se procesan', async () => {
    const invalid = { ...makeEnvelope('win_bad'), v: 2 } as Record<string, unknown>;
    const body = { windows: [makeEnvelope('win_ok'), invalid] };
    const { status, json } = await post(body);
    expect(status).toBe(200);
    const results = json.results as { window_id: string; status: string; reason?: string }[];
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ window_id: 'win_ok', status: 'processed' });
    expect(results[1].window_id).toBe('win_bad');
    expect(results[1].status).toBe('rejected');
    expect(results[1].reason).toBeDefined();
  });

  it('lote vacío responde 400', async () => {
    const { status } = await post({ windows: [] });
    expect(status).toBe(400);
  });

  it('lote mayor a 10 ventanas responde 400 batch_too_large', async () => {
    const windows = Array.from({ length: 11 }, (_, i) => makeEnvelope(`win_${i}`));
    const { status, json } = await post({ windows });
    expect(status).toBe(400);
    expect(json.error).toBe('batch_too_large');
  });

  it('un envelope único sigue respondiendo { status } (compatibilidad)', async () => {
    const { status, json } = await post(makeEnvelope('win_single'));
    expect(status).toBe(200);
    expect(json.status).toBe('processed');
    expect(json.results).toBeUndefined();
  });

  it('device id que no coincide se marca rejected en lote', async () => {
    const wrong = { ...makeEnvelope('win_wrong'), device: { id: 'dev_other', agent_version: '0.1.13', boot_id: 'boot-1' } };
    const body = { windows: [makeEnvelope('win_ok2'), wrong] };
    const { status, json } = await post(body);
    expect(status).toBe(200);
    const results = json.results as { window_id: string; status: string; reason?: string }[];
    expect(results[0]).toMatchObject({ window_id: 'win_ok2', status: 'processed' });
    expect(results[1]).toMatchObject({ window_id: 'win_wrong', status: 'rejected', reason: 'device_mismatch' });
  });
});
