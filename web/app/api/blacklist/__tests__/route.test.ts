// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { createManagedEntry, listManagedEntries } from '@/lib/query/blacklist-managed';
import { GET, POST } from '../route';

vi.mock('@/lib/auth/resolve', () => ({ authorize: vi.fn() }));

vi.mock('@/lib/query/blacklist-managed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/query/blacklist-managed')>();
  return { ...actual, createManagedEntry: vi.fn(), listManagedEntries: vi.fn() };
});

const mockedAuthorize = vi.mocked(authorize);
const mockedList = vi.mocked(listManagedEntries);
const mockedCreate = vi.mocked(createManagedEntry);

const entry = {
  id: 'ble_1',
  device_id: 'dev_1',
  ip_or_cidr: '203.0.113.7',
  source: 'manual',
  note: null,
  created_at: '2026-12-10T00:00:00.000Z',
  updated_at: '2026-12-10T00:00:00.000Z',
};

function request(query = '', body?: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/blacklist${query}`, {
    method: body ? 'POST' : 'GET',
    ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
  });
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

beforeEach(() => {
  mockedAuthorize.mockReset();
  mockedList.mockReset();
  mockedCreate.mockReset();
});

describe('/api/blacklist', () => {
  it('devuelve 403 al visitante sin consultar la base', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'forbidden' }, { status: 403 }),
    });

    const response = await GET(request('?device_id=dev_1'));

    expect(response.status).toBe(403);
    expect(mockedList).not.toHaveBeenCalled();
  });

  it('lista las entradas del device', async () => {
    admin();
    mockedList.mockResolvedValue([entry]);

    const response = await GET(request('?device_id=dev_1'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ device_id: 'dev_1', count: 1, entries: [entry] });
    expect(mockedList).toHaveBeenCalledWith('dev_1');
  });

  it('exige device_id en el listado', async () => {
    admin();
    const response = await GET(request());
    expect(response.status).toBe(400);
    expect(mockedList).not.toHaveBeenCalled();
  });

  it('crea una entrada y devuelve 201', async () => {
    admin();
    mockedCreate.mockResolvedValue({ status: 'created', entry });

    const response = await POST(
      request('', { device_id: 'dev_1', ip_or_cidr: '203.0.113.7', note: 'x' })
    );

    expect(response.status).toBe(201);
    expect(mockedCreate).toHaveBeenCalledWith({
      deviceId: 'dev_1',
      ipOrCidr: '203.0.113.7',
      note: 'x',
    });
  });

  it('rechaza dominios y CIDR con prefijo fuera de rango', async () => {
    admin();

    for (const value of ['evil.example.com', '10.0.0.0/33', '2001:db8::/129', '10.0.0.0/x']) {
      const response = await POST(request('', { device_id: 'dev_1', ip_or_cidr: value }));
      expect(response.status).toBe(400);
    }

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('rechaza campos desconocidos (body estricto)', async () => {
    admin();
    const response = await POST(
      request('', { device_id: 'dev_1', ip_or_cidr: '203.0.113.7', source: 'upstream' })
    );
    expect(response.status).toBe(400);
  });

  it('un duplicado devuelve 200, no 500', async () => {
    admin();
    mockedCreate.mockResolvedValue({ status: 'duplicate' });

    const response = await POST(request('', { device_id: 'dev_1', ip_or_cidr: '203.0.113.7' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ created: false, duplicate: true });
  });

  it('el tope devuelve 409 con código estable', async () => {
    admin();
    mockedCreate.mockResolvedValue({ status: 'limit' });

    const response = await POST(request('', { device_id: 'dev_1', ip_or_cidr: '203.0.113.7' }));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'blacklist_entry_limit' });
  });

  it('un device inexistente devuelve 404', async () => {
    admin();
    mockedCreate.mockResolvedValue({ status: 'device_not_found' });

    const response = await POST(request('', { device_id: 'dev_x', ip_or_cidr: '203.0.113.7' }));

    expect(response.status).toBe(404);
  });
});
