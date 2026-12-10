// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Helpers puros de la sección "Blacklist gestionada" de SettingsView. Se
// separan del componente para poder probarlos sin jsdom (convención del
// dashboard: blocklist-stats-view.ts).

/** Tope duro del servidor (`BLACKLIST_MANAGED_MAX_ENTRIES_PER_DEVICE`). */
export const BLACKLIST_MANAGED_LIMIT = 10_000;

/** URL del listado admin para un device. */
export function blacklistListUrl(deviceId: string): string {
  return `/api/blacklist?device_id=${encodeURIComponent(deviceId)}`;
}

export interface BlacklistAddFeedback {
  /** La entrada quedó creada. */
  ok: boolean;
  /** Ya existía: no es un error. */
  duplicate: boolean;
  /** Mensaje para mostrar al operador. */
  message: string;
}

function readErrorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const code = (body as { error?: unknown }).error;
  return typeof code === 'string' ? code : null;
}

/**
 * Traduce la respuesta de `POST /api/blacklist` a un mensaje de la interfaz.
 * El servidor valida IP/CIDR: la UI no repite el parser.
 */
export function blacklistAddFeedback(status: number, body: unknown): BlacklistAddFeedback {
  if (status === 201) {
    return {
      ok: true,
      duplicate: false,
      message: 'Entrada agregada. El agente la aplica en el próximo sync.',
    };
  }
  if (status === 200) {
    return {
      ok: false,
      duplicate: true,
      message: 'Esa entrada ya está en la lista de este dispositivo.',
    };
  }
  if (status === 409 || readErrorCode(body) === 'blacklist_entry_limit') {
    return {
      ok: false,
      duplicate: false,
      message: `Alcanzaste el tope de ${BLACKLIST_MANAGED_LIMIT.toLocaleString('es-AR')} entradas de este dispositivo. Borrá alguna para agregar otra.`,
    };
  }
  if (status === 401) {
    return {
      ok: false,
      duplicate: false,
      message: 'Tu sesión expiró: volvé a entrar para cambiar la blacklist.',
    };
  }
  if (status === 403) {
    return {
      ok: false,
      duplicate: false,
      message: 'Solo el administrador puede cambiar la blacklist.',
    };
  }
  if (status === 400) {
    return {
      ok: false,
      duplicate: false,
      message: 'Entrada inválida: usá una IP exacta o un CIDR (por ejemplo, 203.0.113.7 o 198.51.100.0/24).',
    };
  }
  return {
    ok: false,
    duplicate: false,
    message: `No se pudo guardar la entrada (${status}).`,
  };
}

/** Nota legible de una entrada; los vacíos se ven como «—». */
export function blacklistNoteLabel(note: string | null | undefined): string {
  const trimmed = note?.trim();
  return trimmed ? trimmed : '—';
}
