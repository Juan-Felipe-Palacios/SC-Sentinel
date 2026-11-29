// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import {
  RULE_TEMPLATES,
  TEMPLATE_VERSION,
  explainAlert,
  fallbackExplanationFor,
  sanitizeEvidenceValue,
  windowContextFromEvidence,
  type AlertExplanation,
} from './explain';

const WINDOW = { start: '2026-11-28T10:00:00Z', end: '2026-11-28T10:30:00Z' };

type Fixture = { rule_id: string; severity: string; evidence: Record<string, string> };

const FIXTURES: Fixture[] = [
  {
    rule_id: 'blacklist_hit',
    severity: 'critical',
    evidence: { scope: 'remote', blacklist_entry: 'known-bad', window: `${WINDOW.start}/${WINDOW.end}` },
  },
  {
    rule_id: 'capture_error',
    severity: 'critical',
    evidence: {
      capture_status: 'error',
      packets_seen: '10',
      packets_dropped: '2',
      parse_errors: '1',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'port_scan',
    severity: 'critical',
    evidence: {
      scope: 'local',
      distinct_ports: '210',
      outbound_connections: '260',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'inbound_port_scan',
    severity: 'critical',
    evidence: {
      scope: 'remote',
      distinct_ports: '210',
      inbound_connections: '400',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'dns_tunneling',
    severity: 'high',
    evidence: {
      scope: 'local',
      query_count: '900',
      dns_bytes: '1200000',
      avg_bytes: '1333',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'volume_anomaly',
    severity: 'high',
    evidence: {
      scope: 'local',
      bytes_in: '500000000',
      bytes_out: '800000000',
      total_bytes: '1300000000',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'capture_degraded',
    severity: 'high',
    evidence: {
      capture_status: 'degraded',
      packets_seen: '100',
      packets_dropped: '7',
      parse_errors: '3',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'packet_drops',
    severity: 'high',
    evidence: {
      packets_seen: '100',
      packets_dropped: '12',
      drop_ratio_percent: '12',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'port_scan',
    severity: 'high',
    evidence: {
      scope: 'local',
      distinct_ports: '110',
      outbound_connections: '150',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'inbound_port_scan',
    severity: 'high',
    evidence: {
      scope: 'remote',
      distinct_ports: '140',
      inbound_connections: '180',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'port_scan',
    severity: 'medium',
    evidence: {
      scope: 'local',
      distinct_ports: '12',
      outbound_connections: '20',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'inbound_port_scan',
    severity: 'medium',
    evidence: {
      scope: 'remote',
      distinct_ports: '15',
      inbound_connections: '25',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'volume_anomaly',
    severity: 'medium',
    evidence: {
      scope: 'local',
      bytes_in: '200000000',
      bytes_out: '300000000',
      total_bytes: '500000000',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
  {
    rule_id: 'parse_errors',
    severity: 'medium',
    evidence: {
      capture_status: 'degraded',
      packets_seen: '1000',
      packets_dropped: '2',
      parse_errors: '4',
      window: `${WINDOW.start}/${WINDOW.end}`,
    },
  },
];

function alertOf(fixture: Fixture) {
  return {
    rule_id: fixture.rule_id,
    severity: fixture.severity,
    title: `Alerta ${fixture.rule_id}`,
    evidence: fixture.evidence,
    created_at: WINDOW.start,
  };
}

/** Detectores independientes de los usados en el producto. */
const IPV4_TEST_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/;
const IPV6_TEST_RE = /(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:(?:[0-9a-fA-F]{1,4})?|::[0-9a-fA-F]{0,4}/;

function allText(explanation: AlertExplanation): string {
  return `${explanation.what} ${explanation.signal} ${explanation.recommendation}`;
}

describe('explainAlert — Triage Context v1', () => {
  it('produce tres bloques no vacíos para cada regla y banda prioritaria', () => {
    expect(FIXTURES).toHaveLength(14);
    for (const fixture of FIXTURES) {
      const key = `${fixture.rule_id}|${fixture.severity}`;
      expect(RULE_TEMPLATES[key], `falta la plantilla ${key}`).toBeDefined();
      const result = explainAlert(alertOf(fixture), WINDOW);
      expect(result.what.trim().length).toBeGreaterThan(0);
      expect(result.signal.trim().length).toBeGreaterThan(0);
      expect(result.recommendation.trim().length).toBeGreaterThan(0);
      expect(result.template_version).toBe(TEMPLATE_VERSION);
    }
  });

  it('usa plantilla para parse_errors (Medium) y fallback para reglas desconocidas', () => {
    for (const ruleId of ['parse_errors', 'regla_futura']) {
      const result = explainAlert(
        {
          rule_id: ruleId,
          severity: 'medium',
          title: 'Errores de parseo',
          evidence: { window: `${WINDOW.start}/${WINDOW.end}` },
        },
        WINDOW
      );
      if (ruleId === 'parse_errors') {
        expect(result.what).toContain('errores de parseo');
        expect(result.signal).toContain('Estado informado');
      } else {
        expect(result.what).toContain('Se detectó Errores de parseo en la ventana');
        expect(result.signal).toContain(`La regla ${ruleId}`);
      }
      expect(result.recommendation.length).toBeGreaterThan(0);
      expect(result.template_version).toBe(TEMPLATE_VERSION);
    }
  });

  it('es determinista para la misma entrada', () => {
    const fixture = FIXTURES[2]!;
    expect(explainAlert(alertOf(fixture), WINDOW)).toEqual(explainAlert(alertOf(fixture), WINDOW));
  });

  it('no propaga una excepción lanzada por una plantilla', () => {
    const key = 'port_scan|critical';
    const original = RULE_TEMPLATES[key]!;
    const thrower = () => {
      throw new Error('plantilla rota');
    };
    RULE_TEMPLATES[key] = { what: thrower, signal: thrower, recommendation: thrower };
    try {
      const result = explainAlert(alertOf(FIXTURES[2]!), WINDOW);
      expect(result.what).toContain('Se detectó');
      expect(result.signal).toContain('La regla port_scan');
      expect(result.recommendation.length).toBeGreaterThan(0);
    } finally {
      RULE_TEMPLATES[key] = original;
    }
  });

  it('no filtra clase C (IPv4 ni IPv6) en ningún bloque generado', () => {
    const hostile = {
      rule_id: 'blacklist_hit',
      severity: 'critical',
      title: 'Posible túnel desde 203.0.113.7',
      evidence: {
        scope: 'remote',
        blacklist_entry: '203.0.113.7 y 2001:db8::1',
        destination: '192.0.2.44',
        window: `${WINDOW.start}/${WINDOW.end}`,
      },
    };
    const text = allText(explainAlert(hostile, WINDOW));
    expect(IPV4_TEST_RE.test(text)).toBe(false);
    IPV6_TEST_RE.lastIndex = 0;
    expect(IPV6_TEST_RE.test(text)).toBe(false);

    const fallbackText = allText(
      explainAlert(
        { rule_id: 'parse_errors', severity: 'medium', title: 'Desde 198.51.100.9', evidence: {} },
        WINDOW
      )
    );
    expect(IPV4_TEST_RE.test(fallbackText)).toBe(false);
    expect(sanitizeEvidenceValue('2001:db8::abcd')).toBe('[dato omitido]');
  });

  it('deriva la ventana de evidence.window sin consultas adicionales', () => {
    const evidence = { window: `${WINDOW.start}/${WINDOW.end}` };
    expect(windowContextFromEvidence(evidence, null)).toEqual(WINDOW);
    expect(windowContextFromEvidence({}, '2026-11-28T11:00:00Z')).toEqual({
      start: '2026-11-28T11:00:00Z',
      end: 'fin desconocido',
    });
  });

  it('fallbackExplanationFor produce los cuatro campos sin depender de explainAlert', () => {
    const explanation = fallbackExplanationFor(
      { rule_id: 'regla_futura', severity: 'medium', title: 'Desde 198.51.100.9', evidence: {} },
      WINDOW
    );
    expect(explanation).toEqual({
      what: expect.stringContaining('Se detectó'),
      signal: 'La regla regla_futura disparó la alerta con severidad medium.',
      recommendation: expect.any(String),
      template_version: TEMPLATE_VERSION,
    });
    expect(allText(explanation)).not.toMatch(IPV4_TEST_RE);
  });

  it('genera 50 alertas sintéticas en menos de 500 ms', () => {
    const alerts = Array.from({ length: 50 }, (_, i) => alertOf(FIXTURES[i % FIXTURES.length]!));
    const started = performance.now();
    for (const alert of alerts) {
      const result = explainAlert(alert, WINDOW);
      expect(result.what.length).toBeGreaterThan(0);
    }
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(500);
  });
});
