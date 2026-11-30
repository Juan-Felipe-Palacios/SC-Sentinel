# Goldfish Review Report — tercera pasada (Stage 5, tras B1/B2/B3)

**Target:** `docs\designs\verificacion-instaladores-v0.1.12.md` (líneas 1-211, documento completo)

**Contexto:** `concepts_brief_instaladores.md`, `AGENTS.md` (raíz del repo).

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-zoom-out` | **not run** como subagente: el runtime bloqueó el spawn por `experimental.subagent_depth=1` (el synthesizer ya es un hijo). Lente aplicada directamente por el synthesizer con lectura N0. |
| `egm-inventive-catalyst` | **not run**: agente no disponible en el runtime de este bundle. Lente aplicada directamente por el synthesizer con lectura N0, declarada aquí. |

Método: solo lectura N0 (`read`/`grep`) del target, del brief y de `scripts\check-doc-versions.ps1`. No se ejecutaron gates, build, servicios, tag ni release. Todo comando citado en el target es **especificación**, no resultado medido. No se re-cuentan los cinco ESCALATE conocidos (D14 sin re-aprobación, N2 `icacls` real, Pester/Npcap, `atlas.html`, publicar ZIP/tag/release) ni B1/B2/B3 como abiertos salvo propagación incompleta (F4).

## Prioritized Findings (Blocker → Major → Nit)

### F1 — G4 verifica un ZIP reconstruido, no el artefacto publicado - Severity: Blocker

* **Reviewer Lens:** `egm-inventive-catalyst` (Ideal Final Result / contradicción aceptada como inevitable)
* **Affected Scope:** líneas 21, 64, 71, 79, 134, 209
* **Discrepancy Description**: El documento acepta como inevitable «no hay ZIP v0.1.12 en `dist/` sobre el que ejecutar G4» (`:21`, `:71`) y resuelve construyendo «un ZIP v0.1.12 en directorio aislado con `-Version 0.1.12`» (`:79`, `:134`, `:209`). El target enumera los cinco assets publicados de v0.1.12, incluido `sc-sentinel-agent-v0.1.12-windows-x64.zip` (`:64`). `AGENTS.md:93` (§7.5) exige «`verify-agent.ps1` sobre el ZIP publicado (no sobre el local)». G4, tal como está especificado, comprueba una reconstrucción local etiquetada con la misma versión: no verifica lo que recibieron los usuarios. Es exactamente la «cobertura falsa» que el propio documento denuncia en `:21`.
* **Rationale & Recommendation**: La descarga del asset publicado es lectura N0 permitida (`AGENTS.md:33`, `curl GET`) y elimina la reconstrucción, la dependencia de `sc-gui.exe` y el `-ZipPath` artificial. Transform: invertir la dirección —de «construir para verificar» a «verificar lo ya publicado»—. Descargar v0.1.12 desde la release, validar SHA contra `SHA256SUMS.txt` y ejecutar `verify-agent.ps1` sobre ese archivo; si el objetivo real es probar los scripts nuevos para la versión siguiente, renombrar el artefacto aislado para que no usurpe la identidad `v0.1.12`. Decisión del propietario si se mantiene la reconstrucción.

### F2 — D11 se reclasifica como «señal real» sin que cambie la condición que la hacía verde vacuo - Severity: Major

* **Reviewer Lens:** `egm-inventive-catalyst` (contradicción aceptada como inevitable / estándar aplicado dos veces)
* **Affected Scope:** líneas 19, 57, 81, 126, 181, 188; `concepts_brief_instaladores.md:34-35,199`
* **Discrepancy Description**: El target establece que el flag `--api-key` ya no existe (`:19`, `:126`) y que por eso `git grep` es verde vacuo. D11 (`:57`, `:81`, `:181`) añade `assert!(Args::try_parse_from([... "--api-key"]).is_err())` y lo llama «señal real de que el flag fue eliminado». El test **pasa verde hoy**, con el código actual: la eliminación que dice demostrar ya ocurrió. El glosario del brief (`brief:34-35`) define «guarda de regresión / aserción estática: pasa verde hoy … No es señal funcional». El propio target exige fase roja para N3 y la rebaja a fallo de harness (`:188`), pero no exige fase roja para N1: dos estándares distintos para el mismo tipo de comprobación.
* **Rationale & Recommendation**: Reclasificar D11 como guarda de regresión ejecutable (no como «señal funcional») en Goals, Bloque C y ítem 10, o demostrar la fase roja inyectando temporalmente el flag y registrando la salida. Mantener la distinción «detección» vs «interpretación/guarda» coherente con `AGENTS.md:121`.

### F3 — Dos fuentes de verdad incompatibles para la versión en `verify-m5-cycle.ps1:94` - Severity: Major

* **Reviewer Lens:** `egm-zoom-out` (reutilización / deuda a largo plazo)
* **Affected Scope:** líneas 54, 77, 156, 177; `scripts\check-doc-versions.ps1:39`
* **Discrepancy Description**: El target da dos recetas que se excluyen. `:77` dice «derivación de `agent\Cargo.toml:6` con el patrón ya usado por `check-doc-versions.ps1:30-37`» (duplica el patrón). `:156` y `:177` dicen «invocando a `check-doc-versions.ps1` como única fuente de la derivación de versión, **sin duplicar** el patrón de `:30-37`». Además, `check-doc-versions.ps1:39` solo hace `Write-Host "==> Version esperada: $Version"`: no expone la versión como valor de retorno ni como parámetro de impresión. La «única fuente» obligaría a parsear la salida de consola de otro script.
* **Rationale & Recommendation**: Fijar una sola receta. Si se quiere reutilización real, añadir a `check-doc-versions.ps1` una salida máquina-legible (parámetro `-PrintVersion` o función exportada) y hacer que `verify-m5-cycle.ps1` la consuma; si no, derivar de `Cargo.toml` localmente y dejar de llamar «única fuente» al script. Eliminar una de las dos redacciones antes de ejecutar Goal 1.

### F4 — N6 propagado de forma incompleta; conteos desincronizados («cinco» quando son seis) - Severity: Major

* **Reviewer Lens:** `egm-zoom-out` (refugio de alcance / deuda de documentación)
* **Affected Scope:** líneas 19, 34, 75, 81, 89-92, 96-99, 110, 209; `concepts_brief_instaladores.md:79,131,148`
* **Discrepancy Description**: B1 añadió N6, pero la propagación es parcial. N6 aparece en la tabla de referencias (`:34`), en el párrafo del Bloque C (`:81`) y en el orden de verificación (`:209`). Falta en Goals (`:52-60`), en el encabezado del Bloque C «señal funcional para N1, N2, N3 y N5» (`:81`), en el resumen de Bloque C «ejecuta N2 y N5» (`:75`), en la tabla de niveles «D11/D12/N5 (código de producción)» (`:91`) y en el diagrama mermaid «D11/D12/D13 + N2/N5» (`:97`). El texto sigue saying «las cinco comprobaciones nuevas» (`:19`, `:110`) cuando la tabla lista seis (N1-N6). En paralelo, G1 «debe fallar seis veces» (`:79`, `:177`) mientras el brief fija «cuatro» (`brief:79,131,148`); el target no registra la reconciliación.
* **Rationale & Recommendation**: Unificar a seis en `:19` y `:110`; añadir N6 a Goals, al encabezado y resumen del Bloque C, a la fila C de la tabla de niveles y al diagrama mermaid; asignar explícitamente el nivel de autorización de N6 (icacls real ⇒ revisar si es N1 o N3). Declarar por escrito por qué G1 pasa de cuatro a seis fallos frente al brief, o corregir la cuenta. Sin esto, el informe final (`:60`, `:209`) contará mal las comprobaciones.

### F5 — ACL del archivo de token contradice «ACL solo del propietario» y «sin pantalla» - Severity: Major

* **Reviewer Lens:** `egm-inventive-catalyst` (contradicción aceptada como inevitable / Ideal Final Result)
* **Affected Scope:** líneas 58, 77, 168, 170, 171, 172; `AGENTS.md:69,71,81`
* **Discrepancy Description**: El diseño prescribe `icacls … /grant *S-1-5-18:(F) *S-1-5-32-544:(F) /inheritance:r` para el archivo de token (`:77`, `:170`, `:172`). `AGENTS.md:69` (§5.3) exige «archivo con ACL solo del propietario» para secretos; los SIDs universales son la regla de `AGENTS.md:81` (§6.5) para el directorio de backup del servicio, no para un secreto. En segundo lugar, `:58` promete entregar el token «sin pantalla», pero `:171` describe «abrir el archivo con un editor interactivo y pegar el token», que lo muestra en pantalla. (Esto **no** es el ESCALATE «D14 sin re-aprobación»; es una contradicción interna del mecanismo ya redactado.)
* **Rationale & Recommendation**: IFR: eliminar el archivo con el token en lugar de asegurarlo — reutilizar el flujo seguro que ya existe en `enroll.rs` (brief:39: GUI crea el payload vacío, aplica ACL y solo después escribe) o la pestaña Enrolar (`AGENTS.md:71`), sin que el `.bat` manipule el secreto. Si se conserva el archivo, justificar por escrito la excepción a §5.3 (el servicio corre como SYSTEM y necesita lectura) y corregir «sin pantalla» a «sin eco en la consola». Decisión del propietario; no aplicar de oficio.

### F6 — G2 no cubre el módulo `.psm1` donde D12 añade código - Severity: Nit

* **Reviewer Lens:** `egm-zoom-out` (reutilización / cobertura de deuda)
* **Affected Scope:** líneas 79, 184-185
* **Discrepancy Description**: G2 aplica `[Parser]::ParseFile` sobre `scripts\*.ps1` y `scripts\tests\*.ps1` (`:79`). D12 introduce `Get-InterfaceFromImagePath` en `scripts\lib\agent-binpath.psm1` (`:184-185`), fuera de ambos globs. El código nuevo queda fuera del gate de parseo.
* **Rationale & Recommendation**: Añadir `scripts\lib\*.psm1` al conjunto de G2, o registrarlo explícitamente como no cubierto con su justificación.

### F7 — Deuda de anclaje registrada pero no pagada, y gate de guías extendido a scripts de código - Severity: Nit

* **Reviewer Lens:** `egm-zoom-out` (deuda a largo plazo / minimalismo)
* **Affected Scope:** líneas 79, 177, 184-194; `scripts\check-doc-versions.ps1:41-52`
* **Discrepancy Description**: El target anota «la deuda de anclaje por número de línea queda registrada para el próximo bump» (`:79`, `:177`) sin definir quién la paga ni qué gate la detecta. Al mismo tiempo amplía `check-doc-versions.ps1` —cuyo propósito declarado es «documentacion y scripts de entrega» (`check-doc-versions.ps1:2-12`) y cuyos candidatos son ocho guías/scripts (`:43-52`)— para que vigile seis posiciones en `build-installer.ps1`, `verify-agent.ps1`, `installer-e2e-windows.ps1` y `verify-m5-cycle.ps1`. Cada bump exigirá mantenimiento manual de ese mapa.
* **Rationale & Recommendation**: Reducir la superficie: derivar la versión una sola vez (F3) y comprobar los textos de ayuda con un único ancla por archivo en lugar de seis. Si la deuda se acepta, asignarle responsable y gate de detección en el roadmap, no solo una nota.

## Conteo por severidad

* 🔴 Blocker: 1 (F1)
* 🟡 Major: 4 (F2, F3, F4, F5)
* 🟢 Nit: 2 (F6, F7)
* Total: 7 hallazgos, 0 duplicados entre lentes; F4 es propagación incompleta de B1, no una reapertura de B1 en sí.

## Estado y resoluciones

este fue el último informe de Stage 5 (🔴1/🟡4/🟢2: F1 G4 verifica ZIP reconstruido no asset publicado; F2 D11 llamado señal real pero verde vacuo; F3 G1 ancla por número de línea; F4 N6 propagado incompleto; reste menores). El owner eligió «Avanzar a Stage 6»: los hallazgos se ACEPTARON tal cual, sin correcciones posteriores. Ninguno quedó marcado como bloqueante activo.