// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Auditoría de accesos de emergencia con ADMIN_SECRET (ADR-0029) y de
// mutaciones administrativas (L4, auditoría 2026-11-09).
// Nunca registra el valor del secreto ni encabezados completos.

import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { adminAuditLog } from '@/lib/db/schema';
import { clientIp } from '@/lib/http/client-ip';
import type { SessionPrincipal } from '@/lib/auth/session';

export type AdminSecretOutcome = 'allowed' | 'denied';

export interface AdminSecretUseInput {
  route: string;
  method: string;
  outcome: AdminSecretOutcome;
  at: string;
}

/** Emite un log estructurado JSON sin el valor del secreto. */
export function recordAdminSecretUse(input: AdminSecretUseInput): void {
  console.log(
    JSON.stringify({
      event: 'admin_secret_used',
      actor: 'admin_secret',
      route: input.route,
      method: input.method,
      outcome: input.outcome,
      at: input.at,
    })
  );
}

/**
 * Anonimiza la IP antes de persistirla: IPv4 conserva /24 y IPv6 conserva /64.
 * Nunca se guarda la IP completa en `admin_audit_log`.
 */
export function anonymizeIp(ip: string): string {
  const value = ip.trim();
  if (!value || value === 'unknown') return 'unknown';

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    const octets = value.split('.');
    if (octets.some((octet) => Number(octet) > 255)) return 'unknown';
    return `${octets[0]}.${octets[1]}.${octets[2]}.0`;
  }

  if (value.includes(':')) {
    const half = value.split('%')[0];
    const [leftRaw, rightRaw = ''] = half.split('::');
    const left = leftRaw ? leftRaw.split(':') : [];
    const right = rightRaw ? rightRaw.split(':') : [];
    const missing = value.includes('::') ? 8 - left.length - right.length : 0;
    if (missing < 0) return 'unknown';
    const groups = [...left, ...Array(missing).fill('0'), ...right];
    if (groups.length !== 8 || groups.some((group) => !/^[0-9a-fA-F]{1,4}$/.test(group))) {
      return 'unknown';
    }
    return `${groups.slice(0, 4).map((group) => group.toLowerCase()).join(':')}::`;
  }

  return 'unknown';
}

export interface AdminAuditInput {
  request: NextRequest;
  actor: SessionPrincipal;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
}

/**
 * Registra una mutación administrativa en `admin_audit_log`. Es best-effort:
 * un fallo de auditoría se registra sin secretos y no rompe la mutación.
 */
export async function recordAdminAudit(input: AdminAuditInput): Promise<void> {
  try {
    await db.insert(adminAuditLog).values({
      id: randomUUID(),
      actor: input.actor.kind,
      actorOperatorId: input.actor.operatorId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId.slice(0, 256),
      route: input.request.nextUrl.pathname,
      method: input.request.method,
      ipAnonymized: anonymizeIp(clientIp(input.request)),
      outcome: 'success',
      details: input.details ?? null,
    });
  } catch (error) {
    console.log(
      JSON.stringify({
        event: 'admin_audit_failed',
        action: input.action,
        error: error instanceof Error ? error.name : 'unknown',
      })
    );
  }
}
