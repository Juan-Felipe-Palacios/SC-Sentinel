// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/ingest/siem/poll: bandera, auth por Bearer de device y eventos propios.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authMock = vi.fn();
const queryRowsMock = vi.fn();
const logServerErrorMock = vi.fn();

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: (...args: unknown[]) => authMock(...args),
}));
vi.mock('@/lib/query/db-rows', () => ({
  defaultQueryDb: {},
  queryRows: (...args: unknown[]) => queryRowsMock(...args),
}));
vi.mock('@/lib/logging/error', () => ({
  logServerError: (...args: unknown[]) => logServerErrorMock(...args),
}));

import { GET } from '../poll/route';

let previousFlag: string | undefined;

function req(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/ingest/siem/poll', { headers });
}

/** Recolecta los parámetros incrustados en una consulta SQL de drizzle. */
function queryValues(node: unknown, acc: unknown[] = []): unknown[] {
  if (typeof node !== 'object' || node === null) return acc;
  if ('queryChunks' in node) {
    for (const chunk of (node as { queryChunks: unknown[] }).queryChunks) {
      if (typeof chunk === 'string') acc.push(chunk);
      else queryValues(chunk, acc);
    }
  }
  return acc;
}

beforeEach(() => {
  authMock.mockReset();
  queryRowsMock.mockReset();
  logServerErrorMock.mockReset();
  previousFlag = process.env.FEATURE_SIEM;
  process.env.FEATURE_SIEM = '1';
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_SIEM;
  else process.env.FEATURE_SIEM = previousFlag;
});

describe('GET /api/ingest/siem/poll', () => {
  it('con FEATURE_SIEM apagada responde 404', async () => {
    delete process.env.FEATURE_SIEM;
    const response = await GET(req());
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'not_found', feature: 'FEATURE_SIEM' });
    expect(authMock).not.toHaveBeenCalled();
  });

  it('responde 401 sin token válido', async () => {
    authMock.mockResolvedValue({ valid: false, error: 'unauthorized' });
    const response = await GET(req());
    expect(response.status).toBe(401);
    expect(queryRowsMock).not.toHaveBeenCalled();
  });

  it('responde 403 si el device está prohibido', async () => {
    authMock.mockResolvedValue({ valid: false, error: 'forbidden' });
    const response = await GET(req());
    expect(response.status).toBe(403);
    expect(queryRowsMock).not.toHaveBeenCalled();
  });

  it('devuelve los eventos del device y los marca en vuelo', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    queryRowsMock
      .mockResolvedValueOnce([
        { id: 7, event_type: 'alert.created', payload: { type: 'alert.created' } },
      ])
      .mockResolvedValueOnce([]);

    const response = await GET(req({ authorization: 'Bearer tok' }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      events: [{ id: 7, event_type: 'alert.created', payload: { type: 'alert.created' } }],
    });
    expect(authMock).toHaveBeenCalledWith('Bearer tok');
    expect(queryRowsMock).toHaveBeenCalledTimes(2);
    expect(queryValues(queryRowsMock.mock.calls[0]![1])).toContain('dev_1');
  });

  it('sin eventos no actualiza nada', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    queryRowsMock.mockResolvedValueOnce([]);

    const response = await GET(req({ authorization: 'Bearer tok' }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ events: [] });
    expect(queryRowsMock).toHaveBeenCalledTimes(1);
  });

  it('un fallo de base responde 500', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    queryRowsMock.mockRejectedValueOnce(new Error('db down'));

    const response = await GET(req({ authorization: 'Bearer tok' }));
    expect(response.status).toBe(500);
    expect(logServerErrorMock).toHaveBeenCalledWith('siem_poll_failed', expect.any(Error));
    await expect(response.json()).resolves.toEqual({ error: 'internal_error' });
  });
});
