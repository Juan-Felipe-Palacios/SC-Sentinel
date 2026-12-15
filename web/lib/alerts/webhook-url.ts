// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Guardas de destino para webhooks (AGENTS.md §8.3): solo HTTPS, sin
// credenciales embebidas y sin loopback, privadas, link-local ni multicast.
// `isAllowedWebhookUrl` valida la URL por sí sola (sin DNS); la entrega usa
// además `resolvesToPublicAddress` para bloquear nombres que resuelven a una
// dirección privada (SSRF por DNS rebinding).

import { promises as dns } from 'node:dns';

function isBlockedIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isBlockedIPv6(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!bare.includes(':')) return false;
  if (bare === '::1' || bare === '::') return true;
  // fc00::/7 (unique local) y fe80::/10 (link-local).
  if (/^f[cd][0-9a-f]{0,2}:/.test(bare)) return true;
  if (/^fe[89ab][0-9a-f]?:/.test(bare)) return true;
  // IPv4 mapeada (::ffff:127.0.0.1).
  const mapped = bare.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  return mapped ? isBlockedIPv4(mapped[1]!) : false;
}

/** `true` solo si la URL puede ser un destino público legítimo. */
export function isAllowedWebhookUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;

  const bare = host.replace(/^\[|\]$/g, '');
  if (bare.includes(':')) return !isBlockedIPv6(host);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) return !isBlockedIPv4(bare);
  return true;
}

export type HostLookup = (hostname: string) => Promise<Array<{ address: string }>>;

const defaultLookup: HostLookup = (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true });

/**
 * `true` solo si el host de la URL resuelve (por DNS) a direcciones públicas.
 * Bloquea si la resolución falla o si cualquier dirección es privada,
 * link-local o reservada. Una IP literal se valida sin consultar DNS.
 */
export async function resolvesToPublicAddress(
  raw: string,
  lookup: HostLookup = defaultLookup
): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const bare = url.hostname.replace(/^\[|\]$/g, '');
  if (bare.includes(':')) return !isBlockedIPv6(bare);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) return !isBlockedIPv4(bare);

  try {
    const records = await lookup(bare);
    if (records.length === 0) return false;
    return records.every(({ address }) =>
      address.includes(':') ? !isBlockedIPv6(address) : !isBlockedIPv4(address)
    );
  } catch {
    return false;
  }
}
