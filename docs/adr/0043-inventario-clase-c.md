# ADR-0043 — Divulgación de clase C del inventario de dispositivos

**Fecha:** 2027-01-02 · **Estado:** Aceptada · **Relacionadas:** ADR-0021, ADR-0022, ADR-0041, ADR-0042, `AGENTS.md` §8, `docs/plans/plan-descubrimiento-dispositivos.md` v1.3, `docs/plans/etapa-2-backlog.md` B-029

## Contexto

El inventario de dispositivos descubiertos incluye datos que `AGENTS.md` §8
clasifica como clase C (IP, nombre de host, MAC). Con DESC-2, DESC-4 y DESC-6 el
propietario decidió (2027-01-01) que el inventario viaja a la nube, incluidas la
MAC y el modelo. El código real aplica una barrera parcial:
`sc-capture/src/sanitize.rs:140-144` anula `ip_display` en ventana clase C,
`sc-sync/src/envelope.rs:84,236-251` repite la regla y
`docs/contracts/window-snapshot.v1.schema.json:26` la documenta. Los defaults de
`anonymize_hosts` están divergentes (`sc-config/src/lib.rs:23` = `false`;
`sc-aggregate/src/window.rs:96` = `true`), por lo que no se afirma que la IP
suba hoy por defecto en todos los caminos. B-029 sigue abierta hasta este ADR.

## Decisiones O-1 a O-5 (aceptadas el 2027-01-02)

| # | Decisión |
|---|---|
| O-1 | **Cifrado en reposo de MAC y modelo: AES-GCM con clave fuera de la base de datos.** La clave no vive en Neon ni en el repositorio; mismo tratamiento que la clave HMAC. Mínimo obligatorio: no exponer MAC ni modelo en logs ni en exportaciones por defecto. |
| O-2 | **`anonymize_hosts = true` anula IP, hostname, MAC y modelo** con causa `anonymized`. |
| O-3 | **`device_key = HMAC(mac)`** con clave propia derivada del dominio (no `SC_HMAC_KEY` ni `SC_OT_HMAC_KEY`). Sin MAC ni ARP: derivación documentada de `(device_id, IP, instancia mDNS)`. La fórmula exacta y la regla de colisión se fijan en la tarea 2.1/2.6; no se inventan en la implementación. |
| O-4 | **MAC enmascarada por defecto** en `/devices`; revelar y exportar solo con rol autorizado y auditoría (`admin_audit_log`). Sin exportación por defecto. |
| O-5 | **Alcance activo v0.2.0: solo `SendARP` unicast** (ADR-0041). |

## Política por campo

| Campo | Clase | Local (nodo) | Snapshot al ingest | Fila `device_inventory` | Regla `anonymize_hosts = true` | Causa de `null` |
|---|---|---|---|---|---|---|
| `device_key` | B (pseudónimo) | sí | sí | sí | no cambia | no aplica |
| `ip_display` | C | sí | condicional | nullable | `null` | `anonymized` |
| `hostname` | C | sí | condicional | nullable | `null` | `anonymized` |
| `mac` | C | sí | condicional | nullable, cifrada con AES-GCM | `null` | `anonymized` / `not_discovered` |
| `oui_vendor` | A (público) | sí | sí | sí | se conserva | `unsupported` si no hay OUI o U/L = 1 |
| `model` | C | sí | condicional | nullable, cifrado con AES-GCM | `null` | `anonymized` / `unsupported` / `not_discovered` / `redacted` |
| `device_type` | A | sí | sí | sí | se conserva | `unknown` |
| `os_family` | A | sí | sí | sí | se conserva | `unknown` |
| `sources` / confianza | A | sí | sí | sí | se conserva | no aplica |

Notas:

- El inventario completo (clase C) vive en el SQLite local del nodo. La nube
  recibe el bloque `devices` con la política anterior y lo extrae a
  `device_inventory`; el bloque **no** se guarda en `snapshot_json`.
- `DeviceIdentity.hostname` del contrato actual no se reutiliza: el servidor lo
  acepta y lo descarta (`sc-core/src/types.rs:305-308`). El inventario lleva su
  propio campo `hostname`.
- `reject` se filtra en la nube: solo se aceptan `confirmed` y `probable`; las
  señales `reject` quedan en el SQLite local.
- `first_seen` se reinicia si el dispositivo reaparece tras la retención de 30
  días. `seen_count` es local y no se publica.
- Retención: **30 días** por `last_seen` (DESC-3), sin excepción (no aplica
  ADR-0021). La limpieza en `web/lib/cleanup/retention.ts` usa la clave
  `deviceInventory: 30` y la fila figura en `/legal/privacy`.

## Reconciliación con `AGENTS.md` §8 y con B-029

- `AGENTS.md` §8 clasifica la MAC y el nombre de host como clase C «nunca sale
  del nodo». Este ADR registra la decisión del propietario de divulgarlos como
  inventario bajo la política por campo y `anonymize_hosts`, igual que ya ocurría
  con `ip_display`. El texto de `AGENTS.md` §8 no se edita aquí; la excepción
  queda documentada en este ADR y en `/legal/privacy`.
- **B-029** («Decisión `anonymize_hosts`») queda **cerrada** por O-2: con
  `true` se anulan IP, hostname, MAC y modelo; con `false` viajan IP y hostname
  con la política anterior y MAC/modelo como inventario. El `host_key` sigue
  siendo HMAC en ambos modos.
- Se actualizan `docs/legal/privacy-policy-draft.md`, `/legal/privacy` (fila de
  retención en la tarea 2.5) y `docs/reference/data-model.md`.

## Consecuencias

- Riesgo legal documentado: el dashboard pasa a ser un registro de hardware del
  cliente (IP, hostname, MAC, modelo). Mitigación: retención de 30 días, cifrado
  de MAC y modelo en reposo, `anonymize_hosts`, MAC enmascarada por defecto y
  auditoría de revelado/exportación.
- Costo Neon: el bloque se extrae del snapshot y se actualiza en delta; `devices_seen`
  se deriva con `COUNT(*)`. Medir CU-horas antes y después (tarea 2.5/2.7).
- La implementación corresponde a las tareas 2.1, 2.3, 2.5, 2.6 y 3.1 con su
  propio «dale»; este ADR no autoriza código.
