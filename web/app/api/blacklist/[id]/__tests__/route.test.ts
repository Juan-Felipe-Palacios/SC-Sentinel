// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { deleteManagedEntry } from '@/lib/query/blacklist-managed';
import { DELETE } from '../route';

vi.mock('@/lib/auth/resolve', () => ({ authorize: vi.fn() }));
vi.mock('@/lib/query/blacklist-managed', () => ({ deleteManagedEntry: vi.fn() }));

const mockedAuthorize = vi.mocked(authorize);
const mockedDelete = vi.mocked(deleteManagedEntry);

function context(id = 'ble_1') {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  mockedAuthorize.mockReset();
  mockedDelete.mockReset();
});

describe('DELETE /api/blacklist/[id]', () => {
  it('rechaza al visitante con 403', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'forbidden' }, { status: 403 }),
    });

    const response = await DELETE(new NextRequest('http://localhost/api/blacklist/ble_1'), context());

    expect(response.status).toBe(403);
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('borra la entrada del device indicado', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'admin',
        principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
      },
    });
    mockedDelete.mockResolvedValue(true);

    const response = await DELETE(
      new NextRequest('http://localhost/api/blacklist/ble_1?device_id=dev_1'),
      context()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true, id: 'ble_1' });
    expect(mockedDelete).toHaveBeenCalledWith('ble_1', 'dev_1');
  });

  it('exige device_id para acotar el borrado', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'admin',
        principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
      },
    });

    const response = await DELETE(new NextRequest('http://localhost/api/blacklist/ble_1'), context());

    expect(response.status).toBe(400);
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('devuelve 404 si la entrada no existe', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'admin',
        principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
      },
    });
    mockedDelete.mockResolvedValue(false);

    const response = await DELETE(
      new NextRequest('http://localhost/api/blacklist/ble_x?device_id=dev_1'),
      context('ble_x')
    );

    expect(response.status).toBe(404);
  });
});
