// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Mapeo fijo de eventos de seguridad a payload clase B (Fase 6, ADR-0036).
// Sin device_id, IP, host, MAC ni nombres en el payload.

export type SiemEventType =
  | 'alert.created'
  | 'alert.resolved'
  | 'trust.denied'
  | 'ingest.rejected';

export function formatSiemEvent(eventType: SiemEventType, data: Record<string, unknown>) {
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
