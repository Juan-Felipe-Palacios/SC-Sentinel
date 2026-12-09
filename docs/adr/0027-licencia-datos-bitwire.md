# ADR-0027 — Licencia de los datos de bitwire-it/ipblocklist

**Estado:** Aceptado.
**Fecha:** 2026-12-09.
**Decisión del propietario:** opción **A + B** (§4), instrucción del 2026-12-09.
**Contexto:** ADR-0021 (excepción de retención de `ot_assets`), ADR-0015 (GeoLite2 en runtime).
**Relacionado:** `agent/crates/sc-agent/src/main.rs` (descarga y cache de `blacklist_url`), `agent/crates/sc-detect/src/blacklist.rs`, `web/app/api/blocklist-stats/route.ts`, `docs/plans/plan-blacklist-bitwire.md` §5 y §8.

## 1. Decisión

Se usa la lista de `bitwire-it/ipblocklist` **solo como entrada de detección en el nodo**. La lista upstream **no se persiste en Neon** y **no se sirve desde la nube**. El dashboard muestra solo contadores agregados (clase A) y metadatos del snapshot (URL, hash y conteo). Las entradas que el operador agrega a mano son las únicas que se guardan y se sirven a los agentes (Fase 3).

Esta es la combinación **A + B**:

- **A — cache de runtime en el nodo:** el agente descarga la lista, la usa y la cachea en disco local. No hay redistribución del contenido desde la nube.
- **B — persistir solo el origen, no el contenido:** en Neon se guarda, como máximo, la URL, el hash y el conteo del snapshot. Nunca las IPs ni los CIDR del feed.

**Alcance del gate:** con A + B, la Fase 1 (persistir `blacklist_entries` en `agent_health`) queda autorizada, porque ese campo es un **conteo** derivado, no el contenido de la lista. La Fase 3 solo puede guardar entradas **manuales** del operador.

## 2. Problema que resuelve

El plan de blacklist asumía que la lista de bitwire era de uso libre. No lo es. El código es MIT, pero **los datos tienen una licencia distinta**. Sin una decisión escrita, cualquier fase que guarde o sirva esos datos en Neon crea un riesgo legal para un producto propietario que se instala en clientes.

AGENTS.md §12.6 no permite dar asesoría legal. Este ADR documenta el riesgo y la decisión del propietario, no la resuelve.

## 3. Hechos verificados

**Ancla de lectura:** `repo@74bb786657706f49229990cbe55f5fb684519542` (2026-12-09T00:28:24Z). Consulta del 2026-12-09.

| Hecho | Valor | Fuente |
|---|---|---|
| Licencia del código | **MIT** (Copyright 2026 Bitwire) | `LICENSE` en el commit anclado |
| Licencia de los datos | **CC BY-NC-SA 4.0** | `README`, sección Data |
| Uso comercial de los datos | **No permitido** sin acuerdo aparte | `README` + blog de bitwire |
| Proveedores upstream | ~40 fuentes; varias prohíben el uso comercial sin acuerdo | `README`, sección Data |
| Alcance del carve-out | El `LICENSE` es MIT puro; la separación código/datos existe **solo en el README** | `LICENSE`, `README` |
| `stats/*` | No se nombra explícitamente; el README dice «`inbound.txt`, `outbound.txt`, etc.» | `README` |

**Riesgo de lectura:** quien lea solo `LICENSE` no ve la restricción NC. El ADR deja constancia para que el equipo no vuelva a asumir MIT sobre los datos.

**No verificado:** los términos de cada uno de los ~40 feeds upstream. Se toma la advertencia del README como cierta.

## 4. Opciones comparadas

| Opción | Descripción | Postura NC/SA | Coste |
|---|---|---|---|
| **A. Solo cache de runtime en el nodo** | La lista upstream nunca se persiste en Neon ni se sirve desde la nube. El agente la descarga, la usa y la cachea en disco. El dashboard muestra solo contadores. | La más limpia: no hay redistribución de datos, solo uso local | La Fase 3 se limita a entradas manuales; «top fuentes» sigue funcionando (son URLs públicas) |
| **B. Persistir solo el origen, no el contenido** | Guardar URL + hash + conteo del snapshot; nunca las IPs | Buena: se redistribuye metadato, no dato | No se puede servir la lista upstream a otros agentes |
| **C. Persistir y servir la lista upstream** | Guardar y servir el contenido desde la nube | **Expuesta** a NC y SA | Requiere acuerdo explícito con el autor |
| **D. No usar bitwire** | Fuente propia o lista sin restricción NC | Sin riesgo | Pierde el objetivo del producto |

**Decisión: A + B.** Conserva el producto (el detector ya funciona con descarga directa en el nodo) y elimina la redistribución del contenido. **No elimina el uso comercial**: el README advierte que las listas están sujetas a las licencias de los proveedores upstream, y algunos prohíben el uso comercial sin acuerdo. Esa cadena queda como riesgo residual del propietario.

## 5. Consecuencias

1. **Nodo:** descarga `inbound.txt`/`outbound.txt` directamente de GitHub, los usa en la ruta caliente y los cachea en disco. Sin cambios de licencia por el cache local.
2. **Neon:** puede guardar conteos (por ejemplo, `blacklist_entries`) y metadatos del snapshot (URL, hash, conteo). No puede guardar IPs ni CIDR upstream.
3. **Dashboard:** muestra contadores y el estado de la fuente. No muestra entradas upstream.
4. **Fase 3:** la tabla `blacklist_managed_entries` contiene **solo** entradas manuales del operador. Si el propietario quisiera persistir contenido upstream, necesita la opción C y un acuerdo con el autor; este ADR no lo autoriza.
5. **Fase 1:** autorizada. El conteo es metadato (opción B), no contenido.
6. **Atribución:** si se publica un artefacto que incorpore datos de bitwire, se conserva el aviso de copyright y el texto de CC BY-NC-SA 4.0 (AGENTS.md §12.3). Hoy el producto no redistribuye esos datos.
7. **ShareAlike:** cualquier obra derivada de los datos debería llevar CC BY-NC-SA 4.0. Fusionar la lista con entradas manuales y deduplicar es una transformación; por eso A + B evita crear ese derivado persistido en la nube.

## 6. Límites y avisos

- **No es asesoría legal.** Es la decisión del propietario, con el riesgo documentado.
- **NC:** el producto es de una empresa y se instala en clientes. El uso comercial de los datos sigue sujeto a las licencias upstream; A + B reduce la exposición, no la elimina.
- **Vercel Hobby:** el plan de hosting es un asunto aparte. No cambia el análisis de licencia. Vercel ToS §4 limita Hobby a uso personal o no comercial; si el producto es comercial, ese punto se decide en su propio ADR.
- **Cambio de fuente:** si el propietario cambia de lista o firma un acuerdo con bitwire, este ADR se reemplaza con otro numerado.

## 7. Puertas de aceptación

1. ADR cerrado con los cuatro campos: opción (A+B), autor (propietario), fecha (2026-12-09) y `repo@74bb786657706f49229990cbe55f5fb684519542`.
2. `docs/legal/THIRD_PARTY_NOTICES.md` §2 incluye la fuente y su licencia.
3. La Fase 1 no persiste contenido upstream, solo el conteo.
4. La Fase 3 no crea filas con datos upstream.

## 8. Riesgos residuales

| Riesgo | Mitigación |
|---|---|
| Uso comercial de datos con NC | Decisión del propietario; A + B evita la redistribución del contenido, no el uso |
| SA sobre una lista fusionada | La fusión ocurre en memoria del nodo; no se persiste ni se sirve como derivado |
| Cambio de licencia upstream | Releer `LICENSE`/`README` en el commit vigente antes de cada release que use la lista |
| Lectura incompleta (solo `LICENSE`) | Este ADR y `THIRD_PARTY_NOTICES.md` dejan la restricción por escrito |

## 9. Referencias

- `docs/plans/plan-blacklist-bitwire.md` §5 (Fase L) y §8 (Fase 3).
- `docs/legal/THIRD_PARTY_NOTICES.md` §2.
- `agent/crates/sc-agent/src/main.rs` (`fetch_blacklist_text`, cache atómico).
- `agent/crates/sc-detect/src/blacklist.rs` (`from_lines`, `from_lines_lenient`).
- `web/app/api/blocklist-stats/route.ts`.
- AGENTS.md §8.4, §11, §12.
- bitwire-it/ipblocklist, `repo@74bb786657706f49229990cbe55f5fb684519542`, `LICENSE` y `README`.
