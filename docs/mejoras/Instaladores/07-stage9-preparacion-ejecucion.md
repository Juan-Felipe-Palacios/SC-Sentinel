# Goldfish Review Report — Stage 9, segunda pasada (fallback directo)

**Target:** `docs\designs\verificacion-instaladores-v0.1.12.md` (`V:175`–`V:254`; `V:N` = línea N del target al 2026-11-29). FeatureRange `V:1`–`V:174` **no auditado ni modificado**.

**Método:** solo lectura N0 (`read`/`grep`/`glob`) del target, de `concepts_brief_instaladores.md`, de `AGENTS.md` y del código citado. No se ejecutó ningún gate, build, comando de servicio, push, tag ni release. Ningún hallazgo se da por verificado por ejecución; las citas al código sí están verificadas por lectura y se marcan como **medido (N0)**.

**Fallback declarado:** las tres invocaciones (`egm-implementation-readiness`, `egm-codebase-details`, `egm-style`) devolvieron `Subagent depth limit reached (1)`. Los archivos de persona y estándares bajo la ruta externa del bundle fueron rechazados con `permission.rejected: external_directory`. En consecuencia, los tres marcos se aplicaron **directamente** desde las definiciones de persona disponibles en este contexto (Tech Lead pragmático / auditor técnico pedante / editor técnico), y el estado de los lentes es `not run` como revisores independientes.

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-implementation-readiness` | not run (depth limit; fallback aplicado directamente) |
| `egm-codebase-details` | not run (depth limit; fallback aplicado directamente) |
| `egm-style` | not run (depth limit; fallback aplicado directamente) |

**No recontado:** seis pasadas Stage 6; 9 fixes r4 y 21 fixes r5 de Stage 7 (secuencia G1ceguera → G1rojo(pre-E1) → A → G1post → B → C → D → R; D12 ImagePath sintético sin HKCU; seis `[FALLO]` por referencia; D2 vigente); 20 reemplazos de Stage 8 r2 (punteros `:102`→`:114`, `:157`→`:176`, `:238`→`:259`, `:220`→`:240`, centralización de constantes en `:19`/`:89`/`:176`, recorte de sobre-especificación en costes y entrega de token, aserción `/status` por contenido en `:241`); Stage 8 r3 aceptado (🔴0/🟡2/🟢4). Los 5 ESCALATE (D14 sin re-aprobación, N2 `icacls` real, Pester/Npcap, `atlas.html`, publicar ZIP/tag/release) tampoco se reabren salvo propagación material, que sí se reporta en B1.

## Prioritized Findings (Blockers → Major → Nits)

### B1 — D14 exige una edición de `install-agent.ps1` que la lista canónica no consigna — Severity: Blocker
* **Reviewer Lens:** `[implementation_readiness + codebase_details, fallback]`
* **Affected Scope:** `V:188`, `V:210-211`, `V:214-215`, `V:243-244`
* **Discrepancy Description**: `V:188` afirma «Esta sección es la lista única de archivos… Se enumeran todos los archivos que se tocarán» y el único ítem que nombra `scripts\install-agent.ps1` es `V:210-211` (solo `:913`, E3). Sin embargo `V:215` describe como mecanismo D14 que «`install-agent.ps1` verifica la ACL, lee y borra el archivo en éxito y en error», y N6 (`V:243-244`) exige «fallo cerrado si la ACL no coincide» y «la ruta del token inexistente en ambas ramas (éxito y error)». **Medido (N0):** `install-agent.ps1:45-46` declara `-IngestTokenFile`; `:338-343` lee el archivo y borra con `Remove-Item … -ErrorAction SilentlyContinue`; `:345` mantiene el fallback a `SCS_INSTALL_TOKEN`; no hay verificación de ACL ni borrado cerrado en ambas ramas. La condición de éxito de N6 es inalcanzable ejecutando la lista ítem por ítem.
* **Rationale & Recommendation**: es una edición de código de producción sobre la ruta del secreto, no documental; omitirla deja el mecanismo D14 sin implementar y el gate N6 sin objeto. Añadir un ítem explícito a la lista canónica para `install-agent.ps1:338-345` con la firma y el comportamiento previstos (verificación de ACL de `*S-1-5-18`/`*S-1-5-32-544`, fallo cerrado, borrado sin `-ErrorAction SilentlyContinue`), o rebajar `V:215` a «comportamiento actual» y retirar la condición de N6 que depende de él.

### B2 — La «única fuente de derivación de versión» no es consumible tal como se especifica — Severity: Blocker
* **Reviewer Lens:** `[implementation_readiness + codebase_details, fallback]`
* **Affected Scope:** `V:202` (ítem 4), `V:224` (ítem 9)
* **Discrepancy Description**: ambos ítems ordenan «invocar a `check-doc-versions.ps1` como única fuente de la derivación de versión, sin duplicar el patrón de `:30-37`». **Medido (N0):** `scripts\check-doc-versions.ps1:30-37` deriva la versión de `agent/Cargo.toml` y `:39` solo hace `Write-Host "==> Version esperada: $Version"`; el script no expone función ni salida máquina-legible y termina con `exit 1` (`:112`) o `exit 0` (`:116`). El brief ofrecía dos rutas (`concepts_brief_instaladores.md:130`: derivar de `Cargo.toml` o parámetro opcional deducido de `--version`); el target cierra la segunda y prohíbe duplicar la primera, sin abrir una tercera.
* **Rationale & Recommendation**: el implementador debe decidir por su cuenta cómo extraer el valor (parsear stdout, dot-source con `exit`, etc.), que es exactamente el tipo de decisión que el plan dice eliminar. Fijar una receta: añadir a `check-doc-versions.ps1` una salida legible por máquina (p. ej. `-PrintVersion` o función exportada) y consumirla desde `verify-m5-cycle.ps1:94`, o autorizar explícitamente la derivación local desde `Cargo.toml` y dejar de llamar «única fuente» al gate.

### M1 — Puntero erróneo a `scripts\package-release.ps1:61` en la definición canónica de G4 — Severity: Major
* **Reviewer Lens:** `[codebase_details, fallback]`
* **Affected Scope:** `V:176`
* **Discrepancy Description**: el texto remite a `scripts\package-release.ps1:61` para justificar «se admite con `-RepoRoot` y directorio de salida temporal». **Medido (N0):** `:61` es un comentario dentro de la documentación del gate `Assert-BinaryHygiene` sobre rutas de cargo; los parámetros reales están en `:27` (`-RepoRoot`) y `:29` (`-OutDir`), y sus default en `:43-44`. El lector que siga el puntero no encuentra la opción citada.
* **Rationale & Recommendation**: corregir a `scripts\package-release.ps1:27,29,43-44`. El resto de la afirmación sí verifica: `:44` fija `dist` como salida por defecto y `:315` escribe `SHA256SUMS-$Target.txt`, coherente con `dist\SHA256SUMS-windows-x64.txt`; `:218` exige `agent\target\release\sc-gui.exe`.

### M2 — D11 se presenta como señal nueva cuando duplica un test existente, y se ubica entre tests de parseo válido — Severity: Major
* **Reviewer Lens:** `[codebase_details, fallback]`
* **Affected Scope:** `V:228-229`
* **Discrepancy Description**: `V:229` afirma que el test `assert!(Args::try_parse_from(["sc-sentinel-agent", "--api-key"]).is_err())` «dará señal funcional real (ejecutada)» y lo sitúa «junto a `:438-459`». **Medido (N0):** `service.rs:349-356` ya contiene `rechaza_flag_desconocido_del_binpath`, que afirma `is_err()` para un flag desconocido con `try_parse_from`; `service.rs:438-459` son tests de parseo válido (`el_servicio_arranca_en_modo_colector`, `el_servicio_respeta_la_interfaz_explicita`). El test propuesto añade una guarda para el literal `--api-key`, no una señal de comportamiento nueva.
* **Rationale & Recommendation**: decir explícitamente que D11 convierte una guarda de regresión en aserción ejecutable reutilizando el patrón de `:349-356`, y colocar el test junto a ese bloque; o parametrizar el test existente con `--bandera-inexistente` y `--api-key` para no duplicar harness.

### M3 — N6 no define cómo produce la rama de error y mezcla ejecutar con verificar `Remove-Item` — Severity: Major
* **Reviewer Lens:** `[implementation_readiness, fallback]`
* **Affected Scope:** `V:243-244`
* **Discrepancy Description**: `V:243` declara «no se crea código, es una comprobación electrónica/ejecutable», mientras `V:244` prescribe «comprobación del borrado con `Remove-Item` en ambas ramas (éxito y error)» y «la ruta del token inexistente en ambas ramas». No se especifica ningún comando para provocar la rama de error, ni si `Remove-Item` lo ejecuta N6 (cambio de estado) o lo verifica en el instalador (B1).
* **Rationale & Recommendation**: separar dos condiciones observables con su comando: (a) instalación con token válido → `icacls` en lectura + ruta inexistente; (b) instalación con ACL inválida → salida cruda del fallo cerrado + ruta inexistente. Decir quién invoca `Remove-Item` en cada caso y registrar `(b)` como no ejecutada si no se puede provocar sin elevación.

### N1 — Duplicación literal de la condición `-RepoRoot` en V:176 — Severity: Nit
* **Reviewer Lens:** `[style, fallback]`
* **Affected Scope:** `V:176`
* **Discrepancy Description**: el párrafo incluye dos veces la misma salvedad: «se admite con `-RepoRoot` y directorio de salida temporal (ver `scripts\package-release.ps1:61`)» y, dentro del paréntesis posterior, «se admite solo con `-RepoRoot` y directorio de salida temporal».
* **Rationale & Recommendation**: conservar una sola mención, junto al puntero corregido de M1.

### N2 — La cita `concepts_brief_instaladores.md:126` no respalda la aserción «por contenido» — Severity: Nit
* **Reviewer Lens:** `[codebase_details + style, fallback]`
* **Affected Scope:** `V:241`
* **Discrepancy Description**: `V:241` justifica «la aserción se expresa por contenido, sin exigir posiciones de línea ni un orden interno del código (`concepts_brief_instaladores.md:126`)». **Medido (N0):** la línea 126 del brief describe N5, el `record_window` en `:691` anterior al `continue` de `:714` y que «el test debe afirmar ambas cosas», pero no contiene la condición «por contenido / sin posiciones de línea» (esa idea aparece en `:35` y `:121` con otro sentido).
* **Rationale & Recommendation**: citar la fuente real o eliminar la referencia y dejar la condición como decisión propia del diseño.

### N3 — Anclaje «por contenido con contexto único» convive con «deuda de anclaje por número de línea» — Severity: Nit
* **Reviewer Lens:** `[style + implementation_readiness, fallback]`
* **Affected Scope:** `V:224`
* **Discrepancy Description**: la misma frase describe el mapa como «anclaje por contenido con contexto único» y como «deuda de anclaje por número de línea registrada para el bump», sin decir qué parte usa uno y cuál otro. D2 (`concepts_brief_instaladores.md:177`) define el mapa como archivo→línea.
* **Rationale & Recommendation**: redactar «el mapa ancla por número de línea (deuda declarada); la regex acotada ancla por contenido con contexto único».

### N4 — Intérprete de G4 sin resolver (pendiente menor heredado, persiste) — Severity: Nit
* **Reviewer Lens:** `[implementation_readiness, fallback]`
* **Affected Scope:** `V:176`; `concepts_brief_instaladores.md:224`
* **Discrepancy Description**: `V:176` fija `pwsh -File scripts\verify-agent.ps1 -ZipPath <zip aislado>`; el brief asigna `powershell.exe` 5.1 a G4 y reserva `pwsh` para `check-doc-versions.ps1`. `AGENTS.md §6.1` exige Windows PowerShell para binarios de Windows. No hay justificación del cambio en el rango.
* **Rationale & Recommendation**: declarar el intérprete y la razón, o usar `powershell.exe` 5.1 por coherencia con §6.1 y con el resto de verificaciones de instalador. Pendiente menor ya conocido; se reporta solo por persistencia material en la definición canónica de G4.

### N5 — Nota de integridad declara «no verificado» texto del propio documento — Severity: Nit
* **Reviewer Lens:** `[style, fallback]`
* **Affected Scope:** `V:186`
* **Discrepancy Description**: «El contenido situado después de un corte queda declarado **no verificado** para quien no lo haya recuperado mediante lectura completa» traslada una limitación del proceso de lectura a la autoridad del documento.
* **Rationale & Recommendation**: sustituir por «el auditar que no haya recuperado esas líneas debe declararlas no verificadas en su informe», sin calificar el contenido en sí.

### N6 — Párrafos de ejecución de longitud excesiva y relativo ambiguo — Severity: Nit
* **Reviewer Lens:** `[style, fallback]`
* **Affected Scope:** `V:205`, `V:214-215`
* **Discrepancy Description**: `V:214` y `V:215` superan el párrafo de una página de instrucciones operators; en `V:215`, «no «solo del propietario», que se borra al leerse (`install-agent.ps1:45,333-350`)» deja ambiguo si el relativo califica al propietario o al archivo.
* **Rationale & Recommendation**: dividir en tres párrafos (ediciones por línea / mecanismo de entrega / condición de éxito) y escribir «un archivo que se borra al leerse».

## Resumen

| Severidad | Conteo |
| --- | --- |
| 🔴 Blocker | 2 |
| 🟡 Major | 3 |
| 🟢 Nit | 6 |

**Estado del árbol:** sin cambios producidos por esta revisión; el único artefacto escrito es este informe.

## RESOLUCIÓN — egm-resolve ejecutado y cerrado (2026-11-30)

El gate de cierre de Stage 9 derivó a `egm-resolve` y el propietario acotó la primera pasada a los 11 hallazgos de este informe. Resultado (`goldfish_review_report-stage9-r2.md`, `Status: resolved`): 7 PROPOSE FIX aceptados por «auto accept» y aplicados al target (B1, B2, M1, M2, M3, N2, N5 — 10 reemplazos exactos, 0 fallos; B1 añadió el ítem `8-bis`), 0 CONTEST, 1 ESCALATE (N4) y 3 DECLINE (N1, N3, N6).

N4 se resolvió en pasada separada, acotada por el propietario (`goldfish_review_report-n4.md`, `Estado: resolved`): 1 PROPOSE FIX aceptado por «auto accept» y aplicado en `V:23` y `V:176` — `pwsh -File scripts\verify-agent.ps1` → `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\verify-agent.ps1` — con `pwsh` reservado para `check-doc-versions.ps1` y `package-release.ps1` (AGENTS.md:77 y :94), verificado por lectura N0 (2 coincidencias del comando corregido, 0 del anterior).

El target quedó en 264 líneas, con markdown coherente (UTF-8 sin BOM, 0 U+FFFD ni `\n` literal, 15 encabezados, 56 filas de tabla, Mermaid balanceado). Los hallazgos de este informe están cerrados salvo los cinco ESCALATE acumulados, que requieren decisión y «dale» del propietario: véase `08-pendientes-y-escalates.md`. No se ejecutaron gates, build, pruebas, servicios, push, tag, release ni deploy.