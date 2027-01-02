// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Prueba de la ruta real `/api/ingest` con el bloque aditivo `devices`
// (tarea 2.5, ADR-0043): nunca 4xx por el bloque, se extrae a
// `device_inventory`, se quita de snapshot_json, filtra `reject` y respeta
// la compatibilidad con un agente 0.1.19 sin `devices`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const DEVICE_ID = 'dev_inventory_fixture';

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
      return [[{ id: 'bat_test' }], [{ id: 'win_test' }]];
    },
  });
  return { state, sql };
});

vi.mock('@neondatabase/serverless', () => ({ neon: () => h.sql }));

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: async () => ({
    valid: true,
    deviceId: 'dev_inventory_fixture',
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
  flowWindows: {
    windowId: 'flow_windows.window_id',
    deviceId: 'flow_windows.device_id',
    startAt: 'flow_windows.start_at',
  },
  alerts: { id: 'alerts.id', ruleId: 'alerts.rule_id', windowId: 'alerts.window_id' },
}));

const examples = fileURLToPath(new URL('../../../../../docs/contracts/examples/', import.meta.url));

function snapshot(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(`${examples}${name}`, 'utf-8')) as Record<string, unknown>;
}

function envelope(body: Record<string, unknown>) {
  return {
    v: 1,
    device: {
      id: DEVICE_ID,
      agent_version: '0.2.0',
      boot_id: 'boot-1',
    },
    window: {
      id: 'win_inventory_1',
      start: '2027-01-02T10:00:00Z',
      end: '2027-01-02T10:00:30Z',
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

function inventoryStatements() {
  return h.state.statements.filter((s) => s.text.includes('INSERT INTO device_inventory'));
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

describe('POST /api/ingest · bloque devices (tarea 2.5)', () => {
  it('el agente 0.1.19 sin `devices` sigue en 200 y no toca device_inventory', async () => {
    const { status, json } = await post(snapshot('snapshot-no-inventory.json'));
    expect(status).toBe(200);
    expect(json.status).toBe('processed');
    expect(inventoryStatements()).toHaveLength(0);
  });

  it('el fixture con inventario responde 200, extrae filas y quita devices de snapshot_json', async () => {
    const { status, json } = await post(snapshot('snapshot-with-inventory.json'));
    expect(status).toBe(200);
    expect(json.status).toBe('processed');

    const inventory = inventoryStatements();
    expect(inventory).toHaveLength(1);
    const flat = JSON.stringify(inventory[0].values);
    expect(flat).toContain('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    expect(inventory[0].text).toContain('ON CONFLICT (device_id, device_key) DO UPDATE');
    expect(inventory[0].text).toContain('device_inventory.last_seen < EXCLUDED.last_seen');
    expect(inventory[0].text).toContain('updated_at = now()');
    expect(inventory[0].text).toContain('LEAST(device_inventory.first_seen, EXCLUDED.first_seen)');

    // El snapshot guardado NO contiene el bloque devices.
    const windowStmt = h.state.statements.find((s) => s.text.includes('INSERT INTO flow_windows'));
    expect(windowStmt).toBeDefined();
    const snapshotJson = windowStmt?.values.find(
      (v) => typeof v === 'string' && v.startsWith('{')
    ) as string | undefined;
    expect(snapshotJson).toBeDefined();
    expect(JSON.parse(snapshotJson as string)).not.toHaveProperty('devices');
  });

  it('un bloque devices malformado responde 200 y lo descarta con log', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = snapshot('snapshot-with-inventory.json');
    const malformed = {
      ...base,
      devices: { devices_seen: 1, truncated: false, devices: [{ device_key: 'no-hex' }] },
    };
    const { status, json } = await post(malformed);
    expect(status).toBe(200);
    expect(json.status).toBe('processed');
    expect(inventoryStatements()).toHaveLength(0);
    const logged = errorSpy.mock.calls.map((call) => String(call.join(' '))).join('\n');
    expect(logged).toContain('devices_block_discarded');
  });

  it('un bloque devices que supera 256 KiB responde 200 y se descarta', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = snapshot('snapshot-with-inventory.json');
    const entry = {
      device_key: 'a'.repeat(64),
      ip_display: '192.0.2.1',
      mac: '02:00:00:00:00:01',
      hostname: 'x'.repeat(255),
      oui_vendor: 'Example Networks',
      model: 'm'.repeat(128),
      device_type: 'unknown',
      os_family: 'unknown',
      os_confidence: 'probable',
      type_confidence: 'probable',
      sources: ['arp'],
      first_seen: '2027-01-02T10:00:00Z',
      last_seen: '2027-01-02T10:30:00Z',
    };
    const devices = Array.from({ length: 600 }, () => entry);
    expect(Buffer.byteLength(JSON.stringify({ devices_seen: 600, truncated: true, devices }))).toBeGreaterThan(
      256 * 1024
    );
    const { status } = await post({ ...base, devices: { devices_seen: 600, truncated: true, devices } });
    expect(status).toBe(200);
    expect(inventoryStatements()).toHaveLength(0);
    const logged = errorSpy.mock.calls.map((call) => String(call.join(' '))).join('\n');
    expect(logged).toContain('devices_block_discarded');
  });

  it('las entradas reject se filtran en la nube sin 4xx', async () => {
    const base = snapshot('snapshot-with-inventory.json');
    const block = structuredClone(base.devices) as {
      devices_seen: number;
      truncated: boolean;
      devices: Record<string, unknown>[];
    };
    block.devices_seen = 3;
    block.devices[1].os_confidence = 'reject';
    const { status, json } = await post({ ...base, devices: block });
    expect(status).toBe(200);
    expect(json.status).toBe('processed');
    const inventory = inventoryStatements();
    expect(inventory).toHaveLength(1);
    const flat = JSON.stringify(inventory[0].values);
    expect(flat).toContain('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    expect(flat).not.toContain('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210');
  });

  it('respeta la causa de redacción: campo con causa se persiste null', async () => {
    const base = snapshot('snapshot-with-inventory.json');
    const block = structuredClone(base.devices) as {
      devices_seen: number;
      truncated: boolean;
      devices: Record<string, unknown>[];
    };
    block.devices[0].redaction = { ip_display: 'anonymized', mac: 'anonymized' };
    const { status } = await post({ ...base, devices: block });
    expect(status).toBe(200);
    const inventory = inventoryStatements();
    expect(inventory).toHaveLength(1);
    const flat = JSON.stringify(inventory[0].values);
    expect(flat).not.toContain('192.0.2.10');
    expect(flat).not.toContain('02:00:00:00:00:10');
  });
});
