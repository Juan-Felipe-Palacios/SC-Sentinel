# Concept Brief — Mejora del contexto de triage de alertas (operador único)

**Feature concept:** Mejorar el contexto de triage de alertas para un operador único (dueño del nodo). Cada alerta debe explicar qué pasó, qué señal la disparó y qué hacer.
**Modo:** BRAINSTORM (multi-lens)
**Restricciones no negociables:**
- Sin enviar datos sensibles fuera del nodo (clase C: IPs reales, payloads, setpoints, valores/direcciones de registros nunca salen; solo agregados clase A/B).
- Sin dependencias de pago (solo planes gratuitos: Vercel Hobby, Neon free, proveedores IA con plan gratuito verificado).
- Sin cambios a la detección local (la detección sigue en el agente; solo mejorar presentación/explicación en la nube).
**Evidencia base:** `web/lib/db/schema.ts` (tabla `alerts`), `web/lib/query/alerts.ts`, `web/lib/schemas/ingest.ts` (`AlertSchema`), `docs/contracts/alert.v1.schema.json`, `web/components/dashboard/AlertsView.tsx`, `web/components/dashboard/RecentAlerts.tsx`, `docs/operations/alert-lifecycle.md`, `web/lib/trust/redact.ts`, `web/lib/alerts/policy.ts`.

---

## 1. Resumen ejecutivo

Hoy una alerta es una fila con `rule_id`, `severity`, `title`, `description` y `evidence` (mapa de strings agregados). El dashboard muestra severidad + título + descripción + JSON crudo de evidencia. El operador (dueño del nodo, no un SOC) debe inferir por sí solo qué pasó, qué señal la disparó y qué hacer. La evidencia existe pero no está "explicada"; no hay recomendación ni correlación con la ventana/hosts.

**Concepto propuesto (mínimo viable):** enriquecer la *presentación* de cada alerta en la nube con tres bloques derivados de datos ya disponibles (clase A/B), sin tocar el agente ni la detección:

1. **Qué pasó** — resumen legible derivado de `rule_id` + ventana + hosts top afectados (clase A/B, host hasheado).
2. **Qué señal la disparó** — evidencia normalizada y explicada (traducir claves de `evidence` a lenguaje humano: "dominio X consultado N veces en la ventana", "puerto Y con Z conexiones").
3. **Qué hacer** — recomendación accionable y segura, generada en la nube por plantilla determinista por `rule_id` (y opcionalmente refinada por la IA por lotes existente sobre candidatos, §9 del AGENTS.md), nunca bloqueante.

**No se requiere tabla nueva ni cambio en el agente.** Solo campos opcionales en el contrato (aditivos) y UI. La detección sigue siendo del agente; la nube solo explica.

---

## 2. Lente: Diseño / riesgos (egm-design)

- **Riesgo de fuga clase C:** la explicación debe basarse únicamente en `evidence` (ya agregados) y en `host_stats`/`top_ports` agregados. Prohibido incluir `ip_display` real, nombres de host, MAC, setpoints o payloads en el texto explicativo ni en el prompt a IA. Si `anonymize_hosts=false`, el texto no debe citar la IP; usar `host_key` hasheado o "host #N".
- **Costo Neon:** enriquecer presentación no debe agregar consultas pesadas por alerta. Usar joins ya existentes (`flow_windows`, `host_stats`) y caché por ventana. Medir CU-horas antes/después (§11 AGENTS.md).
- **IA externa:** si se usa LLM para redactar la recomendación, solo enviar clase A/B (agregados), nunca clase C. Verificar términos del plan gratuito del proveedor (Groq/Gemini) y dejarlos registrados con fecha (§8/§11). La IA nunca crea alertas (ADR-0005); solo interpreta candidatos.
- **Retención:** toda tabla/campo nuevo entra en limpieza y en `/legal/privacy` (§8). Aquí no hay tabla nueva; solo columnas opcionales → migración aditiva.
- **Superficie de ataque:** el texto explicativo se renderiza escapado (ya se hace con `pre` JSON). Si se agrega markdown/HTML, sanitizar.
- **SLA:** la explicación no debe bloquear el ciclo de vida; es metadata.

## 3. Lente: Codebase actual (egm-codebase-details)

Estado real verificado:

- **Contrato JSON:** `docs/contracts/alert.v1.schema.json` requiere `rule_id`, `severity`, `title`; opcionales `description`, `evidence` (objeto 1..32 pares string). `additionalProperties: false`.
- **Zod:** `web/lib/schemas/ingest.ts` `AlertSchema` espeja el contrato (description opcional, evidence opcional con 1..32).
- **DB:** `alerts` tiene `title`, `description` (notNull en DB pero acepta string vacío), `evidence` jsonb. No hay campos de explicación/triage.
- **Query:** `AlertItem` expone `rule_id`, `severity`, `title`, `description`, `evidence`. `ALERT_COLUMNS` selecciona esos campos + join a `flow_windows` (start_at como created_at).
- **UI:** `AlertsView.tsx` muestra severidad, título, descripción, `rule_id`, evidencia como JSON + `SyntheticEvidenceBadge`. `RecentAlerts.tsx` solo título+descripción truncada.
- **Persistencia:** `buildPersistStatements` inserta alertas con `title`, `description`, `evidence` desde `AlertInput` (ruleId, severity, title, description, evidence).
- **Trust (público):** `redactTrustAlert` ya elimina descripción y evidencia en páginas públicas, conserva título redactado. Cualquier campo nuevo de explicación debe pasar por la misma redacción si es sensible.
- **IA existente:** `web/lib/ai/*`, `runAiPipeline`, cron por lotes, `ai_insights` con `recommendationsJson`. Hay infraestructura de IA por lotes que puede reutilizarse para generar recomendaciones por alerta (sobre candidatos), sin costo adicional de proveedor nuevo.
- **Detección:** vive en el agente (`sc-detect`); la nube no detecta. Confirmado por ADR-0005.

## 4. Lente: Simplicidad / YAGNI (egm-zoom-out)

- **No nueva tabla.** Reusar `alerts` + campos opcionales. Evitar `alert_explanations` separada.
- **No nuevo proveedor de IA.** Reusar el pipeline por lotes existente (Groq/Gemini) si se quiere texto generado; pero la opción más simple y determinista es plantilla por `rule_id` en la nube (sin LLM, sin costo, sin latencia, sin riesgo de fuga).
- **No cambiar el agente.** La detección y el envío de `evidence` ya existen. Solo mejorar renderizado/explicación en la nube.
- **No agregar dependencias npm/pago.** Usar componentes UI existentes (Tailwind, lucide) y Zod.
- **Mínimo cambio de contrato:** mantener `evidence` como fuente de verdad; agregar campos opcionales `signal` (qué señal disparó, legible) y `recommendation` (qué hacer) generados en la nube, no en el agente. Así el agente no cambia y el contrato web es aditivo.
- **Evitar duplicar lógica:** la traducción de `rule_id` → explicación vive en un único módulo `web/lib/alerts/explain.ts` (plantillas), reutilizado por API y UI.

## 5. Lente: Comprensión del operador (egm-comprehension)

El operador es el dueño del nodo, no un analista de SOC. Términos como `rule_id`, `host_key`, `evidence`, `SLA`, `CU-horas` no son obvios. Para que "qué pasó / qué señal / qué hacer" sea útil:

- **Qué pasó:** en lenguaje llano, con ventana temporal ("entre 10:00 y 10:30"), severidad y alcance ("1 host afectado", "3 dominios").
- **Qué señal la disparó:** traducir claves de evidencia a frases ("DNS tunneling: consultas a dominios con entropía alta", "port scan: N puertos distintos en M segundos"). Evitar mostrar JSON crudo como única fuente; el JSON queda como detalle técnico colapsable.
- **Qué hacer:** pasos concretos y seguros ("Verificar el host X; si es legítimo, marcar como resuelto; si no, aislarlo de la red y revisar credenciales"). Nunca instruir a bloquear tráfico OT sin autorización del dueño de la red (§10 pasividad).
- **Onboarding/documentación:** actualizar `docs/operations/alert-lifecycle.md` y, si aplica, un runbook corto "cómo leer una alerta". Definir glosario mínimo (rule_id, host_key, evidencia).
- **Idioma:** todo en español (es-AR), consistente con UI existente.

## 6. Lente: Implementación (egm-implementation-readiness)

Plan ordenado (contrato web → despliegue web → agente; aquí el agente no cambia):

1. **Contrato web (Zod + tipos):** agregar a `AlertItem` (web) campos opcionales `signal: string | null` y `recommendation: string | null` (y opcionalmente `affected_hosts_count`). No cambiar `AlertSchema` de ingest (el agente no envía estos campos; se generan en la nube). Documentar en `docs/contracts/alert.v1.schema.json` como campos "derivados en la nube" (no parte del payload del agente) o crear nota en docs.
2. **Módulo de explicación:** `web/lib/alerts/explain.ts` con mapa `rule_id → { signalTemplate, recommendationTemplate, severityHint }`. Función `explainAlert(alert, windowContext)` que devuelve `{ what, signal, recommendation }`. Tests unitarios.
3. **Contexto de ventana:** al consultar alertas, enriquecer con datos ya disponibles (top hosts de la ventana, conteos). Evitar N+1: join a `host_stats` agregado por ventana o reusar snapshot. Medir.
4. **UI:** en `AlertsView.tsx` y `RecentAlerts.tsx`, mostrar bloques "Qué pasó / Señal / Qué hacer" antes del JSON de evidencia (colapsable). Reusar estilos existentes.
5. **Trust (público):** extender `redactTrustAlert` para anular `signal`/`recommendation` si contienen datos sensibles (o no exponerlos en público).
6. **IA opcional (fase 2):** generar recomendación refinada por lotes usando el pipeline existente, guardando en un campo nuevo opcional `ai_recommendation` (clase A/B únicamente). Solo si el propietario lo aprueba (costo/budget).
7. **Tests:** unitarios para `explain.ts`, integración para query enriquecida, tests de fuga clase C (0 IPs en texto generado), tests de UI (Vitest).
8. **Migración Neon:** aditiva y opcional. Si se persisten campos derivados, tabla `alerts` + columnas nullable nuevas; si se generan on-the-fly, sin migración. Recomendación inicial: on-the-fly (sin migración) para minimizar riesgo; persistir solo si se necesita auditoría/histórico.
9. **Rollout:** contrato web → despliegue web → (agente sin cambio). Verificar producción con curl.

**Ambigüedades a resolver por el propietario:** ¿persistir explicación o on-the-fly? ¿usar IA por lotes para recomendaciones o solo plantillas? ¿exponer explicación en Trust Pages públicas?

## 7. Lente: Estructura / layout (egm-structural)

Estructura propuesta de una alerta en UI (jerarquía):

```
[Severidad] [Estado]  rule_id  ·  tiempo
Título
Qué pasó: <resumen llano con ventana y alcance>
Señal que la disparó: <frase legible>  [ver evidencia técnica ▸]
Qué hacer: <pasos accionables>
— asignado a / notas / SLA / vencimiento —
[Acciones: Reconocer · Resolver · Reabrir · Asignar · Nota · Historial]
Evidencia técnica (colapsable, JSON)  [SyntheticEvidenceBadge]
```

- Mantener consistencia con `docs/operations/alert-lifecycle.md` (estados, retención).
- Naming: campos en snake_case (`signal`, `recommendation`), consistentes con `AlertItem`. Módulo `web/lib/alerts/explain.ts`.
- Si se agrega ADR, usar número siguiente libre (verificar `docs/adr`: último 0023) → ADR-0024 si se persisten campos o se introduce IA para recomendaciones.
- Actualizar `docs/README.md` (índice) si se agregan docs/runbooks nuevos.

## 8. Concepto consolidado (propuesta final mínima)

**"Triage Context" v1 — solo presentación, sin cambios de detección:**

- Módulo `web/lib/alerts/explain.ts` con plantillas por `rule_id` (deterministas, sin LLM, sin costo).
- Enriquecimiento on-the-fly en `queryAlerts` (sin migración Neon) usando datos ya disponibles de la ventana.
- UI en `AlertsView` y `RecentAlerts` con tres bloques legibles + evidencia técnica colapsable.
- Redacción en `redactTrustAlert` extendida.
- Tests unitarios + test de fuga clase C.
- Documentación: actualizar `alert-lifecycle.md` + glosario corto.

**Fase 2 (opcional, requiere aprobación):** recomendaciones refinadas por IA por lotes (clase A/B únicamente), persistidas en columna nullable `ai_recommendation`, con presupuesto y términos del proveedor registrados.

## 9. Privacidad clase C (verificación)

- El texto generado solo usa: `rule_id`, `severity`, `title`, `evidence` (agregados), ventana (start/end), conteos de `host_stats`/`top_ports`/`top_countries` agregados, `host_key` hasheado.
- Prohibido: `ip_display`, nombres de host, MAC, valores/direcciones de registros OT, setpoints, payloads, `snapshot_json` crudo.
- Test de fuga: regex IPv4/IPv6 sobre el texto generado; fallar si aparece con `anonymize` activo o siempre (recomendado: siempre, porque clase C nunca sale).
- Trust Pages: no exponer `signal`/`recommendation` si contienen datos sensibles; por defecto anularlos (como `description`/`evidence`).

## 10. Costos y planes gratuitos

- Sin nuevo proveedor. Plantillas deterministas = $0.
- Si fase 2 (IA): reusar Groq/Gemini ya integrados; verificar plan gratuito vigente (límites, uso comercial, entrenamiento) y registrar URL+fecha (§11). No exceder budget diario existente (`checkDailyBudget`).
- Neon: sin tabla nueva en v1 (on-the-fly) → sin costo adicional. Medir CU-horas si se agrega join.

## 11. Riesgos y no-go

- **No tocar detección** (restricción). Si una "mejora de explicación" requiere cambiar el agente, se rechaza o se propone como feature separada.
- **No afirmar "sin fuga" sin test** (§4). Ejecutar test de clase C antes de desplegar.
- **No desplegar sin autorización** (§3 N2/N3). Este brief es N0.
- **Riesgo de over-promise:** la recomendación es guía, no acción automática. Nunca ejecutar acciones sobre la red OT (pasividad §10).

## 12. Decisiones resueltas por el propietario

1. ✅ **v1 on-the-fly** (sin migración Neon) — aprobado.
2. ✅ **Fase 2 (IA por lotes + persistencia)** — aprobada en principio, diferida. Requiere ADR-0024 y aprobación explícita antes de implementar.
3. ✅ **Trust Pages públicas** — mantener redacción actual (sin descripción/evidencia/signal/recommendation). Consistente con `redactTrustAlert`.
4. ⏳ **Priorización de `rule_id`** — pendiente de inventariar reglas reales del agente.

## 12b. Preguntas abiertas restantes (para el propietario)

1. ¿Qué `rule_id` priorizar en v1 (lista de reglas existentes del agente)?

## 13. Próximos pasos sugeridos (sin ejecutar)

- Inventariar `rule_id` reales del agente (grep en crates) para armar plantillas.
- Crear ADR-0024 si se decide persistir campos o introducir IA para recomendaciones.
- Implementar `web/lib/alerts/explain.ts` + tests.
- Enriquecer `queryAlerts` y UI.
- Extender `redactTrustAlert`.
- Ejecutar test de fuga clase C y gates (typecheck, lint, tests, build).

---

*Generado por EGM Synthesizer (multi-lens brainstorm). Subagentes no pudieron anidarse en esta sesión (depth limit); el análisis integró las 6 perspectivas (design, codebase-details, zoom-out, comprehension, implementation-readiness, structural) con evidencia del repositorio.*
