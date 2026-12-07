# ADR-0026 — OT operativo en el agente instalable (V0.1.13)

**Estado:** Aceptado (H0) — decisiones de diseño cerradas el 2026-12-05.
**Fecha:** 2026-12-05.
**Autorización:** «Dale: H0 (decisiones de diseño OT operativo V0.1.13)».
**Contexto:** ADR-0025 (banco sintético de detección), ADR-0023 (techo de confianza OT), ADR-0022 (invariante pasiva), ADR-0017 (sc-gui/eframe/bandeja).
**Relacionado:** `agent/crates/sc-detect/src/ot.rs` (`OtDetector`, `OtConfig`, `Allowlist`), `agent/crates/sc-ot` (disección OT), `agent/crates/sc-bench` (gate de regresión), `agent/crates/sc-agent/src/main.rs` (sync, spool, drenaje), `/status`.

## 1. Decisión

Priorizar para V0.1.13 la **primera mejora OT operativa en el agente instalable**: llevar la regla `ot_new_master` (ya medida en `sc-bench`) hasta una alerta verificable de extremo a extremo, con configuración local de allowlist, detección pasiva y recorrido por spool/sync. El banco actualizado queda como evidencia y gate de regresión; el valor de la versión está en el agente, no en el banco.

La prueba manual de «Salir» sobre el binario `--release` se mantiene como gate de aceptación de Windows: si falla, se atiende ese defecto antes de ampliar OT. Si no hay cambio real en el agente, V0.1.12 sigue siendo la última versión del instalable.

## 2. Problema que resuelve

Hoy `OtDetector` existe en `sc-detect/src/ot.rs` y se ejercita en el banco sintético, pero el agente instalable no produce una alerta OT operativa verificable: no hay configuración local de allowlist ni observaciones pasivas alimentando la regla en el nodo; falta comprobar el recorrido de la alerta por spool/sync y su exposición en `/status`. El banco mide la regla sobre observaciones sintéticas; falta el camino desde la captura hasta el usuario.

## 3. Alcance y no alcance

**En alcance (V0.1.13):**

- Configuración local de allowlist para `ot_new_master`.
- Detección pasiva alimentando la regla en el nodo (sin responder, sin escanear; ADR-0022).
- Recorrido de la alerta por spool y sync, con exposición en `/status`.
- Privacidad conforme a la clasificación A/B/C (§8 de AGENTS.md).
- Pruebas unitarias del detector y de integración del pipeline.

**Fuera de alcance (no se toca en esta versión):**

- `sc-bench` y ADR-0025: quedan como herramienta y evidencia, sin mezclar con el alcance del agente.
- Prueba manual de «Salir»: gate de aceptación, no parte del alcance OT.
- Correlación IT+OT completa y modelo de normalidad local (premisa §9): se deja para versiones posteriores.
- Multi-tenant, macOS, móvil, exportación de PCAP.

## 4. Cinco puntos de diseño

### 4.1 Configuración local de allowlist

- **Dónde vive:** archivo de configuración local del nodo, junto al resto de la configuración del agente (no en el repo, no en la nube). Ruta y formato se fijan en un ADR o doc hijo antes de implementar.
- **Qué contiene:** lista de maestros autorizados para la regla `ot_new_master` (identificadores hasheados, no IPs reales ni nombres de host).
- **Carga:** al arrancar el agente; recarga solo con reinicio del servicio o recarga explícita documentada. No se promete recarga en caliente en V0.1.13 salvo que se justifique y se pruebe.
- **Validación y fallo seguro:** OT queda desactivado por defecto. Si OT está habilitado y falta la allowlist o es inválida, se rechaza la configuración OT, el agente conserva la captura y detección IT, y `/status` informa `configuration_error`; nunca se sustituye por una lista vacía que active el modo de descubrimiento. El detector actual admite una allowlist vacía como descubrimiento, por lo que la integración debe rechazarla en esta versión; el modo de descubrimiento explícito queda fuera de alcance.
- **Privacidad:** la allowlist contiene solo identificadores hasheados (clase B). Nunca se persisten IPs reales ni nombres de host.

### 4.2 Alcance de la detección pasiva

- **Fuente:** tráfico OT capturado pasivamente (SPAN/TAP) y diseccionado por `sc-ot`. El dissector ya está conectado al pipeline: `run_offline` y `run_live_with_updates` construyen un `PacketParser` que alimenta `FlowUpdate.ot` y la observación del paquete. No se responde ni se escanea (ADR-0022).
- **Qué alimenta la regla:** observaciones de maestros OT (rol por puerto canónico y, en puertos no canónicos, por la orientación aprendida de un SYN o SYN-ACK del mismo flujo; no por código de función), deduplicadas por secuencia TCP con una ventana acotada de secuencias recientes por flujo, y con lectura de cabeceras en secuencia dentro del segmento (ADR-0022 §3). El estado por flujo y la caché de `host_key` por IP son acotados (tope de entradas y TTL) y viven solo en memoria del nodo: con el tope (4096 flujos y 1024 claves) el working set del proceso crece ~4,5 MiB medidos, un techo fijo que no crece con el tráfico. La cifra sale del delta de working set con `tasklist` sobre el PID, en perfil de depuración y con tabla y caché llenas, en dos corridas (5 424→10 016 KiB y 5 432→10 004 KiB); incluye la caché de host keys y el redondeo del allocator, así que no es una medición del agente release. La cuenta teórica de la tabla de flujos (8192 buckets × ~529 B ≈ 4,13 MiB, o 4,33 MB decimales) queda por debajo de ese delta y es consistente con el orden del techo. El barrido de expiración corre como máximo una vez cada 10 s, nunca por paquete: si al tope la tabla sigue llena, no se aprenden flujos nuevos hasta el siguiente barrido (esos flujos pierden orientación y deduplicación, no la observación de puerto canónico). Un flujo no canónico capturado a mitad de conversación sin evidencia de orientación se descarta; no se reensambla TCP.
- **Qué se extrae:** código de función, rol, contadores y lo permitido por el ADR de datos OT. Nunca valores ni direcciones de registros (clase C).
- **Presupuesto:** disección barata en la ruta caliente, con costo medido por paquete. Referencia con `cargo run --release -p sc-capture --example lock_bench` (mediana de 3 corridas en el equipo de desarrollo, Windows; cifras orientativas, con dispersión entre corridas): ~0,19 µs por paquete en el parseo sin estado, ~0,40 µs con estado por flujo y clasificación OT sin firma, ~0,29 µs en la ruta de tabla llena y ~79 µs por barrido de 4096 flujos (como máximo uno cada 10 s). Un paquete que produce observación cuesta ~1,05 µs si sus IP ya están en la caché de `host_key`, y ~5,1 µs cuando ambas son nuevas (los dos HMAC-SHA256, medido en un parser ya activo, con la preparación fuera del cronómetro y la tabla de flujos TCP ya saturada por el millón de IP distintas; en un flujo nuevo con estado activo puede ser algo mayor). Antes de la caché, la misma ruta costaba ~7,3 µs (mediana de otra corrida, rango 4,4–8,8); la ruta cacheada queda por debajo de ese mínimo. Esos costos solo se pagan en paquetes que clasifican como OT y sobreviven a la deduplicación, no en todo el tráfico capturado. PDU malformado → `Ok(None)`, sin panic.
- **Volumen:** se alimenta la regla por ventana de agregación existente; no se cambia la cadencia de ventanas en esta versión.

### 4.3 Recorrido de la alerta por spool/sync

- **Generación:** la alerta se emite cuando `OtDetector` (regla `ot_new_master`) detecta un maestro no autorizado. Se registra en el spool local con la misma disciplina que el resto de alertas.
- **Persistencia:** la alerta queda en el spool SQLite hasta sincronización exitosa. Se aplica la retención existente; toda tabla nueva entra en la limpieza (AGENTS.md §8.4).
- **Sync:** se sincroniza en la cadencia configurada (30 min por defecto, sync inmediato al arrancar, disparo manual). No se cambia la cadencia en esta versión.
- **Exposición en `/status`:** versión del agente, estado de captura, y señal de alertas OT pendientes (conteo, sin identificadores). El endpoint no expone clase C.
- **Drenaje:** al detener el servicio, el spool se drena con `spool_flushed pending=<n>` (n ≥ 0) y se imprime `n` con nota si `n > 0`.

### 4.4 Privacidad

- **Clasificación:** maestros autorizados y observados se tratan como clase B (agregados OT con host hasheado, HMAC con clave derivada específica, solo en el nodo). Nunca clase C (IP real, nombres de host, MAC, valores de registros).
- **Identidad:** calcular el `host_key` HMAC aprobado para OT antes de construir `OtObservation`/`OtEvent`; `host_key`, `client` y `server` que entren al snapshot, spool y sync no pueden contener IP, MAC ni hostname. La allowlist guarda esa misma representación. La regla actual documenta una derivación igual a `top_hosts`; confirmar y alinear esto con el requisito de clave derivada específica para OT antes de implementar.
- **Evidencia:** solo protocolo, puerto, códigos de función permitidos, versión de allowlist y conteos; nunca payload, valores ni direcciones de registros.
- **Frontera:** el evento viaja en el bloque OT existente de la ventana y su clasificación/saneamiento se prueba de extremo a extremo. Este alcance no añade webhooks ni envíos a IA externa.

### 4.5 Pruebas de extremo a extremo

- **Unitarias del detector:** cubren la regla `ot_new_master` sobre observaciones sintéticas (ya existe un par positivo/control allowlisted en `sc-bench`), más casos de allowlist válida, inválida, vacía rechazada por configuración y maestro duplicado.
- **Integración del pipeline:** prueba que una observación de maestro no autorizado genera alerta, queda en spool, se sincroniza y se refleja en `/status` (conteo), sin exponer clase C.
- **Prueba de privacidad:** verificación de que ni el spool ni el sync ni `/status` contienen clase C (IP real, nombres de host, MAC, valores de registros).
- **Prueba manual de «Salir»:** gate de aceptación de Windows sobre `--release`, ejecutada antes del sello.
- **Gates de build:** `cargo fmt --check`, `clippy -D warnings`, `cargo test --workspace` en verde; costo por paquete medido en la ruta caliente.

## 5. Puertas de aceptación

1. La regla `ot_new_master` produce una alerta real en el agente instalable a partir de tráfico capturado pasivamente.
2. La allowlist se configura localmente, se valida al arrancar y se rechaza si está malformada, con señal en `/status`.
3. La alerta queda en el spool, se sincroniza en la cadencia configurada y se refleja en `/status` (conteo, sin identificadores).
4. Ningún dato de clase C sale del nodo (verificado por prueba de privacidad).
5. Todos los gates de build en verde y la prueba manual de «Salir» sobre `--release` pasa.
6. `sc-bench` sigue en verde como gate de regresión (sin mezclar con el alcance del agente).

## 6. Riesgos

- **Configuración malformada en producción:** OT se mantiene desactivado y se muestra el error en `/status`; la captura y detección IT continúan. No se activa el modo de descubrimiento como fallback.
- **Falso positivo por allowlist incompleta:** riesgo residual. El control sintético solo prueba que un maestro incluido en la lista no dispara la regla; no demuestra que una allowlist operacional esté completa ni mide falsos positivos en tráfico real.
- **Fuga de clase C:** mitigado por la prueba de privacidad y por la clasificación estricta; cualquier hallazgo bloquea la versión.
- **Costo en la ruta caliente:** mitigado por medición por paquete y por el presupuesto de disección (ADR-0022).
- **Regresión en «Salir»:** mitigado por la prueba manual como gate de aceptación.

## 7. Lo que no se toca (explícito)

- `sc-bench` y ADR-0025: no se mezclan con el alcance del agente; quedan como herramienta y evidencia.
- Prueba manual de «Salir»: gate de aceptación, no parte del alcance OT.
- Correlación IT+OT completa y modelo de normalidad local: versiones posteriores.
- Versionado: si no hay cambio real en el agente, se mantiene V0.1.12 como última versión del instalable.

## 8. Referencias

- ADR-0022 (invariante pasiva), ADR-0023 (techo de confianza OT), ADR-0025 (banco sintético).
- AGENTS.md §8 (clasificación A/B/C), §9 (detección), §10 (observación OT).
- `agent/crates/sc-detect/src/ot.rs` (`OtDetector` y allowlist), `agent/crates/sc-ot/src/` (disección), `agent/crates/sc-bench/src/fixture.rs`, `agent/crates/sc-bench/src/runner.rs`.
- `agent/crates/sc-agent/src/main.rs` (sync, spool, drenaje), `/status`.

## 9. Decisiones de diseño cerradas en H0 (2026-12-05)

H0 es solo documentación: no se tocó código, runtime, `sc-bench` ni `design_draft.md`. Las decisiones siguientes cierran las ambigüedades que bloqueaban H1 y se convierten en contrato para la implementación.

### 9.1 Configuración TOML — sección `[ot]`

Sección opcional, desactivada por defecto (`enabled = false`), con `#[serde(deny_unknown_fields, default)]` para mantener compatibilidad con configuraciones antiguas. Campos propuestos:

- `enabled: bool` (default `false`).
- `allowlist_file: Option<PathBuf>` — ruta al archivo de allowlist (obligatoria si `enabled = true`).
- `host_key_env: String` (default `SC_OT_HMAC_KEY`) — variable de entorno con la clave HMAC OT.
- `host_key_file: PathBuf` (default `./ot/.host-key`, relativo al directorio del `config.toml`) — archivo donde se persiste la clave generada.
- `max_entries: usize` (default `64`, tope `MAX_ALLOWLIST_ENTRIES`).
- `cooldown_windows: u64` (default `120`, `DEFAULT_COOLDOWN_WINDOWS`).

**Comportamiento ante errores:**

- TOML globalmente ilegible conserva el comportamiento actual: `ConfigError::Parse` y el agente no arranca. No se intenta degradar a una configuración parcial.
- Errores aislables de OT (allowlist ausente, vacía o malformada; `host_key` irresoluble; `max_entries` fuera de rango) deshabilitan OT, mantienen la captura y la detección IT funcionando, y publican `configuration_error` en `/status`. Nunca se sustituye por una allowlist vacía que active el modo de descubrimiento.
- La allowlist vacía se rechaza en configuración. El modo de descubrimiento explícito (allowlist vacía como "autorizar ninguno / descubrir maestros") queda fuera de alcance de V0.1.13.

### 9.2 Allowlist inválida

OT habilitado + allowlist inválida → OT deshabilitado, captura y detección IT siguen, `/status` muestra `configuration_error`. Nunca allowlist vacía silenciosa.

### 9.3 Identidad HMAC — derivación específica de OT

La clave HMAC OT se resuelve con la misma precedencia que la clave de `host_mark` (variable de entorno → archivo → generada y persistida), pero con variables y archivos propios (`SC_OT_HMAC_KEY` / `ot/.host-key`, relativo al directorio del `config.toml`) para **no reutilizar** la clave de IT. El `host_key` se calcula antes de construir `OtObservation`/`OtEvent`; la allowlist guarda esa misma representación.

La documentación actual de `sc-detect` ("misma derivación que `top_hosts`") se corrige en H1: la derivación OT es independiente de la de IT, aunque el algoritmo (HMAC sobre la IP) sea el mismo. El contrato es: `host_key = HMAC(clave OT, IP del maestro)`.

**Herramienta del operador (H2, 2026-12-06):** el mismo binario del agente emite la línea de allowlist; no hay un ejecutable aparte porque `package-release.ps1` publica solo `sc-sentinel-agent.exe`:

```
sc-sentinel-agent.exe --derive-ot-host-key <IPv4> [--ot-protocol <nombre>] [--ot-port <puerto>] [--config <ruta>]
```

- Resuelve la clave con la precedencia de §9.1 (`ot.host_key_env` → `ot.host_key_file` → generada y persistida). Si la genera, avisa por stderr con la ruta del archivo; nunca imprime la clave.
- Deriva el `host_key` con `sc_capture::ot_host_key_hex` (HMAC-SHA256 sobre la IPv4, truncado a 16 bytes, 32 hex en minúsculas), la misma función que usa la captura pasiva.
- Escribe en stdout una única línea `host_key protocolo puerto`, lista para el archivo de allowlist. Protocolo por defecto `modbus`; puerto por defecto el canónico del protocolo (502, 102, 20000 o 2404).
- Antes de emitir, valida la línea con `Allowlist::from_lines`. Una IPv4 inválida, un nombre de host, una IPv6, un protocolo desconocido o un puerto no numérico terminan con código 2 y stdout vacío.
- `--config` debe apuntar al `config.toml` del servicio: las rutas relativas de `[ot]` se resuelven contra su directorio, como en el arranque. Sin `--config` aplican los defaults y el directorio de trabajo, que puede no ser el del servicio.

Cobertura en `sc-agent`: la línea derivada coincide con el `client` de una observación Modbus real del parser, usa el puerto canónico, la acepta `Allowlist::from_lines`, rechaza protocolos no admitidos y clap rechaza nombres de host o IPv6. El test de privacidad de clase C (`agent/crates/sc-agent/tests/ot_privacy_class_c.rs`) recorre snapshot saneado, envelope y `/status`.

### 9.4 Cobertura de paquetes

- Protocolos admitidos: Modbus, S7Comm, S7CommPlus, Dnp3, Iec104 (los de `PROTOCOLS` en `sc-detect`).
- Dirección maestro/servidor: por puerto canónico del protocolo. En puertos no canónicos, por la orientación registrada al observar el SYN (el emisor inicia) o el SYN-ACK (el receptor inicia) del mismo flujo TCP, o por un SYN presente en el propio segmento. No se decide por código de función (ADR-0022 §3).
- Estado por flujo: acotado en memoria (`MAX_FLOW_ENTRIES` y TTL de 120 s en `sc-capture::parser`); guarda solo la orientación aprendida y una ventana de secuencias recientes. No se persiste ni se sincroniza. El barrido de expiración corre como máximo una vez cada 10 s y no se dispara por estar lleno: al tope, los flujos nuevos no aprenden estado hasta el siguiente barrido. La caché de `host_key` (una entrada por IP, `MAX_HOST_KEY_ENTRIES` y TTL de 10 min) se barre en esa misma pasada; si está llena, el HMAC se calcula sin guardar. La clave HMAC no cambia mientras el agente corre, así que el TTL solo acota memoria. La clave del mapa es la IP: solo existe en memoria del nodo, no se persiste ni se sincroniza. Si no hay puerto canónico ni SYN observado (ni antes ni en el propio segmento), la observación se descarta: no se atribuye rol por conjetura. Los flujos no canónicos capturados a mitad de conversación quedan fuera de V0.1.13.
- Deduplicación TCP: una retransmisión (misma tupla y misma secuencia dentro de la ventana reciente del flujo) no genera una segunda observación OT; el paquete sigue contando para el agregado de bytes.
- Paquetes fragmentados o truncados: descartados como `Ok(None)` (sin reensamblado). Un segmento que no contiene la cabecera completa (MBAP incluida) no produce observación, aunque el PDU continúe en el siguiente segmento. Un segmento con cabecera MBAP completa y coherente cuyo payload declarado está incompleto se reporta como `Probable` (confianza 0.5, sin código de función): es una firma parcial de un único segmento, no un reensamblado. PDU malformado → `Ok(None)`, sin panic.
- Sin reensamblado TCP: `sc-ot` declara que no reensambla; la detección se limita a las observaciones que el parser puede clasificar en un único segmento.

### 9.5 Salida del evento — campos de `/status`

`snapshot.ot.events` es la representación canónica. `/status` expone únicamente:

- `ot_enabled: bool`.
- `ot_configuration_error: Option<String>` (sanitizado, sin rutas ni valores).
- `ot_events_last_window: usize` (eventos de la última ventana procesada).
- `ot_pending_batches: usize` (batches pendientes del spool que contienen OT).

No se promete un conteo de "alertas OT pendientes" sin definir cómo calcularlo. Nunca se exponen `host_key`, IP, MAC, hostname ni PDU.

### 9.6 Contrato

Se mantiene el `OtEvent`/`OtBlock` existente si alcanza. Cambios de contrato (JSON Schema + Zod + serde + tests) solo si aparece un campo nuevo realmente necesario, y en ese caso con despliegue web antes del agente.

### 9.7 Privacidad

HMAC antes de construir el evento; la verificación se hace desde el origen del evento (evento, snapshot, spool), además del envelope sincronizado y `/status`.

### 9.8 Referencias de código

- `agent/crates/sc-detect/src/ot.rs`: `OtDetector`, `OtConfig`, `Allowlist`, `MAX_ALLOWLIST_ENTRIES`, `DEFAULT_COOLDOWN_WINDOWS`, `PROTOCOLS`.
- `agent/crates/sc-capture/src/parser.rs`: `parse_packet` (sin estado) y `PacketParser` con `MAX_FLOW_ENTRIES` (estado acotado por flujo), fragmentos descartados, sin reensamblado.
- `agent/crates/sc-ot/src/lib.rs`: declaración de no reensamblado.
- `agent/crates/sc-core/src/types.rs`: `OtEvent`, `OtBlock`, bloque OT opcional del snapshot.
- `agent/crates/sc-config/src/lib.rs`: `AgentConfig`, `ConfigError`, resolución HMAC existente.
- `agent/crates/sc-sync/src/sanitize.rs`: saneamiento de evidencia OT.
- `agent/crates/sc-telemetry/src/status.rs`: contrato de `/status`.
- `web/lib/ot/from-snapshot.ts`, `web/lib/schemas/ingest.ts`: reconocimiento de `ot_new_master` y validación del bloque OT.

## 10. Estado del trabajo relacionado (2026-12-05)

- El commit local `0d30064` (`feat(sc-bench): regla ot_new_master/secuencia con escenario positivo y control allowlisted`) añade cobertura sintética al banco: fixtures positivo/control, adaptación del runner, dependencias del crate y una actualización de ADR-0025. No modifica el runtime instalable; queda separado de este ADR y de V0.1.13.
- `sc-bench` entrega observaciones sintéticas al detector. Este caso prueba la regla y la allowlist, pero no valida disección de paquetes, captura pasiva, privacidad del pipeline real, spool ni sync.
- El propietario reportó `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings` y `cargo test --workspace` en verde, además de 12 escenarios y 6 reglas medidas. Es evidencia sintética; estos gates no se reejecutaron al actualizar este ADR.
- Estado comprobado al actualizar este ADR (2026-12-07): entró en `6574236` y su estado es Aceptado (H0). El trabajo de V0.1.13 sigue en la rama local, por delante de `origin/main`, sin publicar. `design_draft.md` permanece fuera de este cambio. La ruta por defecto de la clave se corrigió a `./ot/.host-key`, relativa al directorio del `config.toml`; con ella, `fmt`, `clippy` y `cargo test --workspace` quedaron en verde.
- No se revirtió `0d30064`: su alcance es coherente con mantener `sc-bench` como herramienta separada y no se encontró un motivo concreto para deshacerlo en esta revisión documental.
