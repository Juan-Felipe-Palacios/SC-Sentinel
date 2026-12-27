// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveDeviceScope, DeviceScopeLimitError, DeviceNotFoundError } from '@/lib/query/device';
import type { QueryDb } from '@/lib/query/db-rows';

function fakeDb(rows: unknown[]): QueryDb {
  return { execute: vi.fn(async () => rows) } as QueryDb;
}

const principal = { kind: 'admin' as const, operatorId: null, name: 'Admin', email: null };

describe('resolveDeviceScope', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('device solicitado activo → [id], aggregate=false', async () => {
    const db = fakeDb([{ id: 'dev_a', name: 'A' }]);
    const scope = await resolveDeviceScope(principal, 'dev_a', db);
    expect(scope).toEqual({ deviceIds: ['dev_a'], aggregate: false });
  });

  it('device solicitado inexistente → DeviceNotFoundError', async () => {
    const db = fakeDb([{ id: 'dev_a', name: 'A' }]);
    await expect(resolveDeviceScope(principal, 'dev_x', db)).rejects.toBeInstanceOf(DeviceNotFoundError);
  });

  it('device solicitado revocado → DeviceNotFoundError', async () => {
    const db = fakeDb([{ id: 'dev_a', name: 'A' }]);
    await expect(resolveDeviceScope(principal, 'dev_revoked', db)).rejects.toBeInstanceOf(DeviceNotFoundError);
  });

  it('sin selección y ≤20 activos → todos, aggregate=true', async () => {
    const db = fakeDb([
      { id: 'dev_b', name: 'B' },
      { id: 'dev_a', name: 'A' },
    ]);
    const scope = await resolveDeviceScope(principal, null, db);
    expect(scope.aggregate).toBe(true);
    expect(scope.deviceIds).toEqual(['dev_a', 'dev_b']);
  });

  it('sin selección y >20 activos → DeviceScopeLimitError', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: `dev_${i}`, name: `D${i}` }));
    const db = fakeDb(rows);
    await expect(resolveDeviceScope(principal, undefined, db)).rejects.toBeInstanceOf(DeviceScopeLimitError);
  });
});
