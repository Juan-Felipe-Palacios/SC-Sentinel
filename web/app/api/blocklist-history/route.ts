// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize, clientIp } from '@/lib/auth/resolve';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_HISTORY_URL =
  'https://raw.githubusercontent.com/bitwire-it/ipblocklist/main/stats/history.json';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };
const successHeaders = { 'Cache-Control': 'private, max-age=3600' };

const HistoryEntrySchema = z.object({
  date: z.string().min(1),
  timestamp: z.number().finite(),
  total_ipv4_addresses_covered: z.number().int().nonnegative(),
});

const HistorySchema = z.array(HistoryEntrySchema).min(1);

export async function GET(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: true });
  if (!check.ok) return check.response;

  if (check.auth.role === 'guest') {
    const limit = checkGuestRequestLimit(clientIp(request));
    if (!limit.allowed) return guestRateLimitResponse(limit.retryAfterSeconds);
  }

  const sourceUrl = process.env.BLOCKLIST_HISTORY_URL ?? DEFAULT_HISTORY_URL;

  let res: Response;
  try {
    res = await fetch(sourceUrl, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    logServerError('blocklist_history_failed', error);
    return NextResponse.json(
      { status: 'unavailable', reason: 'upstream_error', entries: null },
      { status: 502, headers: noStoreHeaders }
    );
  }

  if (!res.ok) {
    logServerError('blocklist_history_failed', new Error(`upstream HTTP ${res.status}`), {
      code: 'upstream_http',
    });
    return NextResponse.json(
      { status: 'unavailable', reason: 'upstream_error', entries: null },
      { status: 502, headers: noStoreHeaders }
    );
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch (error) {
    logServerError('blocklist_history_failed', error);
    return NextResponse.json(
      { status: 'unavailable', reason: 'invalid_shape', entries: null },
      { status: 200, headers: noStoreHeaders }
    );
  }

  const parsed = HistorySchema.safeParse(payload);
  if (!parsed.success) {
    logServerError('blocklist_history_invalid_shape', parsed.error, { code: 'invalid_shape' });
    return NextResponse.json(
      { status: 'unavailable', reason: 'invalid_shape', entries: null },
      { status: 200, headers: noStoreHeaders }
    );
  }

  const entries = [...parsed.data]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((e) => ({ date: e.date, total: e.total_ipv4_addresses_covered }));

  return NextResponse.json(
    { status: 'ok', entries },
    { status: 200, headers: successHeaders }
  );
}