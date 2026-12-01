// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Fija el mapeo que ve el panel: `disabled` es modo colector, no "sin datos".
// El umbral de silencio sale de la cadencia observada (default del agente: 15 min),
// no de una constante de 5 min: con sync cada 15 min, 5 min marcaba stale casi siempre.

import { describe, expect, it } from 'vitest';
import { captureStatusOf, displayStatusOf, isStale } from '../capture-display';

const MIN = 60_000;

describe('captureStatusOf', () => {
  it('reconoce disabled como modo colector', () => {
    expect(captureStatusOf('disabled')).toBe('disabled');
    expect(captureStatusOf('DISABLED')).toBe('disabled');
  });

  it('mantiene los estados del agente', () => {
    expect(captureStatusOf('ok')).toBe('ok');
    expect(captureStatusOf('degraded')).toBe('degraded');
    expect(captureStatusOf('error')).toBe('error');
  });

  it('lo desconocido no se disfraza de captura en línea', () => {
    expect(captureStatusOf(null)).toBe('unknown');
    expect(captureStatusOf('')).toBe('unknown');
    expect(captureStatusOf('collector-only')).toBe('unknown');
  });
});

describe('displayStatusOf', () => {
  const now = Date.parse('2026-11-12T22:00:00.000Z');
  const cadence = 15 * MIN;

  it('disabled fresco sigue siendo disabled', () => {
    expect(displayStatusOf('disabled', '2026-11-12T21:59:00.000Z', cadence, now)).toBe('disabled');
  });

  it('sin señal reciente manda stale sobre disabled', () => {
    const old = new Date(now - 31 * MIN).toISOString();
    expect(displayStatusOf('disabled', old, cadence, now)).toBe('stale');
  });

  it('sin timestamp no se inventa stale', () => {
    expect(isStale(null, cadence, now)).toBe(false);
    expect(isStale('no-es-fecha', cadence, now)).toBe(false);
    expect(displayStatusOf('ok', null, cadence, now)).toBe('ok');
  });
});

describe('isStale con cadencia observada', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z');
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();

  it('20 minutos de silencio ya no son stale con sync cada 15 min', () => {
    // Regresión: la constante vieja de 5 min marcaba stale en operación normal.
    expect(isStale(at(20 * MIN), 15 * MIN, now)).toBe(false);
  });

  it('31 minutos de silencio sí son stale con sync cada 15 min', () => {
    expect(isStale(at(31 * MIN), 15 * MIN, now)).toBe(true);
  });

  it('sin cadencia observada usa el default del agente', () => {
    expect(isStale(at(20 * MIN), null, now)).toBe(false);
    expect(isStale(at(31 * MIN), null, now)).toBe(true);
  });

  it('respeta el piso de 5 min para devices con sync muy seguido', () => {
    expect(isStale(at(11 * MIN), 30_000, now)).toBe(true);
  });
});
