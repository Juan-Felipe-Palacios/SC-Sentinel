// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

/** Fecha de actualización del feed, o «—» si no hay dato válido. */
export function formatBlocklistUpdated(timestamp: string | null | undefined): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Distribución CIDR ordenada por prefijo numérico (las claves llegan como string). */
export function sortCidrDistribution(
  dist: Record<string, number> | null | undefined
): { prefix: number; count: number }[] {
  if (!dist) return [];
  return Object.entries(dist)
    .map(([key, count]) => ({ prefix: Number(key), count: Number(count) }))
    .filter((item) => Number.isFinite(item.prefix) && Number.isFinite(item.count))
    .sort((a, b) => a.prefix - b.prefix);
}

/** Top N fuentes por cantidad, ordenadas de mayor a menor. */
export function topSources<T extends { url: string; count: number }>(
  entries: T[] | null | undefined,
  limit = 5
): T[] {
  if (!entries) return [];
  return [...entries].sort((a, b) => b.count - a.count).slice(0, limit);
}

/** Fecha corta para el eje temporal del histórico. */
export function formatHistoryDate(date: string | null | undefined): string {
  if (!date) return '—';
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
}