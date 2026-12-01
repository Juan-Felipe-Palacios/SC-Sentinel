// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Mapeo del `capture_status` que reporta el agente a lo que muestra el panel.
//
// Vive fuera del componente para poder probarlo: el caso `disabled` es
// legítimo (servicio en modo colector con `--no-capture`) y no debe confundirse
// con "sin datos", que es el agente mudo.

import { staleAfterMs } from './ingest-freshness';

export type CaptureStatus = 'ok' | 'degraded' | 'error' | 'disabled' | 'unknown';

/**
 * `disabled` = modo colector: mide flujos NetFlow/IPFIX, no paquetes.
 */
export function captureStatusOf(raw: string | null | undefined): CaptureStatus {
  switch ((raw ?? '').toLowerCase()) {
    case 'ok':
      return 'ok';
    case 'degraded':
      return 'degraded';
    case 'error':
      return 'error';
    case 'disabled':
      return 'disabled';
    default:
      return 'unknown';
  }
}

/**
 * Sin reporte reciente. El umbral sale de la cadencia observada del device
 * (2× la mediana de los huecos entre reportes) y cae al default del agente
 * cuando todavía no hay serie. Antes era una constante de 5 min, que con un
 * sync de 15 min marcaba stale casi todo el tiempo.
 */
export function isStale(
  recordedAt: string | null | undefined,
  cadenceMs: number | null | undefined = null,
  now: number = Date.now()
): boolean {
  if (!recordedAt) return false;
  const at = new Date(recordedAt).getTime();
  if (!Number.isFinite(at)) return false;
  return now - at > staleAfterMs(cadenceMs);
}

export type DisplayStatus = CaptureStatus | 'stale';

/** La falta de señal reciente manda sobre el último estado reportado. */
export function displayStatusOf(
  raw: string | null | undefined,
  recordedAt: string | null | undefined,
  cadenceMs: number | null | undefined = null,
  now: number = Date.now()
): DisplayStatus {
  if (isStale(recordedAt, cadenceMs, now)) return 'stale';
  return captureStatusOf(raw);
}
