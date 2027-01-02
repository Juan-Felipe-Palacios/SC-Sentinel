// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Upsert delta/coalescido de `device_inventory` (tarea 2.5, ADR-0043).

import { describe, expect, it } from 'vitest';
import { DeviceBlockSchema, DEVICE_BLOCK_MAX_BYTES } from '@/lib/schemas/ingest';
import {
  buildDeviceInventoryUpsertStatement,
  devicesFromBlock,
  type DeviceInventorySeed,
} from '@/lib/discovery/upsert';
import type { SqlTag } from '@/lib/ingest/persist';

interface Captured {
  text: string;
  values: unknown[];
}

function fakeSql() {
  const captured: Captured[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    // Neon exige strings.raw en un tagged template armado a mano.
    expect(Array.isArray(strings.raw)).toBe(true);
    const statement = { text: strings.join('?').replace(/\s+/g, ' ').trim(), values };
    captured.push(statement);
    return statement;
  }) as unknown as SqlTag;
  return { sql, captured };
}

const entry = {
  device_key: 'a'.repeat(64),
  ip_display: '192.0.2.10',
  mac: '02:00:00:00:00:10',
  hostname: 'router-lab',
  oui_vendor: 'Example Networks',
  model: 'Model X',
  device_type: 'router' as const,
  os_family: 'network' as const,
  os_confidence: 'probable' as const,
  type_confidence: 'confirmed' as const,
  sources: ['mdns' as const, 'arp' as const],
  first_seen: '2027-01-02T10:00:00Z',
  last_seen: '2027-01-02T10:30:00Z',
};

describe('DeviceBlockSchema', () => {
  it('acepta el bloque válido y ordena fuentes en el seed', () => {
    const parsed = DeviceBlockSchema.safeParse({
      devices_seen: 1,
      truncated: false,
      devices: [entry],
    });
    expect(parsed.success).toBe(true);
    const seeds = devicesFromBlock(parsed.data!);
    expect(seeds).toHaveLength(1);
    expect(seeds[0].sources).toBe('arp,mdns');
    expect(seeds[0].firstSeen).toBe('2027-01-02T10:00:00.000Z');
  });

  it('descarta entradas reject', () => {
    const parsed = DeviceBlockSchema.safeParse({
      devices_seen: 2,
      truncated: false,
      devices: [entry, { ...entry, device_key: 'b'.repeat(64), type_confidence: 'reject' }],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data!.devices).toHaveLength(1);
  });

  it('rechaza device_key no hex y campos extra', () => {
    expect(
      DeviceBlockSchema.safeParse({
        devices_seen: 1,
        truncated: false,
        devices: [{ ...entry, device_key: 'zz' }],
      }).success
    ).toBe(false);
    expect(
      DeviceBlockSchema.safeParse({
        devices_seen: 1,
        truncated: false,
        devices: [entry],
        extra: true,
      }).success
    ).toBe(false);
  });

  it('rechaza bloque que supera 256 KiB con reason oversize', () => {
    const big = 'x'.repeat(255);
    const devices = Array.from({ length: 1200 }, () => ({
      ...entry,
      hostname: big,
      model: 'm'.repeat(128),
    }));
    const result = DeviceBlockSchema.safeParse({
      devices_seen: 1200,
      truncated: true,
      devices,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const params = (result.error.issues[0] as unknown as { params?: { reason?: string } }).params;
      expect(params?.reason).toBe('oversize');
    }
    expect(DEVICE_BLOCK_MAX_BYTES).toBe(256 * 1024);
  });
});

describe('buildDeviceInventoryUpsertStatement', () => {
  it('devuelve null sin filas', () => {
    const { sql } = fakeSql();
    expect(buildDeviceInventoryUpsertStatement(sql, { deviceId: 'dev_1', devices: [] })).toBeNull();
  });

  it('emite un solo statement multi-fila con la guarda delta', () => {
    const { sql, captured } = fakeSql();
    const parsed = DeviceBlockSchema.safeParse({
      devices_seen: 2,
      truncated: false,
      devices: [entry, { ...entry, device_key: 'b'.repeat(64) }],
    });
    const seeds: DeviceInventorySeed[] = devicesFromBlock(parsed.data!);
    const statement = buildDeviceInventoryUpsertStatement(sql, {
      deviceId: 'dev_1',
      devices: seeds,
    });
    expect(statement).not.toBeNull();
    expect(captured).toHaveLength(1);
    const text = captured[0].text;
    expect(text).toContain('INSERT INTO device_inventory');
    expect(text).toContain('ON CONFLICT (device_id, device_key) DO UPDATE');
    expect(text).toContain('first_seen = LEAST(device_inventory.first_seen, EXCLUDED.first_seen)');
    expect(text).toContain('last_seen = GREATEST(device_inventory.last_seen, EXCLUDED.last_seen)');
    expect(text).toContain('updated_at = now()');
    expect(text).toContain('WHERE device_inventory.last_seen < EXCLUDED.last_seen');
    expect(text).not.toContain('devices_seen');
  });

  it('fuerza a null los campos con causa de redacción', () => {
    const parsed = DeviceBlockSchema.safeParse({
      devices_seen: 1,
      truncated: false,
      devices: [
        {
          ...entry,
          redaction: {
            ip_display: 'anonymized',
            hostname: 'anonymized',
            mac: 'anonymized',
            model: 'redacted',
          },
        },
      ],
    });
    const seeds = devicesFromBlock(parsed.data!);
    expect(seeds[0].ipDisplay).toBeNull();
    expect(seeds[0].hostname).toBeNull();
    expect(seeds[0].mac).toBeNull();
    expect(seeds[0].model).toBeNull();
    expect(seeds[0].ouiVendor).toBe('Example Networks');
  });
});
