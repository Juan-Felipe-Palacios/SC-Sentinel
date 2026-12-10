# Contrato: blacklist gestionada del device (v1)

**Estado:** vigente desde 2026-12-10 (Fase 3 del plan `plan-blacklist-bitwire.md`).
**Ámbito:** la lista de entradas **manuales** que el operador gestiona desde el
dashboard y que el agente descarga en el sync. No incluye la lista de bitwire:
esa la descarga el nodo directamente desde GitHub (ADR-0027, opción A+B).

## 1. Endpoint de lectura del agente

```
GET /api/devices/{device_id}/blacklist?cursor={ip_or_cidr}
Authorization: Bearer <token del device>
If-None-Match: "<etag>"
```

Reglas de acceso:

- Solo el token del propio `device_id` puede leer su lista. Otro device recibe
  `403`.
- Solo lectura. El CRUD vive en `/api/blacklist` con cookie de administración.
- `note`, `source` y `created_at` no salen en esta respuesta.

### 200

```json
{
  "version": 1733644800,
  "etag": "\"sha256:…\"",
  "count": 42,
  "entries": ["198.51.100.0/24", "203.0.113.7"],
  "updated_at": "2026-12-10T01:39:18.000Z",
  "next_cursor": null
}
```

| Campo | Tipo | Nota |
|---|---|---|
| `version` | entero | Época en segundos de `updated_at`; `0` si no hay entradas. |
| `etag` | string | Firma global de la lista (§2). |
| `count` | entero | Total de entradas del device. |
| `entries` | string[] | Página de IP/CIDR, orden lexicográfico por `ip_or_cidr`. |
| `updated_at` | string \| null | Última modificación en ISO 8601 UTC. |
| `next_cursor` | string \| null | Última entrada de la página si hay más; `null` en la última. |

### 304

Sin cuerpo. Se devuelve cuando `If-None-Match` coincide con el ETag vigente.

### Errores

| Código | Cuándo |
|---|---|
| 401 | Falta el Bearer o el token no existe. |
| 403 | El token pertenece a otro device. |
| 500 | Fallo interno. |

## 2. ETag

```
etag = "\"sha256:" + hex(sha256(count + "\n" + updated_at)) + "\""
```

Es **global**, igual en todas las páginas: un alta o una baja cambia el conteo o
`updated_at` y por tanto invalida el ETag. Se eligió sobre una firma de
contenido por página porque una firma por página dejaría de ver un cambio
ocurrido en una página posterior (la página 1 seguiría devolviendo 304).

## 3. Paginación

`limit` fijo de 2 000 entradas por página. El cursor es la última entrada de la
página anterior, no un índice: una alta entre dos páginas no duplica ni salta
filas.

## 4. Regla del nodo

El agente fusiona `manual > upstream > local` y **nunca vacía** la blacklist
aplicada porque este endpoint falle: en error mantiene la última lista conocida
y publica el fallo como `last_error`. Un backend caído no puede reducir la
protección del nodo.
