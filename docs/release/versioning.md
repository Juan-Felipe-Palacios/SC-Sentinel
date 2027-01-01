# Versionado (SemVer)

Regla del spec §15.2: **SemVer estricto** — breaking = major · features = minor · fixes = patch. Versión compartida por agente y web en v1 (monorepo, ADR-0001).

## Dónde vive la versión

| Superficie | Fuente |
|---|---|
| Releases de GitHub | tag git `vX.Y.Z` (formato exacto: `v0.1.0`) |
| Agente | `agent/Cargo.toml` en `workspace.package.version` (los crates heredan) |
| Web | `web/package.json` `"version"` |
| Payload del agente | campo `device.agent_version` (contrato `ingest-api.v1.md`) — debe coincidir con el binario |
| Manifest DB | columna `ingest_batches.schema_version` (contrato versionado por separado: `v: 1`) |

**Regla importante:** el versionado del **contrato** (`v: 1`, schemas `*.v1.*`) es independiente del SemVer de la app. Un cambio de contrato implica: bump de versión de schema (nueva `v2` coexistente o PR conjunto agente+web), actualización de fixtures, changelog, y plan de compatibilidad de batches en spool.

## Reglas de bump por componente

| Cambio | Bump | Ejemplo |
|---|---|---|
| Contrato nuevo campo obligatorio | minor + verificación de tolerancia en agente viejo (defaults) | v0.2.0 |
| Cambio blockante el spool/DB schema | migración en repo + minor (o major si rompe compatibilidad) | v1.0.0 |
| Nueva regla en sc-detect | minor | "Nueva regla dns-tunnel-v2" |
| Fix de backoff / drop métrica | patch | v0.1.1 |
| Cambio de path de tablas/JSON | major (break de lecturas) | v1.0.0 |

## Régimen pre-1.0 (v0.x)

- Todo release v0.x puede incluir breaking changes (estándar SemVer §4).
- Solo se marca release estable (v1.0.0) cuando los hitos M0–M5 están cerrados y el smoke real corrió una semana sin incidencia (`testing/release-checklist.md` full pass).

## Proceso de tag (orden obligatorio)

```bash
# 1. bump de versiones en Cargo.toml + package.json (PR) 
# 2. CHANGELOG actualizado
# 3. fila nueva en docs/release/published-versions.md (ledger, mismo PR)
# 4. merge a main
git tag -a v0.1.0 -m "SC-Sentinel v0.1.0"
git push origin main --tags
# 5. workflow de release construye artefactos + SHA256SUMS y crea el GitHub Release
```

El paso 4 lo ejecuta `.github/workflows/release.yml`: se dispara con el push del tag `v*`
(o a mano con `workflow_dispatch` + input `tag`), compila en Windows y Ubuntu, llama a
`scripts/package-release.ps1` y publica `sc-sentinel-agent-vX.Y.Z-windows-x64.zip`,
`sc-sentinel-agent-vX.Y.Z-linux-x64.tar.gz` y `SHA256SUMS.txt` en la release.

**Los assets publicados no se reemplazan** (`AGENTS.md` §7.5). Si la release del tag ya
existe, el workflow falla con «La release vX.Y.Z ya existe; no se reemplazan assets» y
no usa `--clobber`: un binario publicado y su hash no cambian de significado.

## Release rota: versión nueva, no tag movido

Un tag publicado no se mueve. Si el tag no llegó a publicar artefactos (build en rojo,
licencias, etc.) o si un asset publicado está mal, el arreglo se publica con la versión
siguiente y la anterior queda como registro histórico: el tag intacto, una entrada en
`docs/release/changelog.md` explicando qué la sustituye y una nota pública en
`web/lib/releases.ts`. Así el orden de versiones no tiene huecos ni reescrituras.

Precedente: `v0.1.13` se creó sobre un commit que no compilaba con la feature `live` y
no publicó assets; se dejó el tag y se publicó `v0.1.15` con la corrección y la nota.

## Excepción registrada: `v0.1.16` (2026-12-12)

Hechos verificados el 2026-12-13:

- El tag `v0.1.16` se creó **ligero** sobre `24f97ba` (`chore(release): prepara la version
  0.1.16`) y su workflow de release publicó assets el 2026-12-11T21:32Z.
- Tras el fix `725dbd9` (`fix(agent): evita el deadlock de apagado del spooler`) se movió el
  mismo tag a ese commit y se publicó otra vez el 2026-12-12T14:29Z, con el mismo número de
  versión y assets distintos.
- La guardia anti-sobrescritura de `release.yml` ya existía desde `7032aa4` (2026-11-29), de
  modo que la segunda publicación solo fue posible borrando antes la release desde la
  interfaz de GitHub (N4, fuera del alcance del workflow).
- El propio `changelog.md` lo declara en la entrada de 0.1.16.

Consecuencia: el repositorio no puede demostrar por el SHA del tag qué commit produjo los
assets de la primera publicación; los assets vigentes sí coinciden con el manifiesto
`SHA256SUMS.txt` de la release actual. Esta entrada deja el registro en lugar de reescribir
la historia del tag.

## Excepción registrada: `v0.1.18` (2026-12-28)

La release 0.1.18 agrupa once mejoras (fases 0–11 del plan de release) en un solo número
patch, con el mismo tratamiento que `v0.1.16`: el plan aprobado por el propietario fija
`0.1.18` para evitar releases intermedias y las migraciones son aditivas. Si el propietario
prefiere `0.2.0`, se cambia antes del tag; un tag publicado no se mueve.

Controles que rigen desde `v0.1.16`:

1. **Tag anotado obligatorio:** el CI falla si `repos/{repo}/git/ref/tags/vX.Y.Z` apunta a
   un objeto `commit` en vez de `tag`.
2. **Ledger obligatorio:** `docs/release/published-versions.md` registra cada versión antes
   de crear el tag; el CI falla si la versión no figura en el archivo del propio tag.
3. **Notas reales:** la release publica la sección del changelog del tag más el aviso de
   terceros (`--notes-file`), no las notas autogeneradas de GitHub.
4. **Borrar una release** sigue siendo una operación N4 reservada al propietario; si ocurre,
   se documenta aquí y en `changelog.md` con fecha y motivo.

## Excepción registrada: corrección del ledger de `v0.1.19` (2026-12-31)

La fila de `v0.1.19` se agregó antes del tag con estado «anotado (previsto) / pendiente»
y la nota «tag no creado ni assets publicados». La verificación del 2026-12-31 con
`gh release view v0.1.19` y `git ls-remote --tags origin` mostró que el tag anotado
`d99e558` apunta al commit `df4a37a` y que la release está publicada desde
`2026-12-31T11:35:48Z` con 6 assets (`auto-update.json`, `linux-x64-sensor.tar.gz`,
`linux-x64.tar.gz`, `windows-x64-setup.exe`, `windows-x64.zip`, `SHA256SUMS.txt`).

Por instrucción del propietario se corrigió únicamente el contenido de esa fila para
reflejar la publicación real. No se movió el tag ni se reemplazaron assets. Esta nota
deja constancia de la excepción a la regla 2 del ledger (la fila no se edita después).
Los 3 commits posteriores en `main` (`93bdc9d`, `d4e8b86`, `fb74685`) solo tocan
web/docs/dependencias y no al agente; no justifican una versión nueva.
