# Contrato de API — `/api/ingest` v1

**Estado:** Congelado para v1 · **Fuente:** spec v2.1 §5.1, §6, §8, §9 · **Última actualización:** 2026-11-29

> Cambiar este contrato = cambiar agente + web + `docs/contracts/*.schema.json` + ejemplos en el mismo PR (ADR-0001).

> **Nota de compatibilidad:** el saneamiento de clase C descrito en la regla 1.2 se aplica en el endpoint de ingest desde `main` (commit `d844e2a`, PR #12). El tag `v0.1.11` publicado (`9ead440`) es anterior y no incluye ese cambio; `v0.1.12` sí lo incorpora. Los artefactos publicados no se reemplazan (AGENTS.md §7.5).

## 1. Request

```http
POST /api/ingest HTTP/1.1
Host: sc-sentinel.vercel.app
Authorization: Bearer <device-token>
Content-Type: application/json
Content-Encoding: gzip | zstd          # Opcional (solo si el cuerpo está comprimido)
```

- Autenticación: `Bearer` + device-token; el servidor guarda/valida el hash SHA-256 (`devices.token_hash`).
- `Content-Encoding` es del **payload**, no del transporte; el route descomprime explícitamente (zlib stdlib para gzip; `fzstd` para zstd) — ADR-0009. v1 envía gzip.

### 1.1 Cuerpo (JSON)

Estructura `{ v, device, window, snapshot }`. Esquemas normativos:

| Parte | Esquema |
|-------|---------|
| `snapshot.top_hosts` / `top_ports` / `top_countries` / `health` | `window-snapshot.v1.schema.json` |
| `snapshot.alerts[n]` | `alert.v1.schema.json` |
| `snapshot.health` (referencia salud extendida) | `agent-health.v1.schema.json` |

Bloque aditivo de inventario LAN (`snapshot.devices`, opcional, desde v0.2.0): ver `device-inventory.v1.md` y `device-inventory.v1.schema.json`. Cap 256 KiB y 2048 dispositivos. La web lo extrae a `device_inventory`, lo elimina de `snapshot_json` y **nunca responde 4xx** por un bloque `devices` inválido (lo descarta y registra `devices_block_discarded`). Las entradas `reject` se filtran sin 4xx. Un agente `0.1.19` sin `devices` sigue pasando sin cambios. Señales de salud opcionales: `health.devices_seen`, `health.discovery_mode`, `health.discovery_capable`, `health.inventory_schema_version`.

Indicadores OT de salud (M6, opcionales): `snapshot.health.ot_assets_count` (entero ≥0), `snapshot.health.ot_protocols` (array de strings, máx. 8), `snapshot.health.ot_events_count` (entero ≥0). Un agente que no emite bloque `ot` los omite (null en persistencia).

Ejemplo completo válido: `examples/ingest-request.valid.json`. Contraejemplo: `examples/ingest-request.invalid.json`.

### 1.2 Reglas de privacidad (normativas)

- `ip_display` **no sale del nodo** a partir de la versión nueva del agente (posterior a la 0.1.12): el agente lo anula antes de serializar el envelope si el valor parece una IP, un nombre de host o una MAC (clase C, §8 de `AGENTS.md`). La 0.1.12 y anteriores **todavía lo envían** cuando `anonymize_hosts = false`; el endpoint de ingest lo anula en la nube como defensa adicional y no lo persiste. El dashboard no muestra esa IP ni resuelve DNS inverso sobre el valor.
- En la versión nueva del agente, `anonymize_hosts` ya no cambia lo que llega a la nube: con `true` (recomendado) ni siquiera construye `ip_display`; con `false` lo construye para uso local y el saneamiento del límite del nodo lo envía `null`. En la 0.1.12 y anteriores, `false` hacía viajar la IP. `host_key` (HMAC truncado) es el único identificador persistente de host.
- Las IPs privadas/reservadas (RFC1918, loopback, link-local, CGNAT, ULA IPv6) no están en GeoLite2 y se emiten con `country: "LAN"` para no confundirlas con destinos sin geolocalizar.
- El snapshot contiene SOLO señales agregadas. Jamás raw packets ni flujos individuales.
- `device.hostname` es **opcional**: la versión nueva del agente (posterior a la 0.1.12) ya no lo envía —es clase C (`AGENTS.md` §8)— y el servidor lo acepta solo por compatibilidad. La 0.1.12 y anteriores **todavía lo envían** en cada sync; el servidor no lo persiste. Además, el agente nuevo sanea antes de serializar y de nuevo en cada envío (lo que cubre los batches previos que ya estaban en el spool) `alerts[].title/description/evidence`, `health.last_error`, `ip_display` y la evidencia del bloque `ot`; el saneamiento del ingest queda como defensa adicional.

### 1.3 Límites

- Payload máximo comprimido: **128 KB**; sin comprimir: **512 KB** (413 si se excede).
- `top_hosts` ≤ 50 · `top_ports` ≤ 50 · `top_countries` ≤ 30 · `alerts` ≤ 50 por ventana · `devices` ≤ 2048 entradas y ≤ 256 KiB de JSON UTF-8. El tope de alertas está aplicado en el agente (`agent/crates/sc-detect/src/lib.rs:113`, `alerts.truncate(config.max_alerts)`, default 50 en `:60`), además del límite de Zod en la web.

### 1.4 Rate limit

- Por device (token válido): token bucket **60 req/min, burst 30** (dimensionado para drenar spool en minutos — ADR-0011).
- Anti-abuse por IP sin token válido: **20 req/min → 401**.
- Excedido → `429` con `Retry-After`.

### 1.5 Ingest por lotes (SYNC-30)

El endpoint acepta, además del envelope único de §1.1, un **lote** de N ventanas en una
sola petición. Un lote cuenta como una sola petición para el rate limit de §1.4.

Formas aceptadas (equivalentes):

```json
{ "windows": [ { v, device, window, snapshot }, ... ] }
```

```json
[ { v, device, window, snapshot }, ... ]
```

- Cada elemento del lote es un envelope completo válido según §1.1.
- Tamaño máximo: **10 ventanas por lote** (default y tope actual). Superarlo → `400 { error: "batch_too_large" }`.
- Lote vacío → `400`.
- Límites de cuerpo de §1.3 siguen aplicando al lote completo: **512 KB sin comprimir / 128 KB gzip**. Si un lote de varias ventanas los supera (`413`), el agente reintenta **ventana por ventana**; solo una ventana que sola siga superándolos va a dead-letter.
- Persistencia: cada ventana válida se guarda en **su propia transacción**. Un fallo a mitad devuelve `5xx` y el agente reenvía el lote; las ventanas ya guardadas responden `duplicate` (idempotente), así que el reintento no duplica datos.
- `payload_hash` audita la **ventana cruda**: el cuerpo del envelope único o el objeto de cada ventana del lote, antes de las transformaciones de Zod.
- Compatibilidad: un envelope único (objeto sin `windows`) sigue respondiendo
  `{ status: "processed" | "duplicate" }` como en §2.

## 2. Respuestas

| Código | Body | Acción del agente |
|--------|------|-------------------|
| 200 | `{status:"processed"}` | batch confirmado → eliminado del spool |
| 200 | `{status:"duplicate"}` | `(device_id, window_id)` ya procesado (idempotente, ADR-0008) o `(device_id, start_at)` ya cubierto por otra ventana → eliminado del spool; el reenvío nunca es error |
| 200 | `{results:[{window_id,status,...}]}` | Respuesta de un lote (§1.5). `status` ∈ `processed` \| `duplicate` \| `rejected`. Una ventana inválida se marca `rejected` (con `reason`) y no se reintenta; las válidas se persisten. |
| 400 | problema de schema | batch → dead_letter local; reportar error de contrato |
| 401 | token inválido/desconocido | estado `needs_enrollment` |
| 403 | token expirado/revocado | estado `needs_enrollment` |
| 408 | timeout | reintento backoff |
| 413 | payload too large | dividir batch o dead_letter |
| 429 | rate limit | reintento backoff (usar `Retry-After`) |
| 5xx | error servidor | reintento backoff con jitter |

Backoff del agente: exponencial 1→60 s + jitter; 2xx elimina del spool; 401/403 no reintentan indefinidamente (`needs_enrollment`, spool conservado).

## 3. Idempotencia

- `UNIQUE(device_id, window_id)` en `flow_windows` y en el ledger `ingest_batches`.
- `UNIQUE(device_id, start_at)` en `flow_windows`: dos agentes sobre el mismo device emiten `window_id` distintos para el mismo intervalo de 30 s; el segundo se descarta en lugar de duplicar los totales.
- Insert `ON CONFLICT DO NOTHING` → duplicado = `200 {status:"duplicate"}`, sin doble métrica. En ese caso no se insertan `host_stats`, `alerts` ni `agent_health`, y el ledger queda con `status = duplicate`.
- `ingest_batches.payload_hash` audita si el reenvío era idéntico. `ingest_batches` no tiene FK (ledger independiente, retención 2 días).

## 4. Errores de validación (400)

Body `application/problem+json` estilo RFC 7807 simplificado:

```json
{ "error": "validation_failed", "path": "snapshot.top_hosts[2].bytes_in", "message": "expected integer >= 0" }
```

Nunca se loguea ni se devuelve el payload completo (reglas §9.3 del spec).

## 5. Fuera del alcance de este documento

- `/api/query` y `/api/ai/analyze`: contratos de lectura en el spec §5.2–§5.4 (cookies admin; shapes según `metric`); endpoints de cron con `x-cron-secret`.
