// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { verifyAdminAuth } from '@/lib/auth/admin';

function request(): NextRequest {
  return new NextRequest('http://localhost/api/devices');
}

describe('verifyAdminAuth', () => {
  let previousDevAuth: string | undefined;
  let previousAdminSecret: string | undefined;

  beforeEach(() => {
    previousDevAuth = process.env.SC_DEV_AUTH;
    previousAdminSecret = process.env.ADMIN_SECRET;
    delete process.env.SC_DEV_AUTH;
    delete process.env.ADMIN_SECRET;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (previousDevAuth === undefined) delete process.env.SC_DEV_AUTH;
    else process.env.SC_DEV_AUTH = previousDevAuth;
    if (previousAdminSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = previousAdminSecret;
  });

  it('sin SC_DEV_AUTH no autentica en development', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    await expect(verifyAdminAuth(request())).resolves.toMatchObject({
      authenticated: false,
    });
  });

  it('con SC_DEV_AUTH=1 autentica en development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    process.env.SC_DEV_AUTH = '1';

    await expect(verifyAdminAuth(request())).resolves.toMatchObject({
      authenticated: true,
      user: 'dev_local',
    });
  });

  it('en producción no autentica aunque SC_DEV_AUTH=1', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    process.env.SC_DEV_AUTH = '1';

    await expect(verifyAdminAuth(request())).resolves.toMatchObject({
      authenticated: false,
    });
  });

  it('registra admin_secret_used sin exponer el valor al aceptar ADMIN_SECRET', async () => {
    const secret = 'admin-secret-para-auditoria-0123456789';
    process.env.ADMIN_SECRET = secret;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = new NextRequest('http://localhost/api/devices', {
      headers: { 'x-sc-admin-secret': secret },
    });

    await expect(
      verifyAdminAuth(req, { route: '/api/devices', method: 'GET' })
    ).resolves.toMatchObject({
      authenticated: true,
      user: 'admin_secret',
    });

    const calls = log.mock.calls.map((args) => args.map(String).join(' '));
    expect(calls.join('\n')).not.toContain(secret);
    const payload = JSON.parse(calls.find((line) => line.includes('admin_secret_used')) ?? '{}');
    expect(payload).toMatchObject({
      event: 'admin_secret_used',
      actor: 'admin_secret',
      route: '/api/devices',
      method: 'GET',
      outcome: 'allowed',
    });
    expect(typeof payload.at).toBe('string');
  });

  it('registra outcome denied sin exponer el valor cuando el secreto no coincide', async () => {
    process.env.ADMIN_SECRET = 'admin-secret-para-auditoria-0123456789';
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = new NextRequest('http://localhost/api/devices', {
      headers: { authorization: 'Bearer valor-incorrecto' },
    });

    await expect(
      verifyAdminAuth(req, { route: '/api/devices', method: 'GET' })
    ).resolves.toMatchObject({ authenticated: false });

    const calls = log.mock.calls.map((args) => args.map(String).join(' '));
    expect(calls.join('\n')).not.toContain('valor-incorrecto');
    const payload = JSON.parse(calls.find((line) => line.includes('admin_secret_used')) ?? '{}');
    expect(payload).toMatchObject({
      event: 'admin_secret_used',
      actor: 'admin_secret',
      route: '/api/devices',
      method: 'GET',
      outcome: 'denied',
    });
  });
});
