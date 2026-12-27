// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/devices: listado admin y contrato `fields=id,name` de Fase 5.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { DeviceRecord } from '@/lib/query/devices';

const authorizeMock = vi.fn();
const listDevicesMock = vi.fn();
const logServerErrorMock = vi.fn();

vi.mock('@/lib/auth/resolve', () => ({
  authorize: (...args: unknown[]) => authorizeMock(...args),
}));

vi.mock('@/lib/query/devices', () => ({
  listDevices: (...args: unknown[]) => listDevicesMock(...args),
}));

vi.mock('@/lib/logging/error', () => ({
  logServerError: (...args: unknown[]) => logServerErrorMock(...args),
}));

import { GET } from '../route';

function req(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`);
}

function device(id: string, name: string | null, status = 'active'): DeviceRecord {
  return {
    id,
    name,
    status,
    enrolled_at: '2026-12-01T00:00:00.000Z',
    last_seen_at: '2026-12-26T00:00:00.000Z',
  };
}

const ADMIN_AUTH = {
  ok: true,
  auth: {
    role: 'admin',
    principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
  },
};

describe('GET /api/devices', () => {
  beforeEach(() => {
    authorizeMock.mockReset();
    listDevicesMock.mockReset();
    logServerErrorMock.mockReset();
    authorizeMock.mockResolvedValue(ADMIN_AUTH);
  });

  it('sin fields es admin-only y devuelve el listado completo', async () => {
    listDevicesMock.mockResolvedValue([device('dev_a', 'Alfa')]);
    const response = await GET(req('/api/devices'));
    expect(response.status).toBe(200);
    expect(authorizeMock).toHaveBeenCalledWith(expect.anything(), {
      requiredRole: 'admin',
      allowGuest: false,
    });
    await expect(response.json()).resolves.toEqual({
      devices: [device('dev_a', 'Alfa')],
    });
    expect(response.headers.get('Cache-Control')).toBe('no-store, max-age=0');
  });

  it('fields=id,name permite operator, excluye revocados y ordena por nombre', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      auth: { role: 'operator', principal: { kind: 'operator', operatorId: 'op_1' } },
    });
    listDevicesMock.mockResolvedValue([
      device('dev_z', 'zeta'),
      device('dev_r', 'revocado', 'revoked'),
      device('dev_a', 'alfa'),
      device('dev_b', 'beta'),
    ]);

    const response = await GET(req('/api/devices?fields=id,name'));

    expect(response.status).toBe(200);
    expect(authorizeMock).toHaveBeenCalledWith(expect.anything(), {
      requiredRole: 'operator',
      allowGuest: false,
    });
    await expect(response.json()).resolves.toEqual({
      devices: [
        { id: 'dev_a', name: 'alfa' },
        { id: 'dev_b', name: 'beta' },
        { id: 'dev_z', name: 'zeta' },
      ],
    });
  });

  it('fields=id,name admite hasta 20 activos', async () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      device(`dev_${String(i).padStart(2, '0')}`, `D${String(i).padStart(2, '0')}`)
    );
    listDevicesMock.mockResolvedValue(rows);
    const response = await GET(req('/api/devices?fields=id,name'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { devices: Array<{ id: string; name: string }> };
    expect(body.devices).toHaveLength(20);
  });

  it('fields=id,name rechaza más de 20 devices activos con 400', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => device(`dev_${i}`, `D${i}`));
    listDevicesMock.mockResolvedValue(rows);
    const response = await GET(req('/api/devices?fields=id,name'));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'bad_request',
      message: 'fields=id,name admite como máximo 20 devices.',
    });
  });

  it('rechaza un valor de fields distinto de id,name con 400', async () => {
    const response = await GET(req('/api/devices?fields=id,status'));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'bad_request',
      message: 'fields solo admite id,name.',
    });
    expect(listDevicesMock).not.toHaveBeenCalled();
  });

  it('propaga la respuesta de authorize (guest o sin sesión) sin listar', async () => {
    authorizeMock.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'forbidden' }, { status: 403 }),
    });
    const response = await GET(req('/api/devices?fields=id,name'));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'forbidden' });
    expect(listDevicesMock).not.toHaveBeenCalled();
  });

  it('un fallo de base responde 500 internal_error', async () => {
    listDevicesMock.mockRejectedValue(new Error('db down'));
    const response = await GET(req('/api/devices?fields=id,name'));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'internal_error' });
    expect(logServerErrorMock).toHaveBeenCalled();
  });
});
