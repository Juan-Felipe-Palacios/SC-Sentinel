# Goldfish Review Report — Zoom-Out (Stage 8, tercera pasada / r3)

**Target:** `docs\designs\verificacion-instaladores-v0.1.12.md` (V:1-261)
**Lente:** `egm-zoom-out` — simplicidad, minimalismo, YAGNI, reutilización, refugios de alcance, deuda a largo plazo.
**Contexto recibido:** `concepts_brief_instaladores.md`, `AGENTS.md` (raíz del repo).
**Fecha:** 2026-11-29. **Convención:** `V:N` = línea N del target al 2026-11-29.
**Condición de emisión:** fallback directo por `Subagent depth limit reached (1)`; el marco del lente se aplica con lectura N0 sin delegación. No se ejecutaron gates, builds, servicios, tag ni release. No se modificó código.

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-zoom-out` | completed (fallback directo; marco aplicado por el lente, sin subagente) |

## Prioritized Findings (Blockers → Major → Nits)

### Sobrecarga de taxonomía y glosario para un plan que no ejecuta nada - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** V:27-73 (glosario), V:52 (ontología de señal), V:72 (lista canónica), V:13/V:21/V:23/V:259 (reiteraciones)
* **Discrepancy Description**: 47 líneas de «Referencias rápidas» (V:27-73) sostienen ~30 entradas, cuatro espacios de IDs (G, N, D, E) y una ontología de tres categorías de «señal funcional» más un subconjunto «ejecutable» que V:52 define explícitamente como *no categoría adicional*. El estado de N1-N6 se reescribe en V:13, V:21, V:23, V:32-37, V:72, V:116 y V:259. **Medido por grep:** 12 sitios se declaran «canónica/única» (V:19, :23, :72, :89, :104, :116, :176, :186, :188, :202, :224, :259). El propio V:186 registra 20 reemplazos de punteros en una sola pasada para mantener coherentes esas referencias.
* **Rationale & Recommendation**: el coste de sincronización de la taxonomía ya supera el del plan que describe: seis ediciones de texto, cinco gates y seis comprobaciones, de las cuales **ninguna** está ejecutada. YAGNI: hace falta un estado («ejecutado» / «no ejecutado», con «documental» como etiqueta), no una ontología con subcategorías para llegar a la misma conclusión. Reducir el glosario a términos usados más de una vez y dejar una sola lista canónica. **No reabrir la decisión de alcance amplio** (V:152, decisión del propietario): el hallazgo es sobre el andamiaje conceptual, no sobre el número de comprobaciones.

### Precondiciones de G4 y G5 ausentes del preflight - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** V:110 (Paso 0), V:118 y V:259 (secuencia), contra V:176 (G4) y V:259 (G5)
* **Discrepancy Description**: la definición canónica de G4 (V:176) exige `agent/target/release/sc-gui.exe` como entrada de `package-release.ps1`, pero **medido por grep: la cadena `cargo build` no aparece en ningún punto del documento** y el preflight (V:110) solo registra `pwsh`, `powershell.exe`, `cargo --version`, `makensis`, Pester y Npcap. G5 invoca `gh release view v0.1.12 --json assets` (V:259) sin que V:110 compruebe autenticación de `gh` (el brief sí la exige en su V:225, no trasladado al target). El plan degrada G4 a «no ejecutado» si no se construye artefacto (V:104, V:176), pero otras secciones atribuyen la no ejecución solo a Npcap (V:59, V:97-99).
* **Rationale & Recommendation**: refugio de alcance por omisión: un gate puede quedar sin ejecutar por una causa no registrada y el informe final imputaría la causa equivocada. Añadir a V:110 dos comprobaciones de precondición (existencia de `sc-gui.exe` y `gh auth status`) y declarar explícitamente si `cargo build --release` está dentro del alcance; si no lo está, nombrar el binario ausente como causa de «no ejecutado» de G4 junto a Npcap, no en su lugar.

### Nota de integridad de lectura exporta un artefacto de la herramienta al entregable - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** V:186
* **Discrepancy Description**: la nota incorpora al documento el límite de 2000 caracteres del proceso de lectura EGM, enumera las líneas truncadas (`:23`, `:91`, `:112`, `:114`, `:116`) y declara que el contenido posterior al corte queda «no verificado para quien no lo haya recuperado mediante lectura completa». **Verificado por lectura N0 con offset 205-261:** el contenido de esas líneas está íntegro en el archivo; llamarlo «no verificado» contradice la convención de AGENTS.md §4.1-4.2 (verificado = comando/salida; no verificado = incapacidad de comprobación).
* **Rationale & Recommendation**: deuda de proceso: un lector futuro sin contexto de la herramienta recibe una instrucción para desconfiar de partes del propio documento. Retirar la nota del entregable y llevarla al log de revisión; un diseño no debe codificar los límites de lectura del revisor.

### Dos listas «canónicas» de N1-N6 - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** V:32-37 (tabla) frente a V:72 (párrafo «Lista canónica única»)
* **Discrepancy Description**: la tabla de «Referencias rápidas» define N1-N6 y el párrafo de V:72 vuelve a definir los seis con la etiqueta «única», seguida de la cláusula «Toda mención posterior usa esta lista». El estado se reitera además en V:13, V:21, V:23, V:116 y V:259.
* **Rationale & Recommendation**: dos fuentes que se reclaman mutate-exclusivas; cada cambio de estado exige edición múltiple y ya produjo el churn de punteros registrado en V:186. Dejar la tabla V:29-70 como única fuente y reducir V:72 a la convención de nombres con un puntero a la tabla.

### Cambios de código de producción sin destino de seguimiento (ADR/roadmap) - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** V:15, V:25, V:91, V:97, V:108, V:254
* **Discrepancy Description**: D11/D12/D14/N5 se declaran cambios de producción que «viajarán en el próximo release» (V:15, V:108) mientras Non-Goals prohíbe bump y publicación (V:97). La desviación de ACL de D14 se registra como «decisión pendiente de aprobación» (V:91), pero **medido por grep: `ADR` tiene cero coincidencias en el target** y `roadmap` aparece una sola vez (V:254, referido a `docs\atlas.html`). AGENTS.md §13.5 exige ADR para decisión nueva, §13.7 exige registrar decisiones del propietario en `docs/roadmap.md` con fecha y §12.6 exige ADR para riesgos aceptados.
* **Rationale & Recommendation**: deuda de trazabilidad: cuatro cambios de producción quedan huérfanos en el árbol sin registro de su destino. Añadir un único apartado que nombre el ADR y la entrada de roadmap (con fecha) donde se siguen esos cambios y la desviación. **No reabre D14** (escalate conocido); solo exige el lugar de registro.

### Dos procedimientos de verificación de ACL duplicados (N2/N6) - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** V:33 (N2), V:37 y V:244 (N6), V:116 (ambos)
* **Discrepancy Description**: N2 y N6 describen por separado el mismo criterio — `(F)` para `S-1-5-18` y `S-1-5-32-544`, sin herencia, con salida cruda de `icacls`— aplicado a dos artefactos distintos (payload de enrolamiento y archivo de token). El criterio se escribe en cuatro lugares con matices diferentes (`/inheritance:r` en V:244, «sin herencia» en V:33/V:37).
* **Rationale & Recommendation**: oportunidad de reutilización: si se corrige el criterio en un sitio, el otro queda desincronizado. Extraer una única entrada «criterio ACL de SIDs universales» en «Referencias rápidas» y hacer que N2 y N6 remitan a ella, conservando solo la diferencia de artefacto y de autorización (NIVEL-3 para N2).

## Hallazgos conocidos: verificados, no recontados

| Elemento | Estado en esta pasada |
| --- | --- |
| 5 ESCALATE (D14 sin re-aprobación, N2 `icacls` real, Pester/Npcap, `atlas.html`, publicar ZIP/tag/release) | Sin cambio material; no recontados. |
| 🟢 discrepancia Mermaid (V:127-135) vs tabla de bloques (V:120-125) | Persiste, verificado por lectura N0; requiere decisión de diseño; no recontado como hallazgo nuevo. |
| Intérprete de `verify-agent.ps1` para G4 (`pwsh` vs `powershell.exe` 5.1) | Sin cambio material; no recontado. |
| Correcciones Stage 6 / r4 / r5 / Stage 8 pasada 2 | Sin reaparición observada en los puntos muestreados: mapa de seis referencias en V:19, secuencia G1 en V:89, «Bloque B» en V:114, G4 en V:176, firma de N5 en V:240, G5/N5 en V:259; D12 usa ImagePath sintético sin HKCU/HKLM en V:116/V:232/V:235; D2 vigente en V:19/V:154/V:224; aserción `/status` por contenido en V:241. Muestreo N0, no auditoría exhaustiva de las 30+ correcciones. |

**Conteo de severidad (hallazgos nuevos de esta pasada):** 🔴 Blocker 0 · 🟡 Major 2 · 🟢 Nit 4. Total 6.

## Estado y resoluciones

última pasada de Stage 8 (🔴0/🟡2/🟢4: sobrecarga de taxonomía; precondiciones G4/G5 fuera del preflight; nota de truncado incorrecta). El owner eligió «Avanzar a Stage 9»: aceptados tal cual. Antes se aplicaron 20 reemplazos de la pasada r2 (punteros :102→:114, :157→:176, :238→:259, :220→:240; centralización de constantes; recorte de sobre-especificación).