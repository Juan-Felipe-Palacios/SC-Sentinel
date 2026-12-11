// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

/** Fecha de actualización del feed, o «—» si no hay dato válido. */
export function formatBlocklistUpdated(timestamp: string | null | undefined): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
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