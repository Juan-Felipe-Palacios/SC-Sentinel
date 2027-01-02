// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Zod schemas mirroring docs/contracts/*.schema.json and docs/contracts/ingest-api.v1.md exactly.

import { z } from 'zod';

// Clase C (AGENTS.md §8): IP real, nombre de host, MAC, payload. Nunca debe
// persistirse ni renderizarse. El agente puede incluirla en `evidence` y en
// `ip_display` cuando corre con `anonymize_hosts=false`; el límite de ingest
// sanea ambos antes de que lleguen a Neon.
export const CLASS_C_REDACTED = '[dato omitido]';

// Sin \\b: una IP pegada a texto (`host203.0.113.7`) también es clase C.
const IPV4_RE = /(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)){3}/g;
// IPv6 y MAC: se aceptan grupos hexadecimales con `::` o con letras, para no
// confundir marcas de tiempo (`10:30:00`) con direcciones.
const IPV6_RE = /(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{0,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:[0-9a-fA-F]{0,4}|::[0-9a-fA-F:]+/g;
const HOSTNAME_RE = /(?:[A-Za-z0-9_-]+\.)+[A-Za-z]{2,}/g;
const MAC_RE = /(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}|[0-9a-fA-F]{4}\.[0-9a-fA-F]{4}\.[0-9a-fA-F]{4}/g;
// Nombre de equipo de una sola etiqueta (p. ej. PLC01): identificador que
// mezcla mayúsculas y dígitos, sin puntos. Se exige mayúscula para no
// confundir protocolos en minúsculas (`s7comm`, `iec104`) ni hashes hex.
const SINGLE_LABEL_HOST_RE = /\b[A-Z]{2,}[0-9]+\b/g;

function redactIpv6(match: string): string {
  return /[a-fA-F]/.test(match) || match.includes('::') ? CLASS_C_REDACTED : match;
}

export function sanitizeClassCValue(value: string): string {
  return value
    .replace(MAC_RE, CLASS_C_REDACTED)
    .replace(IPV4_RE, CLASS_C_REDACTED)
    .replace(IPV6_RE, redactIpv6)
    .replace(HOSTNAME_RE, CLASS_C_REDACTED)
    .replace(SINGLE_LABEL_HOST_RE, CLASS_C_REDACTED);
}

export function containsClassC(value: string): boolean {
  MAC_RE.lastIndex = 0;
  IPV4_RE.lastIndex = 0;
    IPV6_RE.lastIndex = 0;
  HOSTNAME_RE.lastIndex = 0;
  SINGLE_LABEL_HOST_RE.lastIndex = 0;
  if (
    MAC_RE.test(value) ||
    IPV4_RE.test(value) ||
    HOSTNAME_RE.test(value) ||
    SINGLE_LABEL_HOST_RE.test(value)
  )
    return true;
  // La comprobación de IPv6 reutiliza el mismo filtro que el reemplazo.
  IPV6_RE.lastIndex = 0;
  return [...value.matchAll(IPV6_RE)].some((m) => redactIpv6(m[0]) === CLASS_C_REDACTED);
}

/** Claves y valores de `evidence` saneados en un solo lugar (A1). */
export function sanitizeEvidenceMap(
  evidence: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!evidence) return undefined;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(evidence)) {
    clean[sanitizeClassCValue(key)] = sanitizeClassCValue(value);
  }
  return clean;
}

/**
 * Copia profunda del snapshot para persistencia (A2): el agente puede incluir
 * clase C en `ot`, `health.last_error`, `top_asns` o `top_hosts`. El hash de la
 * ventana se calcula sobre el payload original, no sobre esta copia.
 */
export function sanitizeSnapshotForPersistence<T>(value: T): T {
  if (typeof value === 'string') return sanitizeClassCValue(value) as T;
  if (Array.isArray(value)) return value.map(sanitizeSnapshotForPersistence) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[sanitizeClassCValue(key)] = sanitizeSnapshotForPersistence(entry);
    }
    return out as T;
  }
  return value;
}

let classCSanitizedCount = 0;
function logClassCSanitized(field: string, ruleId?: string): void {
  classCSanitizedCount += 1;
  // Nunca se registra el valor, solo el campo y un contador (AGENTS.md §5).
  console.warn(
    JSON.stringify({
      event: 'ingest_class_c_sanitized',
      count: classCSanitizedCount,
      field,
      rule_id: ruleId ?? null,
    })
  );
}

export const CounterSchema = z.number().int().min(0);

/** Totales reales de la ventana (ADR-0031); opcional para agentes anteriores. */
export const TotalsSchema = z.object({
  bytes_in: CounterSchema,
  bytes_out: CounterSchema,
  packets: CounterSchema,
});

export const HostStatsSchema = z
  .object({
    host_key: z.string().min(8).max(64),
    ip_display: z.string().nullable(),
    // ISO 3166-1 alpha-2, o "LAN" cuando el host es una IP privada/reservada
    // (GeoLite2 no las contiene: marcarlas evita confundirlas con "país desconocido").
    country: z.string().regex(/^[A-Z]{2,3}$/).nullable().optional(),
    bytes_in: CounterSchema,
    bytes_out: CounterSchema,
    packets: CounterSchema,
    risk_score: z.number().min(0).max(1).nullable().optional(),
  })
  .transform((host) => {
    if (host.ip_display && containsClassC(host.ip_display)) {
      logClassCSanitized('ip_display');
      return { ...host, ip_display: null };
    }
    return host;
  });

export const PortStatSchema = z.object({
  port: z.number().int().min(1).max(65535),
  protocol: z.enum(['tcp', 'udp', 'other']),
  bytes: CounterSchema,
  connections: CounterSchema,
});

export const CountryStatSchema = z.object({
  country: z.string().regex(/^[A-Z]{2,3}$/),
  bytes: CounterSchema,
  hosts: CounterSchema,
});

export const AsnStatSchema = z.object({
  asn: z.number().int().min(0),
  asn_org: z.string().optional(),
  bytes: CounterSchema,
  hosts: CounterSchema,
});

export const AlertSchema = z
  .object({
    rule_id: z.string().regex(/^[a-z0-9_]+$/).max(64),
    severity: z.enum(['info', 'low', 'medium', 'high', 'critical']),
    title: z.string().min(1).max(200),
    description: z.string().max(1000).optional(),
    evidence: z
      .record(z.string(), z.string())
      .refine(
        (ev) => {
          if (!ev) return true;
          const keys = Object.keys(ev);
          return keys.length >= 1 && keys.length <= 32;
        },
        { message: 'evidence must contain between 1 and 32 key-value pairs if present' }
      )
      .optional(),
  })
  .transform((alert) => {
    const title = sanitizeClassCValue(alert.title);
    const description =
      alert.description === undefined ? undefined : sanitizeClassCValue(alert.description);
    let changed = title !== alert.title || description !== alert.description;

    let evidence = alert.evidence;
    if (evidence) {
      const clean: Record<string, string> = {};
      for (const [key, value] of Object.entries(evidence)) {
        const cleanKey = sanitizeClassCValue(key);
        const sanitized = sanitizeClassCValue(value);
        if (sanitized !== value || cleanKey !== key) {
          changed = true;
          // Solo el nombre del campo, nunca su valor (AGENTS.md §5).
          logClassCSanitized('evidence', alert.rule_id);
        }
        clean[cleanKey] = sanitized;
      }
      evidence = clean;
    }
    if (title !== alert.title || description !== alert.description) {
      changed = true;
      logClassCSanitized(title !== alert.title ? 'title' : 'description', alert.rule_id);
    }
    // `changed` se mantiene para futuras métricas; la transformación siempre
    // devuelve la copia saneada, incluso cuando no había nada que ocultar.
    void changed;
    // No propagar `description`/`evidence` como claves obligatorias con valor
    // undefined: el tipo inferido debe seguir marcándolas opcionales.
    return {
      rule_id: alert.rule_id,
      severity: alert.severity,
      title,
      ...(description !== undefined ? { description } : {}),
      ...(evidence !== undefined ? { evidence } : {}),
    };
  });

export const AgentHealthSchema = z.object({
  capture_status: z.enum(['ok', 'degraded', 'error']),
  packets_seen: CounterSchema,
  packets_dropped: CounterSchema,
  parse_errors: CounterSchema,
  queue_depth: CounterSchema.optional(),
  spool_bytes: z.number().int().min(0).max(524288000).optional(),
  cpu_percent: z.number().min(0).max(100).optional(),
  memory_bytes: CounterSchema.optional(),
  // Métricas del colector NetFlow/IPFIX (T4.1): solo presentes si el colector está activo.
  collector_packets_received: CounterSchema.optional(),
  collector_packets_dropped: CounterSchema.optional(),
  collector_parse_errors: CounterSchema.optional(),
  collector_templates_cached: CounterSchema.optional(),
  collector_flows_normalized: CounterSchema.optional(),
  // Señales OT derivadas del bloque `ot` de la ventana (M6). Opcionales: el
  // agente las omite cuando `snapshot.ot` es null.
  ot_assets_count: CounterSchema.optional(),
  ot_protocols: z.array(z.string().min(1).max(32)).max(8).optional(),
  ot_events_count: CounterSchema.optional(),
  blacklist_entries: CounterSchema.optional(),
  // Señales de descubrimiento LAN (v0.2.0). Opcionales: agentes anteriores las omiten.
  devices_seen: CounterSchema.optional(),
  discovery_mode: z.enum(['passive', 'active']).optional(),
  discovery_capable: z.boolean().optional(),
  inventory_schema_version: z.number().int().min(1).optional(),
  last_error: z.string().max(500).nullable().optional(),
});

export const OtRoleSchema = z.enum(['client', 'server', 'both', 'unknown']);

/** Host OT hasheado: HMAC hex (8-64 caracteres) en el nodo, nunca IP ni MAC. */
export const OT_HOST_KEY_RE = /^[0-9a-f]{8,64}$/;

export const OtEventSchema = z.object({
  rule: z.string().regex(/^[a-z0-9_]+$/).max(64),
  host_key: z.string().min(8).max(64).regex(OT_HOST_KEY_RE),
  protocol: z.enum(['modbus', 's7comm', 's7comm_plus', 'dnp3', 'iec104']),
  confidence: z.number().min(0).max(1),
  evidence: z
    .record(z.string(), z.string().max(128))
    .refine(
      (ev) => {
        const keys = Object.keys(ev);
        return keys.length >= 1 && keys.length <= 32;
      },
      { message: 'evidence must contain between 1 and 32 key-value pairs' }
    ),
  client: z.string().min(8).max(64).regex(OT_HOST_KEY_RE),
  server: z.string().min(8).max(64).regex(OT_HOST_KEY_RE),
});

export const OtProtocolSchema = z.object({
  name: z.string().min(1).max(32),
  role: OtRoleSchema,
  first_seen: z.string(),
  last_seen: z.string(),
});

export const OtEndpointSchema = z.object({
  host_key: z.string().min(8).max(64).regex(OT_HOST_KEY_RE),
  protocol: z.enum(['modbus', 's7comm', 's7comm_plus', 'dnp3', 'iec104']),
  role: OtRoleSchema,
  port: z.number().int().min(1).max(65535),
});

/** Presupuesto del bloque `ot` (diseño M6 §3.1): 8192 B de JSON UTF-8 sin comprimir. */
export const OT_BLOCK_MAX_BYTES = 8192;

// El cap de bytes no se puede expresar en JSON Schema; se valida acá, en la
// segunda pasada del ingest. Un bloque que lo supera se descarta (`ot_block_discarded`)
// y la ventana sigue: nunca 4xx por `ot` (invariante M6, G2).
export const OtBlockSchema = z
  .object({
    engine: z.string().min(1).max(32),
    capture_mode: z.enum(['live', 'offline']),
    truncated: z.boolean(),
    events: z.array(OtEventSchema).max(8),
    protocols: z.array(OtProtocolSchema).max(6),
    endpoints: z.array(OtEndpointSchema).max(16),
  })
  .superRefine((block, ctx) => {
    const bytes = new TextEncoder().encode(JSON.stringify(block)).length;
    if (bytes > OT_BLOCK_MAX_BYTES) {
      // `params` es la señal legible por máquina: el ingest clasifica el
      // descarte (`oversize` vs `invalid`) sin comparar el mensaje.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `bloque ot de ${bytes} B supera el cap de ${OT_BLOCK_MAX_BYTES} B`,
        params: { reason: 'oversize', bytes },
      });
    }
  });

/** Límites del bloque de inventario LAN (tarea 2.5, ADR-0043). */
export const DEVICE_BLOCK_MAX_DEVICES = 2048;
export const DEVICE_BLOCK_MAX_BYTES = 256 * 1024;

export const DEVICE_TYPES = [
  'router', 'switch', 'ap', 'phone', 'laptop', 'desktop', 'server', 'tv',
  'console', 'camera', 'printer', 'iot', 'voip', 'nas', 'vm', 'unknown',
] as const;
export const OS_FAMILIES = [
  'windows', 'linux', 'macos', 'ios', 'android', 'embedded', 'network', 'unknown',
] as const;
export const DEVICE_SOURCES = ['arp', 'mdns', 'ssdp', 'wsdd', 'netbios', 'ttl'] as const;
export const REDACTION_CAUSES = ['anonymized', 'unsupported', 'not_discovered', 'redacted'] as const;

const DeviceEntryRawSchema = z.object({
  device_key: z.string().regex(/^[0-9a-f]{64}$/),
  ip_display: z.string().max(64).nullable(),
  mac: z.string().max(32).nullable(),
  hostname: z.string().max(255).nullable(),
  oui_vendor: z.string().max(128).nullable(),
  model: z.string().max(128).nullable(),
  device_type: z.enum(DEVICE_TYPES),
  os_family: z.enum(OS_FAMILIES).nullable(),
  // `reject` se acepta en la primera lectura y se filtra en la transformación:
  // la nube solo persiste confirmed|probable y nunca responde 4xx por eso.
  os_confidence: z.enum(['confirmed', 'probable', 'reject']),
  type_confidence: z.enum(['confirmed', 'probable', 'reject']),
  sources: z.array(z.enum(DEVICE_SOURCES)).max(8),
  first_seen: z.string().datetime({ offset: true }),
  last_seen: z.string().datetime({ offset: true }),
  redaction: z
    .object({
      ip_display: z.enum(REDACTION_CAUSES).optional(),
      hostname: z.enum(REDACTION_CAUSES).optional(),
      mac: z.enum(REDACTION_CAUSES).optional(),
      model: z.enum(REDACTION_CAUSES).optional(),
    })
    .strict()
    .optional(),
});

export type DeviceEntry = Omit<
  z.infer<typeof DeviceEntryRawSchema>,
  'os_confidence' | 'type_confidence'
> & {
  os_confidence: 'confirmed' | 'probable';
  type_confidence: 'confirmed' | 'probable';
};

/** Bloque `devices`: segunda pasada; un bloque inválido u oversize se descarta, nunca 4xx. */
export const DeviceBlockSchema = z
  .object({
    devices_seen: CounterSchema,
    truncated: z.boolean(),
    devices: z.array(DeviceEntryRawSchema).max(DEVICE_BLOCK_MAX_DEVICES),
  })
  .strict()
  .transform((block, ctx) => {
    const bytes = new TextEncoder().encode(JSON.stringify(block)).length;
    if (bytes > DEVICE_BLOCK_MAX_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `bloque devices de ${bytes} B supera el cap de ${DEVICE_BLOCK_MAX_BYTES} B`,
        params: { reason: 'oversize', bytes },
      });
      return z.NEVER;
    }
    const devices = block.devices.filter(
      (entry) => entry.os_confidence !== 'reject' && entry.type_confidence !== 'reject'
    ) as DeviceEntry[];
    return {
      devices_seen: block.devices_seen,
      truncated: block.truncated,
      devices,
    };
  });

export type DeviceBlock = z.infer<typeof DeviceBlockSchema>;

/** Candidato de anomalía local `anomaly-candidate.v1` (Fase 10, ADR-0038). */
export const AnomalySignalSchema = z
  .object({
    field: z.enum(['bytes_in', 'bytes_out', 'packets', 'hosts_observed', 'alert_count']),
    value: z.number().min(0),
    baseline: z.number().min(0),
    score: z.number(),
  })
  .strict();

export const AnomalyCandidateSchema = z
  .object({
    device_id: z.string().min(1).max(64),
    window_start: z.string().datetime({ offset: true }),
    score: z.number(),
    baseline: z
      .object({
        hours: z.literal(168),
        samples: z.number().int().min(168),
      })
      .strict(),
    signals: z.array(AnomalySignalSchema).min(1).max(5),
  })
  .strict();

// Primera pasada (E7): el core acepta `ot` como `unknown` y el bloque se valida
// aparte con `OtBlockSchema`. Así un bloque OT malformado se descarta (y se
// registra) sin tumbar la ventana completa: el contrato prohíbe 4xx por `ot`
// porque el campo es aditivo y opcional (diseño M6, G2).
export const WindowSnapshotSchema = z.object({
  top_hosts: z.array(HostStatsSchema).max(50),
  top_ports: z.array(PortStatSchema).max(50),
  top_countries: z.array(CountryStatSchema).max(30),
  top_asns: z.array(AsnStatSchema).max(30).optional(),
  totals: TotalsSchema.optional(),
  alerts: z.array(AlertSchema).max(50),
  health: AgentHealthSchema,
  ot: z.unknown().optional(),
  // Bloque aditivo de inventario LAN: se valida en la segunda pasada
  // (DeviceBlockSchema) y nunca produce 4xx por sí mismo.
  devices: z.unknown().optional(),
  anomaly_candidate: AnomalyCandidateSchema.optional(),
});

export const DeviceIdentitySchema = z.object({
  id: z.string().min(1).max(64),
  agent_version: z.string().min(1).max(32),
  // Clase C (AGENTS.md §8): el agente ya no lo envía. Opcional solo por
  // compatibilidad con agentes anteriores; el servidor no lo persiste.
  hostname: z.string().min(1).max(255).optional(),
  boot_id: z.string().min(1).max(64),
});

export const WindowMetadataSchema = z.object({
  id: z.string().min(1).max(64),
  start: z.string(),
  end: z.string(),
  duration_ms: CounterSchema,
  sequence: CounterSchema,
});

export const IngestEnvelopeSchema = z.object({
  v: z.literal(1),
  device: DeviceIdentitySchema,
  window: WindowMetadataSchema,
  snapshot: WindowSnapshotSchema,
});

export type IngestEnvelope = z.infer<typeof IngestEnvelopeSchema>;
// `ot` queda como `unknown` en el tipo del core: quien lo consume usa el
// resultado de la segunda pasada (`OtBlock`), no el payload crudo.
export type WindowSnapshot = z.infer<typeof WindowSnapshotSchema>;
export type OtRole = z.infer<typeof OtRoleSchema>;
export type OtBlock = z.infer<typeof OtBlockSchema>;
export type OtEvent = z.infer<typeof OtEventSchema>;
export type OtEndpoint = z.infer<typeof OtEndpointSchema>;
export type HostStats = z.infer<typeof HostStatsSchema>;
export type PortStat = z.infer<typeof PortStatSchema>;
export type CountryStat = z.infer<typeof CountryStatSchema>;
export type AsnStat = z.infer<typeof AsnStatSchema>;
export type Totals = z.infer<typeof TotalsSchema>;
export type Alert = z.infer<typeof AlertSchema>;
export type AgentHealth = z.infer<typeof AgentHealthSchema>;
export type AnomalyCandidate = z.infer<typeof AnomalyCandidateSchema>;
export type AnomalySignal = z.infer<typeof AnomalySignalSchema>;

