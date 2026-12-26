// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Matriz RBAC de Fase 1: cada route handler pasa exactamente la opción
// requiredRole/allowGuest a authorize; las decisiones 401/403/200 se prueban en
// lib/auth/__tests__/resolve.test.ts y en los tests de cada ruta.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authorizeMock = vi.fn();

vi.mock('@/lib/auth/resolve', () => ({
  authorize: (...args: unknown[]) => authorizeMock(...args),
  clientIp: () => '127.0.0.1',
}));

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: vi.fn(),
}));

const listDevicesMock = vi.fn();

vi.mock('@/lib/query/blacklist-managed', () => ({
  managedEntriesMeta: vi.fn(async () => ({ count: 0, updated_at: null })),
  managedBlacklistEtag: vi.fn(() => 'etag-test'),
  listManagedEntriesPage: vi.fn(async () => ({ entries: [], nextCursor: null })),
  listManagedEntries: vi.fn(),
  createManagedEntry: vi.fn(),
}));

vi.mock('@/lib/query/devices', () => ({
  listDevices: (...args: unknown[]) => listDevicesMock(...args),
  getDeviceById: vi.fn(),
}));

import { authenticateDeviceToken } from '@/lib/auth/device';

const mockedDeviceAuth = vi.mocked(authenticateDeviceToken);

function deniedResponse() {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

function req(
  path: string,
  init?: ConstructorParameters<typeof NextRequest>[1]
): NextRequest {
  return new NextRequest(`http://localhost${path}`, init);
}

const ADMIN = { requiredRole: 'admin', allowGuest: false } as const;
const OPERATOR_NO_GUEST = { requiredRole: 'operator', allowGuest: false } as const;
const OPERATOR_GUEST = { requiredRole: 'operator', allowGuest: true } as const;

type RouteCase = {
  name: string;
  expected: { requiredRole: 'admin' | 'operator'; allowGuest: boolean };
  call: () => Promise<{ request: NextRequest; response: Response }>;
};

const idContext = (id: string) => ({ params: Promise.resolve({ id }) });

const routeCases: RouteCase[] = [
  {
    name: 'GET /api/operators',
    expected: ADMIN,
    call: async () => {
      const { GET } = await import('../operators/route');
      const request = req('/api/operators');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'POST /api/blacklist',
    expected: ADMIN,
    call: async () => {
      const { POST } = await import('../blacklist/route');
      const request = req('/api/blacklist', { method: 'POST', body: '{}' });
      return { request, response: await POST(request) };
    },
  },
  {
    name: 'DELETE /api/blacklist/[id]',
    expected: ADMIN,
    call: async () => {
      const { DELETE } = await import('../blacklist/[id]/route');
      const request = req('/api/blacklist/b1?device_id=d1', { method: 'DELETE' });
      return { request, response: await DELETE(request, idContext('b1')) };
    },
  },
  {
    name: 'GET /api/devices',
    expected: ADMIN,
    call: async () => {
      const { GET } = await import('../devices/route');
      const request = req('/api/devices');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/devices?fields=id,name',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { GET } = await import('../devices/route');
      const request = req('/api/devices?fields=id,name');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'POST /api/devices/enroll',
    expected: ADMIN,
    call: async () => {
      const { POST } = await import('../devices/enroll/route');
      const request = req('/api/devices/enroll', { method: 'POST', body: '{}' });
      return { request, response: await POST(request) };
    },
  },
  {
    name: 'DELETE /api/devices/[id]',
    expected: ADMIN,
    call: async () => {
      const { DELETE } = await import('../devices/[id]/route');
      const request = req('/api/devices/d1', { method: 'DELETE' });
      return { request, response: await DELETE(request, idContext('d1')) };
    },
  },
  {
    name: 'POST /api/devices/[id]/rotate',
    expected: ADMIN,
    call: async () => {
      const { POST } = await import('../devices/[id]/rotate/route');
      const request = req('/api/devices/d1/rotate', { method: 'POST' });
      return { request, response: await POST(request, idContext('d1')) };
    },
  },
  {
    name: 'GET /api/devices/[id]/ot-assets',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { GET } = await import('../devices/[id]/ot-assets/route');
      const request = req('/api/devices/d1/ot-assets');
      return { request, response: await GET(request, idContext('d1')) };
    },
  },
  {
    name: 'GET /api/trust',
    expected: ADMIN,
    call: async () => {
      const { GET } = await import('../trust/route');
      const request = req('/api/trust');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'POST /api/trust',
    expected: ADMIN,
    call: async () => {
      const { POST } = await import('../trust/route');
      const request = req('/api/trust', { method: 'POST', body: '{}' });
      return { request, response: await POST(request) };
    },
  },
  {
    name: 'DELETE /api/trust',
    expected: ADMIN,
    call: async () => {
      const { DELETE } = await import('../trust/route');
      const request = req('/api/trust?id=t1', { method: 'DELETE' });
      return { request, response: await DELETE(request) };
    },
  },
  {
    name: 'POST /api/trust/[id]/rotate',
    expected: ADMIN,
    call: async () => {
      const { POST } = await import('../trust/[id]/rotate/route');
      const request = req('/api/trust/t1/rotate', { method: 'POST' });
      return { request, response: await POST(request, idContext('t1')) };
    },
  },
  {
    name: 'GET /api/trust/access',
    expected: ADMIN,
    call: async () => {
      const { GET } = await import('../trust/access/route');
      const request = req('/api/trust/access');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/query',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { GET } = await import('../query/route');
      const request = req('/api/query?metric=alerts&range=24h');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/export',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { GET } = await import('../export/route');
      const request = req('/api/export?metric=alerts&range=24h&format=csv');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/trends',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { GET } = await import('../trends/route');
      const request = req('/api/trends?range=30d');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/export/stats',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { GET } = await import('../export/stats/route');
      const request = req('/api/export/stats');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'POST /api/chat',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { POST } = await import('../chat/route');
      const request = req('/api/chat', { method: 'POST', body: '{}' });
      return { request, response: await POST(request) };
    },
  },
  {
    name: 'GET /api/chat/history',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { GET } = await import('../chat/history/route');
      const request = req('/api/chat/history');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'DELETE /api/chat/history/[id]',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { DELETE } = await import('../chat/history/[id]/route');
      const request = req('/api/chat/history/c1', { method: 'DELETE' });
      return { request, response: await DELETE(request, idContext('c1')) };
    },
  },
  {
    name: 'GET /api/alerts/[id]',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { GET } = await import('../alerts/[id]/route');
      const request = req('/api/alerts/a1');
      return { request, response: await GET(request, idContext('a1')) };
    },
  },
  {
    name: 'PATCH /api/alerts/[id]',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { PATCH } = await import('../alerts/[id]/route');
      const request = req('/api/alerts/a1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'acknowledge' }),
      });
      return { request, response: await PATCH(request, idContext('a1')) };
    },
  },
  {
    name: 'POST /api/ai/analyze',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { POST } = await import('../ai/analyze/route');
      const request = req('/api/ai/analyze', { method: 'POST', body: '{}' });
      return { request, response: await POST(request) };
    },
  },
  {
    name: 'GET /api/blacklist',
    expected: OPERATOR_NO_GUEST,
    call: async () => {
      const { GET } = await import('../blacklist/route');
      const request = req('/api/blacklist?device_id=d1');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/blocklist-history',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { GET } = await import('../blocklist-history/route');
      const request = req('/api/blocklist-history');
      return { request, response: await GET(request) };
    },
  },
  {
    name: 'GET /api/blocklist-stats',
    expected: OPERATOR_GUEST,
    call: async () => {
      const { GET } = await import('../blocklist-stats/route');
      const request = req('/api/blocklist-stats');
      return { request, response: await GET(request) };
    },
  },
];

describe('RBAC Fase 1 — wiring de route handlers', () => {
  beforeEach(() => {
    authorizeMock.mockReset();
    authorizeMock.mockResolvedValue({ ok: false, response: deniedResponse() });
    mockedDeviceAuth.mockReset();
    listDevicesMock.mockReset();
  });

  it.each(routeCases)('$name llama authorize con el rol esperado', async (item) => {
    const { request, response } = await item.call();

    expect(response.status).toBe(401);
    expect(authorizeMock).toHaveBeenCalledTimes(1);
    expect(authorizeMock).toHaveBeenCalledWith(request, item.expected);
  }, 30000);

  it('PATCH /api/alerts/[id] con operator devuelve 403 al asignar responsable', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      auth: {
        role: 'operator',
        principal: {
          kind: 'operator',
          operatorId: 'op_1',
          name: 'Operadora',
          email: 'operadora@example.com',
          access: 'operator',
        },
      },
    });
    const { PATCH } = await import('../alerts/[id]/route');
    const request = req('/api/alerts/a1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'assign', assignee_operator_id: 'op_2' }),
    });

    const response = await PATCH(request, idContext('a1'));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: 'forbidden' });
  });

  it('GET /api/devices?fields=id,name devuelve activos ordenados por nombre (operator)', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      auth: {
        role: 'operator',
        principal: {
          kind: 'operator',
          operatorId: 'op_1',
          name: 'Operadora',
          email: 'operadora@example.com',
          access: 'operator',
        },
      },
    });
    listDevicesMock.mockResolvedValue([
      { id: 'd2', name: 'zeta', status: 'enrolled_pending', enrolled_at: '', last_seen_at: null },
      { id: 'd3', name: null, status: 'active', enrolled_at: '', last_seen_at: null },
      { id: 'd1', name: 'alfa', status: 'active', enrolled_at: '', last_seen_at: null },
      { id: 'd4', name: 'revocado', status: 'revoked', enrolled_at: '', last_seen_at: null },
    ]);
    const { GET } = await import('../devices/route');
    const request = req('/api/devices?fields=id,name');

    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(authorizeMock).toHaveBeenCalledWith(request, OPERATOR_NO_GUEST);
    await expect(response.json()).resolves.toEqual({
      devices: [
        { id: 'd3', name: null },
        { id: 'd1', name: 'alfa' },
        { id: 'd2', name: 'zeta' },
      ],
    });
  });

  it('GET /api/devices?fields=id,name rechaza campos inválidos y más de 20 devices', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      auth: {
        role: 'admin',
        principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
      },
    });
    const { GET } = await import('../devices/route');

    const badFields = await GET(req('/api/devices?fields=id,status'));
    expect(badFields.status).toBe(400);
    expect(authorizeMock).toHaveBeenLastCalledWith(expect.anything(), OPERATOR_NO_GUEST);

    listDevicesMock.mockResolvedValue(
      Array.from({ length: 21 }, (_, index) => ({
        id: `d${index}`,
        name: `device-${index}`,
        status: 'active',
        enrolled_at: '',
        last_seen_at: null,
      }))
    );
    const tooMany = await GET(req('/api/devices?fields=id,name'));
    expect(tooMany.status).toBe(400);
  });

  it('GET /api/devices sin fields exige admin', async () => {
    const { GET } = await import('../devices/route');
    const request = req('/api/devices');
    const response = await GET(request);
    expect(response.status).toBe(401);
    expect(authorizeMock).toHaveBeenCalledWith(request, ADMIN);
  });

  it('GET /api/devices/[id]/ot-assets rechaza guest con device ajeno', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      auth: {
        role: 'guest',
        guest: { deviceId: 'dev_demo', expiresAt: 9999999999 },
      },
    });
    const { GET } = await import('../devices/[id]/ot-assets/route');
    const response = await GET(req('/api/devices/otro/ot-assets'), idContext('otro'));
    expect(response.status).toBe(403);
    expect(listDevicesMock).not.toHaveBeenCalled();
  });

  it('GET /api/devices/[id]/blacklist usa Bearer de device y no llama authorize', async () => {
    mockedDeviceAuth.mockResolvedValue({ valid: true, deviceId: 'd1' });
    const { GET } = await import('../devices/[id]/blacklist/route');
    const request = req('/api/devices/d1/blacklist', {
      headers: { authorization: 'Bearer token-device' },
    });

    const response = await GET(request, idContext('d1'));
    expect(response.status).toBe(200);
    expect(mockedDeviceAuth).toHaveBeenCalledWith('Bearer token-device');
    expect(authorizeMock).not.toHaveBeenCalled();
  });
});
