// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Frescura del ingest: la cadencia se mide sobre la serie real de `agent_health`
// (mediana de los huecos), no sobre una constante. Fija los bordes de los tres
// niveles y el recorte de la mediana para que un histórico raro no infle el umbral.

import { describe, expect, it } from 'vitest';
import {
  CADENCE_CEILING_MS,
  CADENCE_FLOOR_MS,
  DEFAULT_CADENCE_MS,
  ingestAnchor,
  ingestFreshness,
  medianCadenceMs,
} from '../ingest-freshness';

const MIN = 60_000;

describe('medianCadenceMs', () => {
  it('toma la mediana de los huecos de una serie regular', () => {
    const samples = [
      '2026-11-29T10:00:00Z',
      '2026-11-29T10:15:00Z',
      '2026-11-29T10:30:00Z',
      '2026-11-29T10:45:00Z',
    ];
    expect(medianCadenceMs(samples)).toBe(15 * MIN);
  });

  it('ordena antes de medir: el orden de llegada no importa', () => {
    const samples = [
      '2026-11-29T10:45:00Z',
      '2026-11-29T10:00:00Z',
      '2026-11-29T10:30:00Z',
      '2026-11-29T10:15:00Z',
    ];
    expect(medianCadenceMs(samples)).toBe(15 * MIN);
  });

  it('con cantidad par de huecos promedia los dos centrales', () => {
    // Huecos: 15, 15, 30, 30 → mediana (15 + 30) / 2.
    const samples = [
      '2026-11-29T10:00:00Z',
      '2026-11-29T10:15:00Z',
      '2026-11-29T10:30:00Z',
      '2026-11-29T11:00:00Z',
      '2026-11-29T11:30:00Z',
    ];
    expect(medianCadenceMs(samples)).toBe(22.5 * MIN);
  });

  it('ignora los huecos de cero (filas con el mismo recorded_at)', () => {
    const samples = ['2026-11-29T10:00:00Z', '2026-11-29T10:00:00Z', '2026-11-29T10:15:00Z'];
    expect(medianCadenceMs(samples)).toBe(15 * MIN);
  });

  it('ignora valores inválidos sin romper el cálculo', () => {
    const samples = [null, undefined, 'no-es-fecha', '2026-11-29T10:00:00Z', '2026-11-29T10:15:00Z'];
    expect(medianCadenceMs(samples)).toBe(15 * MIN);
  });

  it('sin al menos dos muestras válidas no inventa cadencia', () => {
    expect(medianCadenceMs([])).toBeNull();
    expect(medianCadenceMs(['2026-11-29T10:00:00Z'])).toBeNull();
    expect(medianCadenceMs([null, 'no-es-fecha'])).toBeNull();
  });

  it('la mediana de una serie con una caída larga no se contamina', () => {
    // 6 huecos de 15 min + 1 hueco de 5 días: la mediana sigue siendo 15 min.
    const samples = [
      '2026-11-24T00:00:00Z',
      '2026-11-29T00:00:00Z',
      '2026-11-29T00:15:00Z',
      '2026-11-29T00:30:00Z',
      '2026-11-29T00:45:00Z',
      '2026-11-29T01:00:00Z',
      '2026-11-29T01:15:00Z',
    ];
    expect(medianCadenceMs(samples)).toBe(15 * MIN);
  });
});

describe('ingestFreshness', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z');
  const cadence = 15 * MIN;
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();

  it('marca ok justo en el borde de atraso', () => {
    // 2 × 15 min = 30 min: exactamente en el umbral todavía es ok.
    const freshness = ingestFreshness(at(30 * MIN), cadence, now);
    expect(freshness.level).toBe('ok');
    expect(freshness.warnAfterMs).toBe(30 * MIN);
    expect(freshness.downAfterMs).toBe(90 * MIN);
  });

  it('marca atrasado un minuto después del umbral', () => {
    expect(ingestFreshness(at(31 * MIN), cadence, now).level).toBe('atrasado');
  });

  it('marca caído por encima de 6 × la cadencia', () => {
    expect(ingestFreshness(at(90 * MIN), cadence, now).level).toBe('atrasado');
    expect(ingestFreshness(at(91 * MIN), cadence, now).level).toBe('caido');
  });

  it('una caída de días es caído, no atrasado', () => {
    const freshness = ingestFreshness('2026-11-26T05:39:00.000Z', cadence, now);
    expect(freshness.level).toBe('caido');
    expect(freshness.lagMs).toBe(now - Date.parse('2026-11-26T05:39:00.000Z'));
  });

  it('sin cadencia observada usa el default del agente y lo declara', () => {
    const freshness = ingestFreshness(at(29 * MIN), null, now);
    expect(freshness.cadenceMs).toBe(DEFAULT_CADENCE_MS);
    expect(freshness.cadenceSource).toBe('default');
    expect(freshness.level).toBe('ok');
    expect(ingestFreshness(at(31 * MIN), null, now).level).toBe('atrasado');
  });

  it('una cadencia medida se declara como tal', () => {
    expect(ingestFreshness(at(MIN), cadence, now).cadenceSource).toBe('measured');
  });

  it('recorta la cadencia al piso: nunca menos de 5 minutos', () => {
    const freshness = ingestFreshness(at(11 * MIN), MIN, now);
    expect(freshness.cadenceMs).toBe(CADENCE_FLOOR_MS);
    expect(freshness.warnAfterMs).toBe(2 * CADENCE_FLOOR_MS);
    expect(freshness.level).toBe('atrasado');
  });

  it('recorta la cadencia al techo: nunca más de 2 horas', () => {
    const freshness = ingestFreshness(at(MIN), 6 * 60 * MIN, now);
    expect(freshness.cadenceMs).toBe(CADENCE_CEILING_MS);
    expect(freshness.warnAfterMs).toBe(2 * CADENCE_CEILING_MS);
    expect(freshness.level).toBe('ok');
  });

  it('sin reported_at no inventa un nivel ni un atraso', () => {
    const freshness = ingestFreshness(null, cadence, now);
    expect(freshness.level).toBe('unknown');
    expect(freshness.lagMs).toBeNull();
    // Los umbrales igual se devuelven: el panel puede explicarlos.
    expect(freshness.warnAfterMs).toBe(30 * MIN);
  });

  it('una fecha inválida no se disfraza de fresco', () => {
    expect(ingestFreshness('no-es-fecha', cadence, now).level).toBe('unknown');
  });

  it('un reloj adelantado del nodo no produce atraso negativo', () => {
    const future = new Date(now + 10 * MIN).toISOString();
    const freshness = ingestFreshness(future, cadence, now);
    expect(freshness.lagMs).toBe(0);
    expect(freshness.level).toBe('ok');
  });
});

describe('ingestAnchor · de dónde sale el atraso', () => {
  it('el último reporte manda sobre el resto', () => {
    const anchor = ingestAnchor({
      recorded_at: '2026-11-30T10:00:00Z',
      last_seen_at: '2026-11-30T09:00:00Z',
      enrolled_at: '2026-11-01T09:00:00Z',
    });

    expect(anchor.since).toBe('2026-11-30T10:00:00Z');
    expect(anchor.neverReported).toBe(false);
  });

  it('sin reportes usa el último ingest aceptado y no dice que nunca reportó', () => {
    const anchor = ingestAnchor({ recorded_at: null, last_seen_at: '2026-11-26T05:39:00Z', enrolled_at: '2026-11-01T09:00:00Z' });

    expect(anchor.since).toBe('2026-11-26T05:39:00Z');
    expect(anchor.neverReported).toBe(false);
  });

  it('sin ningún reporte cae al alta y lo marca', () => {
    const anchor = ingestAnchor({ recorded_at: null, last_seen_at: null, enrolled_at: '2026-12-01T11:20:00Z' });

    expect(anchor.since).toBe('2026-12-01T11:20:00Z');
    expect(anchor.neverReported).toBe(true);
  });

  it('sin ninguna señal no inventa ancla', () => {
    const anchor = ingestAnchor({ recorded_at: null, last_seen_at: null, enrolled_at: null });

    expect(anchor.since).toBeNull();
    expect(anchor.neverReported).toBe(true);
  });
});
