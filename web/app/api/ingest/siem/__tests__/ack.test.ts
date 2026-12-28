// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/ingest/siem/ack: bandera, auth por Bearer de device y confirmaciones.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authMock = vi.fn();
const recordSiemAckMock = vi.fn();
const logServerErrorMock = vi.fn();

vi.mock('@/lib/auth/device', () => ({
  authenticateDeviceToken: (...args: unknown[]) => authMock(...args),
}));
vi.mock('@/lib/siem/outbox', () => ({
  recordSiemAck: (...args: unknown[]) => recordSiemAckMock(...args),
}));
vi.mock('@/lib/logging/error', () => ({
  logServerError: (...args: unknown[]) => logServerErrorMock(...args),
}));

import { POST } from '../ack/route';

let previousFlag: string | undefined;

function req(body: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/ingest/siem/ack', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
}

beforeEach(() => {
  authMock.mockReset();
  recordSiemAckMock.mockReset();
  logServerErrorMock.mockReset();
  previousFlag = process.env.FEATURE_SIEM;
  process.env.FEATURE_SIEM = '1';
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_SIEM;
  else process.env.FEATURE_SIEM = previousFlag;
});

describe('POST /api/ingest/siem/ack', () => {
  it('con FEATURE_SIEM apagada responde 404', async () => {
    delete process.env.FEATURE_SIEM;
    const response = await POST(req('{}'));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'not_found', feature: 'FEATURE_SIEM' });
    expect(authMock).not.toHaveBeenCalled();
  });

  it('responde 401 sin token válido', async () => {
    authMock.mockResolvedValue({ valid: false, error: 'unauthorized' });
    const response = await POST(req('{}'));
    expect(response.status).toBe(401);
    expect(recordSiemAckMock).not.toHaveBeenCalled();
  });

  it('responde 403 si el device está prohibido', async () => {
    authMock.mockResolvedValue({ valid: false, error: 'forbidden' });
    const response = await POST(req('{}'));
    expect(response.status).toBe(403);
    expect(recordSiemAckMock).not.toHaveBeenCalled();
  });

  it('rechaza JSON inválido con 400', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    const response = await POST(req('not-json'));
    expect(response.status).toBe(400);
    expect(recordSiemAckMock).not.toHaveBeenCalled();
  });

  it('registra cada resultado y normaliza estado', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    recordSiemAckMock.mockResolvedValue(undefined);

    const response = await POST(
      req(
        JSON.stringify({
          results: [
            { id: 1, status: 'sent' },
            { id: 2, status: 'failed', error: 'timeout' },
            { id: 3, status: 'weird' },
          ],
        }),
        { authorization: 'Bearer tok' }
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(authMock).toHaveBeenCalledWith('Bearer tok');
    expect(recordSiemAckMock).toHaveBeenCalledTimes(3);
    expect(recordSiemAckMock).toHaveBeenNthCalledWith(1, {
      id: 1,
      status: 'sent',
      error: undefined,
      deviceId: 'dev_1',
    });
    expect(recordSiemAckMock).toHaveBeenNthCalledWith(2, {
      id: 2,
      status: 'failed',
      error: 'timeout',
      deviceId: 'dev_1',
    });
    expect(recordSiemAckMock).toHaveBeenNthCalledWith(3, {
      id: 3,
      status: 'failed',
      error: undefined,
      deviceId: 'dev_1',
    });
  });

  it('sin results responde ok sin escribir', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    const response = await POST(req('{}', { authorization: 'Bearer tok' }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(recordSiemAckMock).not.toHaveBeenCalled();
  });

  it('un fallo de base responde 500', async () => {
    authMock.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    recordSiemAckMock.mockRejectedValueOnce(new Error('db down'));

    const response = await POST(
      req(JSON.stringify({ results: [{ id: 1, status: 'sent' }] }), {
        authorization: 'Bearer tok',
      })
    );
    expect(response.status).toBe(500);
    expect(logServerErrorMock).toHaveBeenCalledWith('siem_ack_failed', expect.any(Error));
    await expect(response.json()).resolves.toEqual({ error: 'internal_error' });
  });
});
