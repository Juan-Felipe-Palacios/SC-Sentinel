// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Límites de tasa del ingest: la autenticación va primero y el límite de IP
// solo alcanza a los llamadores sin token válido. Un device autenticado se
// rige por ADR-0011 (60 req/min, burst 30), no por el límite de IP de 20/min.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type AuthResult =
  | { valid: true; deviceId: string; deviceName: string; deviceStatus: string }
  | { valid: false; error: 'unauthorized' | 'forbidden'; reason?: string };

const h = vi.hoisted(() => ({
  auth: {
    valid: true,
    deviceId: 'dev_rate_limit_valid',
    deviceName: 'fixture',
    deviceStatus: 'active',
  } as AuthResult,
}));

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: async () => h.auth,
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

vi.mock('@neondatabase/serverless', () => ({
  neon: () => {
    throw new Error('esta prueba no debe abrir conexión a Neon');
  },
}));

function envelope(deviceId: string) {
  return {
    v: 1,
    device: {
      id: deviceId,
      agent_version: '0.1.13',
      boot_id: 'boot-1',
    },
    window: {
      id: 'win_rate_limit',
      start: '2026-12-07T00:00:00Z',
      end: '2026-12-07T00:00:30Z',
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

async function post(ip: string, deviceId: string): Promise<number> {
  const raw = JSON.stringify(envelope(deviceId));
  const request = new NextRequest('http://127.0.0.1/api/ingest', {
    method: 'POST',
    headers: {
      authorization: 'Bearer test-token',
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(raw)),
      'x-vercel-forwarded-for': ip,
    },
    body: raw,
  });
  const response = await POST(request);
  return response.status;
}

let POST: typeof import('../route').POST;

beforeEach(async () => {
  delete process.env.DATABASE_URL;
  process.env.VERCEL = '1';
  ({ POST } = await import('../route'));
});

afterEach(() => {
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  vi.restoreAllMocks();
});

describe('POST /api/ingest · límites de tasa', () => {
  it('un device autenticado no queda limitado por la IP a 20 req/min', async () => {
    h.auth = {
      valid: true,
      deviceId: 'dev_rate_limit_valid',
      deviceName: 'fixture',
      deviceStatus: 'active',
    };
    for (let i = 0; i < 25; i++) {
      expect(await post('198.51.100.10', 'dev_rate_limit_valid')).toBe(200);
    }
  });

  it('el device autenticado conserva 60 req/min con burst 30', async () => {
    h.auth = {
      valid: true,
      deviceId: 'dev_rate_limit_burst',
      deviceName: 'fixture',
      deviceStatus: 'active',
    };
    for (let i = 0; i < 30; i++) {
      expect(await post('198.51.100.11', 'dev_rate_limit_burst')).toBe(200);
    }
    expect(await post('198.51.100.11', 'dev_rate_limit_burst')).toBe(429);
  });

  it('un llamador sin token válido sí queda limitado por IP', async () => {
    h.auth = { valid: false, error: 'unauthorized' };
    for (let i = 0; i < 20; i++) {
      expect(await post('198.51.100.12', 'dev_rate_limit_fixture')).toBe(401);
    }
    expect(await post('198.51.100.12', 'dev_rate_limit_fixture')).toBe(429);
  });
});
