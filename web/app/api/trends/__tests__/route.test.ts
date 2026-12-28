// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/trends: bandera, validación, RBAC guest/operator y errores.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { Authorization } from '@/lib/auth/resolve';
import type { TrendsResponse } from '@/lib/schemas/trends';
import { DeviceNotFoundError, DeviceScopeLimitError } from '@/lib/query/device';

const authorizeMock = vi.fn();
const isFeatureEnabledMock = vi.fn();
const resolveDeviceIdMock = vi.fn();
const resolveDeviceScopeMock = vi.fn();
const queryDailyTrendsMock = vi.fn();
const trendsDeviceExistsMock = vi.fn();
const checkGuestRequestLimitMock = vi.fn();
const logServerErrorMock = vi.fn();

vi.mock('@/lib/auth/resolve', () => ({
  authorize: (...args: unknown[]) => authorizeMock(...args),
  clientIp: () => '203.0.113.10',
}));

vi.mock('@/lib/config/flags', () => ({
  isFeatureEnabled: (...args: unknown[]) => isFeatureEnabledMock(...args),
  featureNotFoundResponse: (flag: string) =>
    NextResponse.json({ error: 'not_found', feature: flag }, { status: 404 }),
}));

vi.mock('@/lib/rate-limit/guest', () => ({
  checkGuestRequestLimit: (...args: unknown[]) => checkGuestRequestLimitMock(...args),
  guestRateLimitResponse: (retryAfterSeconds: number) =>
    NextResponse.json(
      { error: 'rate_limited', retryAfterSeconds },
      { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } }
    ),
}));

vi.mock('@/lib/query/device', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/query/device')>();
  return {
    ...actual,
    resolveDeviceId: (...args: unknown[]) => resolveDeviceIdMock(...args),
    resolveDeviceScope: (...args: unknown[]) => resolveDeviceScopeMock(...args),
  };
});

vi.mock('@/lib/query/trends', () => ({
  queryDailyTrends: (...args: unknown[]) => queryDailyTrendsMock(...args),
  trendsDeviceExists: (...args: unknown[]) => trendsDeviceExistsMock(...args),
}));

vi.mock('@/lib/logging/error', () => ({
  logServerError: (...args: unknown[]) => logServerErrorMock(...args),
}));

import { GET } from '../route';

const OPERATOR_PRINCIPAL = {
  kind: 'operator' as const,
  operatorId: 'op_1',
  name: 'Operadora',
  email: 'operadora@example.com',
  access: 'operator' as const,
};

const OPERATOR_AUTH: Authorization = {
  ok: true,
  auth: { role: 'operator', principal: OPERATOR_PRINCIPAL },
};

const GUEST_AUTH: Authorization = {
  ok: true,
  auth: {
    role: 'guest',
    guest: { deviceId: 'dev_demo', expiresAt: Date.now() + 60_000, tokenId: 'token' },
  },
};

const TRENDS: TrendsResponse = {
  range: '30d',
  metric_source: 'totals',
  totals_complete: true,
  days: [
    {
      day: '2026-12-25',
      device_id: 'dev_1',
      bytes_in: 100,
      bytes_out: 50,
      packets: 10,
      hosts_observed: 2,
      alerts: { critical: 0, high: 1, medium: 0, low: 0 },
      totals_complete: true,
    },
  ],
  totals: {
    bytes_in: 100,
    bytes_out: 50,
    packets: 10,
    hosts_observed: 2,
    alerts: { critical: 0, high: 1, medium: 0, low: 0 },
  },
};

function req(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`);
}

describe('GET /api/trends', () => {
  beforeEach(() => {
    authorizeMock.mockReset();
    isFeatureEnabledMock.mockReset();
    resolveDeviceIdMock.mockReset();
    resolveDeviceScopeMock.mockReset();
    queryDailyTrendsMock.mockReset();
    trendsDeviceExistsMock.mockReset();
    checkGuestRequestLimitMock.mockReset();
    logServerErrorMock.mockReset();

    authorizeMock.mockResolvedValue(OPERATOR_AUTH);
    isFeatureEnabledMock.mockImplementation((flag: unknown) => flag === 'FEATURE_TRENDS');
    resolveDeviceIdMock.mockResolvedValue('dev_1');
    queryDailyTrendsMock.mockResolvedValue(TRENDS);
    trendsDeviceExistsMock.mockResolvedValue(true);
    checkGuestRequestLimitMock.mockReturnValue({ allowed: true });
  });

  it('propaga la respuesta de authorize (401/403)', async () => {
    authorizeMock.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'unauthorized' }, { status: 401 }),
    });
    const response = await GET(req('/api/trends'));
    expect(response.status).toBe(401);
    expect(authorizeMock).toHaveBeenCalledWith(expect.anything(), {
      requiredRole: 'operator',
      allowGuest: true,
    });
  });

  it('con FEATURE_TRENDS apagada responde 404', async () => {
    isFeatureEnabledMock.mockReturnValue(false);
    const response = await GET(req('/api/trends?range=30d'));
    expect(response.status).toBe(404);
    expect(isFeatureEnabledMock).toHaveBeenCalledWith('FEATURE_TRENDS');
    await expect(response.json()).resolves.toEqual({
      error: 'not_found',
      feature: 'FEATURE_TRENDS',
    });
  });

  it('rechaza range o device_id inválidos con 400', async () => {
    const badRange = await GET(req('/api/trends?range=7d'));
    expect(badRange.status).toBe(400);

    const badDevice = await GET(req(`/api/trends?device_id=${'x'.repeat(65)}`));
    expect(badDevice.status).toBe(400);
  });

  it('operator: device por defecto y device_id explícito', async () => {
    const response = await GET(req('/api/trends'));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(TRENDS);
    expect(resolveDeviceIdMock).toHaveBeenCalledTimes(1);
    expect(queryDailyTrendsMock).toHaveBeenCalledWith('dev_1', '30d');

    trendsDeviceExistsMock.mockResolvedValue(true);
    const explicit = await GET(req('/api/trends?range=90d&device_id=dev_2'));
    expect(explicit.status).toBe(200);
    expect(queryDailyTrendsMock).toHaveBeenLastCalledWith('dev_2', '90d');
  });

  it('operator: device_id inexistente responde 400', async () => {
    trendsDeviceExistsMock.mockResolvedValue(false);
    const response = await GET(req('/api/trends?device_id=dev_nope'));
    expect(response.status).toBe(400);
    expect(queryDailyTrendsMock).not.toHaveBeenCalled();
  });

  it('guest: solo su device demo; device ajeno responde 403', async () => {
    authorizeMock.mockResolvedValue(GUEST_AUTH);
    const own = await GET(req('/api/trends?range=30d'));
    expect(own.status).toBe(200);
    expect(queryDailyTrendsMock).toHaveBeenCalledWith('dev_demo', '30d');
    expect(checkGuestRequestLimitMock).toHaveBeenCalledTimes(1);

    const other = await GET(req('/api/trends?device_id=dev_1'));
    expect(other.status).toBe(403);
    expect(queryDailyTrendsMock).toHaveBeenCalledTimes(1);
  });

  it('guest: aplica el rate limit de la demo', async () => {
    authorizeMock.mockResolvedValue(GUEST_AUTH);
    checkGuestRequestLimitMock.mockReturnValue({ allowed: false, retryAfterSeconds: 30 });
    const response = await GET(req('/api/trends'));
    expect(response.status).toBe(429);
  });

  it('un fallo de base responde 500 sin exponer el error', async () => {
    queryDailyTrendsMock.mockRejectedValue(new Error('db down'));
    const response = await GET(req('/api/trends'));
    expect(response.status).toBe(500);
    expect(logServerErrorMock).toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({ error: 'internal_error' });
  });
});

describe('GET /api/trends con FEATURE_MULTIDEVICE', () => {
  beforeEach(() => {
    authorizeMock.mockReset();
    isFeatureEnabledMock.mockReset();
    resolveDeviceIdMock.mockReset();
    resolveDeviceScopeMock.mockReset();
    queryDailyTrendsMock.mockReset();
    trendsDeviceExistsMock.mockReset();
    checkGuestRequestLimitMock.mockReset();
    logServerErrorMock.mockReset();

    authorizeMock.mockResolvedValue(OPERATOR_AUTH);
    isFeatureEnabledMock.mockImplementation(
      (flag: unknown) => flag === 'FEATURE_TRENDS' || flag === 'FEATURE_MULTIDEVICE'
    );
    queryDailyTrendsMock.mockResolvedValue(TRENDS);
    checkGuestRequestLimitMock.mockReturnValue({ allowed: true });
  });

  it('sin selección consulta todos los devices del scope y expone la metadata', async () => {
    resolveDeviceScopeMock.mockResolvedValue({ deviceIds: ['dev_a', 'dev_b'], aggregate: true });
    const response = await GET(req('/api/trends?range=30d'));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ...TRENDS,
      deviceIds: ['dev_a', 'dev_b'],
      aggregate: true,
    });
    expect(resolveDeviceScopeMock).toHaveBeenCalledWith(OPERATOR_PRINCIPAL, undefined);
    expect(queryDailyTrendsMock).toHaveBeenCalledWith(['dev_a', 'dev_b'], '30d');
    expect(resolveDeviceIdMock).not.toHaveBeenCalled();
  });

  it('con device_id seleccionado consulta solo ese device', async () => {
    resolveDeviceScopeMock.mockResolvedValue({ deviceIds: ['dev_2'], aggregate: false });
    const response = await GET(req('/api/trends?range=90d&device_id=dev_2'));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ...TRENDS,
      deviceIds: ['dev_2'],
      aggregate: false,
    });
    expect(queryDailyTrendsMock).toHaveBeenCalledWith(['dev_2'], '90d');
  });

  it('device inexistente o revocado responde 404', async () => {
    resolveDeviceScopeMock.mockRejectedValue(new DeviceNotFoundError('dev_nope'));
    const response = await GET(req('/api/trends?device_id=dev_nope'));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'not_found', message: 'device_not_found' });
    expect(queryDailyTrendsMock).not.toHaveBeenCalled();
  });

  it('más de 20 activos sin selección responde 400 device_scope_limit', async () => {
    resolveDeviceScopeMock.mockRejectedValue(new DeviceScopeLimitError());
    const response = await GET(req('/api/trends'));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'bad_request',
      message: 'device_scope_limit',
    });
    expect(queryDailyTrendsMock).not.toHaveBeenCalled();
  });

  it('guest sigue con su device demo y no entra al scope multi-device', async () => {
    authorizeMock.mockResolvedValue(GUEST_AUTH);
    const response = await GET(req('/api/trends?range=30d'));
    expect(response.status).toBe(200);
    expect(queryDailyTrendsMock).toHaveBeenCalledWith('dev_demo', '30d');
    expect(resolveDeviceScopeMock).not.toHaveBeenCalled();
  });
});
