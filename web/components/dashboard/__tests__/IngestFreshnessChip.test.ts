// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// El chip vive en el header y sólo aparece cuando el ingest está atrasado o
// caído: en operación normal no ocupa lugar. Usa el mismo ancla que el webhook
// (último reporte → último ingest aceptado → alta del device), así un device
// que nunca reportó también se ve acá. SSR puro (sin hooks ni estado).

import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { IngestFreshnessChip } from '@/components/dashboard/IngestFreshnessChip';
import type { HealthMetric } from '@/lib/api-types';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const CADENCE = 15 * 60_000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

function ago(ms: number): string {
  return new Date(NOW - ms).toISOString();
}

function health(
  recordedAt: string | null,
  cadenceMs: number | null = CADENCE,
  anchors: { lastSeenAt?: string | null; enrolledAt?: string | null } = {}
): HealthMetric {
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
    // Por defecto el último ingest acompañó al último reporte; el alta es vieja.
    last_seen_at: anchors.lastSeenAt === undefined ? recordedAt : anchors.lastSeenAt,
    enrolled_at: anchors.enrolledAt === undefined ? ago(30 * DAY) : anchors.enrolledAt,
    ot_discarded_windows_7d: 0,
    ot_discarded_bytes_7d: 0,
    ot_last_discard_at: null,
    ot_assets_count: null,
    ot_protocols: null,
    ot_events_count: null,
    blacklist_entries: null,
    ingest_cadence_ms: cadenceMs,
  };
}

function render(
  recordedAt: string | null,
  cadenceMs: number | null = CADENCE,
  anchors: { lastSeenAt?: string | null; enrolledAt?: string | null } = {}
): string {
  return renderToStaticMarkup(
    createElement(IngestFreshnessChip, { health: health(recordedAt, cadenceMs, anchors), now: NOW })
  );
}

describe('IngestFreshnessChip', () => {
  it('no ocupa lugar cuando el ingest está al día', () => {
    expect(render(ago(5 * MIN))).toBe('');
  });

  it('avisa ingest atrasado con la antigüedad del último dato', () => {
    const html = render(ago(45 * MIN));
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

  it('muestra el atrasado de un device que nunca reportó, contado desde el alta', () => {
    const html = render(null, CADENCE, { enrolledAt: ago(40 * MIN) });

    expect(html).toContain('Ingest atrasado');
    expect(html).toContain('nunca reportó');
    expect(html).toContain('hace 40 min');
  });

  it('respeta el umbral de gracia de un enrolamiento reciente', () => {
    expect(render(null, CADENCE, { enrolledAt: ago(5 * MIN) })).toBe('');
  });

  it('muestra caído a un device con el alta vieja y ningún reporte', () => {
    const html = render(null, CADENCE, { enrolledAt: ago(3 * 60 * MIN) });

    expect(html).toContain('Ingest caído');
    expect(html).toContain('nunca reportó');
  });

  it('usa last_seen_at si la retención borró agent_health y no dice que nunca reportó', () => {
    const html = render(null, CADENCE, {
      lastSeenAt: '2026-11-26T05:39:00.000Z',
      enrolledAt: ago(60 * DAY),
    });

    expect(html).toContain('Ingest caído');
    expect(html).toContain('hace 5 d');
    expect(html).not.toContain('nunca reportó');
  });

  it('sin ninguna ancla no muestra nada', () => {
    expect(render(null, CADENCE, { lastSeenAt: null, enrolledAt: null })).toBe('');
  });

  it('el reporte manda sobre el alta del device', () => {
    const html = render(ago(45 * MIN), CADENCE, { enrolledAt: ago(60 * DAY) });

    expect(html).toContain('hace 45 min');
    expect(html).not.toContain('nunca reportó');
  });

  it('explica el umbral medido en el tooltip', () => {
    const html = render(ago(45 * MIN));
    expect(html).toContain('Cadencia 15 min (mediana observada)');
    expect(html).toContain('atrasado a partir de 30 min');
    expect(html).toContain('caído a partir de 90 min');
  });

  it('sin cadencia observada declara que usó el valor por defecto', () => {
    const html = render(ago(45 * MIN), null);
    expect(html).toContain('Cadencia 15 min (valor por defecto)');
  });
});
