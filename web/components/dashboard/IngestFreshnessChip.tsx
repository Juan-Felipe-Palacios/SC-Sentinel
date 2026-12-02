// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Chip del header: avisa cuando el ingest está atrasado o caído.
//
// Sólo aparece en esos dos casos: en operación normal no ocupa lugar. El umbral
// sale de la cadencia observada del device (ver lib/health/ingest-freshness.ts),
// no de una constante, y el tooltip explica de dónde salió.
//
// El atraso se mide con el mismo ancla que el webhook de silencio: último
// reporte → último ingest aceptado → alta del device. Un device que se enroló y
// nunca reportó también aparece acá (marcado «nunca reportó»), en vez de quedar
// invisible hasta que llegue su primer dato.
import type { HealthMetric } from '@/lib/api-types';
import { timeAgo } from '@/lib/format';
import { ingestAnchor, ingestFreshness } from '@/lib/health/ingest-freshness';

const MINUTE_MS = 60_000;

const TONES: Record<'atrasado' | 'caido', { box: string; dot: string }> = {
  atrasado: {
    box: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  caido: {
    box: 'border-red-400/40 bg-red-500/10 text-red-300',
    dot: 'bg-red-400',
  },
};

const LABELS: Record<'atrasado' | 'caido', string> = {
  atrasado: 'Ingest atrasado',
  caido: 'Ingest caído',
};

function minutes(ms: number): number {
  return Math.round(ms / MINUTE_MS);
}

export function IngestFreshnessChip({
  health,
  now,
}: {
  health: HealthMetric | undefined;
  now?: number;
}) {
  const { since, neverReported } = ingestAnchor({
    recorded_at: health?.recorded_at ?? null,
    last_seen_at: health?.last_seen_at ?? null,
    enrolled_at: health?.enrolled_at ?? null,
  });
  const freshness = ingestFreshness(since, health?.ingest_cadence_ms ?? null, now);

  // `unknown` (sin ninguna ancla) no se puede explicar; el chip no aparece.
  const level = freshness.level;
  if (level !== 'atrasado' && level !== 'caido') return null;

  const tone = TONES[level];
  const origin = neverReported ? `Sin reportes desde el alta (${timeAgo(since, now)}) · ` : '';
  const title = `${origin}Cadencia ${minutes(freshness.cadenceMs)} min (${
    freshness.cadenceSource === 'measured' ? 'mediana observada' : 'valor por defecto'
  }) · atrasado a partir de ${minutes(freshness.warnAfterMs)} min · caído a partir de ${minutes(freshness.downAfterMs)} min`;

  return (
    <span
      role="status"
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${tone.box}`}
    >
      <span className={`size-1.5 rounded-full ${tone.dot}`} aria-hidden="true" />
      {LABELS[level]} · {neverReported ? 'nunca reportó' : timeAgo(since, now)}
    </span>
  );
}
