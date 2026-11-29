// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Redacción del payload público de las Trust Pages: la página no debe exponer
// IPs ni evidencia de alertas, ni siquiera en el payload RSC que serializa Next.

import type { AiInsightRecord } from '@/lib/ai/analyze';
import { sanitizeClassCValue } from '@/lib/schemas/ingest';
import type { AlertItem } from '@/lib/query/alerts';
import type { HostMetricItem } from '@/lib/query/hosts';

const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const REDACTED_IPV4 = '•••.•••.•••.•••';

/** Sustituye cualquier IPv4 embebida en texto libre. */
export function redactIpv4(text: string): string {
  return text.replace(IPV4_PATTERN, REDACTED_IPV4);
}

/** Host público: sin IP legible y con IPv4 redactada también en la clave. */
export function redactTrustHost(host: HostMetricItem): HostMetricItem {
  return {
    ...host,
    host_key: redactIpv4(host.host_key),
    ip: null,
  };
}

/**
 * Alerta pública: allow-list explícito. No se usa spread: cualquier campo
 * nuevo (en particular `what`, `signal` y `recommendation`) queda fuera.
 */
export function redactTrustAlert(alert: AlertItem): AlertItem {
  return {
    id: alert.id,
    window_id: '',
    rule_id: '',
    severity: alert.severity,
    title: redactIpv4(sanitizeClassCValue(alert.title)),
    description: null,
    evidence: null,
    created_at: alert.created_at,
    status: alert.status,
    assignee: null,
    assignee_operator_id: null,
    acknowledged_at: null,
    resolved_at: null,
    sla_due_at: null,
    expires_at: null,
    sla_breached: false,
    sla_remaining_seconds: 0,
    updated_at: null,
    notes_count: 0,
    what: null,
    signal: null,
    recommendation: null,
    template_version: null,
  };
}

/**
 * Insight público: allow-list explícito. No se usa spread: cualquier campo
 * nuevo del registro se queda fuera del payload RSC. Los textos pasan por el
 * mismo saneador que ingest (IPv4, IPv6, MAC y hostnames).
 */
export function redactTrustInsight(insight: AiInsightRecord | null): AiInsightRecord | null {
  if (!insight) return null;

  return {
    id: '',
    device_id: '',
    period_start: '',
    period_end: '',
    model: insight.model,
    status: insight.status,
    language: insight.language,
    risk_level: insight.risk_level,
    summary: sanitizeClassCValue(insight.summary),
    findings: insight.findings.map((finding) => ({
      type: sanitizeClassCValue(finding.type),
      description: sanitizeClassCValue(finding.description),
      severity: sanitizeClassCValue(finding.severity),
    })),
    recommendations: insight.recommendations.map(sanitizeClassCValue),
    facts_hash: '',
    created_at: insight.created_at,
  };
}
