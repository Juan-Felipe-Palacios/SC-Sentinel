// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

/** Fecha de actualización del feed, o «—» si no hay dato válido. */
export function formatBlocklistUpdated(timestamp: string | null | undefined): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
}
