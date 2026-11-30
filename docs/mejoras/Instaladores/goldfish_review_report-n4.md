# Goldfish Annotated Review Report — N4 (intérprete de `verify-agent.ps1` en G4)

**Target:** `docs/designs/verificacion-instaladores-v0.1.12.md` (DetailedRange `V:175`–`V:254`, 264 líneas)
**Source finding:** `goldfish_review_report-stage9-r2.md`, finding N4 (categoría ESCALATE en esa pasada)
**Alcance de esta pasada:** solo N4, por decisión del propietario. Los cinco ESCALATE acumulados (D14 sin re-aprobación, N2 con `icacls` real, Pester/Npcap, `atlas.html`, publicar ZIP/tag/release) quedan registrados fuera de esta pasada.
**Estado:** resolved
**Fecha:** 2026-11-30

## Prioritized Findings & AI Suggestions

### N4 — Intérprete de `verify-agent.ps1` en la verificación de G4 [`egm-style`] - 🟡 Major (finding original: 🟢 Nit, sin cambio de severidad)

* **Affected Scope:** `V:23`, `V:176` (definición canónica de G4); referencias al intérprete en `V:110` (preflight) y `V:238` (ítem 12, ya usa `powershell.exe` 5.1).
* **Discrepancy Description:** La definición canónica de G4 en `V:176` ordena `pwsh -File scripts\verify-agent.ps1 -ZipPath <zip aislado>` y `V:23` repite el mismo comando. En cambio `scripts\verify-agent.ps1:1` declara `#Requires -Version 5.1`, el brief (`concepts_brief_instaladores.md`, G4 en `:134`) asigna `powershell.exe` 5.1 a la comprobación de `verify-agent.ps1`, y AGENTS.md:77 exige ejecutar binarios de Windows desde Windows PowerShell (`powershell.exe -File`), mientras AGENTS.md:94 reserva `pwsh` explícitamente para `check-doc-versions.ps1` y `package-release.ps1`. El preflight (`V:110`) ya registra ambas versiones (`pwsh -Version` y `powershell.exe -Command "$PSVersionTable..."`), así que el dato para decidir está disponible.
* **Rationale:** `pwsh` 7 satisface el requisito mínimo `#Requires -Version 5.1`, pero la convención del repositorio distingue dos intérpretes por función: `pwsh` para los scripts de versión/empaquetado y `powershell.exe` 5.1 para scripts con `#Requires -Version 5.1` que manejan binarios y servicios de Windows. Mantener `pwsh` en G4 introduce una excepción no documentada y contradice el brief, sin beneficio funcional medido. No se trata de una decisión de arquitectura: es una inconsistencia de redacción verificable por lectura N0.
* **AI Suggestion:** Sustituir, en `V:23` y `V:176`, `pwsh -File scripts\verify-agent.ps1 -ZipPath <zip aislado>` por `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\verify-agent.ps1 -ZipPath <zip aislado>`, y declarar en la nota de G4 que `pwsh` queda reservado para `check-doc-versions.ps1` y `package-release.ps1` (AGENTS.md:94), en coherencia con `V:238` y el brief.
* **Justification:** Alinea el diseño con la fuente normativa ya citada en el propio documento (AGENTS.md:77 y :94), con el encabezado del script (`#Requires -Version 5.1`) y con el brief; no cambia el alcance, no ejecuta nada y no afecta a los cinco ESCALATE pendientes.
* **Proposed Edit:** `docs/designs/verificacion-instaladores-v0.1.12.md`, líneas `V:23` y `V:176`: reemplazar el comando `pwsh -File scripts\verify-agent.ps1` por `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\verify-agent.ps1`, añadiendo una frase corta que remita a AGENTS.md:77/:94 como criterio del intérprete.

## Resumen de categorías

* PROPOSE FIX: 1 (N4).
* CONTEST: 0.
* ESCALATE: 0 en esta pasada (los cinco ESCALATE acumulados están fuera de alcance por decisión del propietario).
* DECLINE: 0.
* Pendientes de decisión del propietario: 1 (aprobación del gate de Step 4 de esta pasada).
