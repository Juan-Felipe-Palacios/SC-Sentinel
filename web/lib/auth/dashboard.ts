// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Rol de la sesión para el layout del dashboard (server components).

import { cookies } from 'next/headers';
import { readSessionPrincipal, sessionCookieName, type SessionPrincipal } from '@/lib/auth/session';
import { GUEST_COOKIE, verifyGuestToken, type GuestSession } from '@/lib/auth/guest';
import { isFeatureEnabled } from '@/lib/config/flags';
import { findActiveOperatorById } from '@/lib/query/operators';

export type DashboardAuth =
  | { role: 'admin' | 'operator'; principal: SessionPrincipal }
  | { role: 'guest'; guest: GuestSession };

/** Admin gana si por alguna razón conviven ambas cookies. */
export async function getDashboardAuth(): Promise<DashboardAuth | null> {
  const store = await cookies();

  const sessionToken = store.get(sessionCookieName())?.value;
  if (sessionToken) {
    const principal = await readSessionPrincipal(sessionToken);
    if (principal) {
      if (!isFeatureEnabled('FEATURE_RBAC') || principal.kind === 'admin' || principal.operatorId === null) {
        return { role: 'admin', principal };
      }
      const operator = await findActiveOperatorById(principal.operatorId);
      if (!operator) return null;
      return { role: operator.role, principal: { ...principal, access: operator.role } };
    }
  }

  const guestToken = store.get(GUEST_COOKIE)?.value;
  if (guestToken) {
    const guest = await verifyGuestToken(guestToken);
    if (guest) return { role: 'guest', guest };
  }

  return null;
}
