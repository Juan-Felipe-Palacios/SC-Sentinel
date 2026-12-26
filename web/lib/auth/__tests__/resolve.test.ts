// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { SignJWT } from 'jose';
import { createGuestToken } from '@/lib/auth/guest';
import { authorize } from '@/lib/auth/resolve';
import { createOperatorSessionToken, createSessionToken } from '@/lib/auth/session';
import { findActiveOperatorById } from '@/lib/query/operators';
import { getDeviceById } from '@/lib/query/devices';
import { SYNTHETIC_DEMO_DEVICE_ID } from '@/lib/demo/synthetic';

vi.mock('@/lib/query/operators', () => ({
  findActiveOperatorById: vi.fn(),
  findActiveOperatorByEmail: vi.fn(),
  listActiveOperators: vi.fn(),
  markOperatorLogin: vi.fn(),
}));

vi.mock('@/lib/query/devices', () => ({
  getDeviceById: vi.fn(),
  listDevices: vi.fn(),
}));

const mockedFindOperator = vi.mocked(findActiveOperatorById);
const mockedGetDevice = vi.mocked(getDeviceById);

const TEST_SECRET = 'test-resolve-secret-with-32-bytes';

function requestWithCookie(cookie?: string, url = 'http://localhost/api/query'): NextRequest {
  return new NextRequest(url, {
    headers: cookie ? { cookie } : undefined,
  });
}

const operatorIdentity = {
  id: 'op_1',
  name: 'Operadora',
  email: 'operadora@example.com',
};

const activeDevice = {
  id: 'dev_demo_real',
  name: 'Demo',
  status: 'active' as const,
  enrolled_at: '2026-11-01T00:00:00.000Z',
  last_seen_at: null,
};

describe('lib/auth/resolve', () => {
  let previousSecret: string | undefined;
  let previousAdminSecret: string | undefined;
  let previousRbac: string | undefined;
  let previousGuestDevice: string | undefined;

  beforeEach(() => {
    previousSecret = process.env.SC_SESSION_SECRET;
    previousAdminSecret = process.env.ADMIN_SECRET;
    previousRbac = process.env.FEATURE_RBAC;
    previousGuestDevice = process.env.SC_GUEST_DEVICE_ID;
    process.env.SC_SESSION_SECRET = TEST_SECRET;
    delete process.env.ADMIN_SECRET;
    delete process.env.FEATURE_RBAC;
    delete process.env.SC_GUEST_DEVICE_ID;
    mockedFindOperator.mockReset();
    mockedGetDevice.mockReset();
  });

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.SC_SESSION_SECRET;
    else process.env.SC_SESSION_SECRET = previousSecret;
    if (previousAdminSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = previousAdminSecret;
    if (previousRbac === undefined) delete process.env.FEATURE_RBAC;
    else process.env.FEATURE_RBAC = previousRbac;
    if (previousGuestDevice === undefined) delete process.env.SC_GUEST_DEVICE_ID;
    else process.env.SC_GUEST_DEVICE_ID = previousGuestDevice;
  });

  it('sin credenciales devuelve 401', async () => {
    const result = await authorize(requestWithCookie(), { allowGuest: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('permite guest donde allowGuest es true y expone su device', async () => {
    const { token } = await createGuestToken('dev_demo');
    const result = await authorize(requestWithCookie(`sc_guest=${token}`), {
      allowGuest: true,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.auth.role).toBe('guest');
      if (result.auth.role === 'guest') {
        expect(result.auth.guest.deviceId).toBe('dev_demo');
      }
    }
  });

  it('devuelve 403 para guest en rutas solo-admin', async () => {
    const { token } = await createGuestToken('dev_demo');
    const result = await authorize(requestWithCookie(`sc_guest=${token}`));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(403);
      await expect(result.response.json()).resolves.toMatchObject({
        error: 'forbidden',
      });
    }
  });

  it('con FEATURE_RBAC apagada conserva el comportamiento actual para operator', async () => {
    const token = await createOperatorSessionToken(
      { ...operatorIdentity, access: 'operator' },
      false
    );
    const result = await authorize(requestWithCookie(`sc_session=${token}`), {
      requiredRole: 'admin',
      allowGuest: false,
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.auth.role !== 'guest') {
      expect(result.auth.role).toBe('admin');
      expect(result.auth.principal).toMatchObject({ kind: 'operator', operatorId: 'op_1' });
    }
    expect(mockedFindOperator).not.toHaveBeenCalled();
  });

  it('con FEATURE_RBAC activa lee operators.role y aplica la matriz', async () => {
    process.env.FEATURE_RBAC = '1';
    mockedFindOperator.mockResolvedValue({
      id: 'op_1',
      email: operatorIdentity.email,
      name: operatorIdentity.name,
      role: 'operator',
    });
    const token = await createOperatorSessionToken(
      { ...operatorIdentity, access: 'operator' },
      false
    );
    const request = requestWithCookie(`sc_session=${token}`);

    const allowed = await authorize(request, {
      requiredRole: 'operator',
      allowGuest: false,
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok && allowed.auth.role !== 'guest') {
      expect(allowed.auth.role).toBe('operator');
      expect(allowed.auth.principal.operatorId).toBe('op_1');
    }

    const denied = await authorize(request, {
      requiredRole: 'admin',
      allowGuest: false,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(403);
      await expect(denied.response.json()).resolves.toMatchObject({ error: 'forbidden' });
    }
    expect(mockedFindOperator).toHaveBeenCalledWith('op_1');
  });

  it('el cambio de rol en la base surte efecto en el siguiente request', async () => {
    process.env.FEATURE_RBAC = '1';
    const token = await createOperatorSessionToken(
      { ...operatorIdentity, access: 'operator' },
      false
    );
    const request = requestWithCookie(`sc_session=${token}`);

    mockedFindOperator.mockResolvedValueOnce({
      id: 'op_1',
      email: operatorIdentity.email,
      name: operatorIdentity.name,
      role: 'admin',
    });
    const first = await authorize(request, { requiredRole: 'admin', allowGuest: false });
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.auth.role).toBe('admin');

    mockedFindOperator.mockResolvedValueOnce({
      id: 'op_1',
      email: operatorIdentity.email,
      name: operatorIdentity.name,
      role: 'operator',
    });
    const second = await authorize(request, { requiredRole: 'admin', allowGuest: false });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.response.status).toBe(403);
  });

  it('un token viejo sin claim access se resuelve por la fila de operators', async () => {
    process.env.FEATURE_RBAC = '1';
    mockedFindOperator.mockResolvedValue({
      id: 'op_1',
      email: operatorIdentity.email,
      name: operatorIdentity.name,
      role: 'admin',
    });
    const oldToken = await new SignJWT({
      role: 'operator',
      name: operatorIdentity.name,
      email: operatorIdentity.email,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('op_1')
      .setIssuedAt()
      .setIssuer('sc-sentinel')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(TEST_SECRET));

    const result = await authorize(requestWithCookie(`sc_session=${oldToken}`), {
      requiredRole: 'admin',
      allowGuest: false,
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.auth.role !== 'guest') {
      expect(result.auth.role).toBe('admin');
      expect(result.auth.principal.access).toBe('admin');
    }
    expect(mockedFindOperator).toHaveBeenCalledWith('op_1');
  });

  it('si la fila del operador no existe devuelve 401 con FEATURE_RBAC activa', async () => {
    process.env.FEATURE_RBAC = '1';
    mockedFindOperator.mockResolvedValue(null);
    const token = await createOperatorSessionToken(
      { ...operatorIdentity, access: 'operator' },
      false
    );

    const result = await authorize(requestWithCookie(`sc_session=${token}`), {
      requiredRole: 'admin',
      allowGuest: false,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('el token legacy sub=admin se trata como admin con operatorId null', async () => {
    process.env.FEATURE_RBAC = '1';
    const token = await createSessionToken(false);
    const result = await authorize(requestWithCookie(`sc_session=${token}`), {
      requiredRole: 'admin',
      allowGuest: false,
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.auth.role !== 'guest') {
      expect(result.auth.role).toBe('admin');
      expect(result.auth.principal.operatorId).toBeNull();
    }
    expect(mockedFindOperator).not.toHaveBeenCalled();
  });

  it('con FEATURE_RBAC activa exige SC_GUEST_DEVICE_ID válido y devuelve 404 si falta o está revocado', async () => {
    process.env.FEATURE_RBAC = '1';
    const { token } = await createGuestToken('dev_demo_real');

    const missing = await authorize(requestWithCookie(`sc_guest=${token}`), {
      requiredRole: 'operator',
      allowGuest: true,
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.response.status).toBe(404);

    process.env.SC_GUEST_DEVICE_ID = 'dev_demo_real';
    mockedGetDevice.mockResolvedValueOnce(null);
    const revoked = await authorize(requestWithCookie(`sc_guest=${token}`), {
      requiredRole: 'operator',
      allowGuest: true,
    });
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) expect(revoked.response.status).toBe(404);

    mockedGetDevice.mockResolvedValueOnce(activeDevice);
    const valid = await authorize(requestWithCookie(`sc_guest=${token}`), {
      requiredRole: 'operator',
      allowGuest: true,
    });
    expect(valid.ok).toBe(true);
    if (valid.ok && valid.auth.role === 'guest') {
      expect(valid.auth.guest.deviceId).toBe('dev_demo_real');
    }
    expect(mockedGetDevice).toHaveBeenCalledWith('dev_demo_real');
    expect(mockedGetDevice).not.toHaveBeenCalledWith(SYNTHETIC_DEMO_DEVICE_ID);
  });
});
