// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { NextResponse } from 'next/server';
import { sessionCookieName, sessionCookieOptions } from '@/lib/auth/session';
import { GUEST_COOKIE, guestCookieOptions } from '@/lib/auth/guest';

export async function POST() {
  const response = NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
  response.cookies.set(sessionCookieName(), '', { ...sessionCookieOptions(false), maxAge: 0 });
  response.cookies.set(GUEST_COOKIE, '', { ...guestCookieOptions(), maxAge: 0 });
  return response;
}