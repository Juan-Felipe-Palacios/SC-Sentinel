// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Disparo de alertas de seguridad después del sync (roadmap §3, D10).
//
// Igual que el pipeline de IA, la entrega corre en `after()` para no sumar la
// latencia de la red a la respuesta del ingest. Best-effort: un fallo del
// webhook o del estado nunca cambia el resultado del ingest.

import { after } from 'next/server';
import { isFeatureEnabled } from '@/lib/config/flags';
import { logServerError } from '@/lib/logging/error';
import { defaultQueryDb } from '@/lib/query/db-rows';
import {
  deliverSecurityAlert,
  defaultSecurityWebhookDeps,
  resolveSecurityIncident,
  type SecurityAlertDetails,
  type SecurityEventType,
} from './security-webhook';

function effectiveDeviceId(deviceId: string | undefined): string {
  try {
    return isFeatureEnabled('FEATURE_TEAMS') ? (deviceId ?? 'global') : 'global';
  } catch {
    return 'global';
  }
}

/**
 * Agenda una alerta de seguridad para después de la respuesta. Fuera de una
 * petición (tests, scripts) `after()` no tiene contexto y la alerta se omite.
 */
export function scheduleSecurityAlert(
  eventType: SecurityEventType,
  details: SecurityAlertDetails,
  deviceId = 'global'
): void {
  try {
    after(async () => {
      try {
        await deliverSecurityAlert(eventType, details, defaultSecurityWebhookDeps(), deviceId);
      } catch (error) {
        logServerError('security_alert_after_ingest_failed', error, { includeMessage: true });
      }
    });
  } catch {
    // Sin contexto de petición (tests, scripts): no hay nada que agendar.
  }
}

/** Marca el incidente como resuelto; la próxima recaída viaja con `reopened`. */
export function scheduleSecurityRecovery(eventType: SecurityEventType, deviceId = 'global'): void {
  try {
    after(async () => {
      try {
        await resolveSecurityIncident(eventType, defaultQueryDb, effectiveDeviceId(deviceId));
      } catch (error) {
        logServerError('security_alert_recovery_failed', error, { includeMessage: true });
      }
    });
  } catch {
    // Sin contexto de petición: no hay nada que agendar.
  }
}
