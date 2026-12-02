// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Frescura del ingest: cuánto hace que el agente no entrega datos nuevos.
//
// El umbral no es una constante: sale de la cadencia real del device, medida
// como la mediana de los huecos entre `agent_health.recorded_at`. Con el sync
// por defecto (900 s) la alerta entra a los 30 min y la caída a los 90 min; para
// un device con otra cadencia (SC_SYNC_INTERVAL_SECS) el umbral se ajusta solo.
//
// Vive fuera de los componentes para poder probarlo sin montar React ni la base.

/** Piso de la cadencia: por debajo de 5 min el ruido del reloj domina la mediana. */
export const CADENCE_FLOOR_MS = 5 * 60_000;
/** Techo de la cadencia: un histórico raro (caída de días) no debe inflar el umbral. */
export const CADENCE_CEILING_MS = 2 * 60 * 60_000;
/** Cadencia de referencia si todavía no hay serie: el default del agente (900 s). */
export const DEFAULT_CADENCE_MS = 15 * 60_000;
/** Atrasado a partir de 2 syncs perdidos. */
export const WARN_MULTIPLIER = 2;
/** Caído a partir de 6 syncs perdidos. */
export const DOWN_MULTIPLIER = 6;

export type IngestFreshnessLevel = 'unknown' | 'ok' | 'atrasado' | 'caido';
export type CadenceSource = 'measured' | 'default';

/** Señales del device de las que sale el atraso del ingest. */
export interface IngestSignals {
  recorded_at?: string | null;
  last_seen_at?: string | null;
  enrolled_at?: string | null;
}

/**
 * Ancla del atraso, en el mismo orden que usa el webhook: último reporte →
 * último ingest aceptado (`devices.last_seen_at`, que sobrevive a la retención
 * de `agent_health`) → alta del device. Así un device que se enroló y nunca
 * reportó también tiene referencia y deja de ser invisible en el panel.
 */
export function ingestAnchor(signals: IngestSignals): {
  since: string | null;
  neverReported: boolean;
} {
  const recorded = signals.recorded_at ?? null;
  const lastSeen = signals.last_seen_at ?? null;
  return {
    since: recorded ?? lastSeen ?? signals.enrolled_at ?? null,
    neverReported: recorded === null && lastSeen === null,
  };
}

export interface IngestFreshness {
  level: IngestFreshnessLevel;
  /** Antigüedad del último dato nuevo; null si nunca hubo uno. */
  lagMs: number | null;
  cadenceMs: number;
  cadenceSource: CadenceSource;
  warnAfterMs: number;
  downAfterMs: number;
}

function toMs(value: string | Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Mediana de los huecos entre reportes consecutivos. Ignora fechas inválidas y
 * huecos de cero (filas con el mismo `recorded_at`). Devuelve null si no hay al
 * menos un hueco positivo: con una sola muestra no hay cadencia que medir.
 */
export function medianCadenceMs(
  samples: ReadonlyArray<string | Date | number | null | undefined>
): number | null {
  const times = samples
    .map(toMs)
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let index = 1; index < times.length; index += 1) {
    const gap = times[index]! - times[index - 1]!;
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const median = gaps.length % 2 === 1 ? gaps[middle]! : (gaps[middle - 1]! + gaps[middle]!) / 2;
  return Math.round(median);
}

function resolveCadence(cadenceMs: number | null | undefined): {
  cadenceMs: number;
  cadenceSource: CadenceSource;
} {
  const measured = typeof cadenceMs === 'number' && Number.isFinite(cadenceMs) && cadenceMs > 0 ? cadenceMs : null;
  const raw = measured ?? DEFAULT_CADENCE_MS;
  return {
    cadenceMs: Math.min(Math.max(raw, CADENCE_FLOOR_MS), CADENCE_CEILING_MS),
    cadenceSource: measured === null ? 'default' : 'measured',
  };
}

/** Umbrales efectivos (cadencia recortada + atraso y caída) para explicar el chip. */
export function freshnessThresholds(cadenceMs: number | null | undefined): {
  cadenceMs: number;
  cadenceSource: CadenceSource;
  warnAfterMs: number;
  downAfterMs: number;
} {
  const resolved = resolveCadence(cadenceMs);
  return {
    ...resolved,
    warnAfterMs: resolved.cadenceMs * WARN_MULTIPLIER,
    downAfterMs: resolved.cadenceMs * DOWN_MULTIPLIER,
  };
}

/** Umbral de silencio que usa la card («Sin señal reciente»). */
export function staleAfterMs(cadenceMs: number | null | undefined): number {
  return freshnessThresholds(cadenceMs).warnAfterMs;
}

export function ingestFreshness(
  recordedAt: string | Date | number | null | undefined,
  cadenceMs: number | null | undefined,
  now: number = Date.now()
): IngestFreshness {
  const thresholds = freshnessThresholds(cadenceMs);
  const at = toMs(recordedAt);
  if (at === null) {
    return { ...thresholds, level: 'unknown', lagMs: null };
  }
  // Un reloj adelantado del nodo no produce atraso negativo.
  const lagMs = Math.max(0, now - at);
  const level: IngestFreshnessLevel =
    lagMs > thresholds.downAfterMs ? 'caido' : lagMs > thresholds.warnAfterMs ? 'atrasado' : 'ok';
  return { ...thresholds, level, lagMs };
}
