// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
//
// Upsert delta/coalescido de `device_inventory` a partir del bloque `devices`
// (tarea 2.5, ADR-0043). Patrón de `web/lib/ot/upsert.ts`:
//   - Una sola sentencia multi-fila por ventana (costo Neon acotado).
//   - UNIQUE(device_id, device_key) con guarda `last_seen < EXCLUDED.last_seen`:
//     un snapshot viejo no pisa uno nuevo y el reintento es idempotente.
//   - `first_seen = LEAST(...)` y `last_seen = GREATEST(...)`.
//   - `updated_at = now()` explícito en el DO UPDATE (bug M-19).
//   - Campos condicionales (IP, hostname, MAC, modelo) se fuerzan a `null` si
//     el bloque trae causa de redacción, aunque el agente haya mandado valor.

import type { DeviceBlock } from '@/lib/schemas/ingest';
import type { SqlTag } from '@/lib/ingest/persist';

export interface DeviceInventorySeed {
  deviceKey: string;
  ipDisplay: string | null;
  mac: string | null;
  hostname: string | null;
  ouiVendor: string | null;
  model: string | null;
  deviceType: string;
  osFamily: string | null;
  osConfidence: 'confirmed' | 'probable';
  typeConfidence: 'confirmed' | 'probable';
  /** CSV en orden lexicográfico. */
  sources: string;
  firstSeen: string;
  lastSeen: string;
}

type RedactableField = 'ip_display' | 'hostname' | 'mac' | 'model';

function nullableIfRedacted<T extends string | null>(
  value: T,
  redaction: Record<string, string> | undefined,
  field: RedactableField
): T | null {
  if (redaction && redaction[field]) return null;
  return value;
}

/** Convierte el bloque ya validado en filas listas para persistir. */
export function devicesFromBlock(block: DeviceBlock): DeviceInventorySeed[] {
  return block.devices.map((entry) => {
    const redaction = entry.redaction as Record<string, string> | undefined;
    const sources = [...new Set(entry.sources)].sort().join(',');
    return {
      deviceKey: entry.device_key,
      ipDisplay: nullableIfRedacted(entry.ip_display, redaction, 'ip_display'),
      mac: nullableIfRedacted(entry.mac, redaction, 'mac'),
      hostname: nullableIfRedacted(entry.hostname, redaction, 'hostname'),
      ouiVendor: entry.oui_vendor,
      model: nullableIfRedacted(entry.model, redaction, 'model'),
      deviceType: entry.device_type,
      osFamily: entry.os_family,
      osConfidence: entry.os_confidence,
      typeConfidence: entry.type_confidence,
      sources,
      firstSeen: new Date(entry.first_seen).toISOString(),
      lastSeen: new Date(entry.last_seen).toISOString(),
    };
  });
}

export interface UpsertDeviceInventoryInput {
  deviceId: string;
  devices: DeviceInventorySeed[];
}

/**
 * Un único statement para todo el bloque. Devuelve `null` si no hay filas:
 * nunca agrega un statement vacío. No incluye `devices_seen` (se deriva con
 * COUNT(*) sobre device_inventory).
 */
export function buildDeviceInventoryUpsertStatement(
  sql: SqlTag,
  input: UpsertDeviceInventoryInput
): unknown | null {
  if (input.devices.length === 0) return null;

  const segments: string[] = [];
  const values: unknown[] = [];
  const literal = (text: string) => {
    if (segments.length === 0) segments.push(text);
    else segments[segments.length - 1] += text;
  };
  const bind = (value: unknown) => {
    segments.push('');
    values.push(value);
  };

  literal(
    'INSERT INTO device_inventory (device_id, device_key, ip_display, mac, hostname, ' +
      'oui_vendor, model, device_type, os_family, os_confidence, type_confidence, ' +
      'sources, first_seen, last_seen) VALUES '
  );

  input.devices.forEach((device, index) => {
    if (index > 0) literal(', ');
    literal('(');
    bind(input.deviceId);
    literal(', ');
    bind(device.deviceKey);
    literal(', ');
    bind(device.ipDisplay);
    literal(', ');
    bind(device.mac);
    literal(', ');
    bind(device.hostname);
    literal(', ');
    bind(device.ouiVendor);
    literal(', ');
    bind(device.model);
    literal(', ');
    bind(device.deviceType);
    literal(', ');
    bind(device.osFamily);
    literal(', ');
    bind(device.osConfidence);
    literal(', ');
    bind(device.typeConfidence);
    literal(', ');
    bind(device.sources);
    literal(', ');
    bind(device.firstSeen);
    literal('::timestamptz, ');
    bind(device.lastSeen);
    literal('::timestamptz)');
  });

  literal(`
      ON CONFLICT (device_id, device_key) DO UPDATE SET
        first_seen = LEAST(device_inventory.first_seen, EXCLUDED.first_seen),
        last_seen = GREATEST(device_inventory.last_seen, EXCLUDED.last_seen),
        ip_display = EXCLUDED.ip_display,
        mac = EXCLUDED.mac,
        hostname = EXCLUDED.hostname,
        oui_vendor = EXCLUDED.oui_vendor,
        model = EXCLUDED.model,
        device_type = EXCLUDED.device_type,
        os_family = EXCLUDED.os_family,
        os_confidence = EXCLUDED.os_confidence,
        type_confidence = EXCLUDED.type_confidence,
        sources = EXCLUDED.sources,
        updated_at = now()
      WHERE device_inventory.last_seen < EXCLUDED.last_seen`);

  // Neon exige un template real: sin `.raw` interpreta la llamada como
  // `sql("SELECT $1", [valor])` y lanza error. Se replica el shape de un
  // tagged template para que el driver lo acepte.
  const strings = segments as unknown as TemplateStringsArray & { raw: string[] };
  strings.raw = [...segments];
  return sql(strings, ...values);
}
