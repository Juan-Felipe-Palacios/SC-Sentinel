// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// /api/alert-rules: bandera, RBAC y CRUD admin/operator.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authorizeMock = vi.fn();
const listMock = vi.fn();
const createMock = vi.fn();
const getMock = vi.fn();
const updateMock = vi.fn();
const deleteMock = vi.fn();
const logServerErrorMock = vi.fn();

vi.mock('@/lib/auth/resolve', () => ({
  authorize: (...args: unknown[]) => authorizeMock(...args),
}));
vi.mock('@/lib/alerts/rules', async () => {
  const actual = await vi.importActual<typeof import('@/lib/alerts/rules')>('@/lib/alerts/rules');
  return {
    ...actual,
    listAlertRules: (...args: unknown[]) => listMock(...args),
    createAlertRule: (...args: unknown[]) => createMock(...args),
    getAlertRule: (...args: unknown[]) => getMock(...args),
    updateAlertRule: (...args: unknown[]) => updateMock(...args),
    deleteAlertRule: (...args: unknown[]) => deleteMock(...args),
  };
});
vi.mock('@/lib/logging/error', () => ({
  logServerError: (...args: unknown[]) => logServerErrorMock(...args),
}));

import { GET, POST } from '../route';
import { DELETE, GET as GET_ONE, PATCH } from '../[id]/route';

const forbidden = {
  ok: false as const,
  response: new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
};
let currentAuth:
  | { ok: true; auth: { role: string; principal: Record<string, unknown> } }
  | typeof forbidden = { ok: true, auth: { role: 'admin', principal: {} } };;
let previousFlag: string | undefined;

function req(url: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  authorizeMock.mockReset();
  currentAuth = { ok: true, auth: { role: 'admin', principal: {} } };
  authorizeMock.mockImplementation(async (_req: unknown, options?: { requiredRole?: string }) => {
    if (!currentAuth.ok) return currentAuth;
    if (options?.requiredRole === 'admin' && currentAuth.auth.role !== 'admin') return forbidden;
    return currentAuth;
  });
  listMock.mockReset();
  createMock.mockReset();
  getMock.mockReset();
  updateMock.mockReset();
  deleteMock.mockReset();
  logServerErrorMock.mockReset();
  previousFlag = process.env.FEATURE_ALERT_RULES;
  process.env.FEATURE_ALERT_RULES = '1';
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_ALERT_RULES;
  else process.env.FEATURE_ALERT_RULES = previousFlag;
});

describe('/api/alert-rules', () => {
  it('con la bandera apagada responde 404', async () => {
    delete process.env.FEATURE_ALERT_RULES;
    const res = await GET(req('/api/alert-rules'));
    expect(res.status).toBe(404);
    expect(authorizeMock).not.toHaveBeenCalled();
  });

  it('GET permite operator y devuelve reglas', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    listMock.mockResolvedValue([{ id: 1, name: 'R' }]);
    const res = await GET(req('/api/alert-rules'));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ rules: [{ id: 1, name: 'R' }] });
    expect(authorizeMock).toHaveBeenCalledWith(expect.anything(), {
      requiredRole: 'operator',
      allowGuest: false,
    });
  });

  it('POST exige admin y valida el DSL', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    let res = await POST(req('/api/alert-rules', 'POST', {}));
    expect(res.status).toBe(403);

    currentAuth = { ok: true, auth: { role: 'admin', principal: {} } };
    res = await POST(req('/api/alert-rules', 'POST', { name: 'R' }));
    expect(res.status).toBe(400);

    createMock.mockResolvedValue({ id: 1, name: 'R' });
    res = await POST(
      req('/api/alert-rules', 'POST', {
        name: 'R',
        severity: 'high',
        condition: { all: [{ field: 'severity', op: 'eq', value: 'high' }] },
      })
    );
    expect(res.status).toBe(201);
  });

  it('POST devuelve 400 al superar 50 reglas', async () => {
    const { AlertRuleLimitError } = await vi.importActual<typeof import('@/lib/alerts/rules')>(
      '@/lib/alerts/rules'
    );
    createMock.mockRejectedValue(new AlertRuleLimitError());
    const res = await POST(
      req('/api/alert-rules', 'POST', {
        name: 'R51',
        severity: 'high',
        condition: { all: [{ field: 'severity', op: 'eq', value: 'high' }] },
      })
    );
    expect(res.status).toBe(400);
  });
});

describe('/api/alert-rules/[id]', () => {
  it('GET devuelve 404 si no existe', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    getMock.mockResolvedValue(null);
    const res = await GET_ONE(req('/api/alert-rules/5'), params('5'));
    expect(res.status).toBe(404);
  });

  it('PATCH y DELETE exigen admin', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    let res = await PATCH(req('/api/alert-rules/1', 'PATCH', { enabled: false }), params('1'));
    expect(res.status).toBe(403);
    res = await DELETE(req('/api/alert-rules/1', 'DELETE'), params('1'));
    expect(res.status).toBe(403);

    currentAuth = { ok: true, auth: { role: 'admin', principal: {} } };
    updateMock.mockResolvedValue({ id: 1, enabled: false });
    res = await PATCH(req('/api/alert-rules/1', 'PATCH', { enabled: false }), params('1'));
    expect(res.status).toBe(200);

    deleteMock.mockResolvedValue(true);
    res = await DELETE(req('/api/alert-rules/1', 'DELETE'), params('1'));
    expect(res.status).toBe(200);
  });

  it('rechaza id inválido con 404', async () => {
    const res = await DELETE(req('/api/alert-rules/abc', 'DELETE'), params('abc'));
    expect(res.status).toBe(404);
  });
});
