# Habilitar el descubrimiento de dispositivos LAN

Este runbook describe cómo habilitar el descubrimiento de dispositivos del
agente (v0.2.0): configuración `[discovery]`, clave HMAC propia, allowlist IT
para el modo activo y verificación. El nivel pasivo escucha anuncios (mDNS,
SSDP, WS-Discovery, NetBIOS capturado) y lee la caché ARP; el nivel activo se
limita a `SendARP` unicast en subredes IT autorizadas (ADR-0041).

**Nivel de autorización:** N3. Este documento no autoriza por sí solo el cambio
en el servicio ni en producción; requiere «dale» explícito. Cualquier sonda en
una red ajena exige además autorización del dueño de la red (AGENTS.md §10.6).

## 1. Requisitos previos

- Agente v0.2.0 o posterior con el contrato de inventario desplegado en la web
  (orden: migración 0032 en Neon → despliegue web → agente).
- Config del servicio en `C:\ProgramData\SC-Sentinel\config\config.toml`.
- Sesión elevada para editar el config y reiniciar `SC-Sentinel-Agent`.
- Copia del config y de la clave actual fuera del repositorio, con ACL restringida.
- Interfaz de captura configurada como `\Device\NPF_{GUID}` (no el nombre amigable).

## 2. Configuración `[discovery]`

La sección es opcional y está desactivada por defecto.

| Clave | Default | Significado |
|---|---|---|
| `enabled` | `false` | Activa el descubrimiento. Opt-in. |
| `mode` | `"passive"` | `"passive"` o `"active"`. `active` exige `active_subnets` no vacía y ADR-0041. |
| `interfaces` | `[]` | Interfaces `\Device\NPF_{GUID}`. Vacía ⇒ `enabled=false` con aviso; nunca «todas». |
| `active_subnets` | `[]` | Allowlist IT explícita en CIDR. Vacía con `mode="active"` ⇒ `enabled=false` con aviso. |
| `oui_cache` | `./discovery/oui.csv` | Caché local del registro OUI descargado en runtime (ADR-0042). Nunca se empaqueta. |
| `host_key_env` | `SC_DISCOVERY_HMAC_KEY` | Variable de entorno con la clave HMAC propia del dominio de descubrimiento. Precede al archivo. |
| `host_key_file` | `./discovery/.host-key` | Archivo de la clave, relativo al directorio del `config.toml`. |
| `local_db` | `C:\ProgramData\SC-Sentinel\discovery\devices.sqlite` | SQLite local del inventario (clase C completa). |
| `max_devices` | `2048` | Techo duro de dispositivos en la caché local y en el bloque enviado. |
| `advert_report_hours` | `24` | Cada cuántas horas se re-anuncia un dispositivo sin cambios. |

Ejemplo mínimo pasivo:

```toml
[discovery]
enabled = true
mode = "passive"
interfaces = ["\\Device\\NPF_{GUID}"]
oui_cache = "./discovery/oui.csv"
host_key_file = "./discovery/.host-key"
max_devices = 2048
advert_report_hours = 24
```

No hay variable `oui_refresh_hours`: el registro OUI usa el feed y el timer
existentes. Las variables de entorno usan el prefijo `SC_DISCOVERY_*`; ver
`docs/reference/env-vars.md`.

## 3. Clave HMAC propia

La clave de descubrimiento es independiente de `SC_HMAC_KEY` y de
`SC_OT_HMAC_KEY`: reutilizarlas mezclaría identidades entre dominios. Si falta,
el descubrimiento queda deshabilitado con estado y aviso; no hay fallback
silencioso. Si no existe archivo, el agente la genera al arrancar con
`create_new` (nunca sobrescribe) y la registra en el log sin imprimir el valor.
No la regeneres después: una clave distinta cambia todos los `device_key`.

## 4. Modo activo (solo `SendARP` unicast)

Solo si ADR-0041 está vigente y el dueño de la red lo autoriza:

```toml
[discovery]
enabled = true
mode = "active"
active_subnets = ["192.0.2.0/24"]
```

- La allowlist debe ser explícita y no vacía; cubre solo subredes IT.
- Si la detección pasiva reconoce un segmento OT o el destino está en la
  denylist, ese destino no se sondea (fail-closed). En OT no hay tráfico activo.
- Límites de ADR-0041: máximo 200 hosts por barrido, pausa de 250 ms con jitter
  de 0 a 100 ms, techo de 200 paquetes por minuto, cooldown de 15 minutos por
  subred, auditoría local por ciclo.
- En Linux `mode = "active"` queda `unsupported`.

## 5. Aplicar y reiniciar

1. Editar el config con privilegios elevados y guardar una copia previa.
2. Reiniciar el servicio en un solo ciclo de parada:

   ```powershell
   sc.exe stop SC-Sentinel-Agent
   sc.exe start SC-Sentinel-Agent
   ```

3. Si además cambió el binario, seguí el procedimiento de respaldo y
   verificación por SHA de `AGENTS.md` §6.4.

## 6. Verificación

- `/status` en `http://127.0.0.1:8387/status` muestra `discovery_mode`,
  `devices_seen`, `oui_loaded` y `oui_fetched_at`; sin MAC, IP ni hostname.
- `oui_loaded = true` requiere caché válida y parseada; si el fetch falla, la UI
  dice «sin datos de fabricante».
- La página `/devices` muestra el inventario con fuente y confianza por campo;
  la MAC se ve enmascarada por defecto (ADR-0043, O-4).
- Con `anonymize_hosts=true`, IP, hostname, MAC y modelo quedan `null` con causa
  `anonymized`.
- `devices_seen` coincide con `COUNT(*)` de `device_inventory` del dispositivo.

## 7. Reversión

Poner `enabled = false` (o quitar `mode = "active"`) y reiniciar el servicio.
El SQLite local y la caché OUI pueden quedar en disco; no se borran sin
autorización. La limpieza diaria borra `device_inventory` con `last_seen` de más
de 30 días.

## 8. Errores comunes

| Síntoma | Causa probable | Acción |
|---|---|---|
| `enabled = false` con aviso | `interfaces` vacía o `active_subnets` vacía en modo activo | Completar la lista; no se asume «todas». |
| Descubrimiento deshabilitado | Falta la clave HMAC propia | Crear o configurar la clave de descubrimiento. |
| `oui_loaded = false` | Sin caché OUI válida o fallo de descarga | Revisar salida HTTPS al sitio de IEEE y el log; no hay fabricante hasta tener caché. |
| `unsupported` en `discovery_mode` | `mode = "active"` en Linux | Usar modo pasivo. |

## 9. Privacidad y retención

- El inventario local es clase C completa; la política de nube está en ADR-0043
  (IP, hostname, MAC y modelo condicionados a `anonymize_hosts`; MAC y modelo
  cifrados en reposo).
- Retención de `device_inventory`: 30 días por `last_seen` (decisión DESC-3),
  sin excepción; figura en `/legal/privacy`.
- El registro OUI se descarga en runtime y no se redistribuye (ADR-0042).
