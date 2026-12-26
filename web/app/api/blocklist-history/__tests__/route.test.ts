// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import { GET } from '../route';

vi.mock('@/lib/auth/resolve', () => ({
  authorize: vi.fn(),
  clientIp: vi.fn(() => '203.0.113.50'),
}));

vi.mock('@/lib/rate-limit/guest', () => ({
  checkGuestRequestLimit: vi.fn(),
  guestRateLimitResponse: vi.fn((retryAfterSeconds?: number) =>
    NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(retryAfterSeconds ?? 1) } }
    )
  ),
}));

vi.mock('@/lib/logging/error', () => ({
  logServerError: vi.fn(),
}));

const mockedAuthorize = vi.mocked(authorize);
const mockedLimit = vi.mocked(checkGuestRequestLimit);

function request(): NextRequest {
  return new NextRequest('http://localhost/api/blocklist-history');
}

function history() {
  return [
    { date: '2026-09-11T23:45:49', timestamp: 1757634349, total_ipv4_addresses_covered: 24247213 },
    { date: '2026-12-10T04:49:51', timestamp: 1765342191, total_ipv4_addresses_covered: 23800192 },
  ];
}

function admin() {
  mockedAuthorize.mockResolvedValue({
    ok: true,
    auth: {
      role: 'admin',
      principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
    },
  });
}

describe('GET /api/blocklist-history', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    mockedLimit.mockReturnValue({ allowed: true });
    admin();
  });

  it('devuelve la serie cuando upstream responde con la forma esperada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(history()), { status: 200 })));

    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.entries).toHaveLength(2);
    expect(body.entries[0].total).toBe(24247213);
  });

  it('devuelve 502 genérico si upstream falla', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 500 })));

    const res = await GET(request());
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBeUndefined();
    expect(body.status).toBe('unavailable');
  });

  it('no devuelve ceros silenciosos si la forma es inesperada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ foo: 1 }), { status: 200 })));

    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('unavailable');
    expect(body.entries).toBeNull();
  });

  it('no expone el mensaje crudo del error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('secret-internal-detail')));

    const res = await GET(request());
    const text = await res.text();
    expect(text).not.toContain('secret-internal-detail');
  });

  it('devuelve 401 sin sesión', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'unauthorized' }, { status: 401 }),
    });

    const res = await GET(request());
    expect(res.status).toBe(401);
  });

  it('devuelve 429 si el guest supera el límite', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: { role: 'guest', guest: {} as never },
    });
    mockedLimit.mockReturnValue({ allowed: false, retryAfterSeconds: 7 });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await GET(request());
    expect(res.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});