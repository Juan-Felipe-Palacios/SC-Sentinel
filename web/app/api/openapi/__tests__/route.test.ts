// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// /api/openapi: admin-only, Content-Type YAML y bandera (Fase 11).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authorizeMock = vi.fn();

vi.mock('@/lib/auth/resolve', () => ({
  authorize: (...args: unknown[]) => authorizeMock(...args),
}));
vi.mock('@/lib/logging/error', () => ({ logServerError: vi.fn() }));

import { GET } from '../route';

function req(): NextRequest {
  return new NextRequest('http://localhost/api/openapi');
}

let previousFlag: string | undefined;

beforeEach(() => {
  authorizeMock.mockReset();
  previousFlag = process.env.FEATURE_OPENAPI;
  process.env.FEATURE_OPENAPI = '1';
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_OPENAPI;
  else process.env.FEATURE_OPENAPI = previousFlag;
});

describe('/api/openapi', () => {
  it('con FEATURE_OPENAPI apagada responde 404', async () => {
    delete process.env.FEATURE_OPENAPI;
    const res = await GET(req());
    expect(res.status).toBe(404);
    expect(authorizeMock).not.toHaveBeenCalled();
  });

  it('operator y guest reciben 403', async () => {
    for (const role of ['operator', 'guest']) {
      authorizeMock.mockResolvedValue({
        ok: false,
        response: new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
      });
      const res = await GET(req());
      expect(res.status).toBe(403);
      expect(authorizeMock).toHaveBeenCalledWith(expect.anything(), {
        requiredRole: 'admin',
        allowGuest: false,
      });
      void role;
    }
  });

  it('admin recibe el YAML con application/yaml', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      auth: { role: 'admin', principal: { kind: 'admin', sub: 'admin' } },
    });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/yaml');
    expect(res.headers.get('cache-control')).toContain('private');
    const text = await res.text();
    expect(text).toContain('openapi: 3.1.0');
    expect(text).not.toContain('x-sc-admin-secret');
  });
});
