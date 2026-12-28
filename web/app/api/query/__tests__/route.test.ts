// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { authorize, type Authorization } from '@/lib/auth/resolve';
import { checkGuestRequestLimit } from '@/lib/rate-limit/guest';
import { queryEvals } from '@/lib/query/evals';
import {
  DeviceNotFoundError,
  DeviceScopeLimitError,
  resolveDeviceId,
  resolveDeviceScope,
} from '@/lib/query/device';
import { queryOverview, type OverviewResult } from '@/lib/query/overview';
import { queryAlerts, type AlertsResult } from '@/lib/query/alerts';
import { SYNTHETIC_DEMO_DEVICE_ID } from '@/lib/demo/synthetic';
import { GET } from '../route';

const isFeatureEnabledMock = vi.fn();

vi.mock('@/lib/config/flags', () => ({
  isFeatureEnabled: (...args: unknown[]) => isFeatureEnabledMock(...args),
}));

vi.mock('@/lib/auth/resolve', () => ({
  authorize: vi.fn(),
  clientIp: vi.fn(() => '203.0.113.50'),
}));

vi.mock('@/lib/rate-limit/guest', () => ({
  checkGuestRequestLimit: vi.fn(),
  guestRateLimitResponse: vi.fn(),
}));

vi.mock('@/lib/query/evals', () => ({
  queryEvals: vi.fn(),
}));

vi.mock('@/lib/query/device', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/query/device')>();
  return {
    ...actual,
    resolveDeviceId: vi.fn(async () => 'dev_default'),
    resolveDeviceScope: vi.fn(),
  };
});

vi.mock('@/lib/query/overview', () => ({
  queryOverview: vi.fn(),
}));

vi.mock('@/lib/query/alerts', () => ({
  queryAlerts: vi.fn(),
}));

vi.mock('@/lib/dns/reverse', () => ({
  attachHostnames: vi.fn(async (hosts: unknown[]) => hosts),
}));

const mockedAuthorize = vi.mocked(authorize);
const mockedLimit = vi.mocked(checkGuestRequestLimit);
const mockedEvals = vi.mocked(queryEvals);
const mockedResolveDevice = vi.mocked(resolveDeviceId);
const mockedResolveScope = vi.mocked(resolveDeviceScope);
const mockedOverview = vi.mocked(queryOverview);
const mockedAlerts = vi.mocked(queryAlerts);

function request(): NextRequest {
  return new NextRequest('http://localhost/api/query?metric=evals');
}

describe('GET /api/query?metric=evals', () => {
  beforeEach(() => {
    mockedLimit.mockReturnValue({ allowed: true });
    mockedEvals.mockReset();
    mockedResolveDevice.mockClear();
  });

  it('sirve datos sintéticos al visitante sin resolver un device real', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'guest',
        guest: {
          deviceId: SYNTHETIC_DEMO_DEVICE_ID,
          expiresAt: Date.now() + 60_000,
          tokenId: 'token',
        },
      },
    });

    const response = await GET(
      new NextRequest(`http://localhost/api/query?metric=overview&range=1h`)
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      top_hosts: unknown[];
      last_data_at: string | null;
      totals: { hosts_count: number };
    };
    expect(body.top_hosts.length).toBeGreaterThan(0);
    expect(body.totals.hosts_count).toBeGreaterThan(0);
    expect(body.last_data_at).toBeTruthy();
    expect(mockedResolveDevice).not.toHaveBeenCalled();
  });

  it('no permite que el visitante pida otro device', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'guest',
        guest: {
          deviceId: SYNTHETIC_DEMO_DEVICE_ID,
          expiresAt: Date.now() + 60_000,
          tokenId: 'token',
        },
      },
    });

    const response = await GET(
      new NextRequest(`http://localhost/api/query?metric=overview&device_id=dev_real`)
    );

    expect(response.status).toBe(403);
    expect(mockedResolveDevice).not.toHaveBeenCalled();
  });

  it('devuelve 403 al visitante sin consultar métricas globales', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'guest',
        guest: { deviceId: 'dev_demo', expiresAt: Date.now() + 60_000, tokenId: 'token' },
      },
    });

    const response = await GET(request());

    expect(response.status).toBe(403);
    expect(mockedEvals).not.toHaveBeenCalled();
  });

  it('permite la consulta al admin', async () => {
    mockedAuthorize.mockResolvedValue({
      ok: true,
      auth: {
        role: 'admin',
        principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
      },
    });
    mockedEvals.mockResolvedValue({
      success_rate: 1,
      total: 2,
      succeeded: 2,
      latency_p50_ms: 10,
      latency_p95_ms: 20,
      daily_cost: [],
      by_model: [],
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(mockedEvals).toHaveBeenCalledWith('1h');
  });
});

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

const ADMIN_AUTH: Authorization = {
  ok: true,
  auth: {
    role: 'admin',
    principal: { kind: 'admin', operatorId: null, name: 'Administrador', email: null },
  },
};

const GUEST_AUTH: Authorization = {
  ok: true,
  auth: {
    role: 'guest',
    guest: { deviceId: 'dev_guest', expiresAt: Date.now() + 60_000, tokenId: 'token' },
  },
};

function overviewResult(topHosts: unknown[] = []): OverviewResult {
  return { range: '1h', deviceIds: [], aggregate: false, top_hosts: topHosts } as unknown as OverviewResult;
}

function alertsResult(): AlertsResult {
  return { range: '24h', deviceIds: [], aggregate: false, alerts: [], total: 0 } as unknown as AlertsResult;
}

function queryReq(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`);
}

describe('GET /api/query multi-device (FEATURE_MULTIDEVICE)', () => {
  beforeEach(() => {
    mockedAuthorize.mockReset();
    mockedLimit.mockReset();
    mockedEvals.mockReset();
    mockedResolveDevice.mockReset();
    mockedResolveScope.mockReset();
    mockedOverview.mockReset();
    mockedAlerts.mockReset();
    isFeatureEnabledMock.mockReset();

    mockedAuthorize.mockResolvedValue(OPERATOR_AUTH);
    mockedLimit.mockReturnValue({ allowed: true });
    mockedResolveDevice.mockResolvedValue('dev_default');
    mockedOverview.mockResolvedValue(overviewResult());
    mockedAlerts.mockResolvedValue(alertsResult());
  });

  it('con la bandera apagada conserva el scope single-device legado', async () => {
    isFeatureEnabledMock.mockReturnValue(false);
    mockedResolveDevice.mockResolvedValueOnce('dev_x');

    const response = await GET(queryReq('/api/query?metric=overview&range=1h&device_id=dev_x'));

    expect(response.status).toBe(200);
    expect(mockedResolveScope).not.toHaveBeenCalled();
    expect(mockedResolveDevice).toHaveBeenCalledWith('dev_x');
    expect(mockedOverview).toHaveBeenCalledWith('1h', 'dev_x', undefined, undefined, undefined);
  });

  it('sin selección y 2 devices activos agrega y expone deviceIds/aggregate', async () => {
    isFeatureEnabledMock.mockReturnValue(true);
    mockedResolveScope.mockResolvedValue({ deviceIds: ['dev_a', 'dev_b'], aggregate: true });

    const response = await GET(queryReq('/api/query?metric=overview&range=1h'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ...overviewResult(),
      deviceIds: ['dev_a', 'dev_b'],
      aggregate: true,
    });
    expect(mockedResolveScope).toHaveBeenCalledWith(OPERATOR_PRINCIPAL, undefined);
    expect(mockedOverview).toHaveBeenCalledWith(
      '1h',
      ['dev_a', 'dev_b'],
      undefined,
      undefined,
      undefined
    );
  });

  it('admite hasta 20 devices activos en agregado', async () => {
    isFeatureEnabledMock.mockReturnValue(true);
    const ids = Array.from({ length: 20 }, (_, i) => `dev_${i}`);
    mockedResolveScope.mockResolvedValue({ deviceIds: ids, aggregate: true });

    const response = await GET(queryReq('/api/query?metric=overview&range=1h'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { deviceIds: string[]; aggregate: boolean };
    expect(body.deviceIds).toEqual(ids);
    expect(body.aggregate).toBe(true);
    expect(mockedOverview).toHaveBeenCalledWith('1h', ids, undefined, undefined, undefined);
  });

  it('agrega alerts con el scope y añade la metadata', async () => {
    isFeatureEnabledMock.mockReturnValue(true);
    mockedResolveScope.mockResolvedValue({ deviceIds: ['dev_a', 'dev_b'], aggregate: true });

    const response = await GET(queryReq('/api/query?metric=alerts&range=24h'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ...alertsResult(),
      deviceIds: ['dev_a', 'dev_b'],
      aggregate: true,
    });
    expect(mockedAlerts).toHaveBeenCalledWith(
      '24h',
      ['dev_a', 'dev_b'],
      undefined,
      undefined,
      undefined,
      undefined
    );
  });

  it('selección explícita consulta solo ese device', async () => {
    isFeatureEnabledMock.mockReturnValue(true);
    mockedResolveScope.mockResolvedValue({ deviceIds: ['dev_a'], aggregate: false });

    const response = await GET(queryReq('/api/query?metric=overview&range=1h&device_id=dev_a'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ...overviewResult(),
      deviceIds: ['dev_a'],
      aggregate: false,
    });
    expect(mockedResolveScope).toHaveBeenCalledWith(OPERATOR_PRINCIPAL, 'dev_a');
    expect(mockedOverview).toHaveBeenCalledWith('1h', ['dev_a'], undefined, undefined, undefined);
  });

  it('más de 20 activos sin selección responde 400 device_scope_limit', async () => {
    isFeatureEnabledMock.mockReturnValue(true);
    mockedResolveScope.mockRejectedValue(new DeviceScopeLimitError());

    const response = await GET(queryReq('/api/query?metric=overview&range=1h'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'bad_request',
      message: 'device_scope_limit',
    });
    expect(mockedOverview).not.toHaveBeenCalled();
  });

  it('device inexistente o revocado responde 404 device_not_found', async () => {
    isFeatureEnabledMock.mockReturnValue(true);
    mockedResolveScope.mockRejectedValue(new DeviceNotFoundError('dev_nope'));

    const response = await GET(queryReq('/api/query?metric=overview&range=1h&device_id=dev_nope'));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'not_found',
      message: 'device_not_found',
    });
    expect(mockedOverview).not.toHaveBeenCalled();
  });

  it('guest queda aislado en su device y no usa el scope multi-device', async () => {
    mockedAuthorize.mockResolvedValue(GUEST_AUTH);
    isFeatureEnabledMock.mockReturnValue(true);

    const response = await GET(queryReq('/api/query?metric=overview&range=1h'));

    expect(response.status).toBe(200);
    expect(mockedResolveScope).not.toHaveBeenCalled();
    expect(mockedResolveDevice).not.toHaveBeenCalled();
    expect(mockedOverview).toHaveBeenCalledWith('1h', 'dev_guest', undefined, undefined, undefined);
  });

  it('evals admin es global y no falla aunque haya más de 20 devices activos', async () => {
    mockedAuthorize.mockResolvedValue(ADMIN_AUTH);
    isFeatureEnabledMock.mockReturnValue(true);
    mockedResolveScope.mockRejectedValue(new DeviceScopeLimitError());
    mockedEvals.mockResolvedValue({
      success_rate: 1,
      total: 2,
      succeeded: 2,
      latency_p50_ms: 10,
      latency_p95_ms: 20,
      daily_cost: [],
      by_model: [],
    });

    const response = await GET(queryReq('/api/query?metric=evals&range=1h'));

    expect(response.status).toBe(200);
    expect(mockedResolveScope).not.toHaveBeenCalled();
    expect(mockedEvals).toHaveBeenCalledWith('1h');
  });
});
