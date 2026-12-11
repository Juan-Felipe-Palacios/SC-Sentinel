// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Triage Context v1: explicaciones deterministas generadas en la nube.
// No inventa causas: solo reorganiza señales ya presentes en la alerta.

import { formatBytes, formatNum } from '@/lib/format';
import { sanitizeClassCValue } from '@/lib/schemas/ingest';

export const TEMPLATE_VERSION = 1;

/** Texto usado cuando no hay plantilla o cuando una plantilla falla. */
export const GENERIC_FALLBACK =
  'Se detectó {title} en la ventana {start}–{end}. Revisar evidencia técnica para más detalle.';

export interface WindowContext {
  start: string;
  end: string;
}

export interface ExplainableAlert {
  rule_id: string;
  severity: string;
  title?: string | null;
  evidence?: Record<string, unknown> | null;
  created_at?: string | null;
}

export interface AlertExplanation {
  what: string;
  signal: string;
  recommendation: string;
  template_version: number;
}

export type TemplateVars = Record<string, string>;

export interface RuleTemplate {
  what: (vars: TemplateVars) => string;
  signal: (vars: TemplateVars) => string;
  recommendation: (vars: TemplateVars) => string;
}

let sanitizedCount = 0;

/** Sanea cualquier valor antes de interpolalo en texto visible. */
export function sanitizeEvidenceValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'string' ? value : String(value);
  const clean = sanitizeClassCValue(raw);
  if (clean !== raw) {
    sanitizedCount += 1;
    // Solo contador: nunca el valor (AGENTS.md §5).
    console.warn(JSON.stringify({ event: 'triage_context_sanitized', count: sanitizedCount }));
  }
  return clean;
}

function val(vars: TemplateVars, key: string): string {
  return vars[key] || 'no disponible';
}

function num(vars: TemplateVars, key: string): string {
  const raw = vars[key];
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) ? formatNum(parsed) : 'no disponible';
}

function bytes(vars: TemplateVars, key: string): string {
  const raw = vars[key];
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) ? formatBytes(parsed) : 'no disponible';
}

function startEnd(vars: TemplateVars): string {
  return `${val(vars, 'start')}–${val(vars, 'end')}`;
}

/**
 * Todas las reglas del agente incluyen `evidence.window` con formato
 * `start/end` (RFC3339), así que no hace falta consultar la base de datos.
 */
export function windowContextFromEvidence(
  evidence: Record<string, unknown> | null,
  createdAt: string | null
): WindowContext {
  const raw = evidence?.window;
  if (typeof raw === 'string') {
    const [start, end] = raw.split('/');
    if (start && end) return { start, end };
  }
  return { start: createdAt ?? 'inicio desconocido', end: 'fin desconocido' };
}

export const RULE_TEMPLATES: Record<string, RuleTemplate> = {
  'blacklist_hit|critical': {
    what: (v) =>
      `Se detectó una conexión hacia un destino incluido en la blacklist local durante la ventana ${val(v, 'start')}–${val(v, 'end')}.`,
    signal: (v) =>
      `La regla comparó los peers de la ventana con la blacklist del agente y encontró una coincidencia (entrada: ${val(v, 'blacklist_entry')}, alcance: ${val(v, 'scope')}).`,
    recommendation: () =>
      'Verificá la entrada de la blacklist y confirmá con el dueño de la red si el tráfico es esperado. No bloquees tráfico OT sin autorización.',
  },
  'managed_blacklist_hit|critical': {
    what: (v) =>
      `Se detectó una conexión hacia un destino incluido en la blacklist gestionada durante la ventana ${val(v, 'start')}–${val(v, 'end')}.`,
    signal: (v) =>
      `La regla comparó los peers de la ventana con la blacklist gestionada por el operador y encontró una coincidencia (entrada: ${val(v, 'blacklist_entry')}, alcance: ${val(v, 'scope')}).`,
    recommendation: () =>
      'Verificá la entrada gestionada y confirmá con el dueño de la red si el tráfico es esperado. No bloquees tráfico OT sin autorización.',
  },
  'capture_error|critical': {
    what: (v) =>
      `La captura del agente entró en error durante la ventana ${val(v, 'start')}–${val(v, 'end')}; el tráfico de ese período puede estar incompleto.`,
    signal: (v) =>
      `Estado informado: ${val(v, 'capture_status')}; paquetes observados ${num(v, 'packets_seen')}, descartados ${num(v, 'packets_dropped')}, errores de parseo ${num(v, 'parse_errors')}.`,
    recommendation: () =>
      'Revisá el servicio del agente y la interfaz de captura antes de confiar en los datos de la ventana.',
  },
  'port_scan|critical': {
    what: (v) =>
      `Un host local contactó ${num(v, 'distinct_ports')} puertos distintos en la ventana ${val(v, 'start')}–${val(v, 'end')}, patrón compatible con un escaneo.`,
    signal: (v) =>
      `Se contaron ${num(v, 'distinct_ports')} puertos destino distintos y ${num(v, 'outbound_connections')} conexiones salientes (alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Confirmá si el host realiza descubrimiento autorizado; si no, revisá su actividad con el dueño del nodo. No bloquees tráfico OT sin autorización.',
  },
  'inbound_port_scan|critical': {
    what: (v) =>
      `Un peer remoto tocó ${num(v, 'distinct_ports')} puertos locales distintos en la ventana ${val(v, 'start')}–${val(v, 'end')}, patrón compatible con un escaneo.`,
    signal: (v) =>
      `Se contaron ${num(v, 'distinct_ports')} puertos destino distintos y ${num(v, 'inbound_connections')} conexiones entrantes (alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Confirmá si el acceso entrante es previsto; si no, revisá la actividad con el dueño del nodo. No bloquees tráfico OT sin autorización.',
  },
  'dns_tunneling|high': {
    what: (v) =>
      `Se detectó un posible túnel DNS en la ventana ${val(v, 'start')}–${val(v, 'end')}: ${num(v, 'query_count')} consultas con un tamaño medio de ${val(v, 'avg_bytes')} bytes.`,
    signal: (v) =>
      `La regla superó el umbral de consultas y bytes DNS (${bytes(v, 'dns_bytes')} en total; alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Revisá el resolvedor y el patrón de consultas del nodo; contrastá con el dueño de la red antes de actuar.',
  },
  'volume_anomaly|high': {
    what: (v) =>
      `El tráfico agregado alcanzó ${bytes(v, 'total_bytes')} en la ventana ${val(v, 'start')}–${val(v, 'end')}, por encima del umbral habitual.`,
    signal: (v) =>
      `Bytes entrantes ${bytes(v, 'bytes_in')}, salientes ${bytes(v, 'bytes_out')} y total ${bytes(v, 'total_bytes')} (alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Compará el volumen con ventanas anteriores y confirmá si corresponde a una transferencia prevista.',
  },
  'capture_degraded|high': {
    what: (v) =>
      `La captura del agente operó en modo degradado durante la ventana ${val(v, 'start')}–${val(v, 'end')}.`,
    signal: (v) =>
      `Estado informado: ${val(v, 'capture_status')}; paquetes observados ${num(v, 'packets_seen')}, descartados ${num(v, 'packets_dropped')}, errores de parseo ${num(v, 'parse_errors')}.`,
    recommendation: () =>
      'Revisá la salud del colector y la interfaz antes de usar estos datos para conclusiones.',
  },
  'packet_drops|high': {
    what: (v) =>
      `Se descartaron ${num(v, 'packets_dropped')} paquetes (${val(v, 'drop_ratio_percent')} %) de ${num(v, 'packets_seen')} observados en la ventana ${val(v, 'start')}–${val(v, 'end')}.`,
    signal: () => 'La proporción de descartes superó el umbral operativo configurado.',
    recommendation: () =>
      'Revisá la capacidad del nodo y la configuración de backpressure; los datos de la ventana pueden estar incompletos.',
  },
  'port_scan|high': {
    what: (v) =>
      `Un host local contactó ${num(v, 'distinct_ports')} puertos distintos en la ventana ${val(v, 'start')}–${val(v, 'end')}.`,
    signal: (v) =>
      `Se contaron ${num(v, 'distinct_ports')} puertos destino distintos y ${num(v, 'outbound_connections')} conexiones salientes (alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Confirmá si el host realiza descubrimiento autorizado; si no, revisá su actividad con el dueño del nodo.',
  },
  'inbound_port_scan|high': {
    what: (v) =>
      `Un peer remoto tocó ${num(v, 'distinct_ports')} puertos locales distintos en la ventana ${startEnd(v)}.`,
    signal: (v) =>
      `Se contaron ${num(v, 'distinct_ports')} puertos destino distintos y ${num(v, 'inbound_connections')} conexiones entrantes (alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Confirmá si el acceso entrante es previsto; si no, revisá la actividad con el dueño del nodo.',
  },
  'port_scan|medium': {
    what: (v) =>
      `Un host local contactó ${num(v, 'distinct_ports')} puertos distintos en la ventana ${startEnd(v)}.`,
    signal: (v) =>
      `Se contaron ${num(v, 'distinct_ports')} puertos destino distintos y ${num(v, 'outbound_connections')} conexiones salientes, por debajo del umbral de criticidad.`,
    recommendation: () =>
      'Registrar el patrón y compararlo con ventanas anteriores; no requiere acción inmediata.',
  },
  'inbound_port_scan|medium': {
    what: (v) =>
      `Un peer remoto tocó ${num(v, 'distinct_ports')} puertos locales distintos en la ventana ${startEnd(v)}.`,
    signal: (v) =>
      `Se contaron ${num(v, 'distinct_ports')} puertos destino distintos y ${num(v, 'inbound_connections')} conexiones entrantes, por debajo del umbral de criticidad.`,
    recommendation: () =>
      'Registrar el patrón y compararlo con ventanas anteriores; no requiere acción inmediata.',
  },
  'volume_anomaly|medium': {
    what: (v) =>
      `El tráfico agregado alcanzó ${bytes(v, 'total_bytes')} en la ventana ${startEnd(v)}, sin superar el umbral de anomalía.`,
    signal: (v) =>
      `Bytes entrantes ${bytes(v, 'bytes_in')}, salientes ${bytes(v, 'bytes_out')} y total ${bytes(v, 'total_bytes')} (alcance ${val(v, 'scope')}).`,
    recommendation: () =>
      'Comparar el volumen con ventanas anteriores; no requiere acción inmediata.',
  },
  'parse_errors|medium': {
    what: (v) =>
      `El agente registró ${num(v, 'parse_errors')} errores de parseo en la ventana ${startEnd(v)}.`,
    signal: (v) =>
      `Estado informado: ${val(v, 'capture_status')}; paquetes observados ${num(v, 'packets_seen')}, descartados ${num(v, 'packets_dropped')}, errores de parseo ${num(v, 'parse_errors')}.`,
    recommendation: () =>
      'Revisar la salud del colector si el patrón se repite en ventanas consecutivas.',
  },
};

function genericFallback(vars: TemplateVars): AlertExplanation {
  return {
    what: GENERIC_FALLBACK.replace('{title}', val(vars, 'title'))
      .replace('{start}', val(vars, 'start'))
      .replace('{end}', val(vars, 'end')),
    signal: `La regla ${val(vars, 'rule_id')} disparó la alerta con severidad ${val(vars, 'severity')}.`,
    recommendation:
      'Revisá la evidencia técnica y confirmá el contexto con el dueño del nodo antes de actuar.',
    template_version: TEMPLATE_VERSION,
  };
}

function buildVars(alert: ExplainableAlert, windowContext: WindowContext): TemplateVars {
  const vars: TemplateVars = {};
  if (alert.evidence && typeof alert.evidence === 'object') {
    for (const [key, value] of Object.entries(alert.evidence)) {
      vars[key] = sanitizeEvidenceValue(value);
    }
  }
  vars.title = sanitizeEvidenceValue(alert.title ?? 'alerta');
  vars.start = sanitizeEvidenceValue(windowContext.start) || 'inicio desconocido';
  vars.end = sanitizeEvidenceValue(windowContext.end) || 'fin desconocido';
  vars.rule_id = sanitizeEvidenceValue(alert.rule_id);
  vars.severity = sanitizeEvidenceValue(alert.severity).toLowerCase();
  return vars;
}

/** `buildVars` nunca debe lanzar: el fallback de la capa de consulta la reutiliza. */
function safeBuildVars(alert: ExplainableAlert, windowContext: WindowContext): TemplateVars {
  try {
    return buildVars(alert, windowContext);
  } catch {
    const now = new Date().toISOString();
    return {
      title: sanitizeEvidenceValue(String(alert?.title ?? 'alerta')),
      start: now,
      end: now,
      rule_id: sanitizeEvidenceValue(String(alert?.rule_id ?? 'desconocida')),
      severity: sanitizeEvidenceValue(String(alert?.severity ?? 'info')).toLowerCase(),
    };
  }
}

/** Fallback determinista usado también por la capa de consulta si falla la explicación. */
export function fallbackExplanationFor(
  alert: ExplainableAlert,
  windowContext: WindowContext
): AlertExplanation {
  return genericFallback(safeBuildVars(alert, windowContext));
}

/**
 * Sincrónica y determinista para la misma entrada: convierte una alerta en tres
 * bloques. No es estrictamente pura: solo incrementa un contador y avisa por
 * `console.warn` cuando sanea datos de clase C.
 */
export function explainAlert(alert: ExplainableAlert, windowContext: WindowContext): AlertExplanation {
  const vars = safeBuildVars(alert, windowContext);
  const key = `${alert.rule_id}|${vars.severity}`;
  const template = RULE_TEMPLATES[key];
  if (!template) return genericFallback(vars);

  try {
    const result: AlertExplanation = {
      what: template.what(vars),
      signal: template.signal(vars),
      recommendation: template.recommendation(vars),
      template_version: TEMPLATE_VERSION,
    };
    if (!result.what.trim() || !result.signal.trim() || !result.recommendation.trim()) {
      return genericFallback(vars);
    }
    return result;
  } catch {
    return genericFallback(vars);
  }
}
