# Contrato: inventario de dispositivos LAN (v1)

**Estado:** vigente desde 2027-01-02 (tarea 2.5, plan `plan-descubrimiento-dispositivos.md` v1.3).
**Ámbito:** bloque aditivo `snapshot.devices` que el agente envía en `/api/ingest`
cuando el descubrimiento pasivo está habilitado. La web lo extrae a la tabla
`device_inventory` y **no** lo guarda en `snapshot_json`. Aplica la política de
clase C de ADR-0043.

## 1. Bloque `devices`

```json
{
  "devices_seen": 2,
  "truncated": false,
  "devices": [
    {
      "device_key": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "ip_display": null,
      "mac": null,
      "hostname": null,
      "oui_vendor": "Example Networks",
      "model": null,
      "device_type": "router",
      "os_family": "network",
      "os_confidence": "probable",
      "type_confidence": "confirmed",
      "sources": ["arp", "mdns"],
      "first_seen": "2027-01-02T10:00:00Z",
      "last_seen": "2027-01-02T10:30:00Z",
      "redaction": {
        "ip_display": "anonymized",
        "mac": "anonymized",
        "hostname": "anonymized",
        "model": "not_discovered"
      }
    }
  ]
}
```

| Campo | Tipo | Clase | Regla |
|---|---|---|---|
| `devices_seen` | entero ≥ 0 | A | Conteo bruto de dispositivos vistos por el agente, incluidos los truncados. En la nube se deriva con `COUNT(*)` sobre `device_inventory`; no se persiste columna. |
| `truncated` | booleano | A | `true` si la lista superó `max_devices` (2048) o el techo de 256 KiB. |
| `devices` | `DeviceEntry[]` | — | Máximo 2048 entradas. El bloque completo no debe superar **256 KiB** de JSON UTF-8. |
| `device_key` | string hex de 64 | B | HMAC-SHA256 con clave propia de descubrimiento (`HMAC(mac)` o fallback O-3). |
| `ip_display` | string \| null | C | `null` con causa `anonymized` si `anonymize_hosts=true`. Puede ser `null` si no se descubrió. |
| `mac` | string \| null | C | Viaja según DESC-6 y ADR-0043. `null` con causa `anonymized` o `not_discovered`. |
| `hostname` | string \| null | C | Misma regla que `ip_display`. |
| `oui_vendor` | string \| null | A | Fabricante del OUI; `null` con causa `unsupported` si no hay OUI o es administración local. |
| `model` | string \| null | C | Viaja según DESC-4. `null` con causa `anonymized`, `unsupported`, `not_discovered` o `redacted`. |
| `device_type` | enum | A | `router`, `switch`, `ap`, `phone`, `laptop`, `desktop`, `server`, `tv`, `console`, `camera`, `printer`, `iot`, `voip`, `nas`, `vm`, `unknown`. |
| `os_family` | enum \| null | A | `windows`, `linux`, `macos`, `ios`, `android`, `embedded`, `network`, `unknown`. |
| `os_confidence` | enum | A | Solo `confirmed` o `probable`. Las señales `reject` se conservan en el nodo y **se descartan en la nube sin 4xx**. |
| `type_confidence` | enum | A | Solo `confirmed` o `probable`; misma regla. |
| `sources` | array de enum | A | `arp`, `mdns`, `ssdp`, `wsdd`, `netbios`, `ttl`; máximo 8, sin duplicados. |
| `first_seen` | string ISO-8601 UTC | B | Primer avistamiento en el nodo. |
| `last_seen` | string ISO-8601 UTC | B | Último avistamiento en el nodo. |
| `redaction` | objeto opcional | A | Causas por campo (`ip_display`, `hostname`, `mac`, `model`): `anonymized`, `unsupported`, `not_discovered`, `redacted`. Solo se aceptan los campos presentes. |

`sources` se persiste como CSV en orden lexicográfico en `device_inventory`.
`seen_count` es local y no se publica.

## 2. Compatibilidad y persistencia

- El bloque es **opcional y aditivo** (`#[serde(default, skip_serializing_if = "Option::is_none")]`
  en el agente). Un agente `0.1.19` sin `devices` sigue pasando el ingest.
- Un bloque `devices` malformado **nunca produce 4xx**: la segunda pasada de Zod
  lo descarta, registra `devices_block_discarded` y la ventana sigue.
- Las entradas con `os_confidence` o `type_confidence` igual a `reject` se
  filtran antes de persistir.
- Upsert delta/coalescido en `device_inventory` con
  `UNIQUE(device_id, device_key)` y guarda
  `WHERE device_inventory.last_seen < EXCLUDED.last_seen`. Un snapshot viejo no
  pisa uno nuevo. `first_seen = LEAST(...)`, `last_seen = GREATEST(...)`.
- El `devices` no se guarda en `snapshot_json`; la web lo elimina del snapshot
  antes de persistirlo.
- Retención: **30 días** por `last_seen`, sin excepción (DESC-3, ADR-0043).
