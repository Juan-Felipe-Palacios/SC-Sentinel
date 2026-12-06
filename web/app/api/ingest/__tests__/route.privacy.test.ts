// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Privacidad de clase C (AGENTS.md §8) en el límite de ingest web: ninguna IP
// real, MAC ni nombre de host puede quedar en los statements persistidos ni en
// el snapshot saneado. Espejo del test del agente `ot_privacy_class_c.rs`.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const DEVICE_ID = 'dev_privacy_fixture';

const h = vi.hoisted(() => {
  const state: { statements: { text: string; values: unknown[] }[] } = { statements: [] };
  const sqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = { text: strings.join('?'), values };
    state.statements.push(statement);
    return statement;
  };
  const sql = Object.assign(sqlTag, {
    transaction: async (queries: unknown[]) => {
      state.statements = queries as { text: string; values: unknown[] }[];
      return [[{ id: 'bat_test' }]];
    },
  });
  return { state, sql };
});

vi.mock('@neondatabase/serverless', () => ({ neon: () => h.sql }));

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: async () => ({
    valid: true,
    deviceId: 'dev_privacy_fixture',
    deviceName: 'fixture',
    deviceStatus: 'active',
  }),
}));

vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({ limit: async () => [] }),
        }),
      }),
    }),
  },
  flowWindows: { windowId: 'flow_windows.window_id', deviceId: 'flow_windows.device_id', startAt: 'flow_windows.start_at' },
  alerts: { id: 'alerts.id', ruleId: 'alerts.rule_id', windowId: 'alerts.window_id' },
}));

const CANARIES = [
  '203.0.113.7',
  'plc01.planta.local',
  '00:11:22:33:44:55',
  'fe80::1',
  'AA:BB:CC:DD:EE:FF',
  '198.51.100.9',
  '0011.2233.4455',
  'PLC01',
];

function contaminatedSnapshot() {
  return {
    top_hosts: [
      {
        host_key: 'host203.0.113.7',
        ip_display: 'plc01.planta.local',
        country: 'AR',
        bytes_in: 1,
        bytes_out: 2,
        packets: 3,
        risk_score: null,
      },
    ],
    top_ports: [],
    top_countries: [],
    top_asns: [{ asn: 123, asn_org: 'AA:BB:CC:DD:EE:FF', bytes: 1, hosts: 1 }],
    alerts: [
      {
        rule_id: 'cloud_heuristic',
        severity: 'high',
        title: 'Posible túnel desde 203.0.113.7',
        description: 'host plc01.planta.local con MAC 00:11:22:33:44:55, Cisco 0011.2233.4455 y PLC01',
        evidence: { 'peer-198.51.100.9': 'plc01.planta.local' },
      },
    ],
    health: {
      capture_status: 'ok',
      packets_seen: 10,
      packets_dropped: 0,
      parse_errors: 0,
      last_error: 'fallo hacia fe80::1',
    },
    ot: {
      engine: 'port_only',
      capture_mode: 'live',
      truncated: false,
      events: [
        {
          rule: 'ot_new_master',
          host_key: 'a'.repeat(32),
          protocol: 'modbus',
          confidence: 0.9,
          evidence: { peer: '203.0.113.7', mac: '00:11:22:33:44:55' },
          client: 'b'.repeat(32),
          server: 'c'.repeat(32),
        },
      ],
      protocols: [],
      endpoints: [],
    },
  };
}

function envelope(body: Record<string, unknown>) {
  return {
    v: 1,
    device: {
      id: DEVICE_ID,
      agent_version: '0.1.12',
      hostname: 'plc01.planta.local',
      boot_id: 'boot-1',
    },
    window: {
      id: 'win_privacy',
      start: '2026-12-06T00:00:00Z',
      end: '2026-12-06T00:00:30Z',
      duration_ms: 30000,
      sequence: 1,
    },
    snapshot: body,
  };
}

async function post(body: Record<string, unknown>) {
  const raw = JSON.stringify(envelope(body));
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
  ({ POST } = await import('../route'));
});

afterEach(() => {
  delete process.env.DATABASE_URL;
  vi.restoreAllMocks();
});

describe('POST /api/ingest · privacidad clase C (espejo agente)', () => {
  it('el crudo contiene las canarias (control negativo)', () => {
    const raw = JSON.stringify(contaminatedSnapshot());
    for (const c of CANARIES) expect(raw).toContain(c);
  });

  it('no filtra clase C en los statements persistidos', async () => {
    const { status } = await post(contaminatedSnapshot());
    expect(status).toBe(200);

    const persisted = h.state.statements
      .map((s) => s.text + '\n' + JSON.stringify(s.values))
      .join('\n');
    for (const c of CANARIES) {
      expect(persisted).not.toContain(c);
    }
  });

  it('no filtra clase C en el snapshot saneado (ip_display anulado)', async () => {
    await post(contaminatedSnapshot());
    const persisted = h.state.statements
      .map((s) => s.text + '\n' + JSON.stringify(s.values))
      .join('\n');
    expect(persisted).toContain('[dato omitido]');
    expect(persisted).not.toContain('plc01.planta.local');
  });
});
