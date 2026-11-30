# Triage Context — Mejora del contexto de triage de alertas (operador único)

*   **Author:** SC-Sentinel (EGM draft)
*   **Status:** Draft — listo para revisión antes de implementar
*   **Date:** 2026-11-28

--------------------------------------------------------------------------------

## Overview

Hoy una alerta en SC-Sentinel es una fila con `rule_id`, `severity`, `title`, `description` y `evidence` (mapa de strings agregados). El dashboard muestra severidad, título, descripción y el JSON crudo de evidencia. El operador es el dueño del nodo (no un analista de SOC) y debe inferir por sí solo qué pasó, qué señal disparó la alerta y qué hacer. La evidencia existe pero no está explicada; no hay recomendación ni correlación con la ventana/hosts.

Este diseño propone enriquecer la *presentación* de cada alerta en la nube con tres bloques derivados de datos ya disponibles (clase A/B), sin tocar el agente ni la detección:

1. **Qué pasó** — resumen legible derivado de `rule_id` + ventana + hosts top afectados.
2. **Qué señal la disparó** — evidencia normalizada y explicada en lenguaje humano.
3. **Qué hacer** — recomendación accionable y segura, generada en la nube por plantilla determinista por `rule_id` (y, cuando corresponda, por el umbral de severidad dentro de esa regla).

No se requiere tabla nueva ni cambio en el agente. Solo campos opcionales en el contrato web (aditivos) y UI. La detección sigue siendo del agente; la nube solo explica. El módulo nuevo vive en `web/lib/alerts/` (no en el agente), para mantener trazable dónde se genera cada texto.

## The Problem

El operador recibe alertas con severidad y descripción técnica, pero le falta contexto para triage rápido:

- **No sabe qué pasó en términos simples:** el `rule_id` (ej. `port_scan`, `dns_tunneling`) y el JSON de evidencia no se traducen a lenguaje llano con ventana temporal y alcance.
- **No sabe qué señal disparó la alerta:** las claves de `evidence` son técnicas; no hay una frase que explique "dominio X consultado N veces en la ventana".
- **No sabe qué hacer:** no hay recomendación accionable y segura. [supuesto, no medido] El operador podría improvisar, con riesgo de bloquear tráfico OT sin autorización.

Restricciones no negociables (del brainstorm):

- Sin enviar datos sensibles fuera del nodo (clase C: IPs reales, payloads, setpoints, valores/direcciones de registros nunca salen; solo agregados clase A/B).
- Sin dependencias de pago (solo planes gratuitos).
- Sin cambios a la detección local (la detección sigue en el agente; solo presentación/explicación en la nube).

## Goals

- Traducir cada alerta a tres bloques legibles: "Qué pasó", "Señal que la disparó", "Qué hacer".
- Derivar los bloques únicamente de datos ya disponibles (clase A/B): `rule_id`, `severity`, `title`, `evidence`, ventana (start/end), conteos de `host_stats`/`top_ports`/`top_countries`. El `host_key` hasheado queda reservado para una iteración futura (correlación entre alertas del mismo host), fuera de alcance de v1.
- Generar recomendaciones por plantilla determinista por `rule_id` (sin LLM, sin costo, sin latencia, sin riesgo de fuga) en v1.
- Mantener el contrato aditivo: el agente no envía campos nuevos; la nube los genera on-the-fly.
- Extender la redacción de Trust Pages para que `signal`/`recommendation` no se expongan públicamente.
- Incluir test de fuga clase C (regex IP sobre el texto generado) como **gate obligatorio en CI**, no solo verificación manual.
- **Criterio de aceptación:** toda alerta desplegada en v1 debe pasar el test de fuga clase C antes de servirse; ninguna alerta se muestra sin al menos el bloque "Qué pasó" (con fallback genérico si faltan campos o si falla la generación).
- **Versionar el template generado** (campo `template_version`) desde v1, para no romper compatibilidad cuando llegue la Fase 2 (IA).

## Non-Goals

- No cambiar la detección ni el agente (`sc-detect`, `sc-agent`).
- No agregar tabla nueva en Neon en v1 (on-the-fly, sin migración).
- No introducir nuevo proveedor de IA ni dependencias npm de pago.
- No ejecutar acciones automáticas sobre la red (la recomendación es guía, no acción).
- No exponer explicación en Trust Pages públicas (mantener redacción actual).
- No implementar fase 2 (IA por lotes + persistencia) en v1; queda diferida.
- No se modifica `alert.v1.schema.json` en v1 (el contrato aditivo ya lo implica; se deja explícito para evitar discusión posterior).

## Open Questions

- **Q1 (Resuelta):** priorización de `rule_id` para v1, por severidad (criterio de frecuencia diferido a una iteración futura, sin datos de producción todavía).

  Inventario verificado (9 reglas en `agent/crates/sc-detect/src/lib.rs`):

  | Prioridad v1 | Regla | Severidad | Familia |
  |---|---|---|---|
  | 1 | `blacklist_hit` | Critical | A — seguridad de red |
  | 1 | `capture_error` | Critical | B — salud del agente |
  | 1 | `port_scan` / `inbound_port_scan` (≥200 puertos) | Critical | A |
  | 2 | `dns_tunneling` | High | A |
  | 2 | `volume_anomaly` (×5 umbral) | High | A |
  | 2 | `capture_degraded` | High | B |
  | 2 | `packet_drops` | High | B |
  | 2 | `port_scan` / `inbound_port_scan` (≥100 puertos) | High | A |
  | 3 (fallback genérico) | `parse_errors` | Medium | B |
  | 3 (fallback genérico) | `port_scan` (resto) / `volume_anomaly` (umbral normal) | Medium | A/B |

  **Nota técnica (verificada en código):** `port_scan` y `volume_anomaly` tienen más de un umbral de severidad bajo el mismo `rule_id`, así que el template no puede resolverse 1:1 por `rule_id` — debe leer también la severidad. Verificación realizada en `agent/crates/sc-detect/src/lib.rs`:
  - `port_scan`: severidad por `distinct_dst_ports` (≥200 → Critical, ≥100 → High, resto → Medium); `evidence` incluye `distinct_ports`, `outbound_connections`, `scope`, `host_key`, `window`.
  - `inbound_port_scan`: severidad por `distinct_inbound_ports` (≥200 → Critical, ≥100 → High, resto → Medium); `evidence` incluye `distinct_ports`, `inbound_connections`, `direction: "inbound"`, `scope`, `host_key`, `window`.
  - `volume_anomaly`: severidad por `total_bytes >= volume_min_bytes × 5` (High, resto Medium); `evidence` incluye `bytes_in`, `bytes_out`, `total_bytes`, `scope`, `host_key`, `window`.

  **Conclusión:** el valor del umbral de configuración no está en `evidence`, pero la severidad ya codifica la banda y los valores numéricos (`distinct_ports`, `total_bytes`) están disponibles para enriquecer el texto. La resolución por `(rule_id, severity)` es suficiente y queda validada; no hay limitación conocida.

- **Q2 (Resuelta):** v1 on-the-fly, sin migración. Persistencia solo si se necesita auditoría/histórico (fase 2).
- **Q3 (Resuelta):** Trust Pages: mantener redacción actual (sin descripción/evidencia/signal/recommendation).
- **Q4 (Resuelta):** ¿Qué pasa si una alerta no tiene los campos agregados esperados (`host_stats`, `top_ports`) por venir de una versión vieja del agente, cae en un rango Medium sin plantilla dedicada, o la generación del template falla por un bug?
  → El template tiene un comportamiento de degradación segura: texto genérico ("Se detectó [title] en la ventana [start]–[end]. Revisar evidencia técnica para más detalle.") en vez de romper o mostrar vacío. Este mismo fallback cubre tanto datos incompletos como una excepción inesperada en `explainAlert` (ver Riesgos Técnicos).

## Critical User Journeys (CUJs)

### CUJ 1: Operador revisa una alerta nueva

*   **Given:** El operador abre el dashboard y ve una alerta nueva de severidad alta.
*   **When:** Expande la alerta.
*   **Then:** Ve "Qué pasó" (resumen llano con ventana y alcance), "Señal que la disparó" (frase legible) con enlace a evidencia técnica colapsable, y "Qué hacer" (pasos accionables). No ve IPs reales ni payloads.

### CUJ 2: Operador triagea desde Trust Page pública

*   **Given:** Un cliente accede a una Trust Page pública.
*   **When:** Ve una alerta listada.
*   **Then:** Solo ve título redactado. No ve descripción, evidencia, `signal` ni `recommendation`.

### CUJ 3: Operador verifica fuga de datos

*   **Given:** Se generan textos explicativos para un conjunto de alertas.
*   **When:** Se ejecuta el test de fuga clase C en CI, como gate obligatorio antes de cualquier despliegue.
*   **Then:** Ningún texto contiene IPv4/IPv6 real. El test pasa; si falla, el despliegue se bloquea.

### CUJ 4: Operador recibe una alerta con datos incompletos, severidad sin plantilla dedicada, o un bug en el template

*   **Given:** Una alerta llega sin `host_stats`/`top_ports`, cae en el rango Medium no cubierto por v1, o `explainAlert` lanza una excepción.
*   **When:** Se genera el bloque "Qué pasó".
*   **Then:** Se muestra el texto genérico de fallback, sin fallar ni dejar el bloque vacío, y sin afectar el render del resto de la lista de alertas.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### Objetivo técnico

Generar on-the-fly, en la nube, tres bloques de texto legible por alerta (`what`, `signal`, `recommendation`) a partir de datos ya disponibles (clase A/B), sin tocar el agente ni la detección, sin nueva tabla ni migración en v1.

### Componentes nuevos / modificados

1. **`web/lib/alerts/explain.ts`** (NUEVO) — módulo único de traducción `rule_id` (+ severidad cuando aplica) → plantilla. Exporta:
   - `explainAlert(alert, windowContext): { what, signal, recommendation, template_version }` — función pura y sincrónica (solo texto, sin I/O).
   - `RULE_TEMPLATES: Record<string, RuleTemplate>` con `{ signalTemplate, recommendationTemplate, severityHint }`.
   - `TEMPLATE_VERSION: number` (v1 = 1).
   - `sanitizeEvidenceValue(value: string): string` — reemplaza cualquier patrón IPv4/IPv6 (mismo regex que el test de fuga) por `"[dato omitido]"`, aplicado a cada valor de `evidence` antes de interpolarlo en cualquier plantilla. Loguea (nivel warn, solo contador, nunca el valor) cuando sanitiza algo — señal de que el agente podría estar mandando datos clase C por error.
   - Fallback genérico cuando faltan campos, no hay plantilla dedicada, o la generación falla (CUJ 4): `"Se detectó [title] en la ventana [start]–[end]. Revisar evidencia técnica para más detalle."`
   - `rule_id` con múltiples umbrales de severidad (`port_scan`, `volume_anomaly`): el template se resuelve por `(rule_id, severity)` o por el valor de evidencia que determinó el umbral, no solo por `rule_id`.

2. **`web/lib/alerts/explain.test.ts`** (NUEVO) — tests unitarios:
   - Cada regla prioritaria (1 y 2) produce los 3 bloques no vacíos.
   - Fallback genérico para `parse_errors` y casos Medium.
   - Determinismo: mismo input → mismo output.
   - Una plantilla que lanza excepción no propaga el error fuera de `queryAlerts` (usa el fallback).
   - **Test de fuga clase C:** regex IPv4/IPv6 sobre el texto generado; falla si aparece (siempre, no solo con `anonymize` activo). Gate en CI.
   - **Benchmark:** enriquecer 50 alertas sintéticas en <500ms total.

3. **`web/lib/query/alerts.ts`** (MODIFICAR) — `AlertItem` agrega campos opcionales `signal: string | null`, `recommendation: string | null`, `template_version: number | null`. `queryAlerts` enriquece cada alerta llamando a `explainAlert` con el contexto de la ventana ya cargada (start/end, host_stats agregados), envuelto en `try/catch`:

   ```ts
   try {
     const explained = explainAlert(alert, windowContext);
   } catch {
     explained = GENERIC_FALLBACK(alert);
   }
   ```

   Un bug en una plantilla específica degrada esa alerta al texto genérico, nunca tira abajo la lista completa. Sin N+1: reusar el snapshot/join existente a `flow_windows` y `host_stats`.

4. **`web/lib/schemas/ingest.ts`** (SIN CAMBIO) — `AlertSchema` no se modifica; el agente no envía estos campos. Se documenta en `docs/contracts/alert.v1.schema.json` como "derivados en la nube" (no parte del payload del agente).

5. **`web/components/dashboard/AlertsView.tsx`** (MODIFICAR) — renderizar tres bloques legibles ("Qué pasó", "Señal que la disparó", "Qué hacer") antes del JSON de evidencia (colapsable). Reusar estilos existentes (Tailwind, lucide). Evidencia técnica queda como detalle colapsable con `SyntheticEvidenceBadge`.

6. **`web/components/dashboard/RecentAlerts.tsx`** (MODIFICAR) — mostrar resumen de "Qué pasó" truncado (como hoy hace con descripción), con enlace a detalle.

7. **`web/lib/trust/redact.ts`** (MODIFICAR) — extender `redactTrustAlert` para anular `signal` y `recommendation` en páginas públicas (igual que `description`/`evidence`).

8. **`docs/operations/alert-lifecycle.md`** (MODIFICAR) — actualizar con glosario mínimo (`rule_id`, `host_key`, evidencia) y cómo leer los tres bloques.

### Flujo de datos

```
Agente (sc-detect) → POST /api/ingest (AlertSchema: rule_id, severity, title, description, evidence)
  → persiste en alerts (sin cambios)
  → queryAlerts lee alerts + flow_windows + host_stats (ya existente)
  → explainAlert(alert, windowContext) [try/catch] → { what, signal, recommendation, template_version }
  → AlertItem enriquecido → API → UI (AlertsView / RecentAlerts)
  → redactTrustAlert anula signal/recommendation en Trust Pages públicas
```

### Diagrama

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  sc-detect  │────▶│  /api/ingest │────▶│  alerts (DB) │
│  (agente)   │     │  (sin cambio)│     │  (sin cambio)│
└─────────────┘     └──────────────┘     └──────┬───────┘
                                                │
                                                ▼
                                       ┌──────────────┐
                                       │  queryAlerts │
                                       │  + host_stats│
                                       └──────┬───────┘
                                              │
                                              ▼
                                       ┌──────────────┐
                                       │ explain.ts   │
                                       │ (plantillas) │
                                       │ + sanitize   │
                                       │ + try/catch  │
                                       └──────┬───────┘
                                              │
                                              ▼
                                       ┌──────────────┐
                                       │  AlertItem   │
                                       │  enriquecido │
                                       └──────┬───────┘
                                              │
                              ┌───────────────┼───────────────┐
                              ▼               ▼               ▼
                        AlertsView     RecentAlerts    redactTrustAlert
```

### Contrato (sin cambio al agente)

- `alert.v1.schema.json` **no se modifica** en v1. Los campos `signal`, `recommendation`, `template_version` son derivados en la nube, no parte del payload del agente.
- `AlertItem` (web) agrega campos opcionales nullable.
- Migración Neon: ninguna en v1 (on-the-fly). Si en fase 2 se persisten, migración aditiva con columnas nullable + ADR-0024.

### Riesgos técnicos

- **Fuga clase C:** el texto generado solo puede usar agregados. Mitigado en dos capas: `sanitizeEvidenceValue` antes de interpolar (defensa primaria) + test de fuga en CI (auditoría del resultado final, segunda barrera).
- **Fallo de generación:** un bug en una plantilla no debe romper el render de toda la lista. Mitigado con `try/catch` en `queryAlerts` + fallback genérico (mismo mecanismo que CUJ 4).
- **N+1:** `queryAlerts` debe reusar el join existente, no agregar consultas por alerta.
- **Compatibilidad de umbrales (resuelto):** verificado en `agent/crates/sc-detect/src/lib.rs`. El valor de configuración del umbral no está en `evidence`, pero la severidad ya codifica la banda (`port_scan`/`inbound_port_scan`: ≥200 Critical, ≥100 High, resto Medium; `volume_anomaly`: ≥5× High, resto Medium) y los valores numéricos (`distinct_ports`, `total_bytes`) sí están en `evidence` para enriquecer el texto. **Resolución final: por `(rule_id, severity)`.** Sin limitación conocida.

- **Rendimiento agregado:** no solo por alerta individual, sino por carga de página completa (ver NFR).

--------------------------------------------------------------------------------

## Alternatives Considered

**A. Generar el texto en el agente (Rust) en vez de en la nube.** Descartada: violaría el Non-Goal "no cambiar la detección ni el agente", y forzaría un release nuevo del agente (lento, requiere reinstalación en cada nodo) cada vez que se ajuste una plantilla. La nube permite iterar sin tocar binarios desplegados.

**B. Usar un LLM desde v1 en vez de plantillas deterministas.** Descartada para v1: rompe el Non-Goal de "sin dependencias de pago" y "sin nuevo proveedor de IA", agrega latencia y riesgo de fuga clase C (un LLM podría "inventar" o repetir datos sensibles del prompt de forma impredecible). Queda explícitamente diferida a Fase 2, con ADR-0024 y aprobación explícita.

**C. Persistir el texto generado en Neon desde v1.** Descartada: agrega migración y costo (Non-Goal), y el texto es determinista — se puede regenerar on-the-fly siempre que se necesite, sin necesidad de guardarlo. Se reconsiderará solo si se necesita auditoría histórica (Future Improvements).

**D. Un único campo de texto libre en vez de 3 bloques estructurados.** Descartada: los Goals piden que el operador distinga "qué pasó" de "qué hacer" de un vistazo; mezclarlo en un bloque obliga a parsear visualmente. Mantener 3 campos separados también facilita que Trust Pages pueda ocultar `signal`/`recommendation` sin tocar `what` (si en el futuro se decidiera exponer ese bloque).

--------------------------------------------------------------------------------

## Non-Functional Requirements

- **Privacidad clase C:** el texto generado solo usa agregados, sanitizados antes de interpolar. Test de fuga obligatorio en CI antes de desplegar (segunda barrera).
- **Costo:** plantillas deterministas = $0. Sin nueva tabla en v1. Medir CU-horas si se agrega join.
- **Rendimiento:** generación sincrónica con el render de la alerta, sin bloquear su ciclo de vida. Objetivo: <100ms por alerta individual, y <500ms para el enriquecimiento de una página completa (hasta 50 alertas), medido con benchmark en los tests.
- **Resiliencia:** un fallo en la generación de una alerta individual (excepción o datos faltantes) nunca debe romper el render de otras alertas; degrada a fallback genérico.
- **Determinismo:** mismo input → mismo output siempre (son templates, no LLM), lo que facilita tests automatizados y sostiene la confianza del operador en el texto mostrado.
- **Idioma:** español, consistente con el resto del proyecto y del dashboard.
- **Pasividad OT:** la recomendación nunca instruye a bloquear tráfico OT sin autorización del dueño de la red.
- **Rollout:** contrato web → despliegue web → (agente sin cambio). Verificar producción con curl.

--------------------------------------------------------------------------------

### Additional Resources

- `concepts_brief.md` (brainstorm, multi-lens)
- `docs/operations/alert-lifecycle.md`
- `docs/contracts/alert.v1.schema.json`
- `web/lib/trust/redact.ts`
- `web/lib/alerts/policy.ts`

### Future Improvements

- **Fase 2:** recomendaciones refinadas por IA por lotes (clase A/B), persistidas en columna nullable `ai_recommendation`, con presupuesto y términos del proveedor registrados. Requiere ADR-0024 y aprobación explícita.
- **Persistencia:** guardar explicación en Neon para auditoría/histórico si se requiere.
- **Correlación por `host_key` hasheado:** usar `host_key` para enriquecer "Qué pasó" con contexto de otras alertas del mismo host (sacado de v1, ver Goals).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

| Archivo | Acción | Motivo |
|---|---|---|
| `web/lib/alerts/explain.ts` | Crear | Lógica de plantillas, sanitización, fallback |
| `web/lib/alerts/explain.test.ts` | Crear | Tests unitarios + test de fuga clase C + benchmark |
| `web/lib/query/alerts.ts` | Modificar | Enriquecer `AlertItem` llamando a `explainAlert`, con try/catch |
| `web/lib/trust/redact.ts` | Modificar | Anular `signal`/`recommendation` en Trust Pages |
| `web/components/dashboard/AlertsView.tsx` | Modificar | Renderizar los 3 bloques + evidencia colapsable |
| `web/components/dashboard/RecentAlerts.tsx` | Modificar | Mostrar resumen truncado de "Qué pasó" |
| `docs/operations/alert-lifecycle.md` | Modificar | Glosario y cómo leer los 3 bloques |
| `docs/contracts/alert.v1.schema.json` | Modificar (solo comentario/docs) | Documentar que `signal`/`recommendation`/`template_version` son derivados en la nube |
| Workflow de tests web (`.github/workflows/*.yml`) | Modificar | Asegurar que `explain.test.ts` (incluido el test de fuga) corra como gate obligatorio |

Sin cambios: `agent/**`, `web/lib/schemas/ingest.ts`, Neon (sin migración).

### Verification Plan

Antes de desplegar (local / CI):

1. `pnpm exec vitest run web/lib/alerts/explain.test.ts` — verde, incluyendo el test de fuga clase C.
2. Benchmark de `queryAlerts` + `explainAlert` sobre 50 alertas sintéticas: confirmar <500ms total.
3. `pnpm run typecheck` y `pnpm run lint` — verdes (igual que los gates ya establecidos en el proyecto).
4. Revisión manual: generar las 8 variantes de Prioridad 1-2 con datos de prueba y confirmar que los 3 bloques tengan sentido en español y no instruyan acciones de red no autorizadas (chequeo manual del NFR de pasividad OT).

Después de desplegar (producción):

1. `curl` sobre el endpoint de alertas en producción y confirmar que una alerta real trae `signal`, `recommendation`, `template_version`.
2. `curl` sobre una Trust Page pública y confirmar que `signal`/`recommendation` no aparecen en la respuesta (grep del JSON/HTML servido).
3. Revisar los logs de `sanitizeEvidenceValue` durante las primeras 24-48h: sanitizaciones frecuentes indicarían que el agente manda datos clase C que no debería — señal para investigar.
4. Confirmar que el Rust CI y el Web CI no se dispararon innecesariamente (este cambio es solo `web/**` y `docs/**`, no debería tocar `agent/**`).

--------------------------------------------------------------------------------

*Drafted with EGM*