# Goldfish Review Report — Stage 7 (sexta pasada)

**Target:** `docs\designs\verificacion-instaladores-v0.1.12.md` (`V:1`–`V:174`; FeatureRange 1..174)
**Convenencia:** `V:N` = línea N del target al 2026-11-29. Alcance excluido: DetailedRange 175..fin.
**Contexto:** `concepts_brief_instaladores.md`, `AGENTS.md` (raíz del repo).
**Modo:** REVIEW. Solo lectura N0. Sin ejecución de gates, build, servicios, tag ni release.

## Reviewer Status

| Reviewer | Status | Nota |
| --- | --- | --- |
| `egm-design` | not run | Lanzado en paralelo; falló con `Subagent depth limit reached (1)`. Marco aplicado directamente por el sintetizador con lectura N0. |
| `egm-structural` | not run | Lanzado en paralelo; falló con `Subagent depth limit reached (1)`. Marco aplicado directamente por el sintetizador con lectura N0. |
| `egm-style` | not run | Lanzado en paralelo; falló con `Subagent depth limit reached (1)`. Marco aplicado directamente por el sintetizador con lectura N0. |

**Declaración de fallback:** los tres `task` fallaron con el mismo error de profundidad. No hubo informes de lente. Los hallazgos siguientes son aplicación directa de los tres marcos (diseño hostil, estructura, estilo) sobre lectura N0 del target y el contexto; no se atribuyen a los subagentes.

## Exclusiones declaradas (no recontadas)

Correcciones ya aplicadas en seis pasadas Stage 6 y en r4/r5: `:102`→`:114`, rangos de coste etiquetados, N2 en C, `%TEMP%\sc-sentinel-ingest.token`, G1ceguera vs G1rojo, taxonomía de tres categorías, conteo de versiones (cuatro archivos / seis referencias / tres literales), glosario Npcap→Pester, 9 fixes de r4 y 21 fixes de r5 (H1 secuencia canónica, H2 D12 ImagePath sintético sin HKCU, H3 seis `[FALLO]` por referencia, H5 D2 como alternativa rechazada).

Cinco ESCALATE pendientes de decisión del propietario, sin cambio material observable: D14 sin re-aprobación, N2 `icacls` real, Pester/Npcap, `atlas.html`, publicar ZIP/tag/release. Menor pendiente (observado en `V:23`, **no recontado**): intérprete de `verify-agent.ps1` para G4 (`pwsh` frente a `powershell.exe` 5.1).

## Prioritized Findings (Blockers → Major → Nits)

### 1. D14 atribuye a `install-agent.ps1` una modificación que ya está implementada — Severity: Major
* **Reviewer Lens:** `egm-design` (fallback directo)
* **Affected Scope:** `V:15`, `V:25`, `V:91`, `V:112`
* **Discrepancy Description**: `V:15` y `V:25` afirman literalmente «D14 modifica `install-agent.ps1:45,333-350` y `instalar-sc-sentinel.bat`». La lectura N0 de `scripts\install-agent.ps1:45-46` y `:333-344` muestra que `-IngestTokenFile`, la lectura y el borrado en cuanto se lee ya existen en el código actual. `concepts_brief_instaladores.md:251` lo dice explícitamente: «`scripts\install-agent.ps1:45,333-350` ya acepta el token por entorno o por `-IngestTokenFile`». El único cambio de producción de D14 es el `.bat` (`V:112`: eliminar `set /p` en `:121` y pasar `-IngestTokenFile` en `:148`).
* **Rationale & Recommendation**: la afirmación inflanta el alcance de código de producción, sostiene la justificación «viaja al próximo release con diff de código revisado» (`V:122`) sobre un archivo que no cambiará y contamina la línea base de G5 (`V:118`). Medido por lectura, no ejecutado. Corregir `V:15`, `V:25` y `V:91` para que `install-agent.ps1:45,333-350` se describa como capacitadad **reutilizada** y no como archivo modificado; declarar `instalar-sc-sentinel.bat` como único archivo de código tocado por D14, salvo que se demuestre un diff real en el `.ps1`.

### 2. La condición de éxito de N2 omite el SID del usuario y el aborto por fallo de ACL — Severity: Major
* **Reviewer Lens:** `egm-design` (fallback directo)
* **Affected Scope:** `V:33`, `V:79`, `V:116` (definición canónica y usos de N2)
* **Discrepancy Description**: `V:33` define el éxito como «`(F)` para `S-1-5-18` y `S-1-5-32-544` con herencia deshabilitada, sin servicio ni dispositivo enrolado». `enroll.rs:117-123` añade además el SID del usuario (`USERNAME`) para que el dueño pueda leer y limpiar el payload, y `:130-143` borra el archivo y aborta si falla la ACL. `concepts_brief_instaladores.md:84` y `:125` exigen «SIDs `S-1-5-18`, `S-1-5-32-544` y usuario antes de escribir; fallo de ACL borra y aborta». `V:116` tampoco recoge ninguna de las dos condiciones.
* **Rationale & Recommendation**: la comprobación pasaría aunque se eliminara la ACE del dueño o aunque el payload se escribiera tras un fallo de ACL: deja fuera justamente los dos modos de fallo que la mitigación existe para impedir. Medido por lectura. Ampliar `V:33` y `V:116` con `(F)` para el usuario efectivo del directorio de prueba y con la aserción de que una ACL forzadamente fallida no deja archivo y devuelve error, con salida cruda en evidencia.

### 3. G1-rojo no exige comprobar previamente que el árbol pre-E1 esté limpio — Severity: Major
* **Reviewer Lens:** `egm-design` (fallback directo)
* **Affected Scope:** `V:89`, `V:114`, `V:118`, `V:123`
* **Discrepancy Description**: `V:114` define G1-rojo como ejecución del gate con el mapa «ANTES de aplicar E1, sobre el árbol de trabajo aún sin modificar (salvo ese script)» y explicita «sin `git stash`, sin worktree y sin `-RepoRoot` apuntando a una copia», pero no prescribe capturar `git status --short` ni `git diff` como preconditición. `V:89` y `V:123` repiten el orden sin esa comprobación. G5 (`V:118`) fija la línea base solo al final.
* **Rationale & Recommendation**: sin evidencia de que antes de G1-rojo el único diff sea `check-doc-versions.ps1`, los seis `[FALLO]` no prueban sensibilidad del mapa frente a las seis referencias: podrían provenir de cambios ajenos acumulados. La lectura N0 no puede verificar el estado del árbol en tiempo de ejecución; es una debilidad de diseño de la evidencia, no un fallo medido. Añadir al Paso 0/G1-rojo la captura de `git status --short` y `git diff -- scripts\check-doc-versions.ps1`, con aserción de que no hay otros archivos modificados, antes de añadir el mapa.

### 4. N6 mezcla una aserción de texto vacua dentro de una comprobación presentada como señal funcional — Severity: Major
* **Reviewer Lens:** `egm-style` / `egm-design` (fallback directo)
* **Affected Scope:** `V:37`, `V:74`, `V:116`
* **Discrepancy Description**: `V:37` y `V:116` incluyen «ausencia de `set /p` en `:121`» dentro de N6, presentada en `V:23`/`V:74` como «señal funcional potencial/no ejecutada». `V:52` clasifica el «control de texto o regresión» como categoría (c), no señal, y `V:168` rechaza explícitamente el `git grep` invertido para N1 por ser verde vacuo. La comprobación de ausencia de `set /p` es del mismo tipo: pasaría con el texto ausente aunque el mecanismo de entrega fallara.
* **Rationale & Recommendation**: inconsistencia de taxonomía dentro del propio documento. Separar N6 en (b) `icacls` en modo lectura, fallo cerrado y borrado en ambas ramas —señal potencial— y (c) ausencia de `set /p` —control documental—, y declarar que el verde de (c) no cuenta como señal en el informe final. Sin esto, el informe podría reportar N6 como señal cuando una de sus tres patas es texto.

### 5. Encabezados de sección en inglés contradicen la corrección de idioma del brief y la propia nota de plantilla — Severity: Major
* **Reviewer Lens:** `egm-structural` / `egm-style` (fallback directo)
* **Affected Scope:** `V:7`, `V:11`, `V:17`, `V:85`, `V:95`, `V:106`, `V:148`
* **Discrepancy Description**: `V:7` justifica conservar encabezados en inglés «por la plantilla del proceso EGM (`author`/`reviewer`)», pero los únicos campos en inglés son las etiquetas de metadatos `Author`/`Status`/`Date` (`V:3`-`V:5`). Las secciones `Overview`, `The Problem`, `Goals`, `Non-Goals`, `Technical Plan` y `Alternatives Considered` están en inglés. `concepts_brief_instaladores.md:164` registra como corrección estructural que esos encabezados pasan a español («Objetivos y no objetivos», «Alternativas descartadas», etc.), y `AGENTS.md:7` prescribe español internacional profesional.
* **Rationale & Recommendation**: el diseño presentado como Materialización del brief revierte una corrección ya aceptada sin declararlo, y la nota `V:7` no cubre los encabezados que pretende justificar. Traducir las seis secciones al español y acotar `V:7` a las etiquetas `author`/`reviewer`/metadatos, o registrar explícitamente una decisión de conservar la plantilla en inglés.

### 6. Definición canónica de G4:unicidad frente a dos secciones autónomas — Severity: Nit
* **Reviewer Lens:** `egm-structural` (fallback directo)
* **Affected Scope:** `V:23`, `V:104`
* **Discrepancy Description**: `V:23` afirma «Definición canónica única en «Bloque B» (`:114`)». `V:104` remite G4 a «definidos de forma autónoma en «Alternatives Considered» y en «Verificación (resumen, sin ejecución)»». Tres localizaciones para una sola definición declarada única.
* **Rationale & Recommendation**: ambigüedad de autoridad entre secciones; si una se edita, no queda claro cuál prevalece. Designar `V:114` como única fuente y reformular `V:104` como «equivalente a la definición canónica de `V:114`», sin el calificativo de autonomía múltiple.

### 7. La fila B de la tabla de bloques contiene acciones del Bloque A — Severity: Nit
* **Reviewer Lens:** `egm-structural` (fallback directo)
* **Affected Scope:** `V:120`-`V:125` (fila `V:123`), frente a `V:108`, `V:118`
* **Discrepancy Description**: la fila etiquetada `B` incluye «Bloque A (E1-E3 y D14)» dentro de su celda de acción, mientras `V:118` y el diagrama `V:129`-`V:131` presentan A y B como bloques consecutivos distintos.
* **Rationale & Recommendation**: rompe la simetría de la tabla y hace ambiguo el nivel de autorización aplicable a D14 en la fila B (`NIVEL-0/NIVEL-1` frente a `NIVEL-1` en la fila A). Mover la ejecución de E1-E3/D14 a la fila A y dejar en B solo G1-ceguera/G1-rojo/G1-post y G2-G5, o renombrar la fila como «A+B (secuencia G1)».

### 8. Párrafos de más de 2000 caracteres en el núcleo ejecutable — Severity: Nit
* **Reviewer Lens:** `egm-style` (fallback directo)
* **Affected Scope:** `V:23`, `V:91`, `V:112`, `V:114`, `V:116`
* **Discrepancy Description**: cinco párrafos superan los 2000 caracteres (`V:91` y `V:112` necesitan dos remisiones internas para ser legibles). La condición de éxito de G4 en `V:23`, la de G1-post en `V:114` y la de N6 en `V:116` quedan enterradas en prosa continua.
* **Rationale & Recommendation**: el lector que ejecuta no puede extraer la condición de éxito sin releer. Extraer cada condición de éxito a una línea o subtítulo propio dentro del mismo bloque, sin añadir secciones nuevas ni modificar DetailedRange.

## Conteo por severidad

| Severidad | Conteo |
| --- | --- |
| 🔴 Blocker | 0 |
| 🟡 Major | 5 |
| 🟢 Nit | 3 |
| **Total** | **8** |

## Estado de verificación del propio informe

| Hecho | No hecho | No verificado |
| --- | --- | --- |
| Lectura N0 de `V:1`-`V:174`, `concepts_brief_instaladores.md` y `AGENTS.md`; lectura N0 de `install-agent.ps1:45-46,333-344`, `enroll.rs:98-147`, `check-doc-versions.ps1:28-116`, `instalar-sc-sentinel.bat:14-25,112-151`, `build-installer.ps1:12-31`, `verify-m5-cycle.ps1:88-99`, `verify-agent.ps1:32-41` y `package-release.ps1` (grep). | Ejecución de los tres subagentes: fallidos por `Subagent depth limit reached (1)`. Ejecución de gates, build, servicios, tag o release. | Estado real del árbol (`git status --short`) y ejecución de cualquier comprobación N/G. Ninguna afirmación de este informe se reporta como señal ejecutada. |

Comando de lectura: `read`/`grep` sobre rutas absolutas; salida recortada mostrada en el contexto de la sesión. Entorno: Windows, workspace `D:\ProyectosWeb\SC-Sentinel`, sin elevación.

## Estado y resoluciones

última pasada de Stage 7 (🔴0/🟡5/🟢3: D14 atribuye a install-agent.ps1:45,333-350 cambio ya implementado; N2 omite SID del usuario y aborto por fallo de ACL; N6 incluye aserción de texto «sin set /p» dentro de señal funcional). El owner eligió «Avanzar a Stage 8»: aceptados tal cual. Nota: antes de r6 se aplicaron 9 fixes (r4) y 21 fixes (r5) ya incorporados al diseño.