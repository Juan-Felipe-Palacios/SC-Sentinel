// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { values, insertMock } = vi.hoisted(() => {
  const values: unknown[] = [];
  const insertMock = vi.fn(() => ({
    values: vi.fn(async (value: unknown) => {
      values.push(value);
    }),
  }));
  return { values, insertMock };
});

vi.mock('@/lib/db', () => ({
  db: { insert: insertMock },
}));

vi.mock('@/lib/db/schema', () => ({
  adminAuditLog: { tableName: 'admin_audit_log' },
}));

import { anonymizeIp, recordAdminAudit } from '@/lib/auth/audit';

describe('lib/auth/audit admin', () => {
  beforeEach(() => {
    values.length = 0;
    insertMock.mockClear();
  });

  it('anonimiza IPv4 al /24 e IPv6 al /64', () => {
    expect(anonymizeIp('203.0.113.50')).toBe('203.0.113.0');
    expect(anonymizeIp('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::');
    expect(anonymizeIp('unknown')).toBe('unknown');
    expect(anonymizeIp('no-es-ip')).toBe('unknown');
  });

  it('registra la mutación con IP anonimizada y sin lanzar si la DB falla', async () => {
    const request = new NextRequest('http://localhost/api/trust?id=abc', {
      method: 'DELETE',
      headers: { 'x-forwarded-for': '203.0.113.50' },
    });

    await recordAdminAudit({
      request,
      actor: { kind: 'admin', operatorId: null, name: 'Admin', email: null },
      action: 'trust.revoke',
      targetType: 'trust_page',
      targetId: 'abc',
    });

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(values[0]).toEqual(
      expect.objectContaining({
        actor: 'admin',
        actorOperatorId: null,
        action: 'trust.revoke',
        targetType: 'trust_page',
        targetId: 'abc',
        route: '/api/trust',
        method: 'DELETE',
        ipAnonymized: 'unknown',
        outcome: 'success',
      })
    );

    insertMock.mockImplementationOnce(() => ({
      values: vi.fn(async () => {
        throw new Error('db down');
      }),
    }));
    await expect(
      recordAdminAudit({
        request,
        actor: { kind: 'admin', operatorId: null, name: 'Admin', email: null },
        action: 'trust.revoke',
        targetType: 'trust_page',
        targetId: 'abc',
      })
    ).resolves.toBeUndefined();
  });
});
