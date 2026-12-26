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
const mockedLimitResponse = vi.mocked(guestRateLimitResponse);

function request(): NextRequest {
  return new NextRequest('http://localhost/api/blocklist-stats');
}

function latest() {
  return {
    timestamp: '2026-12-09T00:28:24Z',
    inbound: {
      raw_total: 100,
      unique_pre_collapse: 80,
      stats: {
        ipv6_count: 5,
        networks_count: 10,
        single_ips_count: 20,
        total_optimized_count: 30,
        top_metrics: { total_ipv4_addresses_covered: 4000, cidr_distribution: { '24': 2 } },
      },
      sources: { 'https://a': 1, 'https://b': 2 },
    },
    outbound: {
      raw_total: 50,
      unique_pre_collapse: 40,
      stats: {
        ipv6_count: 1,
        networks_count: 4,
        single_ips_count: 6,
        total_optimized_count: 9,
        top_metrics: { total_ipv4_addresses_covered: 900, cidr_distribution: { '32': 1 } },
      },
      sources: { 'https://c': 3 },
    },
  };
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

describe('GET /api/blocklist-stats', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    mockedLimit.mockReturnValue({ allowed: true });
    mockedLimitResponse.mockClear();
    admin();
  });

  it('devuelve el resumen cuando upstream responde con la forma esperada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(latest()), { status: 200 })));

    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.inbound.optimized).toBe(30);
    expect(body.inbound.sources).toBe(2);
    expect(body.outbound.ipv4Covered).toBe(900);
  });

  it('devuelve 502 genérico si upstream falla', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 500 })));

    const res = await GET(request());
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.status).toBe('unavailable');
    expect(body.reason).toBe('upstream_error');
    expect(body.inbound).toBeNull();
    expect(body.outbound).toBeNull();
  });

  it('no devuelve ceros silenciosos si la forma es inesperada', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ timestamp: null }), { status: 200 }))
    );

    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('unavailable');
    expect(body.inbound).toBeNull();
    expect(body.outbound).toBeNull();
    expect(JSON.stringify(body)).not.toContain('"rawTotal":0');
  });

  it('no expone el mensaje crudo del error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('secret-internal-detail')));

    const res = await GET(request());
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain('secret-internal-detail');
    expect(text).toContain('unavailable');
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
