# 08 — Pendientes y escalates

**Propósito:** continuidad de la revisión EGM del diseño de instaladores (`docs/designs/verificacion-instaladores-v0.1.12.md`) tras la consolidación de los informes intermedios.
**Fecha:** 2026-11-29 (consolidación); 2026-11-30 (resolución y cierre).
**Estado:** revisión EGM concluida con «Concluir y finalizar documento». Los 11 hallazgos de Stage 9 se resolvieron en dos pasadas de `egm-resolve` (7 + 1 PROPOSE FIX aplicados, 0 CONTEST, 1 ESCALATE resuelto, 3 DECLINE); el diseño final tiene 264 líneas. Quedan pendientes cinco ESCALATE que requieren decisión y «dale» del propietario. Véase `07-stage9-preparacion-ejecucion.md`, `goldfish_review_report-stage9-r2.md` y `goldfish_review_report-n4.md`.

## Índice de los 10 archivos (8 consolidados + 2 resolves)

| # | Archivo | Propósito | Origen |
|---|---|---|---|
| 1 | `01-brief.md` | Copia verbatim del brief de conceptos: alcance, decisiones del propietario, taxonomía de señales y clasificación de datos. | `concepts_brief_instaladores.md` (raíz) |
| 2 | `02-diseno-final.md` | Copia byte-a-byte del diseño target final (264 líneas, actualizada tras los 8 fixes); contiene goals, gates G1-G5, comprobaciones N1-N6 y plan detallado. | `docs/designs/verificacion-instaladores-v0.1.12.md` |
| 3 | `03-stage5-zoom-out.md` | Última pasada de Stage 5 (zoom-out), con la sección `## Estado y resoluciones`: hallazgos aceptados tal cual, sin correcciones posteriores. | `zoom_out_report-r3.md` (raíz) |
| 4 | `04-stage6-comprension.md` | Última pasada de Stage 6 (comprensión), con su estado: tras seis pasadas el owner aceptó y avanzó a Stage 7. | `comprehension_report-r6.md` (raíz) |
| 5 | `05-stage7-critica.md` | Última pasada de Stage 7 (crítica), con su estado: aceptada; 9 fixes de r4 y 21 de r5 ya incorporados al diseño. | `critic_report-r6.md` (raíz) |
| 6 | `06-stage8-zoom-out-final.md` | Última pasada de Stage 8 (zoom-out), con su estado: aceptada; 20 reemplazos de r2 ya aplicados. | `intermediate_zoom_out_report-r3.md` (raíz) |
| 7 | `07-stage9-preparacion-ejecucion.md` | Última pasada de Stage 9 (preparación para ejecución), con los 11 hallazgos y la sección `## RESOLUCIÓN — egm-resolve ejecutado y cerrado (2026-11-30)`. | `implementation_readiness_report-r2.md` (raíz) |
| 8 | `08-pendientes-y-escalates.md` | Este archivo: índice, ESCALATEs pendientes, cierre de la revisión, hallazgo 🟢 no aplicado, estado del árbol y reglas vigentes. | Consolidación |
| 9 | `goldfish_review_report-stage9-r2.md` | Resolve de los 11 hallazgos de Stage 9: 7 PROPOSE FIX aplicados, 1 ESCALATE (N4), 3 DECLINE; `Status: resolved`. | `07-stage9-preparacion-ejecucion.md` |
| 10 | `goldfish_review_report-n4.md` | Resolve acotado de N4: 1 PROPOSE FIX aplicado en `V:23`/`V:176`; `Estado: resolved`. | `goldfish_review_report-stage9-r2.md`, finding N4 |

Los archivos 1 y 2 son copias byte-a-byte de sus fuentes (el 2 se refrescó al cierre con el diseño de 264 líneas). Los archivos 3 a 7 reproducen íntegramente su informe y añaden únicamente la sección de estado indicada; ninguna línea larga fue truncada en la copia (longitud máxima verificada: 967 caracteres en los cinco informes). Los archivos 9 y 10 son los informes de `egm-resolve`, escritos durante el cierre.

## ESCALATE pendientes de decisión del propietario (5)

### 1. D14 revoca una decisión del propietario sin re-aprobación

D14 revoca la decisión del propietario «Solo variable de entorno» registrada en `concepts_brief_instaladores.md:251` (2026-11-29) por `-IngestTokenFile`, sin re-aprobación ni fecha en `docs/roadmap.md` (AGENTS §13.7/§13.8); requiere aprobar variante con fecha o revertir.

### 2. Ejecutar N2 con `icacls` real sobre ACL

Comprobación de nivel N3: requiere «dale» explícito y plan previo. No ejecutar solo con lectura: la verificación real modifica ACL sobre el artefacto de prueba.

### 3. Instalar Pester 3.4.0 / Npcap SDK + runtime

Dependencia D10 no autorizada (AGENTS §11: planes gratuitos, verificar fuente oficial y fecha antes de sugerir un proveedor). Requiere decisión del propietario; no instalar de oficio.

### 4. Regenerar `docs\atlas.html`

Seis líneas conservan el patrón GeoIP viejo: `:4187`, `:14328`, `:14482`, `:30105`, `:30202`, `:30614`. La regeneración es una edición de artefacto; decidir si entra en el alcance actual o se difiere al próximo bump.

### 5. Publicar ZIP/tag/release o reemplazar los cinco assets de v0.1.12

Operación de nivel N2/N3: requiere «dale» explícito y plan previo. Un push a `main` despliega producción web (AGENTS §3). Los assets publicados no se reemplazan: si cambia el artefacto, corresponde una versión nueva (AGENTS §7.5).

## Menor pendiente — resuelto (2026-11-30)

El intérprete canónico de `verify-agent.ps1` para G4 quedó fijado como `powershell.exe -NoProfile -ExecutionPolicy Bypass -File` (Windows PowerShell 5.1), con `pwsh` reservado para `check-doc-versions.ps1` y `package-release.ps1` (AGENTS.md:77 y :94). Aplicado en `V:23` y `V:176` del diseño; reporte `goldfish_review_report-n4.md`, `Estado: resolved`. Ya no está pendiente.

## Hallazgo 🟢 no aplicado

Discrepancia entre el diagrama Mermaid (V:127-135) y la tabla de bloques (V:120-125) del diseño. Verificada por lectura N0, persiste y **requiere decisión de diseño**; no se aplicó ningún cambio.

## Cierre de la revisión (2026-11-30)

| Pasada | Hallazgos | Resultado | Reporte |
|---|---|---|---|
| Stage 9 r2 (`egm-resolve`) | 11 (2 🔴, 3 🟡, 6 🟢) | 7 PROPOSE FIX aplicados (B1, B2, M1, M2, M3, N2, N5), 0 CONTEST, 1 ESCALATE (N4), 3 DECLINE (N1, N3, N6); aceptado por «auto accept» | `goldfish_review_report-stage9-r2.md` (`Status: resolved`) |
| N4 (`egm-resolve`, acotado por el propietario) | 1 | 1 PROPOSE FIX aplicado en `V:23`/`V:176`; 0 CONTEST / 0 ESCALATE / 0 DECLINE; aceptado por «auto accept» | `goldfish_review_report-n4.md` (`Estado: resolved`) |

Verificación del target: 264 líneas, UTF-8 sin BOM, 0 U+FFFD ni `\n` literal, 15 encabezados, 56 filas de tabla, 1 bloque Mermaid / 2 cercas, sin versionar (`??`). La edición de B1 insertó el ítem `8-bis` para no renumerar referencias cruzadas. Los cinco ESCALATE de la sección anterior siguen requiriendo decisión y «dale»; la revisión EGM se cerró con «Concluir y finalizar documento» sin ejecutar gates, build, pruebas, servicios, push, tag, release ni deploy.

## Estado del árbol

- El diseño `docs/designs/verificacion-instaladores-v0.1.12.md` sigue sin versionar (`??`), ahora con 264 líneas.
- Los 23 informes intermedios de la raíz **fueron borrados** tras «dale» explícito del propietario sobre la lista de rutas (`DELETED=23`, `MISSING=0`). `goldfish_review_report.md` resultó ser archivo versionado del propietario y se restauró con `git checkout --`.
- Se observaron otros cambios preexistentes en el árbol (12 archivos ` M` bajo `web/` y varios `??` ajenos a esta revisión). No fueron tocados ni incluidos en esta consolidación (AGENTS §13.1-13.2).
- El directorio `docs/mejoras/Instaladores/` contiene 10 archivos: los 8 consolidados y los 2 informes de `egm-resolve`.

## Reglas vigentes

NO ejecutar gates, servicios, tag, release ni deploy sin autorización explícita. La aprobación de un plan no autoriza su ejecución: el «dale» debe estar en el mensaje actual y nombrar la acción (AGENTS §3).
