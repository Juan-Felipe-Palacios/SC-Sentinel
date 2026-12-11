#!/usr/bin/env bash
# Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
#
# Instalador del agente SC-Sentinel para Linux. Instala el binario que viaja
# junto a este script, crea el usuario y los directorios, escribe la
# configuración y el token con permisos restringidos, y deja el servicio
# systemd habilitado.
#
# Dos modos:
#   collector (por defecto): modo colector NetFlow/IPFIX, sin libpcap y sin
#              privilegios de captura. Es el artefacto linux-x64.
#   sensor:    captura pasiva por una interfaz SPAN/TAP. Necesita libpcap y
#              el permiso CAP_NET_RAW. Es el artefacto linux-x64-sensor.
#
# Uso:
#   sudo ./install-agent-linux.sh --device-id dev_... --token sc_dev_...
#   sudo ./install-agent-linux.sh --mode sensor --interface eth1 \
#        --device-id dev_... --token sc_dev_...
#
# Opciones:
#   --device-id ID       Device ID que muestra el panel al enrolar (obligatorio).
#   --token TOKEN        Token del device (obligatorio; se guarda en un archivo
#                        0600). Si falta, se pide por terminal sin eco.
#   --mode collector|sensor
#   --interface IFACE    Interfaz de captura (obligatoria en modo sensor).
#   --ingest-url URL     URL de ingesta (default: la de producción).
#   --no-start           Instala sin habilitar ni arrancar el servicio.
#   --dry-run            Muestra lo que haría, sin escribir ni ejecutar nada.
#   -h, --help

set -euo pipefail

readonly SERVICE_NAME="sc-sentinel-agent"
readonly SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
readonly INSTALL_DIR="/usr/local/bin"
readonly CONFIG_DIR="/etc/sc-sentinel"
readonly CONFIG_FILE="${CONFIG_DIR}/config.toml"
readonly TOKEN_FILE="${CONFIG_DIR}/token.env"
readonly DATA_DIR="/var/lib/sc-sentinel"
readonly LOG_DIR="/var/log/sc-sentinel"
readonly RUN_USER="sc-sentinel"
readonly DEFAULT_INGEST_URL="https://sc-sentinel.vercel.app/api/ingest"
readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SOURCE_BINARY="${SCRIPT_DIR}/sc-sentinel-agent"
readonly TARGET_BINARY="${INSTALL_DIR}/sc-sentinel-agent"

MODE="collector"
DEVICE_ID=""
TOKEN=""
INTERFACE=""
INGEST_URL="${DEFAULT_INGEST_URL}"
START_SERVICE="yes"
DRY_RUN="no"

die() {
  echo "error: $*" >&2
  exit 1
}

log() {
  echo "==> $*"
}

usage() {
  sed -n '3,32p' "$0" | sed 's/^# \{0,1\}//'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --device-id) DEVICE_ID="${2:-}"; shift 2 ;;
    --token) TOKEN="${2:-}"; shift 2 ;;
    --mode) MODE="${2:-}"; shift 2 ;;
    --interface) INTERFACE="${2:-}"; shift 2 ;;
    --ingest-url) INGEST_URL="${2:-}"; shift 2 ;;
    --no-start) START_SERVICE="no"; shift ;;
    --dry-run) DRY_RUN="yes"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "opción desconocida: $1 (usá --help)" ;;
  esac
done

case "$MODE" in
  collector|sensor) ;;
  *) die "--mode debe ser collector o sensor" ;;
esac

[ -n "$DEVICE_ID" ] || die "falta --device-id"
[ -f "$SOURCE_BINARY" ] || die "no encuentro el binario ${SOURCE_BINARY}; extraé el paquete completo antes de instalar"

if [ -z "$TOKEN" ]; then
  [ -t 0 ] || die "falta --token y no hay terminal para pedirlo"
  read -r -s -p "Token del device: " TOKEN
  echo
  [ -n "$TOKEN" ] || die "el token no puede quedar vacío"
fi

if [ "$MODE" = "sensor" ]; then
  [ -n "$INTERFACE" ] || die "el modo sensor necesita --interface"
  case "$INTERFACE" in
    -*|*[!A-Za-z0-9_.:-]*) die "nombre de interfaz inválido: $INTERFACE" ;;
  esac
fi

if [ "$DRY_RUN" = "no" ] && [ "$(id -u)" -ne 0 ]; then
  die "ejecutá el instalador como root (sudo)"
fi

run() {
  if [ "$DRY_RUN" = "yes" ]; then
    echo "  [dry-run] $*"
  else
    "$@"
  fi
}

write_file() {
  # write_file <ruta> <modo> <propietario> ; el contenido llega por stdin.
  local path="$1" mode="$2" owner="$3"
  if [ "$DRY_RUN" = "yes" ]; then
    echo "  [dry-run] escribir ${path} (${mode}, ${owner})" >&2
    cat >/dev/null
    return 0
  fi
  local tmp
  tmp="$(mktemp)"
  cat >"$tmp"
  install -o "${owner%%:*}" -g "${owner##*:}" -m "$mode" "$tmp" "$path"
  rm -f "$tmp"
}

if [ "$MODE" = "sensor" ]; then
  if ! ldconfig -p 2>/dev/null | grep -q 'libpcap\.so'; then
    echo "aviso: no encuentro libpcap. Instalá libpcap0.8 (Debian/Ubuntu) o libpcap (RHEL/Fedora)." >&2
  fi
fi

log "Modo ${MODE} · usuario ${RUN_USER}"
run id -u "$RUN_USER" >/dev/null 2>&1 || run useradd --system --no-create-home --shell /usr/sbin/nologin "$RUN_USER"
run install -d -o "$RUN_USER" -g "$RUN_USER" -m 0750 "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR"

log "Binario en ${TARGET_BINARY}"
run install -o root -g root -m 0755 "$SOURCE_BINARY" "$TARGET_BINARY"

if [ "$MODE" = "sensor" ]; then
  COLLECTOR_ENABLED="false"
  CAPTURE_LINE='AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW'
  EXEC_ARGS="--config ${CONFIG_FILE} --interface ${INTERFACE}"
else
  COLLECTOR_ENABLED="true"
  CAPTURE_LINE='NoNewPrivileges=yes'
  EXEC_ARGS="--config ${CONFIG_FILE} --no-capture"
fi

if [ -f "$CONFIG_FILE" ]; then
  log "Conservo ${CONFIG_FILE} existente (no se reescribe)"
else
  log "Escribo ${CONFIG_FILE}"
  write_file "$CONFIG_FILE" 0640 "${RUN_USER}:${RUN_USER}" <<EOF
[ingest]
url = "${INGEST_URL}"
token_env = "SC_INGEST_TOKEN"
compression = "gzip"

[privacy]
anonymize_hosts = false
hmac_key_env = "SC_HMAC_KEY"
hmac_key_file = "${CONFIG_DIR}/.host-key"

[spool]
path = "${DATA_DIR}/sc-spool.sqlite"
max_bytes = 524288000
max_age_days = 7

[log]
level = "info"
file = "${LOG_DIR}/agent.log"

[collector]
enabled = ${COLLECTOR_ENABLED}
bind_addr = "0.0.0.0"
listeners = [
    { port = 2055, protocol = "auto" },
    { port = 4739, protocol = "auto" },
]
template_cache_capacity = 10000
template_cache_ttl_secs = 3600
EOF
fi

if [ -f "$TOKEN_FILE" ]; then
  log "Conservo ${TOKEN_FILE} existente (no se reescribe)"
else
  log "Escribo ${TOKEN_FILE} (0600, root)"
  write_file "$TOKEN_FILE" 0600 "root:root" <<EOF
SC_INGEST_TOKEN=${TOKEN}
SC_SENTINEL_DEVICE_ID=${DEVICE_ID}
EOF
fi
unset TOKEN

log "Servicio systemd ${SERVICE_FILE}"
write_file "$SERVICE_FILE" 0644 "root:root" <<EOF
[Unit]
Description=SC-Sentinel Agent (${MODE})
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Group=${RUN_USER}
EnvironmentFile=${TOKEN_FILE}
ExecStart=${TARGET_BINARY} ${EXEC_ARGS}
Restart=always
RestartSec=10
# Endurecimiento: el agente solo escribe en sus propios directorios.
${CAPTURE_LINE}
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=${DATA_DIR} ${LOG_DIR} ${CONFIG_DIR}

[Install]
WantedBy=multi-user.target
EOF

if [ "$START_SERVICE" = "yes" ]; then
  log "Habilito y arranco ${SERVICE_NAME}"
  run systemctl daemon-reload
  run systemctl enable "$SERVICE_NAME"
  run systemctl restart "$SERVICE_NAME"
else
  log "Servicio instalado sin arrancar (--no-start)"
fi

if [ "$DRY_RUN" = "yes" ]; then
  log "Dry-run completo: no se escribió nada"
  exit 0
fi

log "Listo. Verificá con: systemctl status ${SERVICE_NAME} && journalctl -u ${SERVICE_NAME} -f"
if [ "$MODE" = "collector" ]; then
  log "Abrí UDP 2055 (NetFlow v5/v9) y 4739 (IPFIX) en el firewall si el router exporta a este equipo."
else
  log "El sensor escucha por ${INTERFACE}; no responde ni escanea (observación pasiva)."
fi
