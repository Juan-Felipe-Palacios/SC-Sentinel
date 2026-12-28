// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Mapeo fijo de eventos de seguridad a payload clase B (Fase 6, ADR-0036).
// Sin device_id, IP, host, MAC ni nombres en el payload.

export type SiemEventType =
  | 'alert.created'
  | 'alert.resolved'
  | 'trust.denied'
  | 'ingest.rejected';

export const SIEM_MAX_PAYLOAD_BYTES = 4096;

/** Recorta strings hasta que el JSON serializado quepa en `maxBytes` (JSON válido). */
function fitToMaxBytes(
  payload: Record<string, unknown>,
  maxBytes: number = SIEM_MAX_PAYLOAD_BYTES
): Record<string, unknown> {
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (size(payload) <= maxBytes) return payload;
  const out: Record<string, unknown> = { ...payload };
  const empty: Record<string, unknown> = { ...out };
  for (const key of Object.keys(empty)) {
    if (typeof empty[key] === 'string') empty[key] = '';
  }
  let budget = Math.max(0, maxBytes - size(empty));
  const encodedBytes = (value: string) => size(value) - 2;
  for (const key of Object.keys(out)) {
    const value = out[key];
    if (typeof value !== 'string') continue;
    const fullBytes = encodedBytes(value);
    if (fullBytes <= budget) {
      budget -= fullBytes;
      continue;
    }
    let lo = 0;
    let hi = value.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (encodedBytes(value.slice(0, mid)) <= budget) lo = mid;
      else hi = mid - 1;
    }
    out[key] = value.slice(0, lo);
    budget -= encodedBytes(out[key] as string);
  }
  return out;
}

export function formatSiemEvent(eventType: SiemEventType, data: Record<string, unknown>) {
  return fitToMaxBytes(buildSiemEvent(eventType, data));
}

function buildSiemEvent(eventType: SiemEventType, data: Record<string, unknown>) {
  switch (eventType) {
    case 'alert.created':
      return {
        type: eventType,
        severity: data.severity,
        event_type: data.event_type,
        count: data.count,
        window_start: data.window_start,
      };
    case 'alert.resolved':
      return {
        type: eventType,
        severity: data.severity,
        event_type: data.event_type,
        resolved_at: data.resolved_at,
      };
    case 'trust.denied':
      return {
        type: eventType,
        reason: data.reason,
        occurred_at: data.occurred_at,
      };
    case 'ingest.rejected':
      return {
        type: eventType,
        reason: data.reason,
        status: data.status,
        occurred_at: data.occurred_at,
      };
  }
}
