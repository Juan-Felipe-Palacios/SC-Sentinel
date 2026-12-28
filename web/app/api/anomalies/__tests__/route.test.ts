// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// /api/anomalies: bandera, RBAC y decisiones.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authorizeMock = vi.fn();
const listMock = vi.fn();
const updateMock = vi.fn();
const resetMock = vi.fn();

vi.mock('@/lib/auth/resolve', () => ({
  authorize: (...args: unknown[]) => authorizeMock(...args),
}));
vi.mock('@/lib/query/anomalies', () => ({
  listAnomalies: (...args: unknown[]) => listMock(...args),
  updateAnomalyDecision: (...args: unknown[]) => updateMock(...args),
  requestBaselineReset: (...args: unknown[]) => resetMock(...args),
}));
vi.mock('@/lib/logging/error', () => ({ logServerError: vi.fn() }));

import { GET } from '../route';
import { PATCH } from '../[id]/route';
import { POST as RESET } from '../reset/route';

const forbidden = {
  ok: false as const,
  response: new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
};
let currentAuth:
  | { ok: true; auth: { role: string; principal: Record<string, unknown> } }
  | typeof forbidden = { ok: true, auth: { role: 'admin', principal: {} } };
let previousFlag: string | undefined;

function req(url: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  authorizeMock.mockReset();
  listMock.mockReset();
  updateMock.mockReset();
  resetMock.mockReset();
  currentAuth = { ok: true, auth: { role: 'admin', principal: {} } };
  authorizeMock.mockImplementation(async (_req: unknown, options?: { requiredRole?: string }) => {
    if (!currentAuth.ok) return currentAuth;
    if (options?.requiredRole === 'admin' && currentAuth.auth.role !== 'admin') return forbidden;
    return currentAuth;
  });
  previousFlag = process.env.FEATURE_ML;
  process.env.FEATURE_ML = '1';
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_ML;
  else process.env.FEATURE_ML = previousFlag;
});

describe('/api/anomalies', () => {
  it('con FEATURE_ML apagada responde 404', async () => {
    delete process.env.FEATURE_ML;
    const res = await GET(req('/api/anomalies'));
    expect(res.status).toBe(404);
    expect(authorizeMock).not.toHaveBeenCalled();
  });

  it('GET permite operator', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    listMock.mockResolvedValue([{ id: 1 }]);
    const res = await GET(req('/api/anomalies'));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ anomalies: [{ id: 1 }] });
  });

  it('PATCH exige admin y valida decision', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    let res = await PATCH(req('/api/anomalies/1', 'PATCH', { decision: 'approved' }), {
      params: Promise.resolve({ id: '1' }),
    });
    expect(res.status).toBe(403);

    currentAuth = { ok: true, auth: { role: 'admin', principal: {} } };
    res = await PATCH(req('/api/anomalies/1', 'PATCH', { decision: 'otra' }), {
      params: Promise.resolve({ id: '1' }),
    });
    expect(res.status).toBe(400);

    updateMock.mockResolvedValue({ id: 1, status: 'approved' });
    res = await PATCH(req('/api/anomalies/1', 'PATCH', { decision: 'approved' }), {
      params: Promise.resolve({ id: '1' }),
    });
    expect(res.status).toBe(200);
  });

  it('POST reset exige admin y devuelve 201', async () => {
    currentAuth = { ok: true, auth: { role: 'operator', principal: {} } };
    let res = await RESET(req('/api/anomalies/reset', 'POST', { device_id: 'dev_1' }));
    expect(res.status).toBe(403);

    currentAuth = { ok: true, auth: { role: 'admin', principal: {} } };
    resetMock.mockResolvedValue({ id: 9 });
    res = await RESET(req('/api/anomalies/reset', 'POST', { device_id: 'dev_1' }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toEqual({ ok: true, id: 9 });
  });
});
