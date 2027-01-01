// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  checkRateLimit: vi.fn(),
  resolveDeviceId: vi.fn(),
  runAiPipeline: vi.fn(),
}));

vi.mock('@/lib/auth/resolve', () => ({
  authorize: mocks.authorize,
}));

vi.mock('@/lib/rate-limit/ingest', () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock('@/lib/query/device', () => ({
  resolveDeviceId: mocks.resolveDeviceId,
}));

vi.mock('@/lib/ai', () => ({
  parseAiLanguage: () => 'es',
  runAiPipeline: mocks.runAiPipeline,
}));

vi.mock('@/lib/logging/error', () => ({
  logServerError: vi.fn(),
}));

import { POST } from '../route';

function analyzeRequest(): NextRequest {
  return new NextRequest('http://localhost/api/ai/analyze', { method: 'POST' });
}

beforeEach(() => {
  mocks.authorize.mockReset();
  mocks.checkRateLimit.mockReset();
  mocks.resolveDeviceId.mockReset();
  mocks.runAiPipeline.mockReset();
  mocks.authorize.mockResolvedValue({
    ok: true,
    auth: {
      role: 'operator',
      principal: {
        kind: 'operator',
        operatorId: 'op_1',
        name: 'Operador',
        email: 'op@example.com',
      },
    },
  });
});

describe('POST /api/ai/analyze', () => {
  it('limita por sesión en memoria y responde 429 con Retry-After', async () => {
    mocks.checkRateLimit.mockReturnValue({ allowed: false, retryAfterSeconds: 42 });

    const response = await POST(analyzeRequest());

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('42');
    expect(response.headers.get('cache-control')).toBe('no-store, max-age=0');
    expect(mocks.checkRateLimit).toHaveBeenCalledWith('ai:analyze:operator:op_1', 6, 3);
  });

  it('si el límite permite, continúa el pipeline sin tocar la base si no hay device', async () => {
    mocks.checkRateLimit.mockReturnValue({ allowed: true });
    mocks.resolveDeviceId.mockResolvedValue(null);

    const response = await POST(analyzeRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'no_data', insight: null });
    expect(mocks.runAiPipeline).not.toHaveBeenCalled();
  });
});
