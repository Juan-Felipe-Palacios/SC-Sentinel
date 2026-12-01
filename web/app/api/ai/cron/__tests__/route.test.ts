// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { resolveDeviceId } from '@/lib/query/device';
import { checkDailyBudget, runAiPipeline } from '@/lib/ai';
import { runIngestWatch } from '@/lib/health/ingest-watch';
import { GET, POST } from '../route';

vi.mock('@/lib/query/device', () => ({
  resolveDeviceId: vi.fn(),
}));

vi.mock('@/lib/ai', () => ({
  AI_CRON_MIN_INTERVAL_MS: 15 * 60_000,
  checkDailyBudget: vi.fn(),
  runAiPipeline: vi.fn(),
}));

vi.mock('@/lib/health/ingest-watch', () => ({
  runIngestWatch: vi.fn(),
}));

const mockedResolveDevice = vi.mocked(resolveDeviceId);
const mockedBudget = vi.mocked(checkDailyBudget);
const mockedPipeline = vi.mocked(runAiPipeline);
const mockedWatch = vi.mocked(runIngestWatch);

function cronRequest(secret = 'test-cron-secret'): NextRequest {
  return new NextRequest('http://localhost/api/ai/cron', {
    method: 'POST',
    headers: secret ? { 'x-cron-secret': secret } : {},
  });
}

describe('/api/ai/cron', () => {
  let previousSecret: string | undefined;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'test-cron-secret';
    mockedResolveDevice.mockReset();
    mockedBudget.mockReset();
    mockedPipeline.mockReset();
    mockedWatch.mockReset();
    mockedWatch.mockResolvedValue({
      level: 'ok',
      reason: 'recovered',
      webhook: 'not_needed',
      neverReported: false,
      lagMs: 0,
      cadenceMs: 15 * 60_000,
    });
    mockedBudget.mockResolvedValue({ exhausted: false, used: 0, budget: 0 });
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
    errorSpy.mockRestore();
  });

  it('GET devuelve 404 no-store', async () => {
    const response = await GET();

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('rechaza un secreto ausente o inválido sin consultar la base', async () => {
    const missing = await POST(cronRequest(''));
    const wrong = await POST(cronRequest('otro'));

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(missing.headers.get('cache-control')).toContain('no-store');
    expect(mockedBudget).not.toHaveBeenCalled();
    expect(mockedResolveDevice).not.toHaveBeenCalled();
  });

  it('con el presupuesto agotado no consulta ventanas ni ejecuta el pipeline', async () => {
    // El chequeo de frescura corre antes del presupuesto (un silencio no debe
    // quedar oculto por la cuota de IA): solo él puede haber resuelto el device.
    mockedBudget.mockResolvedValue({ exhausted: true, used: 10, budget: 10 });
    mockedResolveDevice.mockResolvedValue('dev_real');

    const response = await POST(cronRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ status: 'budget_exhausted' });
    expect(mockedPipeline).not.toHaveBeenCalled();
  });

  it('avisa del silencio incluso con el presupuesto de IA agotado', async () => {
    mockedBudget.mockResolvedValue({ exhausted: true, used: 10, budget: 10 });
    mockedResolveDevice.mockResolvedValue('dev_real');
    mockedWatch.mockResolvedValue({
      level: 'caido',
      reason: 'first',
      webhook: 'sent',
      neverReported: false,
      lagMs: 100 * 60_000,
      cadenceMs: 15 * 60_000,
    });

    const response = await POST(cronRequest());

    expect(mockedWatch).toHaveBeenCalledWith('dev_real');
    await expect(response.json()).resolves.toMatchObject({
      status: 'budget_exhausted',
      ingest: { level: 'caido', webhook: 'sent' },
    });
  });

  it('un fallo del chequeo de frescura no rompe el cron', async () => {
    mockedResolveDevice.mockResolvedValue('dev_real');
    mockedWatch.mockRejectedValue(new Error('tabla ausente'));
    mockedPipeline.mockResolvedValue({ status: 'ok', insight: null });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const response = await POST(cronRequest());

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ status: 'ok', ingest: null });
      expect(mockedPipeline).toHaveBeenCalled();
      const warned = String(warnSpy.mock.calls.map((call) => String(call[0])).join(''));
      expect(warned).toContain('"event":"ingest_watch_failed"');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('devuelve no_data si no hay device, con no-store', async () => {
    mockedResolveDevice.mockResolvedValue(null);

    const response = await POST(cronRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ status: 'no_data' });
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('ejecuta el pipeline con el presupuesto ya validado', async () => {
    mockedResolveDevice.mockResolvedValue('dev_real');
    mockedPipeline.mockResolvedValue({ status: 'ok', insight: null });

    const response = await POST(cronRequest());

    expect(response.status).toBe(200);
    expect(mockedPipeline).toHaveBeenCalledWith(
      'dev_real',
      undefined,
      'es',
      expect.objectContaining({ skipBudgetCheck: true })
    );
  });

  it('clasifica un fallo de base y no filtra el error al cuerpo', async () => {
    const dbError = Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' });
    mockedBudget.mockRejectedValue(dbError);

    const response = await POST(cronRequest());

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toContain('no-store');
    await expect(response.json()).resolves.toEqual({
      error: 'internal_error',
      error_name: 'ECONNREFUSED',
      code: 'db_unavailable',
    });

    const logged = String(errorSpy.mock.calls[0]?.[0] ?? '');
    expect(logged).toContain('"event":"ai_cron_failed"');
    expect(logged).toContain('"code":"db_unavailable"');
    expect(logged).toContain('fetch failed');
  });

  it('marca la cuota agotada de Neon para que el cron no la confunda con una caída', async () => {
    // Neon responde 402 cuando se agota la cuota de CU-horas del plan Free; el
    // disparador externo tolera solo ese estado (ver .github/workflows/ai-cron.yml).
    const quotaError = Object.assign(new Error('exceeded compute time quota'), { status: 402 });
    mockedBudget.mockRejectedValue(quotaError);

    const response = await POST(cronRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: 'internal_error',
      code: 'db_quota',
    });
  });
});
