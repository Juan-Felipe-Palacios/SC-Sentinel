# Verificación de instaladores Windows/Linux y comportamiento de v0.1.12: comprobaciones de scripts y de Rust

* Autor: SC-Sentinel Agent
* Fecha: 2026-11-29
* Estado: **Ronda 3 — síntesis de seis informes N0; D11, D12 y D13 aceptadas por el owner el 2026-11-29 y registradas como decisiones de ejecución; aun no aplicadas al código**.

> **Límite de esta ronda:** el único archivo escrito es este brief. **No se editó código, no se ejecutó gate alguno, no se tocó servicio, tag, release, asset publicado ni árbol Rust.** Todo lo afirmado aquí proviene de lectura (N0) del árbol local con `read`/`grep`/`glob`. Los comandos citados son **especificación**, no resultados medidos. Ninguna comprobación se da por verde.

## Índice de encabezados H3

* [Estado de ejecución](#h3-estado) · [Glosario operativo](#h3-glosario) · [Informes de la ronda 3](#h3-informes)
* [Decisión amplia vigente](#h3-decision-amplia) · [Cronología de rondas](#h3-cronologia)
* [Tabla A — señal funcional o ejecutable](#h3-tabla-a) · [Tabla B — sin señal nueva](#h3-tabla-b)
* [N1: `--api-key`](#h3-n1) · [N3: ImagePath](#h3-n3) · [N4: GeoIP](#h3-n4) · [N2 y N5: señal real](#h3-n2n5) · [E1-E3 y gates](#h3-e1-gates)
* [Correcciones C1-C5](#h3-c1-c5) · [Correcciones C6-C10](#h3-c6-c10) · [Estructura y trazabilidad](#h3-estructura)
* [Decisiones vigentes y resueltas](#h3-vigentes) · [Antecedentes D5/D6](#h3-antecedentes) · [Decisiones D11-D13](#h3-abiertas) · [D14, token del `.bat`](#h3-pendiente)
* [Rutas de evidencia](#h3-evidencia) · [Entorno y versiones no verificadas](#h3-entorno)
* [Staging](#h3-staging) · [Objeciones críticas](#h3-objeciones) · [Decisión pendiente](#h3-pendiente)

## 1. Estado, glosario e informes

### <a id="h3-estado"></a>Estado de ejecución y alcance de esta ronda

La decisión amplia del owner sigue vigente: se conserva íntegro el bloque de verificación de comportamientos de v0.1.12 y se mantienen las diez comprobaciones E1-E3, G1-G5 y N1-N5. La ronda 3 **no reduce el alcance**: solo reclasifica la forma de tres controles (N1, N3, N4) porque seis informes N0 convergieron en que no aportan señal funcional nueva. El owner aceptó las tres propuestas de reemplazo: **D11** (test Rust de rechazo de `--api-key`), **D12** (helper puro `Get-InterfaceFromImagePath` con test HKCU sintético) y **D13** (retirar N4 de G1, dejar el texto en E2). Quedan registradas como decisiones de ejecución, **sin aplicar al código**. La corrección de `.bat:121` quedó resuelta por separado como **D14** (solo variable de entorno, §[D14](#h3-pendiente)).

La **lista canónica** de este documento son las tablas A y B de §2. Las secciones siguientes son desgloses de esos mismos ítems; no introducen comprobaciones nuevas. La afirmación del brief anterior de que «no existe otra lista» era falsa: existían listas parciales en los apartados de decisiones y staging; se unifican aquí.

No se eliminó la afirmación de que el código ya fue editado: **nunca hubo tal edición**. Se corrige cualquier redacción que pudiera leerse en pasado (por ejemplo «El propietario eligió integrar N3 en el workflow. Escribir primero la aserción…»): todo está en futuro y pendiente de decisión y ejecución.

### <a id="h3-glosario"></a>Glosario operativo: qué significa «señal funcional»

El término aparecía en el brief anterior sin definición operativa. Definición vigente:

* **Señal funcional:** resultado **observado al ejecutar código real** —parser, proceso, `cargo test`, `icacls`, endpoint `/status`— que puede pasar de verde a rojo si el comportamiento under test se rompe. Exige un *seam* ejecutable: una función pura invocable desde un test o un proceso real arrancado con entradas controladas. Puede demostrarse primero en rojo.
* **Guarda de regresión / aserción estática:** comprobación sobre texto, presencia de cadena u orden de líneas. **Pasa verde hoy** con el código actual; previene reintroducir un defecto, pero no demuestra que el comportamiento ocurra. **No es señal funcional** aunque esté bien escrita.
* **Verde vacuo:** comprobación que pasa aunque el defecto esté presente. Ejemplos vivos: `git grep` con cero coincidencias (devuelve exit 1 y hay que invertir la condición) mientras `scripts\instalar-sc-sentinel.bat:121` sigue pidiendo el token con `set /p` visible; o un test de ACL corrido en Linux, donde `enroll.rs:128-129` fija `acl_ok = true`.
* **ImagePath:** valor de registro `HKLM:\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent\ImagePath`; contiene la ruta al ejecutable y sus argumentos (`--config`, `--interface`, `--no-capture`). El agente usa `\Device\NPF_{GUID}`, nunca el nombre amigable (AGENTS §6.6).
* **GeoIP / GeoLite2:** bases Country y ASN de MaxMind en runtime. Variables reales: `SC_GEOIP_DB` (`scripts\install-agent.ps1:798-799`) y `SC_GEOIP_ASN_DB` (`:801-802`); `$GeoIpAsnInstalled` en `:685`.
* **Payload de enrolamiento:** archivo que la GUI crea con el token del dispositivo; `agent/crates/sc-gui/src/enroll.rs:98-145` lo crea vacío, aplica ACL y solo después escribe el cuerpo. Nunca contiene datos de clase C fuera del nodo.
* **Prefijos:** `E` = edición de texto; `G` = gate; `N` = comprobación nueva; `D` = decisión del propietario.
* **Niveles de autorización (AGENTS §3):** `N0` = solo lectura; `N1` = edición local reversible; `N3` = producción/servicio (requiere «dale» explícito). En las tablas, la columna *Nivel* indica la autorización **necesaria para ejecutar**, no la ya obtenida; ninguna se ha ejecutado.

### <a id="h3-informes"></a>Estado de los informes N0 de la ronda 3

| Informe (lente) | Estado | Condición |
| --- | --- | --- |
| `design_critic` | completed | Recibido; N0, solo lectura; ningún gate ejecutado |
| `codebase_details` | completed | Recibido; **sexto informe, complementario**; refina N1, N3 y N4 con evidencia de código adicional; N0, solo lectura |
| `zoom_out` | completed | Recibido; N0, solo lectura; ningún gate ejecutado |
| `comprehension` | completed | Recibido; N0, solo lectura; ningún gate ejecutado |
| `implementation_readiness` | completed | Recibido; N0, solo lectura; ningún gate ejecutado |
| `structural` | completed | Recibido; N0, solo lectura; ningún gate ejecutado |

## 2. Decisión del propietario

### <a id="h3-decision-amplia"></a>Decisión amplia vigente (rondas 1 y 2)

Ante tres objeciones (coste, duplicidad y alcance), el owner eligió **«Mantener verificación amplia»**: conservar el bloque de comportamientos de v0.1.12 y añadir N1-N5, incluido el test Rust de `empty_window_skipped`, aceptando más trabajo y saliendo del alcance `.ps1`. La propuesta de la ronda 1 de reducir la verificación a tres comprobaciones quedó rechazada. La ronda 3 respeta esa decisión: D11-D13 cambian **la forma** de tres controles, no el objetivo de verificar.

Decisiones previas que permanecen: (1) alcance = versiones **y** comportamiento de v0.1.12; (2) trabajo local para versión futura, sin tocar tag ni assets de v0.1.12; (3) versión objetivo local = v0.1.12, el bump a v0.1.13 se decide al publicar; (4) los cinco gates son criterio de cierre.

### <a id="h3-cronologia"></a>Cronología de rondas (corrige la numeración anterior)

* **Ronda 1:** seis informes propusieron estrechar el alcance; el owner rechazó la reducción.
* **Ronda 2:** el owner aceptó recomendaciones y amplió la verificación; quedaron D1-D9 resueltas y D10 no autorizada. El brief de ronda 2 afirmaba «ronda 2» en su estado y en el staging; esa numeración ya no describe el documento actual.
* **Ronda 3 (este brief):** nueva revisión Goldfish porque el owner consideró que N1, N3 y N4 no tenían señal funcional nueva. Se reclasifican, se corrigen C1-C10 y se abren D11-D13; el owner las aceptó el 2026-11-29. **D5 y D6 se conservan como antecedentes**, no como ejecución realizada; D13 revierte D6 en la forma, no en el objetivo (E2 sigue cubriendo el texto GeoIP).

## 3. Lista canónica: tablas A y B

### <a id="h3-tabla-a"></a>Tabla A — Ítems con señal funcional o ejecutables

**Ninguno fue ejecutado en esta ronda.** «Con señal» significa que, al ejecutarse, producen una observación real que puede fallar; no que ya estén verdes.

| ID | Ítem | Archivo exacto | señal que produce | Nivel | Estado |
| --- | --- | --- | --- | --- | --- |
| E1 | Seis referencias de versión en cuatro archivos | `scripts\build-installer.ps1:16,24,28`; `scripts\verify-agent.ps1:36`; `scripts\tests\installer-e2e-windows.ps1:35`; `scripts\verify-m5-cycle.ps1:94` | `git diff` acotado: solo esas seis referencias cambian; sin citas históricas tocadas | N1 | Pendiente |
| E2 | Patrón GeoIP del runbook | `docs\runbooks\install-agent-windows.md:221,285`; ancla `scripts\install-agent.ps1:802`; también `agent\README.md:128` | `git diff` del texto; patrón `(Country\|ASN) cargada` | N1 | Pendiente |
| E3 | Variable inexistente | `scripts\install-agent.ps1:913` frente a `:685` | `git diff`: `$GeoIpDbInstalled` → `$GeoIpAsnInstalled` | N1 | Pendiente |
| G1 | Gate de versiones | `scripts\check-doc-versions.ps1:43-52,60-61,98-105,109-115` | Antes de E1: cuatro `[FALLO]`; después: `OK: ninguna guia apunta a otra version.` y exit 0 | N0 | Pendiente; **sin re-ejecución registrada** |
| G2 | Parseo de PowerShell | `scripts\*.ps1`, `scripts\tests\*.ps1`, incluido `scripts\test-enable-live-capture.ps1` | Cero errores de `[Parser]::ParseFile` y lista de archivos impresa | N0 | Pendiente |
| G3 | Pester del instalador | `scripts\tests\installer-state.Tests.ps1`; workflow `.github\workflows\installer-windows.yml:117-130,178-192` | `TotalCount>0`, `FailedCount=0`, `SkippedCount=0` **solo si Pester 3.4.0 está disponible** | N0 / N1 (`BuildOnly`) | Pendiente; D10 no autorizada |
| G4 | ZIP aislado v0.1.12 | `scripts\build-installer.ps1:16,159-165`; `scripts\verify-agent.ps1:36,87-101,171-183,214` | Checks del ZIP contra `-ZipPath` explícito, sin `-Service` | N0 / N1 | Pendiente; verde condicionado a Npcap (D10) |
| G5 | Sin cambios externos | HEAD, `git status --short`, `dist\`, release v0.1.12, `sc query`, árbol Rust | HEAD idéntico a la línea base; solo los archivos permitidos en el diff | N0 | Pendiente |
| N2 | ACL del payload de enrolamiento | `agent\crates\sc-gui\src\enroll.rs:98-145,128-129,225-295` | Test en **Windows real con `icacls`**: SIDs `S-1-5-18`, `S-1-5-32-544` y usuario antes de escribir; fallo de ACL borra y aborta | N1 / N3 | Pendiente; en Linux se registra **no ejecutado** |
| N5 | `empty_window_skipped` | `agent\crates\sc-agent\src\main.rs:691,699-715` | Helper `should_skip_window` con tests: vacía+sin alertas → omitir; con alertas → no omitir; `/status` registra antes del `continue` de `:714` | N1 | Pendiente; cambio de producción autorizado por D7, aún no aplicado |

### <a id="h3-tabla-b"></a>Tabla B — Controles sin señal funcional nueva y/o no ejecutados

| ID | Ítem | Archivo exacto | Por qué no aporta señal nueva | Nivel | Estado |
| --- | --- | --- | --- | --- | --- |
| N1 | Ausencia de `--api-key` | `agent\crates\sc-agent\src\main.rs:55-90,173,285-287`; `service.rs:176,438-459`; `scripts\instalar-sc-sentinel.bat:121` | `git grep` con cero coincidencias es verde vacuo; el flag ya no existe como CLI; el defecto vivo (`set /p` visible) no se detecta | N0 | D11 aceptada: pasar a la tabla A como test Rust de rechazo; `.bat:121` aparte |
| N3 | Reutilización de la interfaz del ImagePath | `scripts\enable-live-capture.ps1:26-52`; `scripts\lib\agent-binpath.psm1:4-82`; `scripts\test-enable-live-capture.ps1:1-65` | La lógica ya está implementada en `:41-46`; una aserción estática bien escrita **pasa hoy**, no hay fallo previo que demostrar | N0 | D12 aceptada: pasar a la tabla A con helper puro y test HKCU sintético |
| N4 | Regresión GeoIP | `scripts\check-doc-versions.ps1:1-12,115`; `docs\runbooks\install-agent-windows.md:221,285`; `agent\README.md:128` | El patrón en un gate de versiones es prosa y tautológico (E2 acaba de escribir esas líneas); cobertura incompleta y anclaje por línea frágil | N0 | D13 aceptada: retirar de G1 y dejar el texto en E2; no se ejecuta como gate |

## 4. Análisis de las tres reclasificaciones

### <a id="h3-n1"></a>N1 — `--api-key`: el flag ya no existe; el defecto vivo es otro

* `Args` en `agent\crates\sc-agent\src\main.rs:55-90` no tiene campo `api_key`. Campos: `offline`, `interface`, `list_interfaces`, `fixture`, `endpoint`, `config`, `device_id`, `collector`, `no_capture`, `no_collector`, `collector_ports`. `Args::try_parse_from` en `service.rs:173` rechaza cualquier flag desconocido; los tests de parseo válido están en `service.rs:438-459`.
* El token se resuelve por `config.resolve_token()` en `main.rs:285-287`, con comentario explícito en `:285-286` de que no se acepta por CLI. **Corrección factual al brief anterior:** `--api-key` **no aparece** en `main.rs:287`; ahí está `resolve_token()`. La única aparición en Rust es el comentario de `service.rs:176`.
* `git grep` acotado da cero coincidencias hoy y mañana. Además, **`git grep` devuelve exit 1 con cero coincidencias**: la condición debe invertirse (`if git grep -n -- '--api-key' -- <alcance>; then exit 1; else exit 0; fi`) y normalizarse la salida vacía, o el gate falla por el propio exit code.
* Los hits globales reales son: `service.rs:176` (comentario), `docs\release\changelog.md:37`, `web\lib\releases.ts:42`, `.agents\skills\neon\references\claimable-neon.md:18` y ocho líneas de este propio brief. Ninguno es un interruptor de CLI vivo.
* El defecto que sí sigue vivo es `scripts\instalar-sc-sentinel.bat:121` (`set /p "INGEST_TOKEN=       Token: "` visible), pese a que `:118-120` recomienda el modo desatendido con variable de entorno; contradice AGENTS §5.3. N1 no lo detecta. **D14 decide eliminarlo** exigiendo `SCS_INSTALL_TOKEN` (§[D14](#h3-pendiente)); aún no aplicado.
* `scripts\verify-agent.ps1:356-370` ya comprueba la **forma** del token (`sc_dev_*`) y del device id (`dev_*`) sin extraer ni imprimir valores (comentario en `:366-367`). Esa es la referencia de cómo verificar secretos sin exponerlos.
* Propuesta D11: test Rust de rechazo de flag (`assert!(crate::Args::try_parse_from(["sc-sentinel-agent", "--api-key"]).is_err())`) junto a los tests de `service.rs:438-459`, con `cargo fmt --check`, `clippy -D warnings` y `cargo test --workspace`.

### <a id="h3-n3"></a>N3 — ImagePath: la reutilización ya está implementada

* `scripts\enable-live-capture.ps1`: guardia de Admin en `:26-29`, importación del módulo en `:31`, lectura de `ImagePath` de HKLM en `:33-34`, conservación de `--config` en `:37-39`, reutilización de la interfaz en **`:41-46`** (`$current -match '--interface\s+"([^"]+)"'` → `$interfaceArg = $Matches[1]`), guardia de runtime en `:47-49` y validación de forma `\Device\NPF_{GUID}` en `:50-52`.
* `scripts\lib\agent-binpath.psm1` ya contiene funciones puras: `Get-AgentBinPath:4-31`, `Get-InstallDirFromImagePath:37-61`, `Set-AgentImagePath:63-80`, exportadas en `:82`.
* Cobertura existente: `scripts\test-enable-live-capture.ps1:21-37` armado del binPath con GUID; `:42-65` orden de `-NoRestart` frente a `sc.exe stop/start`; `scripts\test-install-agent-binpath.ps1:1-43` prueba las funciones puras pero **no se invoca en CI** (`.github\workflows\installer-windows.yml:178-192`); `scripts\tests\installer-state.Tests.ps1:171-198` cubre el **destino** derivado del ImagePath; `scripts\verify-agent.ps1:344-350` cubre la **presencia** de `--interface`. **Nada cubre el origen** de esa interfaz, pero el origen ya funciona.
* Por tanto, una aserción estática bien escrita **pasa hoy**: no hay un fallo previo que demostrar. La instrucción del brief anterior de «extender el test, demostrar que falla y después añadir el paso al workflow» es **circular** y se retira.
* Propuesta D12: introducir un *seam* real. Extraer `Get-InterfaceFromImagePath` a `scripts\lib\agent-binpath.psm1` (o añadir `-ServiceKey`/`-RegistryPath` a `enable-live-capture.ps1`), sembrar HKCU sintético con GUID-A, invocar sin `-Interface` y con `-NoRestart`, y afirmar que se persiste GUID-A y no el GUID-B del test (`:10`). Hoy ese comando fallaría por parámetro inexistente: sería fallo de harness, no de comportamiento. Sin elevación, sin HKLM, sin workflow, sin Pester ni Npcap. Comando previsto: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\test-enable-live-capture.ps1` (PS 5.1, HKCU temporal en `:26`), imprimiendo `$PSVersionTable.PSVersion`. El nombre y la firma del helper requieren decisión del owner.

### <a id="h3-n4"></a>N4 — GeoIP: el gate de versiones es el lugar equivocado

* `scripts\check-doc-versions.ps1:1-12` es un comparador de versiones contra `agent\Cargo.toml`; `:109` imprime `[FALLO]`, `:115` imprime `OK: ninguna guia apunta a otra version.` y `:112` sale con 1. Meter un patrón GeoIP allí sería prosa en un gate de versiones (AGENTS §13.1) y tautológico: E2 acaba de escribir esas mismas líneas.
* El patrón viejo `GeoIP: base GeoLite2 cargada path=…` está en `docs\runbooks\install-agent-windows.md:221,285`, **`agent\README.md:128`** y `docs\atlas.html` (archivo generado: `:4187,14328,14482,30105,30202,30614`). Anclarse solo en `:221,285` deja cobertura incompleta; anclarse por número de línea es frágil (whack-a-mole). En `docs\testing\acceptance-criteria.md:299,367` y `docs\mejoras\Neon_DB\rebuild-restart-agente-paso-A.md:94` el patrón viejo es registro con fecha (D9), no objetivo de alineación.
* La señal funcional ya existe y no se toca: `scripts\verify-agent.ps1:258-270` arranca el ejecutable real y comprueba `Country cargada` en `:265` y `ASN cargada` en `:268`; `verify-agent.ps1:457` y `scripts\verify-m5-cycle.ps1:310` usan el patrón combinado; `agent\crates\sc-telemetry\src\status.rs:104-108,209-211` publica `geo_loaded`, `geo_country_loaded` y `geo_asn_loaded`, alimentados desde `main.rs:306-341`. Una aserción ejecutable sobre `/status` sería señal real, pero **sin ZIP v0.1.12 no es ejecutable hoy** (§Objeciones, (d)).
* Variables reales: `SC_GEOIP_DB` en `install-agent.ps1:798-799`, `SC_GEOIP_ASN_DB` en `:801-802`, `$GeoIpAsnInstalled` en `:685`. En `:913` se usa `$GeoIpDbInstalled`, inexistente; como no hay `$ErrorActionPreference = 'Stop'` en ese tramo, es **aviso cosmético, no fallo de instalación**. E3 sigue siendo correcta, pero su severidad debe describirse como tal.
* Propuesta D13: eliminar N4 de G1 (revertir D6) y dejar el cambio de texto en E2, que ya cubre runbook y `agent\README.md:128`; decidir por separado si `docs\atlas.html` se regenera. Si el owner decide conservar un gate, debe ser con mensaje GeoIP específico, anclado por contenido (no por línea) y declarado control documental.

### <a id="h3-n2n5"></a>N2 y N5 — las dos comprobaciones con señal real

* **N2 (D4):** `agent\crates\sc-gui\src\enroll.rs:98-145` crea el archivo vacío (`:101-105`), aplica `icacls` con `S-1-5-18`, `S-1-5-32-544` y el usuario (`:107-125`) y solo después escribe el cuerpo (`:144-145`); si falla la ACL, borra el archivo y aborta (`:130-143`). `#[cfg(not(windows))] let acl_ok = true;` en `:128-129` vuelve vacuo el test en Linux; los tests de `:225-295` cubren round-trip, no ACL. El owner pidió señal real: test en Windows local con `icacls` y directorio de prueba, sin servicio real, sin elevación sobre HKLM y sin dispositivo de producción. En Linux: **no ejecutado**, nunca verde.
* **N5 (D7):** `agent\crates\sc-agent\src\main.rs:699-715` tiene la lógica en línea (`no_traffic` en `:701-707`, condición en `:708`, evento `empty_window_skipped` en `:709-713`, `continue` en `:714`), sin función pura. El owner autorizó extraer `should_skip_window` y pagar `cargo fmt --check`, `clippy -D warnings` y `cargo test --workspace`. Matiz obligatorio: `status_windows.record_window(...)` ocurre en `:691`, **antes** del `continue` de `:714`: `/status` registra la ventana vacía, el spool no. El test debe afirmar ambas cosas. Autorización concedida ≠ código editado: sigue pendiente.

### <a id="h3-e1-gates"></a>E1-E3 y gates — precisión sin ejecución

* **E1:** seis referencias en cuatro archivos, no «cinco líneas». Además, convertir `scripts\verify-m5-cycle.ps1:94` en el literal `0.1.12` se rompería en el próximo bump: aplicar una de las dos formas documentadas —derivar de `agent\Cargo.toml:6` con el patrón de `check-doc-versions.ps1:30-37`, o parámetro opcional deducido de `--version`—, nunca el literal (objeción (e)).
* **G1:** comando canónico único `pwsh -File scripts\check-doc-versions.ps1 -Version 0.1.12` (el script sin `-Version` deriva de `agent\Cargo.toml`, de ahí la contradicción anterior de dos comandos). Con N4 retirado de G1 en espera de D13, el gate espera **cuatro** fallos antes de E1, no cinco. Debe re-ejecutarse después de E1; el brief anterior omitía ese re-run.
* **G2:** intérprete `powershell.exe` 5.1; `scripts\test-enable-live-capture.ps1` está en `scripts\`, no en `scripts\tests\`.
* **G3:** Pester 3.4.0 fijado en `.github\workflows\installer-windows.yml:117-130`; con Pester 5 y `-Script` se ejecutan cero pruebas. `SkippedCount=0` **no puede afirmarse** sin Pester instalado: D10 no autoriza `Install-Module Pester`. Si falta, se registra como no ejecutado.
* **G4:** no hay ZIP v0.1.12 en `dist\`; construir en directorio aislado con `-Version 0.1.12` y pasar `-ZipPath` explícito; no invocar `scripts\package-release.ps1` con 0.1.12; sin `-Service`. «Todos los checks verdes» queda condicionado a Npcap runtime para `scripts\verify-agent.ps1:214` (D10): sin él, ese check es **no ejecutado**, no verde.
* **G5:** `sc query` es observación de solo lectura (N0) y no contradice la prohibición de tocar servicios; se prohíben `sc stop`/`sc start`. La línea base incluye también el árbol Rust sin cambios; si se ejecuta D7, el diff de `agent\crates` debe listarse explícitamente, no darse por limpio.
* **M5 y rutas:** M5 = ciclo de verificación física del servicio Windows, definido en `README.md:138`; `docs\designs\m6-passive-ot-identification.md:19` **no** lo define (corrección a la cita anterior). Los puertos 2056/4739 son excepción documentada, no se alinean a 2055. No existe `.sh` de instalación en Linux; los runbooks usan heredoc.

## 5. Correcciones de contradicciones C1-C10

### <a id="h3-c1-c5"></a>C1-C5

| ID | Contradicción en el brief anterior | Corrección aplicada |
| --- | --- | --- |
| C1 | Decía que N3 se ejecutaba automáticamente vía workflow, mientras el mismo paso quedaba local sin push | N3 pasa a la tabla B; el paso del workflow **no se ejecuta ni se pushea**; además D12 reconsidera su forma |
| C2 | N4 aparecía como ítem propio y como subentrada de G1 | N4 aparece solo en la tabla B; D13 propone eliminarlo de G1 y dejarlo en E2 |
| C3 | Encabezado «Decisiones pendientes» contenido decisiones D1-D9 resueltas | El apartado se llama «Decisiones del propietario» y separa vigentes/resueltas, antecedentes y abiertas |
| C4 | N1 figuraba como gate y simultáneamente como sin señal | N1 en la tabla B; D11 abierta; `git grep` es verde vacuo frente a `.bat:121` |
| C5 | G1 esperaba cuatro fallos con el mapa, pero con N4 serían cinco | Con N4 fuera de G1 en espera de D13, la cuenta vuelve a **cuatro**; si D13 decidiera conservarlo, serían cinco y habría que declararlo |

### <a id="h3-c6-c10"></a>C6-C10

| ID | Contradicción en el brief anterior | Corrección aplicada |
| --- | --- | --- |
| C6 | E1 literal `0.1.12` en `verify-m5-cycle.ps1:94` frente a la objeción (e) | E1 debe derivar de `agent\Cargo.toml:6` o usar parámetro opcional; **no literal** |
| C7 | Título centrado en instaladores mientras N2 y N5 son comprobaciones Rust | Título ampliado a «scripts y comportamiento», con Rust explícito |
| C8 | «Solo cinco líneas» frente a seis referencias | Se dice **seis referencias en cuatro archivos** |
| C9 | El estado y el staging decían «ronda 2» | Cronología explícita en §2; estado = ronda 3 |
| C10 | G3 exigía `SkippedCount=0` sin rama para Pester no autorizado | La condición se exige solo si Pester 3.4.0 está disponible; si no, **no ejecutado** (D10) |

### <a id="h3-estructura"></a>Estructura, idioma y trazabilidad

* Jerarquía: la «Resolución del propietario» dejó de estar debajo de un H2 «Pendientes»; ahora es H3 dentro de «Decisión del propietario».
* Índice: se añade un índice completo de todos los H3 al inicio; el índice anterior solo listaba siete de los doce apartados.
* Idioma: los encabezados en inglés (`Alternatives weighed / descartadas`, `Goals vs. Non-Goals`, `Key Decisions & Staging for Next Steps`) pasan a «Alternativas descartadas», «Objetivos y no objetivos» y «Decisiones clave y preparación de los siguientes pasos», integrados en esta estructura.
* Niveles: la columna «Nivel» de las tablas significa autorización **requerida**, con glosario en §1; antes mezclaba nivel con estado de ejecución (`N0/N1` inconsistentes en E1-E3, G3-G4, N2).
* Trazabilidad: N4 ya no reutiliza el artefacto de G1; G5 incluye ahora el árbol Rust en la línea base; la afirmación «no existe otra lista» se sustituye por «lista canónica = tablas A y B».
* Staging: se listan **todos** los ítems A y B como no ejecutados, incluidos N1, N2, G2, G3 y G4; se corrige «D1-D10 resueltas» (D10 **no autorizada**, D11-D13 abiertas); se elimina la duplicación de N4 en el orden de ejecución y se añade el re-run de G1 tras E1.
* Comprensión: se corrige la cita de M5 a `README.md:138` y se aclara que `sc query` es lectura permitida, no «tocar servicio».

## 6. Decisiones del propietario

### <a id="h3-vigentes"></a>Decisiones vigentes y resueltas (D1-D9) y D10

| ID | Decisión vigente |
| --- | --- |
| D1 | G4 con ZIP en directorio aislado (`-Version 0.1.12`, `-ZipPath`), sin reutilizar el workflow de publicación |
| D2 | G1 por mapa archivo→línea, sin regex global: las citas históricas (`verify-agent.ps1:89`, `installer-state.Tests.ps1:184`, `check-doc-versions.ps1:60`) romperían con regex global |
| D3 | Filtro de N1 acotado a `scripts`, `installer`, `.github\workflows` y el `.bat`, excluyendo los dos archivos Rust — **en revisión por D11** |
| D4 | N2 con señal real: test en Windows con `icacls`, directorio de prueba, SIDs verificados antes de escribir; en Linux, **no ejecutado** |
| D7 | N5 con helper `should_skip_window` y gates Rust obligatorios; autorizado, **no aplicado** |
| D8 | Texto de `docs\runbooks\install-agent-windows.md:221,285` con `GeoIP: base GeoLite2 (Country\|ASN) cargada` y ambas variables reales (`install-agent.ps1:799,802`) — **en revisión por D13** |
| D9 | No corregir citas históricas con fecha (`docs\runbooks\install-agent-windows.md:111,136`, `docs\runbooks\re-enroll-device.md:90,109`, `docs\testing\acceptance-criteria.md:299,367`); AGENTS §13.7 |

**D10 NO autorizada:** sin `Install-Module Pester` ni Npcap SDK/runtime. G3 y el check de `scripts\verify-agent.ps1:214` se registran como **no ejecutados** si el entorno no los provee; nunca como verdes.

### <a id="h3-antecedentes"></a>Antecedentes D5 y D6 (ronda 2, no ejecutados)

* **D5 (antecedente):** el owner eligió integrar N3 en el workflow, escribiendo primero la aserción de origen de `--interface` en `scripts\test-enable-live-capture.ps1` y añadiendo después un paso en `.github\workflows\installer-windows.yml`. **No se escribió la aserción, no se añadió el paso y no se pusheó nada.** El sexto informe muestra que esa aserción pasaría hoy y que el orden «fallar primero» es circular; D12 la reconsidera.
* **D6 (antecedente):** el owner eligió meter N4 en G1 con el patrón GeoIP en el mapa de `check-doc-versions.ps1`. **No se añadió la entrada.** D13 propone revertirlo.

Ambas decisiones se conservan como antecedentes del historial de decisiones; ninguna se ejecutó ni se aplicó.

### <a id="h3-abiertas"></a>Decisiones D11, D12 y D13 (ronda 3) — ACEPTADAS, sin aplicar

**El owner aceptó las tres propuestas el 2026-11-29. Siguen siendo decisiones de ejecución: NADA aplicado al código todavía.**

| ID | Decisión abierta | Evidencia que la motiva | Recomendación |
| --- | --- | --- | --- |
| **D11** | Cómo dar señal a N1 | `Args` sin `api_key` (`main.rs:55-90`); `try_parse_from` en `service.rs:173` y tests en `:438-459`; token por `resolve_token()` (`main.rs:285-287`); `git grep` exit 1 con 0 hits; `.bat:121` visible | **Adoptar el test Rust de rechazo de flag** (`assert!(crate::Args::try_parse_from(["sc-sentinel-agent", "--api-key"]).is_err())`) con los tres gates Rust; el `git grep` invertido queda solo como guarda de regresión documental, presentado como verde vacuo; tramitar `.bat:121` por separado con decisión explícita del owner |
| **D12** | Cómo dar señal a N3 | Reutilización ya implementada en `enable-live-capture.ps1:41-46`; funciones puras en `agent-binpath.psm1:4-82`; `test-install-agent-binpath.ps1:1-43` no invocado en CI; nada cubre el **origen** | **Extraer `Get-InterfaceFromImagePath` a `agent-binpath.psm1`** (o añadir `-ServiceKey`/`-RegistryPath`), sembrar HKCU sintético con GUID-A, invocar sin `-Interface` y con `-NoRestart`, afirmar GUID-A persistido y no GUID-B; fase roja por parámetro inexistente se registra como fallo de harness, no de comportamiento. El owner decide nombre y firma del helper. Sin elevación, HKLM, workflow, Pester ni Npcap |
| **D13** | Dónde must N4 | `check-doc-versions.ps1` es comparador de versiones (`:1-12,115`); patrón viejo también en `agent\README.md:128` y `docs\atlas.html`; señal real en `verify-agent.ps1:265,268,457`, `verify-m5-cycle.ps1:310` y `/status` (`status.rs:104-108,209-211` ← `main.rs:306-341`), no ejecutable sin ZIP | **Eliminar N4 de G1 (revertir D6) y dejar el cambio en E2** como texto: runbook `:221,285` y `agent\README.md:128`; decidir por separado la regeneración de `docs\atlas.html`. Si se conserva gate, mensaje GeoIP específico, ancla por contenido y declaración explícita de control documental |

El owner aceptó las tres propuestas (D11, D12 y D13). Estado resultante: N1 se convierte en test Rust de rechazo de flag (señal funcional), N3 en helper puro con test HKCU sintético (señal funcional) y N4 sale de G1 para quedar como texto en E2. Las tres siguen **sin ejecutar** y no cuentan como cierre del trabajo. La corrección del token visible en `.bat:121` (AGENTS §5.3), ajena a D11, quedó resuelta como **D14** en la sección siguiente. La decisión amplia (verificar comportamientos de v0.1.12) no se ve afectada.

## 7. Evidencia y entorno

### <a id="h3-evidencia"></a>Rutas de evidencia fuera del repo

Las rutas `evidence\instaladores\...` del brief anterior son inválidas: crearían archivos dentro del workspace y no existe `evidence\` en la raíz; viola AGENTS §6.9. Se sustituyen por una ruta absoluta fuera del workspace, con ACL restringida al propietario y borrada al terminar, por ejemplo:

`C:\Users\Juan\AppData\Local\Temp\SC-Sentinel-evidence\instaladores\`

* `e1-versiones.diff.txt`, `e2-geoip.diff.txt`, `e3-variable.diff.txt`, `g1-check-doc-versions.before.log`, `g1-check-doc-versions.after.log`
* `g2-parse.log`, `g3-pester.xml`, `g4-build.log`, `g4-verify.log`, `sha256-zip.txt`
* `g5-head.txt`, `g5-status.txt`, `g5-assets.json`, `g5-scquery.txt`
* `n1-api-key.log`, `n2-acl.log`, `n3-imagepath.log`, `n5-empty-window.log`

Cada log de ejecución debe incluir `$PSVersionTable.PSVersion`. `scripts\test-enable-live-capture.ps1:1-4` y `scripts\check-doc-versions.ps1:1-24` **no** declaran `#Requires -Version 5.1`: invocar N3 con `powershell.exe` y el control de versiones con `pwsh`, sin suponer el intérprete.

### <a id="h3-entorno"></a>Entorno y versiones no verificadas

**No verificado en esta ronda:** versiones de `pwsh`, `powershell.exe`, `cargo`, `makensis`, Pester y Npcap. El brief anterior citaba `cargo 1.99.1`, `Pester 3.4.0`, `makensis 3.10` y `Rust 1.99.1` como si estuvieran medidos; se rebaja a **supuesto a verificar** con salida cruda en el log de evidencia.

* Intérpretes previstos: `powershell.exe` 5.1 para G2, G3, G4, N1 y N3; `pwsh` solo para `check-doc-versions.ps1` (G1 y, si D13 lo conserva, N4).
* `gh` autenticado para G5 (`gh release view v0.1.12 --json assets`).
* Coste cloud ≈0 para el trabajo local; los minutos de GitHub Actions solo entran si se llegara a disparar el workflow, lo cual está prohibido sin push autorizado (AGENTS §3, N2). Sin cifra de plan sin fuente oficial y fecha (AGENTS §11).
* Coste real = tiempo de ingeniería, **estimado** con supuestos explícitos, no medido: artefacto aislado y fixtures 8-24 h; N2 en Windows con `icacls` 4-12 h; N5 con helper y gates Rust 3-10 h. El rango alto supone re-elevación, recompilación y repetición de gates; el bajo supone entorno Windows listo y Pester/Npcap disponibles. D10 sigue sin autorizar Pester/Npcap.

## 8. Cierre

### <a id="h3-staging"></a>Staging — estado real del árbol

* **Solo artefacto:** este brief es el único archivo escrito en la ronda 3.
* **Sin código editado:** E1-E3, G1, N3-N5 y la nota del workflow siguen pendientes. No se ha tocado `instalar-sc-sentinel.bat`, `check-doc-versions.ps1`, `enable-live-capture.ps1`, `agent-binpath.psm1`, `test-enable-live-capture.ps1`, `enroll.rs` ni `main.rs`.
* **Sin gates ejecutados:** G1-G5 y N1-N5 están especificados, no medidos; no hay salida de comandos registrada. N4 no se ejecutó ni como gate de versiones ni como texto.
* **Sin servicios, tag, release ni despliegue tocados:** sin `sc stop`/`sc start`, sin push, sin CI disparada, sin `dist\` modificado, sin assets de v0.1.12 reemplazados.
* **No verificado:** `git status --short` y `git diff` no están disponibles en modo de solo lectura; harían falta antes de cerrar para comprobar que el único cambio es este brief.

Orden previsto, **no ejecutado**: decidir D11-D13 → demostrar la ceguera actual de G1 → E1-E3 y nota con fecha → re-ejecutar G1 → G2/G3 (registrando como no ejecutado lo que falte por D10) → construcción aislada y G4 → N2 (Windows con `icacls`) y N5 (helper + gates Rust) → G5 → informe final con tabla *hecho / no hecho / no verificado* (AGENTS §4.3).

### <a id="h3-objeciones"></a>Objeciones críticas para el owner

1. **Tres de las cinco comprobaciones nuevas no producen señal.** N1 busca una cadena que ya no existe y pasa verde con `instalar-sc-sentinel.bat:121` visible; N3 ya está implementado en `enable-live-capture.ps1:41-46`, así que una aserción estática pasa hoy y el «fallo previo» era circular; N4 mete prosa GeoIP en un comparador de versiones y deja sin cubrir `agent\README.md:128` y `docs\atlas.html`. N2 y N5 sí producen señal real por decisión del owner (D4 y D7).
2. **No hay artefacto v0.1.12 ni entorno verificado.** `dist\` no contiene ese ZIP, la señal de `/status` para GeoIP no es ejecutable hoy, D10 no autoriza Pester/Npcap y las versiones de herramientas están sin verificar. Varios checks quedarían legalmente como **no ejecutados**, no como verdes.
3. **Acoplamiento y secreto.** N2 y N5 acoplan la verificación del instalador a internals de Rust (`enroll.rs`, `main.rs`), aceptado por el owner; y la única forma de entrada del token que sigue viva es visible en `.bat:121` (AGENTS §5.3), fuera del alcance de N1 salvo decisión explícita.

### <a id="h3-pendiente"></a>Decisiones cerradas (D14 incluida)

**D11, D12 y D13 quedan aceptadas** (2026-11-29): (D11) test Rust de rechazo de `--api-key` como señal; (D12) *seam* puro `Get-InterfaceFromImagePath` con test HKCU sintético; (D13) retirar N4 de G1 y dejarlo en E2. Ninguna se ha ejecutado ni aplicado al código.

**D14 — token del `.bat` (decidida 2026-11-29):** el owner eligió **«Solo variable de entorno»** para `scripts\instalar-sc-sentinel.bat:121`. La ejecución consiste en eliminar el `set /p "INGEST_TOKEN=       Token: "` visible, exigir `SCS_INSTALL_TOKEN` también en el modo interactivo y corregir la cabecera `:16-19`, que hoy afirma falsamente que el token «se pide por teclado sin mostrarse». El modo desatendido ya usa esa variable en `:41` y `:83`; `scripts\install-agent.ps1:45,333-350` ya acepta el token por entorno o por `-IngestTokenFile`, sin parámetro en argv. **Consecuencia aceptada:** escribir `set SCS_INSTALL_TOKEN=…` deja el valor en el historial de `cmd`, riesgo documentado en AGENTS.md §5.3. Se descartó delegar el prompt a `Read-Host -AsSecureString` y se descartó mantener el `set /p`. D14 es decisión de ejecución: **no aplicada todavía**; no se editó el `.bat`.

No queda ningún punto pendiente de decisión del owner en este brief. Hasta que se autorice la ejecución, no se ejecuta ningún gate ni se edita código.
