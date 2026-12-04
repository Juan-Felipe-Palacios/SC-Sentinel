// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Regresión de los hallazgos altos A1/A2/A3: clase C en ingest y Trust Pages.

import { describe, expect, it } from 'vitest';
import {
  AlertSchema,
  OtEndpointSchema,
  OtEventSchema,
  sanitizeClassCValue,
  sanitizeEvidenceMap,
  sanitizeSnapshotForPersistence,
} from './ingest';

describe('sanitizeClassCValue', () => {
  it.each([
    '203.0.113.7',
    'host203.0.113.7',
    '203.0.113.7abc',
    '010.0.0.1',
    '2001:db8::1',
    'fe80::',
    'ip2001:db8::1',
    'plc01.planta.local',
    'AA:BB:CC:DD:EE:FF',
  ])('redacta %s por completo', (value) => {
    expect(sanitizeClassCValue(value)).not.toMatch(/203\.0\.113|2001:db8|fe80|planta\.local|AA:BB/);
  });

  it('no redacta marcas de tiempo ni números de versión', () => {
    expect(sanitizeClassCValue('ventana 10:30:00')).toBe('ventana 10:30:00');
    expect(sanitizeClassCValue('v0.1.11')).toBe('v0.1.11');
  });
});

describe('OtEventSchema host_key validation', () => {
  const event = {
    rule: 'ot_new_master',
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    confidence: 0.9,
    evidence: { client: 'b'.repeat(32) },
    client: 'b'.repeat(32),
    server: 'c'.repeat(32),
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEventSchema.safeParse(event).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });

  it('rechaza client no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, client: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('OtEndpointSchema host_key validation', () => {
  const endpoint = {
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    role: 'server',
    port: 502,
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEndpointSchema.safeParse(endpoint).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEndpointSchema.safeParse({ ...endpoint, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('sanitizeEvidenceMap', () => {
  it('sanea claves y valores', () => {
    expect(sanitizeEvidenceMap({ 'src_ip-203.0.113.7': '2001:db8::1' })).toEqual({
      'src_ip-[dato omitido]': '[dato omitido]',
    });
  });
});

describe('OtEventSchema host_key validation', () => {
  const event = {
    rule: 'ot_new_master',
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    confidence: 0.9,
    evidence: { client: 'b'.repeat(32) },
    client: 'b'.repeat(32),
    server: 'c'.repeat(32),
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEventSchema.safeParse(event).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });

  it('rechaza client no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, client: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('OtEndpointSchema host_key validation', () => {
  const endpoint = {
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    role: 'server',
    port: 502,
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEndpointSchema.safeParse(endpoint).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEndpointSchema.safeParse({ ...endpoint, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('sanitizeSnapshotForPersistence', () => {
  it('sanea de forma recursiva sin alterar contadores', () => {
    const snapshot = {
      top_hosts: [{ host_key: 'host203.0.113.7', ip_display: 'plc01.planta.local' }],
      health: { last_error: 'fallo hacia fe80::1' },
      counters: { packets: 42 },
    };
    expect(sanitizeSnapshotForPersistence(snapshot)).toEqual({
      top_hosts: [{ host_key: 'host[dato omitido]', ip_display: '[dato omitido]' }],
      health: { last_error: 'fallo hacia [dato omitido]' },
      counters: { packets: 42 },
    });
  });
});

describe('OtEventSchema host_key validation', () => {
  const event = {
    rule: 'ot_new_master',
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    confidence: 0.9,
    evidence: { client: 'b'.repeat(32) },
    client: 'b'.repeat(32),
    server: 'c'.repeat(32),
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEventSchema.safeParse(event).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });

  it('rechaza client no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, client: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('OtEndpointSchema host_key validation', () => {
  const endpoint = {
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    role: 'server',
    port: 502,
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEndpointSchema.safeParse(endpoint).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEndpointSchema.safeParse({ ...endpoint, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('AlertSchema', () => {
  it('sanea alertas derivadas de OT que no pasan por el envelope', () => {
    const parsed = AlertSchema.safeParse({
      rule_id: 'cloud_heuristic',
      severity: 'high',
      title: 'Posible túnel desde 203.0.113.7',
      description: 'origen 2001:db8::1',
      evidence: { 'peer-198.51.100.9': 'plc01.planta.local' },
    });
    expect(parsed.success).toBe(true);
    const alert = parsed.data as { title: string; description: string; evidence: Record<string, string> };
    expect(JSON.stringify(alert)).not.toContain('203.0.113.7');
    expect(JSON.stringify(alert)).not.toContain('2001:db8::1');
    expect(JSON.stringify(alert)).not.toContain('198.51.100.9');
    expect(JSON.stringify(alert)).not.toContain('plc01.planta.local');
  });
});

describe('OtEventSchema host_key validation', () => {
  const event = {
    rule: 'ot_new_master',
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    confidence: 0.9,
    evidence: { client: 'b'.repeat(32) },
    client: 'b'.repeat(32),
    server: 'c'.repeat(32),
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEventSchema.safeParse(event).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });

  it('rechaza client no hexadecimal', () => {
    expect(
      OtEventSchema.safeParse({ ...event, client: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});

describe('OtEndpointSchema host_key validation', () => {
  const endpoint = {
    host_key: 'a'.repeat(32),
    protocol: 'modbus',
    role: 'server',
    port: 502,
  };

  it('acepta claves hexadecimales', () => {
    expect(OtEndpointSchema.safeParse(endpoint).success).toBe(true);
  });

  it('rechaza host_key no hexadecimal', () => {
    expect(
      OtEndpointSchema.safeParse({ ...endpoint, host_key: 'plc01.planta.local' }).success
    ).toBe(false);
  });
});
