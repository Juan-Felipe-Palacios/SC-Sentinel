// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Validación de entradas de la blacklist gestionada. Misma semántica que el
// parser del nodo (`agent/crates/sc-detect/src/blacklist.rs`): IP exacta o CIDR
// con prefijo 0–32 (IPv4) / 0–128 (IPv6). Los dominios se rechazan: el agente
// no resuelve nombres, así que aceptarlos crearía entradas muertas.

import { isIP } from 'node:net';

/**
 * Normaliza una entrada IP/CIDR. Devuelve `null` si no es válida.
 * No exige que la parte de red esté alineada al prefijo: el nodo aplica la
 * máscara igual que para cualquier CIDR.
 */
export function normalizeIpOrCidr(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return null;

  const slash = trimmed.indexOf('/');
  if (slash === -1) {
    return isIP(trimmed) ? trimmed : null;
  }

  const network = trimmed.slice(0, slash);
  const prefixRaw = trimmed.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixRaw)) return null;

  const family = isIP(network);
  if (!family) return null;

  const prefix = Number(prefixRaw);
  const maxPrefix = family === 4 ? 32 : 128;
  if (prefix > maxPrefix) return null;

  return `${network}/${prefix}`;
}
