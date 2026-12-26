// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Autorización por rol para route handlers. Solo node runtime (usa admin.ts).

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAuth } from '@/lib/auth/admin';
import { GUEST_COOKIE, verifyGuestToken, type GuestSession } from '@/lib/auth/guest';
import { resolveGuestDevice } from '@/lib/auth/guest-device';
import {
  LEGACY_ADMIN_PRINCIPAL,
  type SessionAccess,
  type SessionPrincipal,
} from '@/lib/auth/session';
import { isFeatureEnabled } from '@/lib/config/flags';
import { findActiveOperatorById } from '@/lib/query/operators';
import { clientIp } from '@/lib/http/client-ip';

export { clientIp };

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export type AuthRole = SessionAccess | 'guest';

export type ResolvedAuth =
  | { role: SessionAccess; principal: SessionPrincipal }
  | { role: 'guest'; guest: GuestSession };

export type Authorization =
  | { ok: true; auth: ResolvedAuth }
  | { ok: false; response: NextResponse };

function forbidden(message = 'permiso insuficiente'): Authorization {
  return {
    ok: false,
    response: NextResponse.json(
      { error: 'forbidden', message },
      { status: 403, headers: noStoreHeaders }
    ),
  };
}

function unauthorized(): Authorization {
  return {
    ok: false,
    response: NextResponse.json(
      { error: 'unauthorized' },
      { status: 401, headers: noStoreHeaders }
    ),
  };
}

/**
 * Admin primero (cookie sc_session / secret / Bearer). Si no hay admin, se
 * evalúa la cookie guest. Un guest autenticado en una ruta solo-admin recibe
 * 403 (no 401): las credenciales son válidas, el permiso no.
 *
 * Con FEATURE_RBAC apagada (default) se conserva el comportamiento previo:
 * cualquier sesión válida accede como admin y el guest usa el fallback demo.
 * Con FEATURE_RBAC activa, el rol se lee de `operators.role` en cada request
 * (el claim del token no autoriza por sí solo) y el guest queda acotado a
 * SC_GUEST_DEVICE_ID.
 */
export async function authorize(
  request: NextRequest,
  options: { requiredRole?: SessionAccess; allowGuest?: boolean } = {}
): Promise<Authorization> {
  const rbacEnabled = isFeatureEnabled('FEATURE_RBAC');
  const admin = await verifyAdminAuth(request, {
    route: request.nextUrl.pathname,
    method: request.method,
  });
  if (admin.authenticated) {
    const principal = admin.principal ?? LEGACY_ADMIN_PRINCIPAL;
    if (!rbacEnabled) {
      return { ok: true, auth: { role: 'admin', principal } };
    }

    let role: SessionAccess;
    let effectivePrincipal = principal;
    if (principal.kind === 'admin' || principal.operatorId === null) {
      role = 'admin';
    } else {
      const operator = await findActiveOperatorById(principal.operatorId);
      if (!operator) return unauthorized();
      role = operator.role;
      effectivePrincipal = { ...principal, access: role };
    }

    if (options.requiredRole === 'admin' && role !== 'admin') {
      return forbidden('Solo administración puede realizar esta acción.');
    }
    return { ok: true, auth: { role, principal: effectivePrincipal } };
  }

  const guestToken = request.cookies.get(GUEST_COOKIE)?.value;
  const guest = guestToken ? await verifyGuestToken(guestToken) : null;

  if (guest) {
    if (rbacEnabled) {
      const demo = await resolveGuestDevice(guest.deviceId, { requireConfigured: true });
      if (!demo.deviceId || demo.deviceId !== guest.deviceId) {
        return {
          ok: false,
          response: NextResponse.json(
            { error: 'not_found', message: 'El dispositivo de demostración no está disponible.' },
            { status: 404, headers: noStoreHeaders }
          ),
        };
      }
    }
    if (!options.allowGuest) {
      return forbidden('El modo visitante es solo lectura.');
    }
    return { ok: true, auth: { role: 'guest', guest } };
  }

  return unauthorized();
}
