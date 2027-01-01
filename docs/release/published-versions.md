# Ledger de versiones publicadas

**Propósito:** registrar, en el mismo repositorio y antes de crear el tag, qué versión se
publica, con qué tag, de qué tipo y con qué assets. Es la fuente de verdad que impide repetir
el incidente de `v0.1.16` (tag movido y release reemplazada).

**Reglas:**

1. Una fila por versión. Se agrega en el mismo PR del bump de versión, **antes** de crear el tag.
2. La fila no se edita después; si una versión se sustituye, se documenta en `changelog.md` y
   en `versioning.md`, y la fila queda como registro.
3. El CI de release falla si el tag no es anotado o si la versión no aparece en este ledger
   (`.github/workflows/release.yml`, paso «Verificar tag anotado y version en el ledger»).
4. Los assets publicados no se reemplazan (AGENTS.md §7.5).

## Versiones con release publicada

| Tag | Tipo de tag | Publicada (UTC) | Assets | Notas |
|---|---|---|---|---|
| `v0.1.19` | anotado | 2026-12-31T11:35:48Z | 6 | Preparada el 2026-12-31 con `sc-gui` optimizado y auto-update completo; tag sobre `df4a37a`. Fila corregida el 2026-12-31: la release estaba publicada con 6 assets (`auto-update.json`, `linux-x64-sensor.tar.gz`, `linux-x64.tar.gz`, `windows-x64-setup.exe`, `windows-x64.zip`, `SHA256SUMS.txt`) aunque el registro inicial decía «pendiente». No se movió el tag ni se reemplazaron assets; excepción documentada en `versioning.md`. |
| `v0.1.18` | anotado | 2026-12-29T11:16:34Z | 6 | Release única con fases 0–11; migraciones aditivas 0025–0030. Tag sobre `3355c68`; publicada por `workflow_dispatch` tras corregir la verificación del ledger en `9d1c2a4`. Setup Windows SHA-256 `0364a540d40c4bcc4256f260ad67f2216c5c770249b5fb01d97ac1e424938e12`. |
| `v0.1.17` | anotado | 2026-12-13T16:04:38Z | 5 | Setup Windows SHA-256 `1f6ca8b6bf5e334594aaabe186b48d467db9d523f7b32028bafdd3e811352685`. Corrige el falso código 19 al actualizar Windows. Fila registrada después de crear el tag. |
| `v0.1.16` | **ligero** | 2026-12-12T14:29:00Z | 5 | Republicada: el tag se movió de `24f97ba` a `725dbd9` y se reemplazaron los assets de la release ya publicada. Excepción registrada en `versioning.md`. |
| `v0.1.15` | anotado | 2026-12-08T21:43:47Z | 5 | Sustituye a `v0.1.13`, que no publicó assets. |
| `v0.1.14` | **ligero** | 2026-12-07T17:45:27Z | 6 | Publicada con tag ligero; el CI aún no exigía tag anotado. |
| `v0.1.12` | anotado | 2026-11-29T13:56:53Z | 5 | |
| `v0.1.11` | anotado | 2026-11-29T03:28:38Z | 5 | |
| `v0.1.10` | anotado | 2026-11-24T14:54:35Z | 4 | ZIP con fuga de `.cargo\registry` detectada después; pendiente de regeneración (N4). |
| `v0.1.9` | **ligero** | 2026-11-20T20:54:16Z | 2 | |
| `v0.1.8` | anotado | 2026-11-20T02:22:56Z | 3 | |
| `v0.1.7` | anotado | 2026-11-15T14:08:37Z | 3 | |
| `v0.1.6` | anotado | 2026-11-14T21:16:14Z | 3 | |
| `v0.1.4` | anotado | 2026-11-12T15:20:09Z | 3 | |
| `v0.1.3` | anotado | 2026-11-12T14:40:25Z | 3 | |

## Tags sin release publicada

| Tag | Tipo de tag | Motivo |
|---|---|---|
| `v0.1.13` | anotado | Tag creado sobre un commit que no compilaba con la feature `live`; sin assets. Se conserva como registro. |
| `v0.1.2` | anotado | Anterior a la primera release con assets. |
| `v0.1.1` | anotado | Anterior a la primera release con assets. |
| `v0.1.0` | anotado | Primera release funcional del proyecto; el registro de assets empieza en `v0.1.3`. |

## Cómo se verifica

```bash
# Releases publicadas
gh api "/repos/Juan-Felipe-Palacios/SC-Sentinel/releases?per_page=30" \
  --jq '.[] | "\(.tag_name)\t\(.published_at)\t\(.assets|length)"'
# Tipo de tag (tag = anotado, commit = ligero)
git for-each-ref refs/tags --format='%(refname:short) %(objecttype)'
```
