// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Contrato device-blacklist.v1: Bearer del propio device, 304 con ETag,
// paginación y sin `note` en la respuesta.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { authenticateDeviceToken } from '@/lib/auth/device';
import {
  listManagedEntriesPage,
  managedBlacklistEtag,
  managedEntriesMeta,
} from '@/lib/query/blacklist-managed';
import { GET } from '../route';

vi.mock('@/lib/auth/device', () => ({ authenticateDeviceToken: vi.fn() }));
vi.mock('@/lib/query/blacklist-managed', () => ({
  listManagedEntriesPage: vi.fn(),
  managedBlacklistEtag: vi.fn(),
  managedEntriesMeta: vi.fn(),
}));

const mockedAuth = vi.mocked(authenticateDeviceToken);
const mockedPage = vi.mocked(listManagedEntriesPage);
const mockedEtag = vi.mocked(managedBlacklistEtag);
const mockedMeta = vi.mocked(managedEntriesMeta);

const ETAG = '"sha256:abc"';

function request(query = '', headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/devices/dev_1/blacklist${query}`, { headers });
}

function context(id = 'dev_1') {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  mockedAuth.mockReset();
  mockedPage.mockReset();
  mockedEtag.mockReset();
  mockedMeta.mockReset();
});

describe('GET /api/devices/[id]/blacklist', () => {
  it('responde 401 sin Bearer', async () => {
    mockedAuth.mockResolvedValue({ valid: false, error: 'unauthorized' });

    const response = await GET(request(), context());

    expect(response.status).toBe(401);
    expect(mockedPage).not.toHaveBeenCalled();
  });

  it('responde 403 si el token es de otro device', async () => {
    mockedAuth.mockResolvedValue({ valid: true, deviceId: 'dev_other' });

    const response = await GET(request(), context());

    expect(response.status).toBe(403);
    expect(mockedPage).not.toHaveBeenCalled();
  });

  it('devuelve la página con ETag y sin note', async () => {
    mockedAuth.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    mockedMeta.mockResolvedValue({ count: 2, updated_at: '2026-12-10T01:39:18.000Z' });
    mockedEtag.mockReturnValue(ETAG);
    mockedPage.mockResolvedValue({ entries: ['203.0.113.7'], nextCursor: '203.0.113.7' });

    const response = await GET(request(), context());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toBe(ETAG);
    expect(body).toEqual({
      version: Math.floor(new Date('2026-12-10T01:39:18.000Z').getTime() / 1000),
      etag: ETAG,
      count: 2,
      entries: ['203.0.113.7'],
      updated_at: '2026-12-10T01:39:18.000Z',
      next_cursor: '203.0.113.7',
    });
    expect(body).not.toHaveProperty('note');
    expect(body).not.toHaveProperty('source');
  });

  it('devuelve 304 sin cuerpo cuando el ETag coincide', async () => {
    mockedAuth.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    mockedMeta.mockResolvedValue({ count: 1, updated_at: '2026-12-10T01:39:18.000Z' });
    mockedEtag.mockReturnValue(ETAG);

    const response = await GET(request('', { 'if-none-match': ETAG }), context());

    expect(response.status).toBe(304);
    expect(await response.text()).toBe('');
    expect(mockedPage).not.toHaveBeenCalled();
  });

  it('pasa el cursor a la consulta', async () => {
    mockedAuth.mockResolvedValue({ valid: true, deviceId: 'dev_1' });
    mockedMeta.mockResolvedValue({ count: 2, updated_at: '2026-12-10T01:39:18.000Z' });
    mockedEtag.mockReturnValue(ETAG);
    mockedPage.mockResolvedValue({ entries: [], nextCursor: null });

    await GET(request('?cursor=203.0.113.7'), context());

    expect(mockedPage).toHaveBeenCalledWith('dev_1', { cursor: '203.0.113.7' });
  });
});
