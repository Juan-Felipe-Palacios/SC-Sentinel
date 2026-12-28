# Runbook — Desarrollo local (M0+)

**Requisitos:** Rust toolchain stable (rustup) · Node 20+ · pnpm 10+ · Git · Windows (dev principal) o Linux.

## 1. Estructura

```text
D:\ProyectosWeb\SC-Sentinel\   # monorepo (ADR-0001)
├── agent/     # workspace Cargo (crates sc-*)
├── web/       # Next.js 15 (pnpm)
└── docs/      # specs, adr, contracts, diagrams, runbooks, testing, ux, legal, release
```

## 2. Clonar y compilar

```bash
git clone <url-repo> SC-Sentinel && cd SC-Sentinel

# Agente (Rust)
cd agent
cargo build
cargo test

# Web (Next.js)
cd ../web
pnpm install
pnpm dev            # http://localhost:3000
```

## 3. Flujo de prueba end-to-end sin nube (mock)

Durante M1, `sc-agent` publica a un mock server HTTP local en lugar de Vercel:

```toml
# agent/config.dev.toml
[agent]
endpoint = "http://localhost:8787/api/ingest"
window_seconds = 30
compression = "gzip"
```

```bash
cargo run -p sc-agent -- --config config.dev.toml
```

El mock server valida el esquema y escribe payloads a disco para inspección (ver `testing/fixtures.md`).

## 4. Validación de contratos

Los contratos en `docs/contracts/` se validan en CI (`contracts.yml`) y a mano:

```bash
node scripts/validate-contracts.js   # script del M0; valida schemas + ejemplos
```

Regla: un PR que cambia un contrato debe modificar el agente, la web, el schema y los ejemplos en el mismo PR (ADR-0001).

## 5. Práctica diaria (gates)

- Agente: `cargo fmt --check && cargo clippy -- -D warnings && cargo test`.
- Web: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
- Datos de desarrollo contra Neon usan **preview branch**, nunca main (ADR-0003).
- La GUI (`sc-gui`) no es prerequisito: cada crate compila y se prueba por separado.

## 6. Tareas rápidas

| Tarea | Comando |
|---|---|
| Test de un crate | `cargo test -p sc-aggregate` |
| Correr daemon | `cargo run -p sc-agent -- --config <path>` |
| Revisar snapshots insta | `cargo insta review` |
| Playwright (requiere web corriendo) | `pnpm playwright test` |

## 7. Errores típicos

| Síntoma | Causa | Solución |
|---|---|---|
| `pcap` no compila en Windows | Falta Npcap SDK | Instalar Npcap + SDK (ver `troubleshoot-pcap.md`) |
| 401 en mock/server | Token no configurado | Export export `SC_INGEST_TOKEN` antes de correr |
| Snapshot diverge | Cambio de contrato sin fixtures | Regenerar golden files y revisar diff manualmente |

### 7.1 Un test falla pero el código en disco es correcto: `mtime` mentiroso

**Síntoma:** un test falla con un valor esperado que *sí* está en el fichero
(fichero correcto en disco y en `HEAD`, `git diff` limpio), y el mensaje de
error apunta a una línea antigua.

**Causa:** Cargo decide si recompila comparando el **mtime** del fuente con el
del artefacto compilado. Una **restauración textual** del fichero (un `git
checkout` de otra rama, un revert, un split de commit con copia de ficheros)
puede dejar el `mtime` **más antiguo** que el del binario de test ya
compilado. Cargo lo da por fresco y **no recompila**: se ejecuta el binario
viejo con los asserts viejos, y el fallo parece un error de código cuando no
lo es.

```text
# Falso positivo: el binario de test se compiló a las 10:54:09
# y el fuente (restaurado a las 10:18:54) parece más viejo.
left: "../spool/sc-spool.sqlite"
right: "./spool/sc-spool.sqlite"
```

**Regla:** ante un fallo de test inesperado **con el código correcto en disco
y en `HEAD`**, no depures el código todavía: fuerza la recompilación primero.

```bash
# Solo los crates tocados (rápido):
cargo clean -p sc-config -p sc-geo -p sc-agent
cargo test --workspace

# O, si hay dudas sobre el estado del árbol de trabajo:
cargo clean          # borra todo target/ (varios GiB)
```

**Cómo se evita:** al restaurar o copiar ficheros por encima de otros
(`Copy-Item`, `shutil.copy2`, `git checkout <otra-rama> -- <path>`), comprobar
que el `mtime` queda por delante del artefacto compilado, o forzar el
`cargo clean -p` del crate afectado antes de volver a pasar los gates.

### 7.2 Aparece un `spool/` en la raíz del repo

**Síntoma:** tras arrancar el agente sin `--config` aparece
`D:\ProyectosWeb\SC-Sentinel\spool\sc-spool.sqlite` (y su `-wal`/`-shm`).

**Causa:** sin `--config`, el agente usa `DEFAULT_SPOOL_PATH = "./spool/sc-spool.sqlite"`
y `DEFAULT_HMAC_KEY_FILE = "./config/.host-key"`, que son **relativos al
directorio de trabajo**, no al directorio del `config.toml`. Si lanzas el agente
desde la raíz del repo, el spool se crea ahí.

**Regla:** para desarrollo, **pasa siempre `--config`** (por ejemplo
`--config agent/config/sc-agent.toml`); las rutas de ese fichero se resuelven
contra el directorio del propio `config.toml` (`./.host-key` →
`agent/config/.host-key`, `../spool/sc-spool.sqlite` → `agent/spool/`). Y cuando
arranques el agente desde la raíz del repo, no reutilices la ruta por defecto.

**Si ya existe un spool así:** sus batches pertenecen a la sesión que lo creó.
Comprueba el dispositivo y la versión antes de tirarlo:

```bash
sqlite3 spool/sc-spool.sqlite \
  "SELECT COUNT(*) FROM batches;
   SELECT json_extract(payload,'\$.device.id') FROM batches LIMIT 1;"
```

Si son datos de evaluación y no de producción, **archívalos fuera del repo**
(comprimidos, con su `README` y el SHA256) y borra el original; no los arrastres
en el árbol de trabajo, porque el repo solo los ignora mientras el nombre siga
siendo `*.sqlite`.

> Nota: en Windows, `sqlite3` puede no estar instalado. Con Python:
> `python -c "import sqlite3;print(sqlite3.connect('spool/sc-spool.sqlite').execute('SELECT COUNT(*) FROM batches').fetchone())"`.

### 7.3 Un script PowerShell falla en runtime aunque el parser diga 0 errores

**Síntoma:** un `.ps1` que valida sintaxis no da ningún error, pero al ejecutarlo
aparece en medio de la salida:

```
else: C:\...\script.ps1:251
Line |
 251 |   } else {
     |   ~~~~
     | El término "else" no se reconoce como nombre de un cmdlet.
```

**Causa:** hay **dos `else` para el mismo `if`**. El segundo `else` se queda
colgado y, al no pertenecer a ningún `if`, PowerShell lo interpreta como un
**comando** (un *bareword*) en vez de como palabra clave.

**Por qué el parser no lo detecta:** `[System.Management.Automation.Language.Parser]::ParseFile`
**sí lo acepta**, porque `else` es un nombre de cmdlet perfectamente válido en
la posición de comando. Es decir: **una estructura `if/else` rota es un error
de RUNTIME, no de sintaxis**, y la validación sintáctica da un falso "todo bien".

**Cómo evitarlo:**

1. Ejecuta el script entero, no solo la validación sintáctica: es el único
   que detecta el `else` huérfano.
2. Si aparece este error, mira el `if` al que debería pertenecer el `else` y
   comprueba que no haya otro `else` antes en el mismo bloque. Un patrón que
   lo evita es **inicializar la variable antes del `if`** y no usar un `else`
   para el caso "no aplica":

   ```powershell
   # en vez de:
   if ($svc) { ... } else { $flag = $false }

   # mejor:
   $flag = $false          # valor por defecto antes del if
   if ($svc) { $flag = $true }
   ```

3. Alternativa de comprobación estática: contar los `if`/`else` por bloque, o
   apoyarse en un formateador/linter de PSScriptAnalyzer (`PSScriptAnalyzer`
   reporta `PossibleIncorrectComparisonWithNull` y similares, pero **no** este
   caso: sigue haciendo falta ejecutar).

### 7.4 Un comando elevado largo falla con «never reported back»

**Regla:** los comandos elevados largos (UAC, SCM, registro) van en un `.ps1`
en disco y se lanzan con `Start-Process -Verb RunAs -Wait`; la salida se
redirige a un log y el código de salida a un fichero. En línea, las comillas y
redirecciones anidadas hacen que el wrapper no devuelva nunca el resultado.

## 8. Desplegar el agente con rollback

Cada vez que reemplazas el `.exe` del servicio usa
`scripts\deploy-agent-service.ps1` en lugar de copiar a mano: hace respaldo,
para el servicio con drenaje verificado, comprueba el SHA de lo copiado y no
dice «OK» hasta que el log muestra un `sync_confirmed` **posterior** al arranque.

### 8.1 Comandos

Desde una consola **elevada** (Administrador), con el `.ps1` en disco —los
comandos elevados largos escritos en línea fallan con «never reported back»
(§7.4):

```powershell
# 1. Compilar y desplegar
cd agent; cargo build --release -p sc-agent --features sc-capture/live; cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1

# 2. Volver al binario anterior (el .bak del ultimo Deploy)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1 -Mode Rollback

# 3. Volver adelante tras un rollback
#    (el .new que guardo el Deploy, o el .new-<marca> que guarda el Rollback)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1 `
    -Mode Deploy -Source "C:\ProgramData\SC-Sentinel\backup\sc-sentinel-agent.exe.new"

# 4. Ver el plan sin tocar el servicio (no necesita elevacion)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1 -DryRun
```

Parámetros: `-Source` (binario nuevo), `-Target` (instalado), `-Service`,
`-BackupDir` (`C:\ProgramData\SC-Sentinel\backup`, protegida),
`-LegacyBackupDir` (`%TEMP%\sc-rollback-agent`, solo para migrar),
`-LogPath` (`agent.log`), los topes `-StopTimeoutSec` / `-StartTimeoutSec` /
`-SyncTimeoutSec` y `-StrictBackupAcl`.

### 8.2 Qué esperar

| Paso | Salida esperada |
| --- | --- |
| respaldo | `respaldo : …\sc-sentinel-agent.exe.bak (sha=…)` y su `.sha256` al lado |
| parada | `sc stop` → `Stopped` antes de `-StopTimeoutSec` |
| drenaje | línea del log `event="spool_flushed" pending=0` |
| copia | SHA del archivo copiado igual al destino; si no, no se arranca |
| arranque | `Running` antes de `-StartTimeoutSec` |
| sync | `sync_confirmed` con marca de tiempo posterior al arranque |
| cierre | `OK: Deploy completado` (o `Rollback`) |

`Deploy` con el mismo SHA que el instalado **no hace nada**: avisa «nada que
desplegar» y sale con código 0 sin parar el servicio.

El respaldo se firma: cada `Deploy` deja `sc-sentinel-agent.exe.bak.sha256`
junto al `.bak`, y `Rollback` compara ambos **antes de copiar**. Un `.bak` creado
a mano (sin su `.sha256`) no se restaura: aborta con código 21. Un `.bak` que no
coincide con su `.sha256` aborta con 22.

`Rollback` guarda el binario que va a reemplazar como
`sc-sentinel-agent.exe.new-<marca>` (nunca pisa el `.new` del último `Deploy`),
así que la vuelta adelante es `-Mode Deploy -Source` apuntando a esa copia: el
propio script imprime el comando exacto si no consigue arrancar.

`-DryRun` imprime el inventario (SHA y tamaño del instalado, del origen y del
respaldo, más si el log es legible), el plan paso a paso y **qué aborto se
dispararía**, sin tocar el servicio. Sale con 0 si la ejecución real puede
proceder y con 20 si abortaría antes de tocar nada.

### 8.3 Disparar un sync manual (SYNC-30)

El agente expone el endpoint loopback `POST /sync-now` junto a `/status`
(`127.0.0.1:8387`, o el puerto de `SC_STATUS_ADDR`). Sirve para verificación
post-despliegue y diagnóstico; no es el flujo normal.

```bash
curl -X POST http://127.0.0.1:8387/sync-now
# {"status":"accepted"}
```

El endpoint solo avisa al loop de sync; no toca el spool. La respuesta `202`
no confirma el envío: el resultado real sigue siendo `sync_confirmed` en el
log. Solo lo acepta `POST`; `GET` devuelve `405`. No sale de loopback. Si el
servicio define `SC_STATUS_TOKEN`, hay que enviar `x-status-token`; sin esa
variable el endpoint queda sin auth, como el resto de `/status`.

`-Source` no puede ser el propio `.bak` ni el `.new` de la carpeta de respaldo
(aborta con 25): el `Deploy` los rota y usarlos como origen confunde respaldo
con binario nuevo. Compila el `.exe` o apunta a una copia fuera de esa carpeta.

**Carpeta de respaldo protegida.** El respaldo vive en
`C:\ProgramData\SC-Sentinel\backup`, fuera de `%TEMP%` (que un proceso no
elevado del usuario puede escribir). Si no existe, el script la crea con
`icacls /inheritance:r` y control total solo para SYSTEM (`S-1-5-18`) y
Administradores (`S-1-5-32-544`), y **después relee la ACL** para comprobar que
quedó exactamente así: si no, `ABORTA (27)`. Si ya existe, revisa **dueño y
ACL** antes de usarla: dueño distinto de SYSTEM/Administradores, herencia viva o
alguna ACE de `Users`/`Authenticated Users`/`Everyone`/`INTERACTIVE` con
escritura (`WriteData`, `CreateFiles`, `AppendData`, `Delete`,
`DeleteSubdirectoriesAndFiles`, `TakeOwnership`, `ChangePermissions`, o los
compuestos `Modify`/`FullControl`) ⇒ `ABORTA (26)`. Las ACE de tipo `Deny` se
ignoran. Un `-BackupDir` explícito inseguro solo **avisa**, salvo que añadas
`-StrictBackupAcl`, que lo convierte en aborto.

**Migración del respaldo heredado.** La primera vez que se usa la carpeta nueva
se migra el `.bak` de `%TEMP%\sc-rollback-agent` (`-LegacyBackupDir`), pero solo
si su SHA coincide con el binario instalado: se copia, se recalcula el `.sha256`
en el destino y se comprueba el SHA después de copiar (`ABORTA (28)` si no
cuadra). Del origen no se mueve ni se borra nada. Si el `.bak` heredado no
coincide con lo instalado, **no se migra**: aviso claro, y el siguiente `Deploy`
crea ya un `.bak` nuevo en la carpeta protegida.

Si el servicio no arranca después de copiar, el script **no reintenta solo**:
imprime `binario nuevo instalado, servicio detenido`, el SHA que quedó y el
comando exacto de rollback. Ejecútalo tú tras mirar el log.

### 8.3 Verificar después

```bash
curl -s http://127.0.0.1:8387/status | head -c 400   # uptime_seconds, interface, windows
# SHA del instalado == SHA del origen que compilaste
powershell -NoProfile -Command "(Get-FileHash 'C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe' -Algorithm SHA256).Hash"
```

Y en la GUI (`scripts\abrir-gui.bat`): Estado con Uptime e Interfaz, último sync
reciente y spool en 0 B; Stats con las ventanas llegando.

Rollback comprobado de ida y vuelta: el `.bak` restaura un agente que no manda
`uptime_seconds`/`interface`/`windows` y la GUI los muestra como `—`.

### 8.4 Bug corregido: drenaje aceptado por una línea vieja (2026-11-13)

`Wait-SpoolFlushed` (antes `Wait-SpoolDrained`) cogía la **primera** línea
`spool_flushed pending=0` de la ventana del log, que puede ser de una parada
anterior: el drenaje se daba por bueno sin comprobarlo y el resumen citaba una
marca vieja. En el ciclo real del 2026-11-13 el `Rollback` reportó la línea de
la parada del `Deploy`, ocho minutos antes. Ahora la línea debe ser **posterior
al `sc stop`** y el log se recorre de la más nueva a la más vieja (`7043941`).
Síntoma para reconocerlo: la marca que imprime `drenaje :` es anterior al
reinicio que acabas de pedir.

Nota de 2026-11-30 (ADR-0024): el requisito `pending=0` se retiró; ahora se
acepta `pending=<n>` con `n >= 0` siempre que la línea sea de esta parada. Un
`pending>0` significa batches retenidos a la espera de enrolamiento, no pérdida:
el WAL ya estaba consolidado y se reenvían al enrolar. Tampoco se exige
`sync_confirmed` tras arrancar si aparece la señal de enrolamiento requerido.

### 8.5 Ramas sin probar en vivo

Probado sobre el servicio real: abortos **10** (origen inexistente) y **22**
(`.bak` que no coincide con su `.sha256`), **26** (carpeta con ACL permisiva,
con `-StrictBackupAcl`), más `Deploy` y `Rollback` completos con respaldo,
rotación, `.sha256`, drenaje y `sync_confirmed`. Sin ejercitar: 13
(respaldo no verificable), 14 (copia `.new` fallida), 15 (el servicio no para),
16 estricto (parada sin drenaje), 17 (copia no coincide), 18 (no arranca), 19
(sin sync), 20 (falta el `.bak`), 21 (falta el `.sha256`), 23 (no se puede
guardar el binario actual), 24 (instalado ilegible) y 25 (origen = artefacto de
respaldo). Provocarlas exige romper el servicio o el disco a propósito.

### 8.6 Resuelto: el respaldo ya no vive en `%TEMP%` (2026-11-13)

Antes `-BackupDir` apuntaba a `%TEMP%\sc-rollback-agent`, escribible por
cualquier proceso no elevado del usuario: el `.sha256` detectaba corrupción, no
manipulación deliberada (quien puede escribir el `.bak` puede escribir su hash).
Ahora el valor por defecto es `C:\ProgramData\SC-Sentinel\backup`, con la ACL y
las comprobaciones de dueño descritas en §8.2, y un `-BackupDir` explícito
permisivo avisa (o aborta con `-StrictBackupAcl`). El respaldo existente se
migra copiando solo el `.bak` vigente, previa verificación de SHA.

Límite que sigue en pie: la carpeta protege de procesos **no elevados**. Un
administrador puede cambiarla, como cualquier ruta del sistema; eso no lo cubre
el script.

## 9. Base de datos local con PGlite (sin Neon)

Para trabajar el camino real de la API sin Neon: cuota agotada (HTTP 402), sin
red o sin gastar CU-horas. PGlite es PostgreSQL 17 compilado a WASM y ya está
como `devDependency` de `web/` (lo usan las pruebas de integración), así que no
hace falta Docker, `psql` ni instalar un servidor.

### 9.1 Cómo se activa

El driver se elige en `web/lib/db/index.ts`: con `NODE_ENV != production` y
`SC_DEV_DB=pglite` usa `web/lib/db/local-pglite.ts`; en cualquier otro caso usa
el driver HTTP de Neon y `DATABASE_URL` como siempre. **En producción el flag es
inerte** aunque alguien lo setee (`web/lib/db/__tests__/local-pglite.test.ts`).

| Variable | Efecto |
|---|---|
| `SC_DEV_DB=pglite` | habilita la base local (sólo en desarrollo) |
| `SC_DEV_DB_DIR` | directorio de datos; por defecto `web/.local-db` (ignorado por git) |
| `SC_DEV_AUTH=1` | autenticación local de admin sin cookie (sólo en desarrollo, `lib/auth/admin.ts`) |

### 9.2 Sembrar y arrancar

```bash
cd web
pnpm dev:seed                    # crea/migra .local-db y siembra el device local
pnpm dev:seed -- --reset         # borra el directorio y vuelve a sembrar
SC_DEV_DB=pglite SC_DEV_AUTH=1 pnpm dev -H 127.0.0.1 -p 3123
```

En PowerShell:

```powershell
cd web
$env:SC_DEV_DB='pglite'; $env:SC_DEV_AUTH='1'
pnpm dev -H 127.0.0.1 -p 3123
```

> **Migración única:** si `.local-db` se creó antes de que 0017 entrara al
> journal (2026-11-27), `migrate()` intenta recrear `ot_assets` y falla con
> `relation "ot_assets" already exists`. Corré una vez `pnpm dev:seed -- --reset`.

La siembra es idempotente: aplica las migraciones reales del repo con el
migrator de Drizzle (0000–0017; el journal las nombra desde 2026-11-27),
trunca y vuelve a insertar. Deja:

| Objeto | Valor |
|---|---|
| device | `dev_local_ot` (no demo: no pasa por el dataset sintético) |
| ventana | `w_local_0001`, hace 60–90 s (entra en `range=24h`) |
| activos OT | `a1b2c3d4e5f60718` (client, modbus), `18f60718a1b2c3d4` (server, s7comm), `c0ffee00c0ffee11` (sin alertas) |
| alertas OT | 2 × `ot_new_master` del par client→server y 1 × `ot_unexpected_peer` con un extremo que no es nodo |

### 9.3 Verificar la card «Mapa OT observado»

```bash
curl -s 'http://127.0.0.1:3123/api/query?metric=topology&range=24h&device_id=dev_local_ot'
```

Resultado esperado: **3 nodos** y **1 arista** `a1b2c3d4e5f60718 → 18f60718a1b2c3d4`
con `count: 2`. La alerta `ot_unexpected_peer` no crea arista porque su extremo
`ffffffffffffffff` no es nodo activo: el read model no inventa enlaces. El cuerpo
no lleva IP ni MAC, sólo host keys.

### 9.4 Límites y cuidados

1. **Un solo proceso por directorio.** PGlite usa el directorio en exclusiva: no
   pueden compartirlo `pnpm dev` y un script a la vez (cierra el servidor antes de
   sembrar, o usa otro `SC_DEV_DB_DIR`).
2. **No es Neon.** No ejercita pooling, el protocolo HTTP del driver ni errores
   propios de Neon; sirve para el camino de datos, no para medir latencias.
3. **Nunca en producción.** El flag requiere `NODE_ENV != production`; un
   despliegue no arranca con PGlite aunque `SC_DEV_DB` esté definido.
4. **`SC_DEV_AUTH=1` es sólo local.** Evita montar una sesión u operador en la
   base de desarrollo; no reemplaza el login real en preview ni en producción.
5. La siembra escribe datos **sintéticos**: no usar capturas ni datos de una red
   OT real (clase C) ni siquiera en local.
6. `web/.local-db/` está en `web/.gitignore`: no se versiona ni se borra con
   `git clean -fdx` sin querer (sí con `-x`, cuidado).


---

## 10. Retención y exportación configurables (Fase 9)

La retención y los topes de exportación se leen del entorno al arrancar el
servidor (`web/instrumentation.ts` llama a `readRetentionConfig()`). Un valor
inválido falla el arranque con un mensaje que nombra la variable; no hay
default silencioso. Los valores por defecto coinciden con la política publicada
en `/legal/privacy`.

| Variable | Default | Rango | Aplica a |
|---|---:|---|---|
| `RETENTION_FLOW_WINDOWS_DAYS` | 7 | 1–3650 | `flow_windows` y ventanas |
| `RETENTION_DAILY_TRENDS_DAYS` | 90 | 1–3650 | `daily_trends` |
| `RETENTION_SIEM_OUTBOX_DAYS` | 7 | 1–3650 | `siem_outbox` |
| `RETENTION_ALERT_RULE_STATE_DAYS` | 90 | 1–3650 | `alert_rule_state` |
| `EXPORT_PDF_ROW_LIMIT` | 2000 | 1–10000 | Export PDF |
| `EXPORT_TABULAR_ROW_LIMIT` | 10000 | 1–10000 | Export CSV/XLSX |

La limpieza siguiente aplica el plazo nuevo; cambiar un plazo no reescribe
datos históricos. Los topes de PDF y tabular se mantienen separados. No hay
tabla, migración ni API nuevas.
