// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { valuesMock, insertMock } = vi.hoisted(() => {
  const values = vi.fn(async () => undefined);
  return { valuesMock: values, insertMock: vi.fn(() => ({ values })) };
});

vi.mock('@/lib/db', () => ({
  db: { insert: insertMock },
  exportLogs: { table: 'export_logs' },
}));

import { logExport } from '@/lib/export/log';

describe('logExport', () => {
  beforeEach(() => {
    valuesMock.mockClear();
    insertMock.mockClear();
  });

  it('registra exportaciones PDF con bytes y filas reales', async () => {
    await logExport({
      role: 'admin',
      deviceId: 'dev_1',
      metric: 'overview',
      range: '1h',
      format: 'pdf',
      rowCount: 1,
      bytes: 4321,
    });

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(valuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'admin',
        deviceId: 'dev_1',
        metric: 'overview',
        range: '1h',
        format: 'pdf',
        rowCount: 1,
        bytes: 4321,
      })
    );
  });

  it('acepta role operator y registra la exportación', async () => {
    await logExport({
      role: 'operator',
      deviceId: 'dev_1',
      metric: 'alerts',
      range: '24h',
      format: 'csv',
      rowCount: 2,
      bytes: 128,
    });

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(valuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'operator',
        deviceId: 'dev_1',
        metric: 'alerts',
        range: '24h',
        format: 'csv',
        rowCount: 2,
        bytes: 128,
      })
    );
  });
});
