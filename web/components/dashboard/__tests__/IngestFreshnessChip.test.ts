// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// El chip vive en el header y sólo aparece cuando el ingest está atrasado o
// caído: en operación normal no ocupa lugar. SSR puro (sin hooks ni estado).

import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { IngestFreshnessChip } from '@/components/dashboard/IngestFreshnessChip';
import type { HealthMetric } from '@/lib/api-types';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const CADENCE = 15 * 60_000;
const MIN = 60_000;

function health(recordedAt: string | null, cadenceMs: number | null = CADENCE): HealthMetric {
  return {
    device_id: 'dev_1',
    capture_status: 'ok',
    packets_seen: 100,
    packets_dropped: 0,
    parse_errors: 0,
    queue_depth: 0,
    spool_bytes: 0,
    collector_packets_received: null,
    collector_packets_dropped: null,
    collector_parse_errors: null,
    collector_templates_cached: null,
    collector_flows_normalized: null,
    last_error: null,
    recorded_at: recordedAt,
    ot_discarded_windows_7d: 0,
    ot_discarded_bytes_7d: 0,
    ot_last_discard_at: null,
    ingest_cadence_ms: cadenceMs,
  };
}

function render(recordedAt: string | null, cadenceMs: number | null = CADENCE): string {
  return renderToStaticMarkup(
    createElement(IngestFreshnessChip, { health: health(recordedAt, cadenceMs), now: NOW })
  );
}

describe('IngestFreshnessChip', () => {
  it('no ocupa lugar cuando el ingest está al día', () => {
    expect(render(new Date(NOW - 5 * MIN).toISOString())).toBe('');
  });

  it('no muestra nada si el agente nunca reportó', () => {
    expect(render(null)).toBe('');
  });

  it('avisa ingest atrasado con la antigüedad del último dato', () => {
    const html = render(new Date(NOW - 45 * MIN).toISOString());
    expect(html).toContain('Ingest atrasado');
    expect(html).toContain('hace 45 min');
    expect(html).toContain('border-amber-400/40');
  });

  it('avisa ingest caído cuando la caída es de días', () => {
    const html = render('2026-11-26T05:39:00.000Z');
    expect(html).toContain('Ingest caído');
    expect(html).toContain('hace 5 d');
    expect(html).toContain('border-red-400/40');
  });

  it('explica el umbral medido en el tooltip', () => {
    const html = render(new Date(NOW - 45 * MIN).toISOString());
    expect(html).toContain('Cadencia 15 min (mediana observada)');
    expect(html).toContain('atrasado a partir de 30 min');
    expect(html).toContain('caído a partir de 90 min');
  });

  it('sin cadencia observada declara que usó el valor por defecto', () => {
    const html = render(new Date(NOW - 45 * MIN).toISOString(), null);
    expect(html).toContain('Cadencia 15 min (valor por defecto)');
  });
});
