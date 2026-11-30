# Informe de comprensión — Stage 6 (sexta pasada)

**Objeto:** `D:\ProyectosWeb\SC-Sentinel\docs\designs\verificacion-instaladores-v0.1.12.md`
**Alcance real derivado de encabezados (no de los números del llamador):** el archivo termina en `:254`. `## Detailed Implementation Plan` está en `:175` (no `:163`). Las cifras del llamador (`:163`/240 líneas) están desactualizadas en +12/+14. Dos rangos auditados:

- **Rango 1:** `:1`–`:174` (título, Overview `:11`, The Problem `:17`, Referencias rápidas `:27`, Goals `:85`, Non-Goals `:95`, Technical Plan `:106`, Alternatives Considered `:141`).
- **Rango 2:** `:175`–`:254` (Detailed Implementation Plan, con subsecciones `:183`, `:214`, `:219`, `:239`, `:250`).

**Restricciones de lente cumplidas:** no se consultaron `concepts_brief_instaladores.md` ni `AGENTS.md`. No se ejecutaron gates, builds ni servicios. No se escribió ningún archivo.

---

## Límites de lectura (no verificado, no ausencia confirmada)

Cuatro líneas superan el límite de 2000 caracteres de la herramienta de lectura y sus colas no son recuperables con los medios disponibles; se intentó recuperarlas por búsqueda y el resultado se truncó en el mismo punto:

- `:23` — cola tras «El diseño debe separar esas categorías antes de cualquier …»
- `:112` — cola tras «La opción de fijar `SCS_INSTALL_TOKEN=…` quedó desc…»
- `:114` — cola tras «`$makensisPath` se resuelve en el Paso 0 (preflight) desde `$env:SCS_MAKENSIS` si el operador la define …»
- `:116` — cola tras «y paga `cargo fmt --all -- --check`, `cargo clippy --workspace…»

**Estado de esas colas: no verificado, no ausencia confirmada.** No afirmo que carezcan de definiciones, condiciones o remisiones adicionales; en particular no puedo confirmar ni negar qué partes de G4/G5 quedan definidas en la cola de `:114`, aunque `:169` y `:252` sí contienen definiciones legibles y autónomas.

---

## Rango 1 (`:1`–`:174`)

### What this proposes

Propone un trabajo exclusivamente local para dejar verificables los instaladores de v0.1.12: alinear seis referencias de versión desactualizadas en cuatro scripts, corregir el GeoIP del runbook y del README, precisar cinco gates G1-G5 con intérprete, comando, condición de éxito y evidencia fuera del repo, y convertir N1-N6 en señal funcional —N1/N3/N5/N6 como tests o helpers ejecutables, N2 condicionada a NIVEL-3, N4 retirada a texto—. Propone además sustituir `set /p` en el `.bat` por `-IngestTokenFile` con ACL de SYSTEM y Administradores (D14, tratado como código de producción), sin publicar ni re-taggear: los cambios quedan en el árbol para el próximo release. El cierre exige separar señal funcional ejecutada de controles documentales/no ejecutados en una tabla *hecho / no hecho / no verificado*.

### How the existing system works, per this document

Según el documento, hoy los scripts citan 0.1.10, v0.1.10 y 0.1.6, y `check-doc-versions.ps1` es ciego a esas citas: no las incluye en su mapa y su regex no reconoce `-Version 0.1.10` ni `'0.1.6'`; el gate pasaría verde, extremo **no verificado por ejecución** (`:19`). v0.1.12 ya cambió comportamientos: `--api-key` no existe en `Args` y el token se resuelve por `config.resolve_token()`; la interfaz se reutiliza desde `ImagePath` en `enable-live-capture.ps1`; el patrón GeoIP correcto ya está en los verificadores; las ventanas vacías no se spolean (`:21`). La release tiene cinco assets deducidos por lectura N0, sin ZIP verificado en `dist/` (`:70`, `:97`), y las seis comprobaciones N1-N6 existen hoy solo como señal potencial/no ejecutada: N1 sin test Rust, N4 retirada, N2/N3/N5/N6 pendientes de entorno, autorización o ejecución (`:13`, `:23`, `:74`–`:83`).

---

## Rango 2 (`:175`–`:254`)

### What this proposes

Es la lista única de archivos a modificar (ítems 1-15), más un límite explícito de líneas no modificadas y un resumen de verificación sin ejecución. Propone tocar 14 archivos —cuatro scripts de versión, dos documentos GeoIP, `install-agent.ps1:913`, el `.bat` (ítem 8, con el mecanismo D14 crear→ACL→escribir→leer/borrar en `%TEMP%\sc-sentinel-ingest.token`), `check-doc-versions.ps1`, tests/helpers de Rust y PowerShell, y `should_skip_window`—; el ítem 15 no es archivo nuevo sino la comprobación ejecutable N6. Fija firmas `Get-InterfaceFromImagePath(ImagePath) -> GUID|null` y `should_skip_window(...) -> bool` con tres casos, tres comandos Rust para N5 y la condición de éxito de N6 con `icacls` en modo lectura, fallo cerrado, borrado en ambas ramas y evidencia en `C:\Users\Juan\AppData\Local\Temp\SC-Sentinel-evidence\instaladores\`. El resumen prescribe el orden G1→E1-E3/D14→G1→G2/G3→G4→N2→N5→N6→G5→informe, con G5 como control documental de no publicación.

### How the existing system works, per this document

La sección declara que ninguno de esos archivos ha sido modificado y que es una especificación futura con rutas relativas a la raíz (`:181`). Describe el estado que motiva cada ítem: ejemplos que citan 0.1.10, patrón GeoIP viejo en el runbook y el README, `$GeoIpDbInstalled` inexistente en `install-agent.ps1:913`, `set /p` en `.bat:121`, derivación en línea de `--interface` en `enable-live-capture.ps1:43-46` y condicional en línea en `main.rs:699-715`. Enumera lo que se deja intacto —workflow, verificadores GeoIP correctos, documentos históricos, `docs\atlas.html`, tag y assets— porque cambiarlo reintroduciría el defecto de 0.1.6 o contaminaría G5 (`:243`–`:248`). La verificación se presenta como orden previsto, no como ejecución: lo que falte por entorno se registra como no ejecutado (`:252`).

---

## Hallazgos

### F1 — 🟡 Major — Referencias internas desactualizadas (persisten tras la corrección declarada)

**Affected Scope:** convención de referencias y notas de integridad; `:23`, `:169`, `:179`, `:252`.

**Discrepancy Description:** las pointing lines `":102"`, `":104"`, `":157"`, `":220"` y `":238"` no coinciden con el archivo de 254 líneas. `:102` y `:104` son hoy viñetas cortas de Non-Goals; «Bloque B» está en `:114`, la definición canónica de G4 en Alternatives en `:169`, «Verificación» en `:250` y el ítem 14 en `:233`. Offset medido: +12 para Bloque B/Alternatives/Verificación, +13 para el ítem 14. Hay 9 punteros afectados (4×`:102`, 1×`:157`, 2×`:238`, 1×`:220`, 1×`:104`). La nota de `:179` que afirma que esas son las ubicaciones canónicas «legibles en el archivo y sin remisión a texto truncado» es ella misma la que apunta a líneas equivocadas; un lector que siga `:102` aterriza en «No crear un script `.sh`…». La corrección previa («referencias internas resueltas») no persiste en el estado actual del archivo.

**Rationale:** para un lector sin conocimiento institucional, el documento usa punteros numéricos como mecanismo de navegación y, además, los presenta como garantía de integridad de lectura. Nueve punteros erróneos y una nota de integridad ellos mismos desactualizados convierten esa garantía en desinformación sistemática: el lector es enviado a contenido no relacionado y debe reconstruir la ubicación por nombre de sección. La inconsistencia es observable y medible (+12/+13 líneas), no inferida.

**Evidencia (file:línea):** `docs/designs/verificacion-instaladores-v0.1.12.md:23` (`:102`), `:169` (`:102`), `:179` (`:102`, `:104`, `:157`, `:220`, `:238` ×2), `:252` (`:102`); destinos reales en `:114` (Bloque B), `:169` (G4 en Alternatives), `:233` (ítem 14), `:250` (Verificación), y `:102`–`:104` (Non-Goals).

### F2 — 🟡 Major — La «lista única de archivos» omite la edición D14 de `install-agent.ps1`

**Affected Scope:** `:181` frente a `:203`–`:204`, `:108`, `:112`, `:207`, `:212`.

**Discrepancy Description:** `:181` afirma «Se enumeran todos los archivos que se tocarán». El ítem 7 (`:203`–`:204`) registra `scripts\install-agent.ps1` **solo** para la línea 913 (E3). Sin embargo D14 exige también modificar `install-agent.ps1:45,333-350` para verificar la ACL antes de leer, fallar cerrado y borrar sin `-ErrorAction SilentlyContinue` (`:212`). Corroborado por lectura N0 del fuente: `scripts/install-agent.ps1:46` ya declara `-IngestTokenFile` y `:338`–`:343` ya hace `Remove-Item … -ErrorAction SilentlyContinue`. Es decir, existe una edición de código de producción que el propio fichero no consigna en su entrada; un lector que ejecute la lista ítem por ítem no verá ese cambio. El cambio se menciona solo en `:108`, `:112`, `:207` (racional del `.bat`) y `:212`.

**Rationale:** la sección se autodenomina «lista única» y promete exhaustividad; esa promesa es el contrato que un ejecutor novel seguirá. Un cambio en el mecanismo de manejo de un secreto es la edición de mayor riesgo del plan (prioridad 1 del proyecto: no exponer secretos). Que quede fuera de la entrada de su propio archivo rompe la trazabilidad cambio→comprobación→cobertura que el diseño dice mantener y deja una laguna operativa real, no meramente editorial.

**Evidencia (file:línea):** `docs/designs/verificacion-instaladores-v0.1.12.md:181` (promesa de exhaustividad), `:203`–`:204` (ítem 7, solo `:913`), `:108`, `:112`, `:207`, `:212` (D14 en `:45,333-350`); corroboración N0 en `scripts/install-agent.ps1:46` y `scripts/install-agent.ps1:338`–`:343`.

### F3 — 🟢 Nit — La fila G1-G5 del glosario no mapea IDs a gates

**Affected Scope:** `:31`, frente a `:114` (G1-G3), `:169` (G4) y `:252` (G5).

**Discrepancy Description:** `:31` dice «Los cinco gates de verificación a precisar (Goal 3)» sin indicar cuál es cada uno. Para saber que G1 es el comparador de versiones, G2 el parseo, G3 Pester, G4 el ZIP aislado y G5 el control de no publicación, el lector debe recomponer tres secciones separadas por 40–140 líneas. Dado el rigor terminológico del resto del glosario, la laguna es evitable y aumenta la carga cognitiva del lector nuevo.

**Rationale:** el glosario existe precisamente para evitar búsquedas transversales. Una tabla de referencia rápida que agrupa cinco IDs sin respuesta «cuál es cuál» obliga al lector a reconstruir el mapa mentalmente y a validar que no hay dos gates con el mismo número, en un documento que ya gestiona siete esquemas de numeración (G, N, D, E, goals, bloques, ítems).

**Evidencia (file:línea):** `docs/designs/verificacion-instaladores-v0.1.12.md:31`; mapeo disperso en `:114` (G1, G2, G3), `:169` (G4), `:252` (G5).

### F4 — 🟢 Nit — N2 aparece asignada a Bloque B en la tabla de autorización

**Affected Scope:** `:123` frente a `:116` y `:118`.

**Discrepancy Description:** la fila del Bloque B (G1-G5) añade «N2 queda pendiente de autorización de NIVEL-3», pero N2 se ejecuta en Bloque C (`:116`) y en el orden de Bloque D (`:118`). Es una atribución de bloque inconsistente; no cambia el significado, pero desorienta al que intenta seguir la secuencia por la tabla.

**Rationale:** la tabla de bloques es la única vista consolidada de «qué se hace con qué nivel de autorización». Mezclar una comprobación del Bloque C en la fila del Bloque B introduce una excepción no señalizada en una tabla que, por su naturaleza, se lee como registro literal. El coste de corregirlo es mínimo frente a la ambigüedad que genera.

**Evidencia (file:línea):** `docs/designs/verificacion-instaladores-v0.1.12.md:123` (fila B con N2); `:116` (N2 en Bloque C), `:118` (N2 en orden de Bloque D).

### F5 — 🟢 Nit — Frontera no explicitada entre «deducción de lectura N0» y «señal funcional real/ejecutada»

**Affected Scope:** `:9`, `:13`, `:52`, `:19`, `:21`, `:97`.

**Discrepancy Description:** el documento afirma estados actuales con fuerza epistémica («verificado por lectura N0», «búsqueda sin coincidencia») y, simultáneamente, reserva «real/ejecutada» para «comprobación ejecutada en este trabajo con comando y salida cruda» (`:52`). Las lecturas N0 también tienen comando y salida, pero se excluyen sin que se enuncie la regla que separa «lectura de estado» de «comprobación con señal». Un lector sin contexto puede interpretar esas verificaciones N0 como señal ejecutada y sobreinformar cobertura, justo el riesgo que `:23` pretende evitar.

**Rationale:** el diseño construye toda su propuesta de valor alrededor de la distinción entre señal real y potencial. Si la frontera entre lo que el propio autor ejecutó (lecturas N0) y lo que llama «señal real» no está reglada, el lector no puede aplicar la regla de forma consistente al redactar el informe final. La ambigüedad afecta directamente al entregable central del trabajo.

**Evidencia (file:línea):** `docs/designs/verificacion-instaladores-v0.1.12.md:9` (estado actual = lectura N0), `:52` (definición de señal real/ejecutada), `:13` (ninguna de las seis ejecutada), `:19`, `:21`, `:97` (afirmaciones con fuerza de verificación por lectura N0).

---

## Conteo por severidad

| Severidad | Conteo | IDs |
|---|---|---|
| 🔴 Blocker | 0 | — |
| 🟡 Major | 2 | F1, F2 |
| 🟢 Nit | 3 | F3, F4, F5 |
| **Total** | **5** | |

No se emite 🔴: ambos rangos pudieron parafrasearse y los conceptos son localizables por nombre de sección pese a los punteros erróneos. El contenido de las colas truncadas queda fuera de este juicio y se reporta como **no verificado, no ausencia confirmada**.

---

## Hallazgos críticos (orden de prioridad)

1. **F1** — nueve punteros internos desactualizados, incluidos los que el propio documento declara canónicos; el lector nuevo es dirigido sistemáticamente a líneas de Non-Goals. Persiste una corrección que se había dado por aplicada.
2. **F2** — la promesa de «lista única de archivos» se incumple para el cambio D14 en `install-agent.ps1:45,333-350`; el cambio de producción más sensible del plan (manejo del token) no está consignado en la entrada de ese archivo.
3. **F5** — la distinción entre lectura N0 y señal ejecutada no está reglada explícitamente, dejando una puerta abierta a informar cobertura falsa, que es el problema central que el diseño dice resolver.

## Estado y resoluciones

última pasada de Stage 6 (🔴0/🟡2/🟢3: F1 punteros internos desactualizados; F2 lista única omite edición D14 de install-agent.ps1:45,333-350; F3/F4/F5 menores). Tras seis pasadas de correcciones el owner eligió «Aceptar y avanzar a Stage 7». Los hallazgos de r6 se aceptaron tal cual, sin correcciones posteriores.