# Habilitar observación OT en el agente

Este runbook describe cómo habilitar la regla `ot_new_master` en una
instalación existente: configuración `[ot]`, allowlist local, clave HMAC y
verificación. La captura es **estrictamente pasiva** (SPAN o TAP); no incluye
escaneo, handshake ni respuesta a equipos OT.

**Nivel de autorización:** N3. Este documento no autoriza por sí solo el cambio
en el servicio ni en producción; requiere «dale» explícito y autorización del
dueño de la red OT.

## 1. Requisitos previos

- Agente con la funcionalidad OT (V0.1.16 o posterior).
- Config del servicio en `C:\ProgramData\SC-Sentinel\config\config.toml`.
- Sesión elevada para editar el config y reiniciar el servicio
  `SC-Sentinel-Agent`.
- Copia del config y, si existe, de la clave actual, fuera del repositorio y
  con ACL restringida.
- Interfaz de captura ya configurada y verificada. OT usa la misma captura
  pasiva que el resto del agente.

## 2. Configuración `[ot]`

La sección es opcional y está desactivada por defecto. Si `enabled = true`, la
allowlist es obligatoria: ausente, ilegible o inválida deshabilita OT y el
agente sigue funcionando; el motivo queda en el log como
`ot_configuration_error`.

| Clave | Default | Significado |
|---|---|---|
| `enabled` | `false` | Activa la observación OT. |
| `allowlist_file` | sin default | Archivo local de maestros autorizados. Obligatorio si `enabled = true`. |
| `host_key_env` | `SC_OT_HMAC_KEY` | Variable de entorno con la clave HMAC OT. Tiene precedencia sobre el archivo. |
| `host_key_file` | `./ot/.host-key` | Archivo de la clave, relativo al directorio del `config.toml`. En el servicio: `C:\ProgramData\SC-Sentinel\config\ot\.host-key`. |
| `max_entries` | `64` | Tope de entradas de la allowlist (1–64). El detector usa el mismo valor como tope de eventos por ventana. |
| `cooldown_windows` | `120` | Ventanas de silencio por flujo tras una alerta (120 × 30 s ≈ 1 h). |

Ejemplo mínimo:

```toml
[ot]
enabled = true
allowlist_file = "./ot/allowlist.txt"
host_key_env = "SC_OT_HMAC_KEY"
host_key_file = "./ot/.host-key"
max_entries = 64
cooldown_windows = 120
```

Las rutas relativas se resuelven contra el directorio del `config.toml`, no
contra el directorio de trabajo del proceso. No antepongas `config/` a
`host_key_file`: en la instalación produciría `...\config\config\ot\.host-key`.

## 3. Generar la clave y la allowlist

La clave OT es independiente de la clave de IT. Se deriva el `host_key` de cada
maestro y se autoriza esa representación en la allowlist; la IP no se guarda.

1. Ejecutar la CLI **con `--config`**, para que la base de resolución sea la
   misma que la del servicio:

   ```powershell
   & "C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe" `
     --config "C:\ProgramData\SC-Sentinel\config\config.toml" `
     --derive-ot-host-key 192.0.2.10 `
     --ot-protocol modbus `
     --ot-port 502
   ```

   Sin `--config`, la ruta de la clave queda relativa al directorio actual y
   puede no coincidir con la del servicio.

2. La salida es una línea `host_key protocolo puerto`. No imprime la clave.

3. Crear la allowlist con esa línea y una etiqueta de versión opcional:

   ```text
   version 2026-12-07.1
   # host_key protocolo puerto
   0123456789abcdef0123456789abcdef modbus 502
   ```

   Formato: `host_key protocolo puerto`, separados por espacios. Se admiten
   comentarios con `#` y líneas vacías. El `host_key` tiene entre 8 y 64
   caracteres alfanuméricos (la CLI emite 32 hex). Protocolos admitidos:
   `modbus`, `s7comm`, `s7comm_plus`, `dnp3`, `iec104`. El puerto debe ser
   distinto de cero y el archivo no puede superar 64 entradas.

4. Si la clave no existe, el agente la genera al arrancar con OT habilitado y
   emite `ot_hmac_key_generated`. Se crea con `create_new` (nunca sobrescribe)
   y en Unix con modo `0600`. No la regeneres después: una clave distinta
   invalida todos los `host_key` de la allowlist.

Alternativa por entorno: `SC_OT_HMAC_KEY` tiene precedencia sobre el archivo.
El valor se usa como bytes crudos; para que coincida con el tamaño habitual de
32 B, usá 32 caracteres ASCII. Definila en el entorno del servicio, nunca en
argumentos de proceso ni en el repositorio.

## 4. Migrar una clave existente

El default anterior, `./config/ot/.host-key`, duplicaba `config` al resolver
desde el directorio del config. Antes de habilitar OT, comprobá si ya existe una
clave en alguna de estas rutas heredadas:

- `C:\ProgramData\SC-Sentinel\config\config\ot\.host-key` (servicio).
- `agent\config\config\ot\.host-key` (CLI ejecutada desde `agent/` con el
  sample).

Si existe, copiala tal cual a `C:\ProgramData\SC-Sentinel\config\ot\.host-key` y
verificá que ambas tengan los mismos 32 B:

```powershell
Get-FileHash "C:\ProgramData\SC-Sentinel\config\config\ot\.host-key" -Algorithm SHA256
Get-FileHash "C:\ProgramData\SC-Sentinel\config\ot\.host-key" -Algorithm SHA256
(Get-Item "C:\ProgramData\SC-Sentinel\config\ot\.host-key").Length
```

No hay fallback automático a la ruta heredada y no se debe regenerar la clave.
Si usás `SC_OT_HMAC_KEY`, no hace falta migrar el archivo.

## 5. Aplicar y reiniciar

1. Editar el config con privilegios elevados y guardar una copia previa.
2. Reiniciar el servicio en un solo ciclo de parada:

   ```powershell
   sc.exe stop SC-Sentinel-Agent
   sc.exe start SC-Sentinel-Agent
   ```

3. Si además cambió el binario, seguí el procedimiento de respaldo y
   verificación por SHA de `AGENTS.md` §6.4; este runbook solo cubre el cambio
   de configuración.

## 6. Verificación

- `/status` responde 200 en `http://127.0.0.1:8387/status` (loopback, sin TLS):
  `ot_enabled = true` y `ot_events_last_window` con el conteo de la última
  ventana.
- En el primer arranque con clave nueva aparece `ot_hmac_key_generated`; en los
  siguientes no debe repetirse.
- La página `/ot` muestra activos y protocolos después de una ventana con
  tráfico OT observado.
- Una alerta `ot_new_master` de un maestro no autorizado debe llegar por
  spool/sync y contarse en `/status`. La prueba se hace con tráfico sintético o
  de laboratorio; no se provoca tráfico en una red OT de producción.
- Revisar que el envelope no contenga IP, MAC, nombres de host, valores ni
  direcciones de registros (clase C).

## 7. Reversión

Poner `enabled = false` y reiniciar el servicio. Los archivos de clave y
allowlist pueden quedar en disco; no se borran sin autorización. La web deja de
recibir indicadores OT nuevos y la retención sigue su curso normal.

## 8. Errores comunes

| Síntoma | Causa probable | Acción |
|---|---|---|
| `ot_configuration_error` y `ot_enabled = false` | Allowlist ausente o inválida, o clave vacía | Corregir la ruta o el contenido; revisar el log. |
| «línea inválida en la allowlist» | Formato distinto de `host_key protocolo puerto` | Corregir la línea; el número de línea está en el error. |
| «protocolo desconocido» | Protocolo fuera de los cinco admitidos | Usar el nombre canónico. |
| «la allowlist tiene N entradas y el tope es 64» | Allowlist demasiado grande | Reducirla o dividir el alcance. |
| La clave aparece en otra carpeta | CLI sin `--config` o config con `config/` antepuesto | Usar `--config` y `./ot/.host-key`. |

## 9. Privacidad y retención

- La allowlist y el `host_key` son clase B: identificador pseudónimo, protocolo,
  puertos y contadores. No se guardan IP, MAC, nombres de host, valores ni
  direcciones de registros.
- La allowlist no se versiona por defecto: contiene representaciones derivadas
  de IPs reales. Si el propietario decide versionarla, debe tratarse como
  material sensible y revisarse antes de publicar.
- Los indicadores OT de `agent_health` siguen la retención de 7 días, con la
  excepción de ventanas ancladas por alertas vivas.
