import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_CIRCUIT_COOLDOWN_MS,
  DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
  isCircuitOpen,
  isModelCooling,
  recordModelFailure,
  recordModelSuccess,
  resetRateLimits,
  retryAfterFromError,
} from '@/lib/ai/rate-limit';

afterEach(() => {
  resetRateLimits();
});

describe('circuit breaker por modelo', () => {
  it('no abre el circuito con un fallo y lo abre al alcanzar el umbral', () => {
    const now = 1_000_000;
    recordModelFailure('gemini', 'gemini-3.6-flash', { now });
    expect(isModelCooling('gemini', 'gemini-3.6-flash', now)).toBe(false);

    for (let i = 1; i < DEFAULT_CIRCUIT_FAILURE_THRESHOLD; i++) {
      recordModelFailure('gemini', 'gemini-3.6-flash', { now });
    }
    expect(isCircuitOpen('gemini', 'gemini-3.6-flash', now)).toBe(true);
    expect(isModelCooling('gemini', 'gemini-3.6-flash', now)).toBe(true);
    // Otro modelo del mismo proveedor no se ve afectado.
    expect(isModelCooling('gemini', 'gemini-3.5-flash-lite', now)).toBe(false);
  });

  it('pasa a half-open al vencer el cooldown y reabre con backoff mayor si falla', () => {
    const start = 2_000_000;
    for (let i = 0; i < DEFAULT_CIRCUIT_FAILURE_THRESHOLD; i++) {
      recordModelFailure('groq', 'openai/gpt-oss-120b', { now: start });
    }
    const afterFirstOpen = start + DEFAULT_CIRCUIT_COOLDOWN_MS;
    // Half-open: deja pasar un intento de prueba.
    expect(isModelCooling('groq', 'openai/gpt-oss-120b', afterFirstOpen)).toBe(false);

    // Si el intento de prueba falla, reabre con el doble de cooldown.
    recordModelFailure('groq', 'openai/gpt-oss-120b', { now: afterFirstOpen });
    expect(
      isModelCooling('groq', 'openai/gpt-oss-120b', afterFirstOpen + 1)
    ).toBe(true);
    expect(
      isModelCooling(
        'groq',
        'openai/gpt-oss-120b',
        afterFirstOpen + DEFAULT_CIRCUIT_COOLDOWN_MS * 2
      )
    ).toBe(false);
  });

  it('un éxito cierra el circuito y borra los fallos acumulados', () => {
    const now = 3_000_000;
    recordModelFailure('gemini', 'gemini-3.6-flash', { now });
    recordModelSuccess('gemini', 'gemini-3.6-flash');
    recordModelFailure('gemini', 'gemini-3.6-flash', { now });
    // Tras el éxito, un solo fallo no alcanza el umbral.
    expect(isCircuitOpen('gemini', 'gemini-3.6-flash', now)).toBe(false);
  });

  it('un 429 enfría solo el modelo afectado con su Retry-After', () => {
    const now = 4_000_000;
    recordModelFailure('gemini', 'gemini-3.6-flash', {
      rateLimited: true,
      retryAfterSeconds: 45,
      now,
    });
    expect(isModelCooling('gemini', 'gemini-3.6-flash', now + 44_000)).toBe(true);
    expect(isModelCooling('gemini', 'gemini-3.6-flash', now + 46_000)).toBe(false);
    expect(isModelCooling('gemini', 'gemini-3.5-flash', now)).toBe(false);
    expect(isCircuitOpen('gemini', 'gemini-3.6-flash', now)).toBe(false);
  });

  it('lee Retry-After o X-RateLimit-Reset (epoch ms) de los headers', () => {
    expect(
      retryAfterFromError({
        response: { headers: new Headers({ 'retry-after': '30' }) },
      })
    ).toBe(30);
    const reset = Date.now() + 120_000;
    const parsed = retryAfterFromError({
      headers: new Headers({ 'x-ratelimit-reset': String(reset) }),
    });
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeGreaterThan(0);
  });
});
