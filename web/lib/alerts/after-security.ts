// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Disparo de alertas de seguridad después del sync (roadmap §3, D10).
//
// Igual que el pipeline de IA, la entrega corre en `after()` para no sumar la
// latencia de la red a la respuesta del ingest. Best-effort: un fallo del
// webhook o del estado nunca cambia el resultado del ingest.

import { after } from 'next/server';
import { logServerError } from '@/lib/logging/error';
import {
  deliverSecurityAlert,
  defaultSecurityWebhookDeps,
  resolveSecurityIncident,
  type SecurityAlertDetails,
  type SecurityEventType,
} from './security-webhook';

/**
 * Agenda una alerta de seguridad para después de la respuesta. Fuera de una
 * petición (tests, scripts) `after()` no tiene contexto y la alerta se omite.
 */
export function scheduleSecurityAlert(
  eventType: SecurityEventType,
  details: SecurityAlertDetails
): void {
  try {
    after(async () => {
      try {
        await deliverSecurityAlert(eventType, details, defaultSecurityWebhookDeps());
      } catch (error) {
        logServerError('security_alert_after_ingest_failed', error, { includeMessage: true });
      }
    });
  } catch {
    // Sin contexto de petición no hay `after`; el cron de IA reevalúa el resto.
  }
}

/** Cierra el incidente después de la respuesta (dedup con marca `reopened`). */
export function scheduleSecurityRecovery(eventType: SecurityEventType): void {
  try {
    after(async () => {
      try {
        await resolveSecurityIncident(eventType);
      } catch (error) {
        logServerError('security_alert_recovery_failed', error, { includeMessage: true });
      }
    });
  } catch {
    // Sin contexto de petición no hay `after`.
  }
}
