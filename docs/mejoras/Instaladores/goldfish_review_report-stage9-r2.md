# Goldfish Annotated Review Report — Stage 9 r2

**Target:** `docs/designs/verificacion-instaladores-v0.1.12.md` (`V:175`–`V:254`, convención `V:N` = línea N al 2026-11-29)
**Source findings:** `07-stage9-preparacion-ejecucion.md` (consolidado de `implementation_readiness_report-r2.md`)
**Status:** resolved

## Prioritized Findings & AI Suggestions

### B1 — D14 exige una edición de `install-agent.ps1` que la lista canónica no consigna [`egm-implementation-readiness`] - Severity: Blocker

* **Affected Scope:** `V:188`, `V:210-211`, `V:214-215`, `V:243-244`
* **Discrepancy Description:** D14 describe en `V:215` que `install-agent.ps1` verifica la ACL, lee el token y lo borra en ambas ramas, pero la lista única de archivos (`V:188`) solo consigna para `install-agent.ps1` la edición de la línea 913 (ítem 7). N6 (`V:243-244`) queda sin condición ejecutable sobre ese comportamiento.
* **Rationale:** Verificado por lectura N0: `install-agent.ps1:45-46` declara `-IngestTokenFile`; `:338-343` lee y borra con `Remove-Item -ErrorAction SilentlyContinue`; `:345` cae a `SCS_INSTALL_TOKEN`; no hay verificación de ACL ni borrado cerrado en ambas ramas. El diseño afirma un comportamiento que hoy no existe y no lo asigna a ningún ítem ejecutable.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** La crítica es verificable con el propio archivo citado; el lector no puede materializar D14 ni N6 sin un ítem explícito. No cambia la decisión del propietario de usar `-IngestTokenFile`.
* ***Proposed Edit:***
  * Location: `V:188`, `V:214-215`, `V:243-244`
  * Change: Añadir un ítem explícito en la lista canónica para `scripts\install-agent.ps1:338-345` con: verificar ACL antes de leer (`*S-1-5-18`, `*S-1-5-32-544`, sin herencia), fallo cerrado si no coincide, y borrado del archivo sin `-ErrorAction SilentlyContinue` en éxito y error; declarar que ese ítem es la condición ejecutable de N6.

### B2 — «Única fuente de derivación de versión» no es consumible [`egm-implementation-readiness`] - Severity: Blocker

* **Affected Scope:** `V:202`, `V:224`
* **Discrepancy Description:** El diseño ordena a `verify-m5-cycle.ps1:94` invocar `check-doc-versions.ps1` como «única fuente» de la versión derivada, pero el script solo imprime por `Write-Host` y termina; no expone valor ni función reutilizable.
* **Rationale:** Verificado: `check-doc-versions.ps1:30-37` deriva la versión de `Cargo.toml`, `:39` solo `Write-Host`, `:112`/`:116` cierran con `exit 1`/`exit 0`. No hay salida máquina-legible que un script pueda consumir.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** La instrucción es inejecutable tal como está; basta corregir la redacción sin tocar código: derivar localmente desde `Cargo.toml:6` con el mismo patrón y dejar al gate como comprobación de coherencia, no como proveedor de valor.
* ***Proposed Edit:***
  * Location: `V:202`, `V:224`
  * Change: Sustituir «invoca `check-doc-versions.ps1` como única fuente de derivación» por «deriva la versión desde `agent\Cargo.toml:6` con el patrón de `check-doc-versions.ps1:30-37`; `check-doc-versions.ps1` se ejecuta como gate de coherencia e imprime la versión por `Write-Host`, pero no expone valor consumible».

### M1 — Puntero erróneo en la definición canónica de G4 [`egm-codebase-details`] - Severity: Major

* **Affected Scope:** `V:176`
* **Discrepancy Description:** La definición de G4 cita `scripts\package-release.ps1:61` para `-RepoRoot`/directorio temporal; `:61` es un comentario dentro de `Assert-BinaryHygiene`.
* **Rationale:** Verificado: los parámetros reales están en `:27` (`-RepoRoot`), `:29` (`-OutDir`) y los defaults en `:43-44`.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Corrección documental precisa, sin decisión de diseño.
* ***Proposed Edit:***
  * Location: `V:176`
  * Change: Sustituir la cita `scripts\package-release.ps1:61` por `scripts\package-release.ps1:27,29,43-44`.

### M2 — D11 se presenta como test nuevo cuando existe un patrón equivalente [`egm-codebase-details`] - Severity: Major

* **Affected Scope:** `V:226-228` (ítem 10)
* **Discrepancy Description:** El ítem 10 ordena colocar el test de rechazo de `--api-key` junto a `service.rs:438-459`, pero ya existe `rechaza_flag_desconocido_del_binpath` en `service.rs:349-356` que cubre el rechazo de flags desconocidos.
* **Rationale:** Verificado por lectura N0 en el código citado; `:438-459` son tests de parseo válido.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Evita duplicar cobertura y aclara al implementador dónde va el test; no elimina la comprobación.
* ***Proposed Edit:***
  * Location: `V:226-228`
  * Change: Añadir: «Reutiliza el patrón de `service.rs:349-356` (`rechaza_flag_desconocido_del_binpath`) y coloca el caso `--api-key` junto a ese test, no junto a `:438-459` (tests de parseo válido).»

### M3 — N6 no define la rama de error ni quién borra el archivo [`egm-implementation-readiness`] - Severity: Major

* **Affected Scope:** `V:243-244`
* **Discrepancy Description:** N6 mezcla «ejecutar» la verificación de la ACL con «verificar» el borrado mediante `Remove-Item`, sin definir cómo se produce la rama de error ni qué actor ejecuta el borrado.
* **Rationale:** Sin esa separación, la condición de éxito no es observable y el implementador debe decidir por su cuenta.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Es una corrección de especificación, no de alcance.
* ***Proposed Edit:***
  * Location: `V:243-244`
  * Change: Separar dos casos: (a) token válido → `icacls` muestra `*S-1-5-18:(F)` y `*S-1-5-32-544:(F)` con `/inheritance:r`, y la ruta del archivo no existe tras la lectura; (b) ACL inválida → salida cruda del fallo cerrado y la ruta tampoco existe. Declarar que el borrado lo ejecuta `install-agent.ps1` como parte de D14 y N6 solo lo comprueba.

### N1 — duplicación literal de `-RepoRoot` en `V:176` [`egm-style`] - Severity: Nit

* **Affected Scope:** `V:176`
* **Discrepancy Description:** `-RepoRoot`/directorio temporal aparece dos veces en la misma definición.
* ***AI Suggestion:*** DECLINE
* ***Justification:*** Nit de estilo; M1 ya corrige la cita y no afecta a la ejecución.

### N2 — cita de `concepts_brief_instaladores.md:126` no respalda la aserción «por contenido» [`egm-style`] - Severity: Nit

* **Affected Scope:** `V:241`
* **Discrepancy Description:** La aserción «por contenido» se apoya en una cita del brief que no la respalda.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Ajuste local y barato; evita una referencia engañosa.
* ***Proposed Edit:***
  * Location: `V:241`
  * Change: Retirar la cita al brief y justificar la aserción por contenido con el texto observable de `/status` (presencia del evento y del identificador de ventana), no por número de línea.

### N3 — «por contenido» convive con «deuda por número de línea» [`egm-style`] - Severity: Nit

* **Affected Scope:** `V:224`
* **Discrepancy Description:** Ambas estrategias de anclaje aparecen sin jerarquía declarada.
* ***AI Suggestion:*** DECLINE
* ***Justification:*** Nit de claridad; el anclaje por contenido ya está declarado como preferente en el glosario.

### N4 — intérprete de `verify-agent.ps1` para G4 sin resolver [`egm-codebase-details`] - Severity: Nit

* **Affected Scope:** `V:176`
* **Discrepancy Description:** El target usa `pwsh`; el brief asigna `powershell.exe` 5.1 (AGENTS §6.1). El punto quedó pendiente de decisión del propietario en pasadas anteriores.
* ***AI Suggestion:*** ESCALATE
* ***Justification:*** Elegir intérprete canónico es una decisión de diseño/alcance del propietario, no una corrección textual automática. La evidencia está fuera del alcance que el revisor podía decidir.
* ***Proposed Edit:*** Sin edición automática. Registrar la decisión del propietario en el documento con fecha.

### N5 — nota de integridad declara «no verificado» texto del propio documento [`egm-style`] - Severity: Nit

* **Affected Scope:** `V:186`
* **Discrepancy Description:** La nota de integridad lista líneas como «truncadas/no verificadas» cuando el contenido está íntegro en el archivo y fue leído por el orquestador.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Bajo AGENTS §4, «no verificado» debe reservarse a lo que no se comprobó; aquí fue una limitación del lector, no del documento.
* ***Proposed Edit:***
  * Location: `V:186`
  * Change: Reescribir como «lecturas parciales por límite de la herramienta en `:23`, `:91`, `:112`, `:114`, `:116`; el contenido íntegro fue verificado por relectura con `offset` y los punteros vigentes son `:114`, `:176`, `:240`, `:259`».

### N6 — párrafos excesivos y relativo ambiguo [`egm-style`] - Severity: Nit

* **Affected Scope:** `V:205`, `V:214-215`
* **Discrepancy Description:** Párrafos largos y pronombres relativos sin referente claro.
* ***AI Suggestion:*** DECLINE
* ***Justification:*** Nit de legibilidad; no altera la ejecución ni la trazabilidad.

## Resumen de categorías

* PROPOSE FIX: 6 (B1, B2, M1, M2, M3, N2, N5 → 7)
* CONTEST: 0
* ESCALATE: 1 (N4)
* DECLINE: 3 (N1, N3, N6)
* Pendientes de decisión del propietario: 1 (N4 — intérprete de `verify-agent.ps1` para G4: `pwsh` en el diseño frente a `powershell.exe` 5.1 en el brief; requiere decisión del propietario). Los 7 PROPOSE FIX (B1, B2, M1, M2, M3, N2, N5) fueron aceptados por «auto accept» del propietario y aplicados al target `docs/designs/verificacion-instaladores-v0.1.12.md` (10 reemplazos exactos, 0 fallos; ítem 8-bis añadido para B1). Status: resolved.
