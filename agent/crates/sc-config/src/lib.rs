// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Carga y validación de la configuración del agente (`config.toml`).
//!
//! Precedencia: valores del archivo < overrides `SC_*` < flags de CLI.
//! El token nunca se guarda en el archivo: `ingest.token_env` nombra la variable
//! de entorno que lo contiene y el valor solo se resuelve en memoria.

use serde::Deserialize;
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use thiserror::Error;

const DEFAULT_INGEST_URL: &str = "http://localhost:8080/api/ingest";
const DEFAULT_TOKEN_ENV: &str = "SC_INGEST_TOKEN";
const DEFAULT_COMPRESSION: &str = "gzip";
const DEFAULT_SPOOL_PATH: &str = "./spool/sc-spool.sqlite";
const DEFAULT_SPOOL_MAX_BYTES: u64 = 524_288_000;
const DEFAULT_SPOOL_MAX_AGE_DAYS: u32 = 7;
const DEFAULT_LOG_LEVEL: &str = "info";
/// El dashboard muestra IP y nombre de host: la anonimización es opt-in.
const DEFAULT_ANONYMIZE_HOSTS: bool = false;
/// Variable de entorno opcional para fijar la clave HMAC de `host_mark`.
const DEFAULT_HMAC_KEY_ENV: &str = "SC_HMAC_KEY";
/// Archivo donde se persiste la clave generada en el primer arranque.
const DEFAULT_HMAC_KEY_FILE: &str = "./config/.host-key";
/// Puertos de escucha del colector cuando el archivo no los define.
const DEFAULT_COLLECTOR_PORTS: [u16; 2] = [2055, 4739];
/// Un puerto por debajo de 1024 exige privilegios y suele ser un error de tipeo.
const MIN_COLLECTOR_PORT: u16 = 1024;
const DEFAULT_TEMPLATE_CACHE_CAPACITY: usize = 10_000;
const DEFAULT_TEMPLATE_CACHE_TTL_SECS: u64 = 3_600;
const DEFAULT_COLLECTOR_PROTOCOL: &str = "auto";
/// Configuración OT desactivada por defecto: el operador la habilita explícitamente.
const DEFAULT_OT_ENABLED: bool = false;
const DEFAULT_OT_HOST_KEY_ENV: &str = "SC_OT_HMAC_KEY";
const DEFAULT_OT_HOST_KEY_FILE: &str = "./ot/.host-key";
const DEFAULT_OT_MAX_ENTRIES: usize = 64;
const DEFAULT_OT_COOLDOWN_WINDOWS: u64 = 120;
/// Descubrimiento de dispositivos LAN (v0.2.0): opt-in y pasivo por defecto.
const DEFAULT_DISCOVERY_ENABLED: bool = false;
const DEFAULT_DISCOVERY_MODE: &str = "passive";
const DEFAULT_DISCOVERY_OUI_CACHE: &str = "./discovery/oui.csv";
const DEFAULT_DISCOVERY_HOST_KEY_ENV: &str = "SC_DISCOVERY_HMAC_KEY";
const DEFAULT_DISCOVERY_HOST_KEY_FILE: &str = "./discovery/.host-key";
const DEFAULT_DISCOVERY_LOCAL_DB: &str = "C:\\ProgramData\\SC-Sentinel\\discovery\\devices.sqlite";
const DEFAULT_DISCOVERY_MAX_DEVICES: usize = 2048;
const DEFAULT_DISCOVERY_ADVERT_REPORT_HOURS: u64 = 24;
const DISCOVERY_MODES: [&str; 2] = ["passive", "active"];
/// Formato obligatorio de interfaz de captura (AGENTS.md §6.6).
const DISCOVERY_INTERFACE_PREFIX: &str = "\\Device\\NPF_{";
/// Manifiesto estable de auto-update publicado como asset de la última release (ADR-0035).
const DEFAULT_AUTO_UPDATE_MANIFEST_URL: &str =
    "https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/latest/download/auto-update.json";
const COLLECTOR_PROTOCOLS: [&str; 4] = ["auto", "v5", "v9", "ipfix"];
/// 32 bytes (dos UUID v4) de entropía del CSPRNG del sistema.
const HMAC_KEY_LEN: usize = 32;
/// El cliente de `sc-sync` solo comprime con gzip; `zstd` queda para cuando
/// ese camino exista (feature `zstd` de `sc-sync`).
const SUPPORTED_COMPRESSION: [&str; 1] = ["gzip"];

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("no se pudo acceder a {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("TOML inválido en {path}: {source}")]
    Parse {
        path: PathBuf,
        #[source]
        source: toml::de::Error,
    },
    #[error("valor inválido en `{field}`: {value:?} (esperado: {expected})")]
    Invalid {
        field: &'static str,
        value: String,
        expected: &'static str,
    },
    #[error("falta la variable de entorno {0}; el ingest rechaza requests sin token")]
    MissingToken(String),
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, default)]
pub struct AgentConfig {
    pub ingest: IngestConfig,
    pub privacy: PrivacySection,
    pub spool: SpoolSection,
    pub log: LogSection,
    pub collector: CollectorSection,
    pub detection: DetectionSection,
    pub ot: OtSection,
    pub siem: SiemSection,
    pub auto_update: AutoUpdateSection,
    pub ml: MlSection,
    pub discovery: DiscoverySection,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct IngestConfig {
    pub url: String,
    /// Nombre de la variable de entorno con el Bearer token (nunca el token).
    pub token_env: String,
    /// `gzip` (único valor implementado por el cliente).
    pub compression: String,
}

/// Privacidad del snapshot. `anonymize_hosts = true` oculta la IP real del host
/// (`ip_display: null`); con el valor por defecto el dashboard muestra IP y nombre.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct PrivacySection {
    pub anonymize_hosts: bool,
    /// Nombre de la variable de entorno con la clave HMAC de `host_mark`.
    /// Si está definida tiene prioridad sobre `hmac_key_file`.
    pub hmac_key_env: String,
    /// Archivo donde se persiste la clave HMAC generada en el primer arranque.
    /// Nunca se versiona: el mismo host debe conservar su `host_key` entre reinicios.
    pub hmac_key_file: PathBuf,
}

impl Default for PrivacySection {
    fn default() -> Self {
        Self {
            anonymize_hosts: DEFAULT_ANONYMIZE_HOSTS,
            hmac_key_env: DEFAULT_HMAC_KEY_ENV.to_string(),
            hmac_key_file: PathBuf::from(DEFAULT_HMAC_KEY_FILE),
        }
    }
}

/// Clave HMAC resuelta para `host_mark`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedHmacKey {
    pub key: Vec<u8>,
    /// `true` cuando la clave se generó y persistió en este arranque.
    pub generated: bool,
    /// Archivo de origen cuando no vino por variable de entorno.
    pub path: Option<PathBuf>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct SpoolSection {
    pub path: PathBuf,
    pub max_bytes: u64,
    pub max_age_days: u32,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct LogSection {
    pub level: String,
    /// Archivo de log cuando el agente corre como servicio Windows (sin
    /// consola). `None` = stdout (modo CLI); en modo servicio sin valor en el
    /// config el agente usa el default de ProgramData (ver service.rs).
    pub file: Option<PathBuf>,
}

/// Motor determinista local. La lista de IPs es opcional; si se configura una
/// ruta, el agente falla al arrancar cuando el archivo no se puede leer.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, default)]
pub struct DetectionSection {
    pub enabled: bool,
    pub blacklist_file: Option<PathBuf>,
    /// URL de la que se descarga la blacklist (p. ej. el `inbound.txt` de
    /// bitwire-it/ipblocklist). Si está definida, tiene prioridad sobre
    /// `blacklist_file` y se refresca al arrancar el agente.
    pub blacklist_url: Option<String>,
    /// Horas entre refrescos automáticos de la blacklist descargada (0 = solo
    /// al arrancar; >= 2 si se activa).
    pub blacklist_refresh_hours: u64,
    /// URL del dashboard que sirve la blacklist gestionada por el operador
    /// (`/api/devices/<device_id>/blacklist`). Solo HTTPS. Si está vacía, el
    /// agente no descarga entradas manuales.
    pub managed_blacklist_url: Option<String>,
    pub allowlist_file: Option<PathBuf>,
    pub port_scan_min_ports: u32,
    pub port_scan_min_connections: u64,
    pub port_scan_max_connections_per_port: u64,
    pub inbound_scan_enabled: bool,
    pub inbound_scan_min_ports: u32,
    pub inbound_scan_min_connections: u64,
    pub inbound_scan_max_connections_per_port: u64,
    pub dns_min_queries: u64,
    pub dns_min_bytes: u64,
    pub dns_min_avg_bytes: u64,
    pub volume_min_bytes: u64,
    pub drop_ratio_percent: f64,
    pub min_drops: u64,
    pub min_parse_errors: u64,
}

impl Default for IngestConfig {
    fn default() -> Self {
        Self {
            url: DEFAULT_INGEST_URL.to_string(),
            token_env: DEFAULT_TOKEN_ENV.to_string(),
            compression: DEFAULT_COMPRESSION.to_string(),
        }
    }
}

impl Default for SpoolSection {
    fn default() -> Self {
        Self {
            path: PathBuf::from(DEFAULT_SPOOL_PATH),
            max_bytes: DEFAULT_SPOOL_MAX_BYTES,
            max_age_days: DEFAULT_SPOOL_MAX_AGE_DAYS,
        }
    }
}

impl Default for LogSection {
    fn default() -> Self {
        Self {
            level: DEFAULT_LOG_LEVEL.to_string(),
            file: None,
        }
    }
}

impl Default for DetectionSection {
    fn default() -> Self {
        Self {
            enabled: true,
            blacklist_file: None,
            blacklist_url: None,
            blacklist_refresh_hours: 0,
            managed_blacklist_url: None,
            allowlist_file: None,
            port_scan_min_ports: 20,
            port_scan_min_connections: 20,
            port_scan_max_connections_per_port: 3,
            inbound_scan_enabled: true,
            inbound_scan_min_ports: 20,
            inbound_scan_min_connections: 20,
            inbound_scan_max_connections_per_port: 3,
            dns_min_queries: 100,
            dns_min_bytes: 64 * 1024,
            dns_min_avg_bytes: 100,
            volume_min_bytes: 100 * 1024 * 1024,
            drop_ratio_percent: 5.0,
            min_drops: 100,
            min_parse_errors: 10,
        }
    }
}

/// Configuración OT de F1 (regla `ot_new_master`). Desactivada por defecto:
/// un error aislable de OT (allowlist ausente/vacía/malformada, clave HMAC
/// irresoluble, topes fuera de rango) deshabilita OT pero mantiene la captura
/// y la detección IT, publicando `configuration_error` en `/status`.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct OtSection {
    /// OT es opt-in: sin esto el agente no evalúa `ot_new_master`.
    pub enabled: bool,
    /// Ruta al archivo de allowlist (obligatoria si `enabled = true`).
    pub allowlist_file: Option<PathBuf>,
    /// Nombre de la variable de entorno con la clave HMAC OT.
    pub host_key_env: String,
    /// Archivo donde se persiste la clave HMAC OT generada en el primer arranque.
    pub host_key_file: PathBuf,
    /// Tope de entradas de la allowlist (máximo `MAX_ALLOWLIST_ENTRIES` = 64).
    pub max_entries: usize,
    /// Ventanas de supresión por clave; `0` desactiva el anti-storm temporal.
    pub cooldown_windows: u64,
}

/// Descubrimiento pasivo de dispositivos LAN (v0.2.0). Opt-in: desactivado por
/// defecto y solo pasivo salvo que el propietario elija `mode = "active"` con
/// `active_subnets` explícita (ADR-0041).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct DiscoverySection {
    /// Opt-in: sin esto el agente no observa descubrimiento.
    pub enabled: bool,
    /// `passive` (por defecto) o `active` (solo `SendARP` unicast, ADR-0041).
    pub mode: String,
    /// Interfaces de captura en formato `\\Device\\NPF_{GUID}`; vacío ⇒
    /// deshabilitado con aviso, nunca «todas».
    pub interfaces: Vec<String>,
    /// Allowlist IT explícita para `mode = "active"`; vacía ⇒ inválido.
    pub active_subnets: Vec<String>,
    /// Caché local del registro OUI (CSV IEEE).
    pub oui_cache: PathBuf,
    /// Nombre de la variable de entorno con la clave HMAC propia del dominio.
    pub host_key_env: String,
    /// Archivo de respaldo de la clave HMAC propia; nunca se versiona.
    pub host_key_file: PathBuf,
    /// SQLite local del inventario (clase C completa en el nodo).
    pub local_db: PathBuf,
    /// Techo duro de dispositivos en caché local y bloque enviado.
    pub max_devices: usize,
    /// Horas entre re-anuncios de un dispositivo al sync.
    pub advert_report_hours: u64,
}

impl Default for DiscoverySection {
    fn default() -> Self {
        Self {
            enabled: DEFAULT_DISCOVERY_ENABLED,
            mode: DEFAULT_DISCOVERY_MODE.to_string(),
            interfaces: Vec::new(),
            active_subnets: Vec::new(),
            oui_cache: PathBuf::from(DEFAULT_DISCOVERY_OUI_CACHE),
            host_key_env: DEFAULT_DISCOVERY_HOST_KEY_ENV.to_string(),
            host_key_file: PathBuf::from(DEFAULT_DISCOVERY_HOST_KEY_FILE),
            local_db: PathBuf::from(DEFAULT_DISCOVERY_LOCAL_DB),
            max_devices: DEFAULT_DISCOVERY_MAX_DEVICES,
            advert_report_hours: DEFAULT_DISCOVERY_ADVERT_REPORT_HOURS,
        }
    }
}

/// Salida syslog del agente (Fase 6, ADR-0036). Desactivada por defecto:
/// sin `syslog_host` el agente no consulta la cola SIEM.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct SiemSection {
    pub syslog_host: Option<String>,
    pub syslog_port: u16,
    /// Verificación TLS del receptor (por defecto sí).
    pub syslog_tls: bool,
    /// Solo en el nodo: habilita destinos privados/loopback/link-local.
    pub allow_private: bool,
}

impl Default for SiemSection {
    fn default() -> Self {
        Self {
            syslog_host: None,
            syslog_port: 514,
            syslog_tls: true,
            allow_private: false,
        }
    }
}

/// Línea base local de anomalías (Fase 10, ADR-0038). Habilitada por defecto;
/// no emite candidatos hasta tener 168 horas de línea base.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct MlSection {
    pub enabled: bool,
    pub baseline_path: PathBuf,
}

impl Default for MlSection {
    fn default() -> Self {
        Self {
            enabled: true,
            baseline_path: PathBuf::from("./config/baseline.sqlite"),
        }
    }
}

/// Auto-update opt-in desde un manifiesto HTTPS (Fase 7, ADR-0035).
/// Apagado por defecto: sin `enabled = true` el agente no consulta el manifiesto.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct AutoUpdateSection {
    pub enabled: bool,
    pub manifest_url: String,
}

impl Default for AutoUpdateSection {
    fn default() -> Self {
        Self {
            enabled: false,
            manifest_url: DEFAULT_AUTO_UPDATE_MANIFEST_URL.to_string(),
        }
    }
}

impl Default for OtSection {
    fn default() -> Self {
        Self {
            enabled: DEFAULT_OT_ENABLED,
            allowlist_file: None,
            host_key_env: DEFAULT_OT_HOST_KEY_ENV.to_string(),
            host_key_file: PathBuf::from(DEFAULT_OT_HOST_KEY_FILE),
            max_entries: DEFAULT_OT_MAX_ENTRIES,
            cooldown_windows: DEFAULT_OT_COOLDOWN_WINDOWS,
        }
    }
}

/// Colector pasivo de flujos por UDP (NetFlow v5/v9 e IPFIX).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, default)]
pub struct CollectorSection {
    /// El colector es opt-in: sin esto el agente solo captura tráfico local.
    pub enabled: bool,
    /// Interfaz de escucha; `0.0.0.0` acepta exportadores de toda la red.
    pub bind_addr: IpAddr,
    pub listeners: Vec<ListenerSection>,
    /// Templates recordados por cada socket (cache LRU independiente).
    pub template_cache_capacity: usize,
    pub template_cache_ttl_secs: u64,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ListenerSection {
    pub port: u16,
    /// `auto` detecta la versión por datagrama; `v5`, `v9` o `ipfix` la fijan.
    #[serde(default = "default_collector_protocol")]
    pub protocol: String,
}

fn default_collector_protocol() -> String {
    DEFAULT_COLLECTOR_PROTOCOL.to_string()
}

fn default_collector_listeners() -> Vec<ListenerSection> {
    DEFAULT_COLLECTOR_PORTS
        .iter()
        .map(|port| ListenerSection {
            port: *port,
            protocol: default_collector_protocol(),
        })
        .collect()
}

impl Default for CollectorSection {
    fn default() -> Self {
        Self {
            enabled: false,
            bind_addr: IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            listeners: default_collector_listeners(),
            template_cache_capacity: DEFAULT_TEMPLATE_CACHE_CAPACITY,
            template_cache_ttl_secs: DEFAULT_TEMPLATE_CACHE_TTL_SECS,
        }
    }
}

impl AgentConfig {
    /// Lee y valida un `config.toml`, aplicando luego los overrides `SC_*`.
    pub fn load(path: &Path) -> Result<Self, ConfigError> {
        let raw = std::fs::read_to_string(path).map_err(|source| ConfigError::Io {
            path: path.to_path_buf(),
            source,
        })?;
        let mut config = Self::parse(&raw).map_err(|error| match error {
            ConfigError::Parse { source, .. } => ConfigError::Parse {
                path: path.to_path_buf(),
                source,
            },
            other => other,
        })?;
        // Las rutas relativas del config se resuelven contra el directorio del
        // propio archivo: como servicio el CWD es `C:\Windows\System32` y una
        // ruta relativa apuntaría a un lugar inesperado (o a nowhere).
        config.with_env()?;
        // Las rutas del archivo y las que llegan por entorno (`SC_SPOOL_PATH`,
        // `SC_OT_ALLOWLIST_FILE`) se resuelven contra el directorio del config:
        // como servicio el CWD es `C:\Windows\System32` y una ruta relativa
        // apuntaría a un lugar inesperado. El orden importa: primero los
        // overrides, para que también ellos queden absolutos.
        config.resolve_paths_relative_to(path.parent().unwrap_or(Path::new(".")));
        Ok(config)
    }

    /// Convierte a absolutas las rutas relativas del config (`spool.path` y
    /// `privacy.hmac_key_file`) tomándolas como base el directorio indicado.
    pub fn resolve_paths_relative_to(&mut self, base: &Path) {
        fn absolutize(path: &mut PathBuf, base: &Path) {
            if path.is_relative() {
                *path = base.join(&*path);
            }
        }
        absolutize(&mut self.spool.path, base);
        absolutize(&mut self.privacy.hmac_key_file, base);
        if let Some(path) = &mut self.detection.blacklist_file {
            absolutize(path, base);
        }
        if let Some(path) = &mut self.detection.allowlist_file {
            absolutize(path, base);
        }
        if let Some(path) = &mut self.ot.allowlist_file {
            absolutize(path, base);
        }
        absolutize(&mut self.ot.host_key_file, base);
        absolutize(&mut self.discovery.oui_cache, base);
        absolutize(&mut self.discovery.host_key_file, base);
        absolutize(&mut self.discovery.local_db, base);
    }

    /// Parsea TOML sin tocar el filesystem (tests y defaults).
    pub fn parse(raw: &str) -> Result<Self, ConfigError> {
        let config: Self = toml::from_str(raw).map_err(|source| ConfigError::Parse {
            path: PathBuf::from("<memoria>"),
            source,
        })?;
        config.validate()?;
        Ok(config)
    }

    /// Defaults del agente con overrides de entorno (sin archivo).
    pub fn from_env() -> Result<Self, ConfigError> {
        let mut config = Self::default();
        config.with_env()?;
        Ok(config)
    }

    /// Aplica `SC_INGEST_URL`, `SC_SPOOL_PATH`, `SC_SPOOL_MAX_BYTES`, `SC_LOG`,
    /// `SC_ANONYMIZE_HOSTS`, `SC_COLLECTOR_ENABLED` y `SC_COLLECTOR_PORTS`.
    pub fn with_env(&mut self) -> Result<&mut Self, ConfigError> {
        self.with_env_from(|key| std::env::var(key).ok().filter(|v| !v.is_empty()))
    }

    /// Variante testeable: `lookup` devuelve el valor de una variable de entorno.
    pub fn with_env_from(
        &mut self,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<&mut Self, ConfigError> {
        if let Some(url) = lookup("SC_INGEST_URL") {
            self.ingest.url = url;
        }
        if let Some(path) = lookup("SC_SPOOL_PATH") {
            self.spool.path = PathBuf::from(path);
        }
        if let Some(raw) = lookup("SC_SPOOL_MAX_BYTES") {
            self.spool.max_bytes = raw.parse::<u64>().map_err(|_| ConfigError::Invalid {
                field: "SC_SPOOL_MAX_BYTES",
                value: raw,
                expected: "entero en bytes",
            })?;
        }
        if let Some(level) = lookup("SC_LOG") {
            self.log.level = level;
        }
        if let Some(raw) = lookup("SC_ANONYMIZE_HOSTS") {
            self.privacy.anonymize_hosts = parse_bool("SC_ANONYMIZE_HOSTS", &raw)?;
        }
        if let Some(raw) = lookup("SC_COLLECTOR_ENABLED") {
            self.collector.enabled = parse_bool("SC_COLLECTOR_ENABLED", &raw)?;
        }
        if let Some(raw) = lookup("SC_COLLECTOR_PORTS") {
            self.collector.listeners = parse_collector_ports(&raw)?;
        }
        if let Some(raw) = lookup("SC_OT_ENABLED") {
            self.ot.enabled = parse_bool("SC_OT_ENABLED", &raw)?;
        }
        if let Some(path) = lookup("SC_OT_ALLOWLIST_FILE") {
            self.ot.allowlist_file = Some(PathBuf::from(path));
        }
        if let Some(url) = lookup("SC_BLACKLIST_URL") {
            self.detection.blacklist_url = Some(url);
        }
        if let Some(url) = lookup("SC_MANAGED_BLACKLIST_URL") {
            self.detection.managed_blacklist_url = Some(url);
        }
        if let Some(raw) = lookup("SC_BLACKLIST_REFRESH_HOURS") {
            self.detection.blacklist_refresh_hours =
                raw.parse::<u64>().map_err(|_| ConfigError::Invalid {
                    field: "SC_BLACKLIST_REFRESH_HOURS",
                    value: raw,
                    expected: "entero en horas",
                })?;
        }
        if let Some(host) = lookup("SIEM_SYSLOG_HOST") {
            let host = host.trim().to_string();
            self.siem.syslog_host = if host.is_empty() { None } else { Some(host) };
        }
        if let Some(raw) = lookup("SIEM_SYSLOG_PORT") {
            self.siem.syslog_port = raw.parse::<u16>().map_err(|_| ConfigError::Invalid {
                field: "SIEM_SYSLOG_PORT",
                value: raw,
                expected: "puerto TCP 1-65535",
            })?;
        }
        if let Some(raw) = lookup("SIEM_SYSLOG_TLS") {
            self.siem.syslog_tls = parse_bool("SIEM_SYSLOG_TLS", &raw)?;
        }
        if let Some(raw) = lookup("SIEM_ALLOW_PRIVATE") {
            self.siem.allow_private = parse_bool("SIEM_ALLOW_PRIVATE", &raw)?;
        }
        if let Some(raw) = lookup("AUTO_UPDATE_ENABLED") {
            self.auto_update.enabled = parse_bool("AUTO_UPDATE_ENABLED", &raw)?;
        }
        if let Some(url) = lookup("AUTO_UPDATE_MANIFEST_URL") {
            self.auto_update.manifest_url = url.trim().to_string();
        }
        if let Some(raw) = lookup("ML_ENABLED") {
            self.ml.enabled = parse_bool("ML_ENABLED", &raw)?;
        }
        if let Some(path) = lookup("ML_BASELINE_PATH") {
            self.ml.baseline_path = PathBuf::from(path.trim());
        }
        if let Some(raw) = lookup("SC_DISCOVERY_ENABLED") {
            self.discovery.enabled = parse_bool("SC_DISCOVERY_ENABLED", &raw)?;
        }
        if let Some(raw) = lookup("SC_DISCOVERY_MODE") {
            self.discovery.mode = raw.trim().to_ascii_lowercase();
        }
        if let Some(raw) = lookup("SC_DISCOVERY_INTERFACES") {
            self.discovery.interfaces = parse_csv(&raw);
        }
        if let Some(raw) = lookup("SC_DISCOVERY_ACTIVE_SUBNETS") {
            self.discovery.active_subnets = parse_csv(&raw);
        }
        if let Some(path) = lookup("SC_DISCOVERY_OUI_CACHE") {
            self.discovery.oui_cache = PathBuf::from(path.trim());
        }
        if let Some(path) = lookup("SC_DISCOVERY_HOST_KEY_FILE") {
            self.discovery.host_key_file = PathBuf::from(path.trim());
        }
        if let Some(path) = lookup("SC_DISCOVERY_LOCAL_DB") {
            self.discovery.local_db = PathBuf::from(path.trim());
        }
        if let Some(raw) = lookup("SC_DISCOVERY_MAX_DEVICES") {
            self.discovery.max_devices =
                raw.trim()
                    .parse::<usize>()
                    .map_err(|_| ConfigError::Invalid {
                        field: "SC_DISCOVERY_MAX_DEVICES",
                        value: raw,
                        expected: "entero entre 1 y 2048",
                    })?;
        }
        if let Some(raw) = lookup("SC_DISCOVERY_ADVERT_REPORT_HOURS") {
            self.discovery.advert_report_hours =
                raw.trim()
                    .parse::<u64>()
                    .map_err(|_| ConfigError::Invalid {
                        field: "SC_DISCOVERY_ADVERT_REPORT_HOURS",
                        value: raw,
                        expected: "entero en horas mayor que 0",
                    })?;
        }
        self.validate()?;
        Ok(self)
    }

    /// Precedencia de CLI sobre archivo y entorno. Elegir puertos por CLI
    /// habilita el colector salvo que `enabled` diga explícitamente lo contrario.
    pub fn with_collector_cli(
        &mut self,
        enabled: Option<bool>,
        ports: &[u16],
    ) -> Result<&mut Self, ConfigError> {
        if let Some(enabled) = enabled {
            self.collector.enabled = enabled;
        }
        if !ports.is_empty() {
            self.collector.listeners = ports
                .iter()
                .map(|port| ListenerSection {
                    port: *port,
                    protocol: default_collector_protocol(),
                })
                .collect();
            if enabled.is_none() {
                self.collector.enabled = true;
            }
        }
        self.validate()?;
        Ok(self)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.ingest.url.trim().is_empty() {
            return Err(ConfigError::Invalid {
                field: "ingest.url",
                value: self.ingest.url.clone(),
                expected: "URL http(s) del endpoint de ingest",
            });
        }
        let url = self.ingest.url.trim();
        let authority = url
            .split_once("://")
            .map(|(_, rest)| rest)
            .unwrap_or(url)
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("");
        if authority.contains('@') {
            return Err(ConfigError::Invalid {
                field: "ingest.url",
                value: url.to_string(),
                expected: "URL sin userinfo (user:pass@host)",
            });
        }
        if !(url.starts_with("https://") || is_loopback_http(url)) {
            return Err(ConfigError::Invalid {
                field: "ingest.url",
                value: self.ingest.url.clone(),
                expected: "URL https:// (http:// solo para loopback en desarrollo)",
            });
        }
        if self.ingest.token_env.trim().is_empty() {
            return Err(ConfigError::Invalid {
                field: "ingest.token_env",
                value: self.ingest.token_env.clone(),
                expected: "nombre de una variable de entorno",
            });
        }
        let compression = self.ingest.compression.to_ascii_lowercase();
        if !SUPPORTED_COMPRESSION.contains(&compression.as_str()) {
            return Err(ConfigError::Invalid {
                field: "ingest.compression",
                value: self.ingest.compression.clone(),
                expected: "gzip (el cliente aún no envía zstd)",
            });
        }
        if self.spool.max_bytes == 0 {
            return Err(ConfigError::Invalid {
                field: "spool.max_bytes",
                value: self.spool.max_bytes.to_string(),
                expected: "cota mayor que 0",
            });
        }
        if self.spool.max_age_days == 0 {
            return Err(ConfigError::Invalid {
                field: "spool.max_age_days",
                value: self.spool.max_age_days.to_string(),
                expected: "retención de al menos 1 día",
            });
        }
        if self.log.level.trim().is_empty() {
            return Err(ConfigError::Invalid {
                field: "log.level",
                value: self.log.level.clone(),
                expected: "filtro de tracing (info, debug, sc_sync=debug…)",
            });
        }
        if self.privacy.hmac_key_env.trim().is_empty() {
            return Err(ConfigError::Invalid {
                field: "privacy.hmac_key_env",
                value: self.privacy.hmac_key_env.clone(),
                expected: "nombre de una variable de entorno",
            });
        }
        if self.privacy.hmac_key_file.as_os_str().is_empty() {
            return Err(ConfigError::Invalid {
                field: "privacy.hmac_key_file",
                value: self.privacy.hmac_key_file.display().to_string(),
                expected: "ruta para persistir la clave HMAC",
            });
        }
        if self.siem.syslog_port == 0 {
            return Err(ConfigError::Invalid {
                field: "siem.syslog_port",
                value: self.siem.syslog_port.to_string(),
                expected: "puerto TCP 1-65535",
            });
        }
        if let Some(host) = &self.siem.syslog_host {
            if host.trim().is_empty() || host.contains(char::is_whitespace) {
                return Err(ConfigError::Invalid {
                    field: "siem.syslog_host",
                    value: host.clone(),
                    expected: "host o IP del receptor syslog",
                });
            }
        }
        validate_public_https_url("auto_update.manifest_url", &self.auto_update.manifest_url)?;
        if self.ml.baseline_path.as_os_str().is_empty() {
            return Err(ConfigError::Invalid {
                field: "ml.baseline_path",
                value: self.ml.baseline_path.display().to_string(),
                expected: "ruta del SQLite de línea base",
            });
        }
        self.validate_detection()?;
        self.validate_collector()?;
        // La validación OT y la de descubrimiento son aislables: un error aquí
        // deshabilita la función pero no aborta el arranque. Se exponen vía
        // `validate_ot()` y `validate_discovery()`.
        Ok(())
    }

    fn validate_detection(&self) -> Result<(), ConfigError> {
        let positive = [
            (
                "detection.port_scan_min_ports",
                u64::from(self.detection.port_scan_min_ports),
            ),
            (
                "detection.port_scan_min_connections",
                self.detection.port_scan_min_connections,
            ),
            (
                "detection.port_scan_max_connections_per_port",
                self.detection.port_scan_max_connections_per_port,
            ),
            (
                "detection.inbound_scan_min_ports",
                u64::from(self.detection.inbound_scan_min_ports),
            ),
            (
                "detection.inbound_scan_min_connections",
                self.detection.inbound_scan_min_connections,
            ),
            (
                "detection.inbound_scan_max_connections_per_port",
                self.detection.inbound_scan_max_connections_per_port,
            ),
            ("detection.dns_min_queries", self.detection.dns_min_queries),
            ("detection.dns_min_bytes", self.detection.dns_min_bytes),
            (
                "detection.dns_min_avg_bytes",
                self.detection.dns_min_avg_bytes,
            ),
            (
                "detection.volume_min_bytes",
                self.detection.volume_min_bytes,
            ),
            ("detection.min_drops", self.detection.min_drops),
            (
                "detection.min_parse_errors",
                self.detection.min_parse_errors,
            ),
        ];
        for (field, value) in positive {
            if value == 0 {
                return Err(ConfigError::Invalid {
                    field,
                    value: "0".to_string(),
                    expected: "un entero mayor que 0",
                });
            }
        }
        if !self.detection.drop_ratio_percent.is_finite()
            || self.detection.drop_ratio_percent <= 0.0
            || self.detection.drop_ratio_percent > 100.0
        {
            return Err(ConfigError::Invalid {
                field: "detection.drop_ratio_percent",
                value: self.detection.drop_ratio_percent.to_string(),
                expected: "un porcentaje mayor que 0 y menor o igual a 100",
            });
        }
        // Refresco periódico: la cadencia upstream es 2 h (§13); un valor menor
        // no aporta y solo genera tráfico inútil.
        if self.detection.blacklist_refresh_hours > 0 && self.detection.blacklist_refresh_hours < 2
        {
            return Err(ConfigError::Invalid {
                field: "detection.blacklist_refresh_hours",
                value: self.detection.blacklist_refresh_hours.to_string(),
                expected: "0 (solo al arrancar) o al menos 2 horas",
            });
        }
        // blacklist_url y managed_blacklist_url: solo HTTPS y host público.
        if let Some(url) = &self.detection.blacklist_url {
            validate_public_https_url("detection.blacklist_url", url)?;
        }
        if let Some(url) = &self.detection.managed_blacklist_url {
            validate_public_https_url("detection.managed_blacklist_url", url)?;
        }
        Ok(())
    }

    fn validate_collector(&self) -> Result<(), ConfigError> {
        if self.collector.enabled && self.collector.listeners.is_empty() {
            return Err(ConfigError::Invalid {
                field: "collector.listeners",
                value: "[]".to_string(),
                expected: "al menos un puerto cuando el colector está habilitado",
            });
        }
        let mut seen = std::collections::HashSet::new();
        for listener in &self.collector.listeners {
            if listener.port < MIN_COLLECTOR_PORT {
                return Err(ConfigError::Invalid {
                    field: "collector.listeners.port",
                    value: listener.port.to_string(),
                    expected: "puerto entre 1024 y 65535",
                });
            }
            if !seen.insert(listener.port) {
                return Err(ConfigError::Invalid {
                    field: "collector.listeners.port",
                    value: listener.port.to_string(),
                    expected: "puertos distintos (un socket por puerto)",
                });
            }
            let protocol = listener.protocol.to_ascii_lowercase();
            if !COLLECTOR_PROTOCOLS.contains(&protocol.as_str()) {
                return Err(ConfigError::Invalid {
                    field: "collector.listeners.protocol",
                    value: listener.protocol.clone(),
                    expected: "auto, v5, v9 o ipfix",
                });
            }
        }
        if self.collector.template_cache_capacity == 0 {
            return Err(ConfigError::Invalid {
                field: "collector.template_cache_capacity",
                value: "0".to_string(),
                expected: "capacidad mayor que 0",
            });
        }
        if self.collector.template_cache_ttl_secs == 0 {
            return Err(ConfigError::Invalid {
                field: "collector.template_cache_ttl_secs",
                value: "0".to_string(),
                expected: "TTL de al menos 1 segundo",
            });
        }
        Ok(())
    }

    /// Valida la sección OT de forma aislable: un error aquí deshabilita OT
    /// pero no aborta el arranque del agente (ADR-0026 §9.1).
    pub fn validate_ot(&self) -> Result<(), ConfigError> {
        if self.ot.host_key_env.trim().is_empty() {
            return Err(ConfigError::Invalid {
                field: "ot.host_key_env",
                value: self.ot.host_key_env.clone(),
                expected: "nombre de una variable de entorno",
            });
        }
        if self.ot.host_key_file.as_os_str().is_empty() {
            return Err(ConfigError::Invalid {
                field: "ot.host_key_file",
                value: self.ot.host_key_file.display().to_string(),
                expected: "ruta para persistir la clave HMAC OT",
            });
        }
        if self.ot.max_entries == 0 || self.ot.max_entries > 64 {
            return Err(ConfigError::Invalid {
                field: "ot.max_entries",
                value: self.ot.max_entries.to_string(),
                expected: "un entero entre 1 y 64 (MAX_ALLOWLIST_ENTRIES)",
            });
        }
        if self.ot.enabled && self.ot.allowlist_file.is_none() {
            return Err(ConfigError::Invalid {
                field: "ot.allowlist_file",
                value: "<ausente>".to_string(),
                expected: "ruta al archivo de allowlist cuando OT está habilitado",
            });
        }
        if let Some(path) = &self.ot.allowlist_file {
            if path.as_os_str().is_empty() {
                return Err(ConfigError::Invalid {
                    field: "ot.allowlist_file",
                    value: path.display().to_string(),
                    expected: "ruta no vacía al archivo de allowlist",
                });
            }
        }
        Ok(())
    }

    /// Valida la sección de descubrimiento de forma aislable. Un valor fuera
    /// de rango o un modo desconocido deshabilita descubrimiento sin abortar el
    /// agente; el runtime publica el error en `/status`.
    pub fn validate_discovery(&self) -> Result<(), ConfigError> {
        let mode = self.discovery.mode.trim().to_ascii_lowercase();
        if !DISCOVERY_MODES.contains(&mode.as_str()) {
            return Err(ConfigError::Invalid {
                field: "discovery.mode",
                value: self.discovery.mode.clone(),
                expected: "passive o active",
            });
        }
        if mode == "active" && self.discovery.active_subnets.is_empty() {
            return Err(ConfigError::Invalid {
                field: "discovery.active_subnets",
                value: "[]".to_string(),
                expected: "allowlist IT explícita y no vacía cuando mode = active (ADR-0041)",
            });
        }
        for iface in &self.discovery.interfaces {
            if !iface.starts_with(DISCOVERY_INTERFACE_PREFIX) || !iface.ends_with('}') {
                return Err(ConfigError::Invalid {
                    field: "discovery.interfaces",
                    value: iface.clone(),
                    expected: "\\Device\\NPF_{GUID}",
                });
            }
        }
        if self.discovery.host_key_env.trim().is_empty() {
            return Err(ConfigError::Invalid {
                field: "discovery.host_key_env",
                value: self.discovery.host_key_env.clone(),
                expected: "nombre de una variable de entorno",
            });
        }
        if self.discovery.host_key_file.as_os_str().is_empty() {
            return Err(ConfigError::Invalid {
                field: "discovery.host_key_file",
                value: self.discovery.host_key_file.display().to_string(),
                expected: "ruta para persistir la clave HMAC de descubrimiento",
            });
        }
        if self.discovery.oui_cache.as_os_str().is_empty() {
            return Err(ConfigError::Invalid {
                field: "discovery.oui_cache",
                value: self.discovery.oui_cache.display().to_string(),
                expected: "ruta de la caché del registro OUI",
            });
        }
        if self.discovery.local_db.as_os_str().is_empty() {
            return Err(ConfigError::Invalid {
                field: "discovery.local_db",
                value: self.discovery.local_db.display().to_string(),
                expected: "ruta del SQLite local del inventario",
            });
        }
        if self.discovery.max_devices == 0 || self.discovery.max_devices > 2048 {
            return Err(ConfigError::Invalid {
                field: "discovery.max_devices",
                value: self.discovery.max_devices.to_string(),
                expected: "un entero entre 1 y 2048",
            });
        }
        if self.discovery.advert_report_hours == 0 {
            return Err(ConfigError::Invalid {
                field: "discovery.advert_report_hours",
                value: "0".to_string(),
                expected: "un entero mayor que 0",
            });
        }
        Ok(())
    }

    /// `true` solo si descubrimiento está habilitado, tiene interfaces
    /// explícitas y la sección valida. `interfaces` vacío nunca significa
    /// «todas»: queda deshabilitado con aviso.
    pub fn discovery_effective_enabled(&self) -> bool {
        self.discovery.enabled
            && !self.discovery.interfaces.is_empty()
            && self.validate_discovery().is_ok()
    }

    /// Resuelve la clave HMAC propia de descubrimiento (nunca reutiliza
    /// `SC_HMAC_KEY` ni `SC_OT_HMAC_KEY`).
    pub fn resolve_discovery_hmac_key(&self) -> Result<ResolvedHmacKey, ConfigError> {
        self.resolve_discovery_hmac_key_from(|key| {
            std::env::var(key).ok().filter(|value| !value.is_empty())
        })
    }

    /// Variante testeable de `resolve_discovery_hmac_key`.
    pub fn resolve_discovery_hmac_key_from(
        &self,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<ResolvedHmacKey, ConfigError> {
        resolve_hmac_key_parts(
            &self.discovery.host_key_env,
            &self.discovery.host_key_file,
            "discovery.host_key_file",
            lookup,
        )
    }

    /// Resuelve la clave HMAC de `host_mark` (nunca se registra su valor).
    ///
    /// Precedencia: variable de entorno nombrada por `privacy.hmac_key_env` →
    /// archivo `privacy.hmac_key_file` → clave aleatoria nueva persistida.
    pub fn resolve_hmac_key(&self) -> Result<ResolvedHmacKey, ConfigError> {
        self.resolve_hmac_key_from(|key| std::env::var(key).ok().filter(|value| !value.is_empty()))
    }

    /// Variante testeable: `lookup` devuelve el valor de una variable de entorno.
    pub fn resolve_hmac_key_from(
        &self,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<ResolvedHmacKey, ConfigError> {
        resolve_hmac_key_parts(
            &self.privacy.hmac_key_env,
            &self.privacy.hmac_key_file,
            "privacy.hmac_key_file",
            lookup,
        )
    }

    /// Resuelve la clave HMAC OT de `host_key` (derivación independiente de IT).
    pub fn resolve_ot_hmac_key(&self) -> Result<ResolvedHmacKey, ConfigError> {
        self.resolve_ot_hmac_key_from(|key| {
            std::env::var(key).ok().filter(|value| !value.is_empty())
        })
    }

    /// Variante testeable de `resolve_ot_hmac_key`.
    pub fn resolve_ot_hmac_key_from(
        &self,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<ResolvedHmacKey, ConfigError> {
        resolve_hmac_key_parts(
            &self.ot.host_key_env,
            &self.ot.host_key_file,
            "ot.host_key_file",
            lookup,
        )
    }

    /// Resuelve el token desde `ingest.token_env`. El valor no se registra en logs.
    pub fn resolve_token(&self) -> Result<String, ConfigError> {
        self.resolve_token_from(|key| std::env::var(key).ok())
    }

    pub fn resolve_token_from(
        &self,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<String, ConfigError> {
        lookup(&self.ingest.token_env)
            .filter(|token| !token.trim().is_empty())
            .ok_or_else(|| ConfigError::MissingToken(self.ingest.token_env.clone()))
    }
}

/// `http://` solo se acepta cuando el host es loopback real (`localhost`,
/// `127.0.0.0/8` o `::1`); el Bearer nunca debe viajar en claro fuera de la máquina.
fn is_loopback_http(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    // `http://localhost:8080@evil.com/` tiene userinfo: el host real es
    // `evil.com`. Rechazarlo evita enviar el Bearer por HTTP a un tercero.
    if authority.contains('@') {
        return false;
    }
    let host = if let Some(bracketed) = authority.strip_prefix('[') {
        bracketed.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<IpAddr>()
        .map(|address| address.is_loopback())
        .unwrap_or(false)
}

/// `true` si la dirección no es enrutable públicamente: loopback, privada,
/// link-local, CGNAT (100.64.0.0/10), multicast, reservada, o una IPv6
/// única/link-local/mapeada a una de esas. Se usa para descargar feeds y para
/// el webhook: un host que resuelve aquí apuntaría a la red del propio nodo.
fn is_non_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || octets[0] == 0
                || (octets[0] == 100 && (octets[1] & 0b1100_0000) == 64)
                || octets[0] >= 240
        }
        IpAddr::V6(v6) => {
            let segments = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                // fc00::/7 (unique local) y fe80::/10 (link-local).
                || (segments[0] & 0xfe00) == 0xfc00
                || (segments[0] & 0xffc0) == 0xfe80
                || v6.to_ipv4_mapped()
                    .is_some_and(|v4| is_non_public_ip(IpAddr::V4(v4)))
        }
    }
}

/// Exige `https://`, sin userinfo y con un host que no sea loopback, ni un
/// rango privado, link-local, CGNAT, multicast o reservado. No resuelve DNS:
/// el redirect y la resolución se controlan en la descarga (`main.rs`).
fn validate_public_https_url(field: &'static str, url: &str) -> Result<(), ConfigError> {
    let url = url.trim();
    if !url.starts_with("https://") {
        return Err(ConfigError::Invalid {
            field,
            value: url.to_string(),
            expected: "URL https:// (sin loopback ni direcciones privadas)",
        });
    }
    let authority = url
        .strip_prefix("https://")
        .unwrap_or(url)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if authority.contains('@') {
        return Err(ConfigError::Invalid {
            field,
            value: url.to_string(),
            expected: "URL sin userinfo (user:pass@host)",
        });
    }
    let host = if let Some(bracketed) = authority.strip_prefix('[') {
        bracketed.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return Err(ConfigError::Invalid {
            field,
            value: url.to_string(),
            expected: "URL con host explícito",
        });
    }
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") {
        return Err(ConfigError::Invalid {
            field,
            value: url.to_string(),
            expected: "host público (no loopback)",
        });
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_non_public_ip(ip) {
            return Err(ConfigError::Invalid {
                field,
                value: url.to_string(),
                expected: "host público (no loopback, privado, link-local ni reservado)",
            });
        }
    }
    Ok(())
}

/// `a,b` → lista sin espacios ni entradas vacías (para listas de entorno).
fn parse_csv(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_string)
        .collect()
}

fn parse_bool(field: &'static str, raw: &str) -> Result<bool, ConfigError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Ok(true),
        "0" | "false" | "no" | "off" => Ok(false),
        _ => Err(ConfigError::Invalid {
            field,
            value: raw.to_string(),
            expected: "true o false",
        }),
    }
}

/// `2055,4739` → listeners con detección automática de protocolo.
fn parse_collector_ports(raw: &str) -> Result<Vec<ListenerSection>, ConfigError> {
    let mut listeners = Vec::new();
    for item in raw.split(',') {
        let item = item.trim();
        let port = item.parse::<u16>().map_err(|_| ConfigError::Invalid {
            field: "SC_COLLECTOR_PORTS",
            value: raw.to_string(),
            expected: "puertos UDP separados por coma, p. ej. 2055,4739",
        })?;
        listeners.push(ListenerSection {
            port,
            protocol: default_collector_protocol(),
        });
    }
    if listeners.is_empty() {
        return Err(ConfigError::Invalid {
            field: "SC_COLLECTOR_PORTS",
            value: raw.to_string(),
            expected: "al menos un puerto",
        });
    }
    Ok(listeners)
}

/// Clave nueva con entropía del CSPRNG del sistema (dos UUID v4).
fn random_hmac_key() -> Vec<u8> {
    let mut key = Vec::with_capacity(HMAC_KEY_LEN);
    key.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    key.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    key
}

/// Crea el archivo sin truncar uno existente; en Unix queda solo para el usuario.
fn write_new_key_file(path: &Path, key: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(key)?;
    file.sync_all()
}

/// Resuelve una clave HMAC a partir de un nombre de variable de entorno y una
/// ruta de archivo, con la misma precedencia que `resolve_hmac_key`:
/// env → archivo existente → clave nueva persistida.
fn resolve_hmac_key_parts(
    env_name: &str,
    file_path: &Path,
    field: &'static str,
    lookup: impl Fn(&str) -> Option<String>,
) -> Result<ResolvedHmacKey, ConfigError> {
    if let Some(value) = lookup(env_name) {
        return Ok(ResolvedHmacKey {
            key: value.into_bytes(),
            generated: false,
            path: None,
        });
    }

    let path = file_path;
    match std::fs::read(path) {
        Ok(bytes) if !bytes.is_empty() => Ok(ResolvedHmacKey {
            key: bytes,
            generated: false,
            path: Some(path.to_path_buf()),
        }),
        Ok(_) => Err(ConfigError::Invalid {
            field,
            value: path.display().to_string(),
            expected: "archivo no vacío con la clave HMAC",
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let key = random_hmac_key();
            match write_new_key_file(path, &key) {
                Ok(()) => Ok(ResolvedHmacKey {
                    key,
                    generated: true,
                    path: Some(path.to_path_buf()),
                }),
                Err(write_error) if write_error.kind() == std::io::ErrorKind::AlreadyExists => {
                    let bytes = std::fs::read(path).map_err(|source| ConfigError::Io {
                        path: path.to_path_buf(),
                        source,
                    })?;
                    if bytes.is_empty() {
                        return Err(ConfigError::Invalid {
                            field,
                            value: path.display().to_string(),
                            expected: "archivo no vacío con la clave HMAC",
                        });
                    }
                    Ok(ResolvedHmacKey {
                        key: bytes,
                        generated: false,
                        path: Some(path.to_path_buf()),
                    })
                }
                Err(source) => Err(ConfigError::Io {
                    path: path.to_path_buf(),
                    source,
                }),
            }
        }
        Err(source) => Err(ConfigError::Io {
            path: path.to_path_buf(),
            source,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_toml() -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../config/sc-agent.toml.sample");
        std::fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("no se pudo leer {}: {error}", path.display()))
    }

    #[test]
    fn log_file_es_optativo_y_se_lee_cuando_se_define() {
        let toml =
            "[log]\nlevel = \"debug\"\nfile = \"C:/ProgramData/SC-Sentinel/logs/agent.log\"\n";
        let config = AgentConfig::parse(toml).expect("config con log.file válido");
        assert_eq!(config.log.level, "debug");
        assert_eq!(
            config.log.file.as_deref(),
            Some(Path::new("C:/ProgramData/SC-Sentinel/logs/agent.log"))
        );

        // Sin `file` (el sample y el default): log a stdout (modo CLI).
        let default = LogSection::default();
        assert_eq!(default.level, "info");
        assert!(default.file.is_none());
    }

    #[test]
    fn parsea_el_config_de_ejemplo() {
        let config = AgentConfig::parse(&sample_toml()).expect("sample válido");
        assert_eq!(
            config.ingest.url,
            "https://sc-sentinel.vercel.app/api/ingest"
        );
        assert_eq!(config.ingest.token_env, "SC_INGEST_TOKEN");
        assert_eq!(config.ingest.compression, "gzip");
        // Las rutas relativas del sample se resuelven contra el directorio del
        // config.toml (`agent/config/`): el spool vive en `agent/spool/` y la
        // clave HMAC junto al propio config.
        assert_eq!(config.spool.path, PathBuf::from("../spool/sc-spool.sqlite"));
        assert_eq!(config.spool.max_bytes, 524_288_000);
        assert_eq!(config.spool.max_age_days, 7);
        assert_eq!(config.log.level, "info");
        assert_eq!(config.privacy.hmac_key_env, "SC_HMAC_KEY");
        assert_eq!(config.privacy.hmac_key_file, PathBuf::from("./.host-key"));
        assert!(config.detection.enabled);
        assert_eq!(config.detection.port_scan_min_ports, 20);
        assert_eq!(config.detection.port_scan_min_connections, 20);
        assert_eq!(config.detection.port_scan_max_connections_per_port, 3);
        assert!(config.detection.inbound_scan_enabled);
        assert_eq!(config.detection.inbound_scan_min_ports, 20);
        assert_eq!(config.detection.inbound_scan_min_connections, 20);
        assert_eq!(config.detection.inbound_scan_max_connections_per_port, 3);
        assert_eq!(config.detection.dns_min_queries, 100);
        assert_eq!(config.detection.dns_min_bytes, 65_536);
        assert_eq!(config.detection.dns_min_avg_bytes, 100);
        assert_eq!(config.detection.volume_min_bytes, 104_857_600);
        assert_eq!(config.detection.drop_ratio_percent, 5.0);
        assert_eq!(config.detection.min_drops, 100);
        assert_eq!(config.detection.min_parse_errors, 10);
        assert!(config.collector.enabled);
        assert_eq!(
            config.collector.bind_addr,
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
        assert_eq!(config.collector.listeners.len(), 4);
        assert_eq!(config.collector.listeners[0].port, 2055);
        assert_eq!(config.collector.listeners[0].protocol, "auto");
        assert_eq!(config.collector.template_cache_capacity, 10_000);
        assert_eq!(config.collector.template_cache_ttl_secs, 3_600);
    }

    #[test]
    fn sin_secciones_usa_defaults() {
        let config = AgentConfig::parse("").expect("vacío es válido");
        assert_eq!(config, AgentConfig::default());
        assert_eq!(config.ingest.url, DEFAULT_INGEST_URL);
        assert_eq!(config.spool.max_age_days, 7);
        assert!(config.detection.enabled);
        assert!(config.detection.blacklist_file.is_none());
        assert_eq!(config.detection.port_scan_min_ports, 20);
        assert_eq!(config.detection.port_scan_min_connections, 20);
        assert_eq!(config.detection.port_scan_max_connections_per_port, 3);
        assert!(config.detection.inbound_scan_enabled);
        assert_eq!(config.detection.inbound_scan_min_ports, 20);
        assert_eq!(config.detection.inbound_scan_min_connections, 20);
        assert_eq!(config.detection.inbound_scan_max_connections_per_port, 3);
        assert_eq!(config.detection.dns_min_queries, 100);
        assert_eq!(config.detection.dns_min_bytes, 65_536);
        assert_eq!(config.detection.dns_min_avg_bytes, 100);
        assert_eq!(config.detection.volume_min_bytes, 104_857_600);
        assert_eq!(config.detection.drop_ratio_percent, 5.0);
        assert_eq!(config.detection.min_drops, 100);
        assert_eq!(config.detection.min_parse_errors, 10);
    }

    #[test]
    fn la_blacklist_configurada_se_resuelve_contra_el_config() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        std::fs::write(
            &config_path,
            b"[detection]\nblacklist_file = \"config/blacklist.txt\"\n",
        )
        .expect("escribe config");

        let config = AgentConfig::load(&config_path).expect("config válido");
        assert!(config.detection.enabled);
        assert_eq!(
            config.detection.blacklist_file,
            Some(dir.path().join("config").join("blacklist.txt"))
        );
    }

    #[test]
    fn parsea_umbrales_de_deteccion_desde_toml() {
        let config = AgentConfig::parse(
            r#"
            [detection]
            enabled = false
            port_scan_min_ports = 8
            port_scan_min_connections = 9
            port_scan_max_connections_per_port = 4
            inbound_scan_enabled = false
            inbound_scan_min_ports = 10
            inbound_scan_min_connections = 11
            inbound_scan_max_connections_per_port = 5
            dns_min_queries = 12
            dns_min_bytes = 13
            dns_min_avg_bytes = 14
            volume_min_bytes = 15
            drop_ratio_percent = 2.5
            min_drops = 16
            min_parse_errors = 17
            "#,
        )
        .expect("umbrales válidos");

        assert!(!config.detection.enabled);
        assert_eq!(config.detection.port_scan_min_ports, 8);
        assert_eq!(config.detection.port_scan_min_connections, 9);
        assert_eq!(config.detection.port_scan_max_connections_per_port, 4);
        assert!(!config.detection.inbound_scan_enabled);
        assert_eq!(config.detection.inbound_scan_min_ports, 10);
        assert_eq!(config.detection.inbound_scan_min_connections, 11);
        assert_eq!(config.detection.inbound_scan_max_connections_per_port, 5);
        assert_eq!(config.detection.dns_min_queries, 12);
        assert_eq!(config.detection.dns_min_bytes, 13);
        assert_eq!(config.detection.dns_min_avg_bytes, 14);
        assert_eq!(config.detection.volume_min_bytes, 15);
        assert_eq!(config.detection.drop_ratio_percent, 2.5);
        assert_eq!(config.detection.min_drops, 16);
        assert_eq!(config.detection.min_parse_errors, 17);
    }

    #[test]
    fn rechaza_umbrales_de_deteccion_invalidos() {
        for (raw, field) in [
            ("port_scan_min_ports = 0", "detection.port_scan_min_ports"),
            (
                "port_scan_min_connections = 0",
                "detection.port_scan_min_connections",
            ),
            (
                "port_scan_max_connections_per_port = 0",
                "detection.port_scan_max_connections_per_port",
            ),
            (
                "inbound_scan_min_ports = 0",
                "detection.inbound_scan_min_ports",
            ),
            (
                "inbound_scan_min_connections = 0",
                "detection.inbound_scan_min_connections",
            ),
            (
                "inbound_scan_max_connections_per_port = 0",
                "detection.inbound_scan_max_connections_per_port",
            ),
            ("dns_min_queries = 0", "detection.dns_min_queries"),
            ("dns_min_bytes = 0", "detection.dns_min_bytes"),
            ("dns_min_avg_bytes = 0", "detection.dns_min_avg_bytes"),
            ("volume_min_bytes = 0", "detection.volume_min_bytes"),
            ("drop_ratio_percent = 0.0", "detection.drop_ratio_percent"),
            ("drop_ratio_percent = 101.0", "detection.drop_ratio_percent"),
            ("min_drops = 0", "detection.min_drops"),
            ("min_parse_errors = 0", "detection.min_parse_errors"),
        ] {
            let toml = format!("[detection]\n{raw}\n");
            let error = AgentConfig::parse(&toml).expect_err("umbral inválido");
            assert!(
                matches!(error, ConfigError::Invalid { field: f, .. } if f == field),
                "se esperaba {field} para {raw}, se obtuvo {error}"
            );
        }
    }

    #[test]
    fn rechaza_compresion_no_soportada() {
        let error = AgentConfig::parse("[ingest]\ncompression = \"lz4\"\n").expect_err("inválido");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ingest.compression",
                ..
            }
        ));
    }

    #[test]
    fn rechaza_url_sin_esquema() {
        let error = AgentConfig::parse("[ingest]\nurl = \"sc-sentinel.vercel.app\"\n")
            .expect_err("inválido");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ingest.url",
                ..
            }
        ));
    }

    #[test]
    fn rechaza_http_fuera_de_loopback() {
        for url in [
            "http://sc-sentinel.example.com/api/ingest",
            "http://10.0.0.5/api/ingest",
        ] {
            let raw = format!("[ingest]\nurl = \"{url}\"\n");
            let error = AgentConfig::parse(&raw).expect_err("HTTP público inválido");
            assert!(matches!(
                error,
                ConfigError::Invalid {
                    field: "ingest.url",
                    ..
                }
            ));
        }
    }

    #[test]
    fn rechaza_host_que_solo_parece_loopback() {
        let error = AgentConfig::parse("[ingest]\nurl = \"http://127.evil.example/api/ingest\"\n")
            .expect_err("host no loopback");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ingest.url",
                ..
            }
        ));
    }

    #[test]
    fn acepta_http_loopback_para_desarrollo() {
        for url in [
            "http://localhost:8080/api/ingest",
            "http://127.0.0.1:9999/api/ingest",
            "http://[::1]:8080/api/ingest",
        ] {
            let raw = format!("[ingest]\nurl = \"{url}\"\n");
            let config = AgentConfig::parse(&raw).expect("loopback permitido");
            assert_eq!(config.ingest.url, url);
        }
    }

    #[test]
    fn rechaza_userinfo_en_la_url_de_ingest() {
        // `localhost` como userinfo no es el host: el Bearer viajaría a evil.com.
        for url in [
            "http://localhost:8080@evil.com/api/ingest",
            "http://localhost@evil.com/api/ingest",
            "https://user@localhost:8080/api/ingest",
        ] {
            let raw = format!("[ingest]\nurl = \"{url}\"\n");
            let error = AgentConfig::parse(&raw).expect_err("userinfo rechazado");
            assert!(matches!(
                error,
                ConfigError::Invalid {
                    field: "ingest.url",
                    ..
                }
            ));
        }
    }

    #[test]
    fn rechaza_claves_desconocidas() {
        let error = AgentConfig::parse("[ingest]\nendpont = \"x\"\n").expect_err("typo");
        assert!(matches!(error, ConfigError::Parse { .. }));
    }

    #[test]
    fn parsea_el_sample_del_colector() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../config/sc-agent-collector.toml.sample");
        let raw = std::fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("no se pudo leer {}: {error}", path.display()));
        let config = AgentConfig::parse(&raw).expect("sample del colector válido");

        assert!(config.collector.enabled);
        assert_eq!(
            config.collector.bind_addr,
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
        assert_eq!(
            config
                .collector
                .listeners
                .iter()
                .map(|listener| (listener.port, listener.protocol.as_str()))
                .collect::<Vec<_>>(),
            vec![(2055, "auto"), (4739, "auto")]
        );
        assert_eq!(config.collector.template_cache_capacity, 10_000);
        assert_eq!(config.collector.template_cache_ttl_secs, 3_600);
    }

    #[test]
    fn colector_deshabilitado_por_defecto() {
        let config = AgentConfig::default();
        assert!(!config.collector.enabled);
        assert_eq!(config.collector.listeners.len(), 2);
        assert_eq!(config.collector.listeners[0].port, 2055);
        assert_eq!(config.collector.listeners[1].port, 4739);
    }

    #[test]
    fn rechaza_puerto_de_colector_por_debajo_de_1024() {
        let error =
            AgentConfig::parse("[collector]\nenabled = true\nlisteners = [{ port = 514 }]\n")
                .expect_err("puerto privilegiado");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "collector.listeners.port",
                ..
            }
        ));
    }

    #[test]
    fn rechaza_protocolo_de_colector_desconocido() {
        let error = AgentConfig::parse(
            "[collector]\nlisteners = [{ port = 2055, protocol = \"sflow\" }]\n",
        )
        .expect_err("protocolo no soportado");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "collector.listeners.protocol",
                ..
            }
        ));
    }

    #[test]
    fn rechaza_puertos_duplicados_y_lista_vacia_habilitada() {
        let duplicated =
            AgentConfig::parse("[collector]\nlisteners = [{ port = 2055 }, { port = 2055 }]\n")
                .expect_err("puerto repetido");
        assert!(matches!(
            duplicated,
            ConfigError::Invalid {
                field: "collector.listeners.port",
                ..
            }
        ));

        let empty = AgentConfig::parse("[collector]\nenabled = true\nlisteners = []\n")
            .expect_err("sin listeners");
        assert!(matches!(
            empty,
            ConfigError::Invalid {
                field: "collector.listeners",
                ..
            }
        ));
    }

    #[test]
    fn overrides_de_entorno_del_colector() {
        let mut config = AgentConfig::default();
        config
            .with_env_from(|key| match key {
                "SC_COLLECTOR_ENABLED" => Some("yes".to_string()),
                "SC_COLLECTOR_PORTS" => Some("9995, 9996".to_string()),
                _ => None,
            })
            .expect("overrides válidos");

        assert!(config.collector.enabled);
        assert_eq!(config.collector.listeners.len(), 2);
        assert_eq!(config.collector.listeners[1].port, 9996);
        assert_eq!(config.collector.listeners[1].protocol, "auto");
    }

    #[test]
    fn puertos_invalidos_por_entorno_son_error_claro() {
        let error = AgentConfig::default()
            .with_env_from(|key| (key == "SC_COLLECTOR_PORTS").then(|| "2055,abc".to_string()))
            .expect_err("puerto no numérico");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "SC_COLLECTOR_PORTS",
                ..
            }
        ));
    }

    #[test]
    fn la_cli_habilita_el_colector_al_elegir_puertos() {
        let mut config = AgentConfig::default();
        config
            .with_collector_cli(None, &[2055, 4739])
            .expect("puertos válidos");

        assert!(config.collector.enabled);
        assert_eq!(
            config
                .collector
                .listeners
                .iter()
                .map(|listener| listener.port)
                .collect::<Vec<_>>(),
            vec![2055, 4739]
        );
    }

    #[test]
    fn la_cli_puede_deshabilitar_lo_que_el_archivo_habilita() {
        let mut config = AgentConfig::parse(&sample_toml()).expect("sample válido");
        assert!(config.collector.enabled);
        config
            .with_collector_cli(Some(false), &[])
            .expect("deshabilitar");
        assert!(!config.collector.enabled);
    }

    #[test]
    fn la_cli_valida_los_puertos() {
        let error = AgentConfig::default()
            .with_collector_cli(None, &[0])
            .expect_err("puerto 0 inválido");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "collector.listeners.port",
                ..
            }
        ));
    }

    #[test]
    fn overrides_de_entorno_pisan_el_archivo() {
        let mut config = AgentConfig::parse(&sample_toml()).expect("sample válido");
        config
            .with_env_from(|key| match key {
                "SC_INGEST_URL" => Some("http://127.0.0.1:9999/api/ingest".to_string()),
                "SC_SPOOL_PATH" => Some("/var/lib/sc/spool.sqlite".to_string()),
                "SC_SPOOL_MAX_BYTES" => Some("1024".to_string()),
                "SC_LOG" => Some("debug".to_string()),
                _ => None,
            })
            .expect("overrides válidos");

        assert_eq!(config.ingest.url, "http://127.0.0.1:9999/api/ingest");
        assert_eq!(config.spool.path, PathBuf::from("/var/lib/sc/spool.sqlite"));
        assert_eq!(config.spool.max_bytes, 1024);
        assert_eq!(config.log.level, "debug");
    }

    #[test]
    fn override_de_bytes_invalido_es_error_claro() {
        let error = AgentConfig::default()
            .with_env_from(|key| (key == "SC_SPOOL_MAX_BYTES").then(|| "muchos".to_string()))
            .expect_err("inválido");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "SC_SPOOL_MAX_BYTES",
                ..
            }
        ));
    }

    #[test]
    fn token_faltante_nombra_la_variable_sin_filtrar_valores() {
        let config = AgentConfig::default();
        let error = config
            .resolve_token_from(|_| None)
            .expect_err("sin token debe fallar");
        assert!(error.to_string().contains("SC_INGEST_TOKEN"));
    }

    #[test]
    fn token_se_resuelve_desde_la_variable_configurada() {
        let config = AgentConfig::parse("[ingest]\ntoken_env = \"MI_TOKEN\"\n").expect("válido");
        let token = config
            .resolve_token_from(|key| (key == "MI_TOKEN").then(|| "secreto".to_string()))
            .expect("token presente");
        assert_eq!(token, "secreto");
    }

    #[test]
    fn hmac_key_desde_el_entorno_tiene_prioridad_sobre_el_archivo() {
        let mut config = AgentConfig::default();
        config.privacy.hmac_key_env = "MI_HMAC".to_string();
        config.privacy.hmac_key_file = PathBuf::from("no-se-debe-leer");

        let resolved = config
            .resolve_hmac_key_from(|key| (key == "MI_HMAC").then(|| "clave-prueba".to_string()))
            .expect("clave desde entorno");
        assert_eq!(resolved.key, b"clave-prueba");
        assert!(!resolved.generated);
        assert!(resolved.path.is_none());
    }

    #[test]
    fn hmac_key_se_genera_y_persiste_entre_arranques() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = AgentConfig::default();
        config.privacy.hmac_key_file = dir.path().join("host-key");

        let first = config
            .resolve_hmac_key_from(|_| None)
            .expect("genera clave");
        assert!(first.generated);
        assert_eq!(first.key.len(), HMAC_KEY_LEN);

        let second = config.resolve_hmac_key_from(|_| None).expect("relee clave");
        assert!(!second.generated);
        assert_eq!(first.key, second.key, "la clave debe ser estable");
    }

    /// Las rutas relativas del config se resuelven contra el directorio del
    /// propio archivo: como servicio el CWD es `C:\Windows\System32`.
    #[test]
    fn las_rutas_relativas_se_resuelven_contra_el_directorio_del_config() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        std::fs::write(
            &config_path,
            b"[privacy]\nhmac_key_file = \"config/.host-key\"\n\n[spool]\npath = \"data/spool.sqlite\"\n",
        )
        .expect("escribe config");

        let config = AgentConfig::load(&config_path).expect("config válido");
        assert_eq!(
            config.privacy.hmac_key_file,
            dir.path().join("config").join(".host-key")
        );
        assert_eq!(
            config.spool.path,
            dir.path().join("data").join("spool.sqlite")
        );
    }

    /// Una ruta absoluta del config no se toca. La ruta se toma del tempdir
    /// para que sea absoluta tanto en Windows como en Linux (un path con
    /// `C:/...` es relativo en Unix y este test debe correr en ambos CI).
    #[test]
    fn las_rutas_absolutas_no_se_modifican() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let absolute = dir.path().join("credentials").join(".host-key");
        let absolute_toml = absolute.to_string_lossy().replace('\\', "/");
        std::fs::write(
            &config_path,
            format!("[privacy]\nhmac_key_file = \"{absolute_toml}\"\n"),
        )
        .expect("escribe config");

        let config = AgentConfig::load(&config_path).expect("config válido");
        assert_eq!(
            config.privacy.hmac_key_file,
            std::path::PathBuf::from(absolute_toml)
        );
    }

    #[test]
    fn hmac_key_vacia_es_error_claro() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("host-key");
        std::fs::write(&path, b"").expect("archivo vacío");
        let mut config = AgentConfig::default();
        config.privacy.hmac_key_file = path;

        let error = config
            .resolve_hmac_key_from(|_| None)
            .expect_err("vacía debe fallar");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "privacy.hmac_key_file",
                ..
            }
        ));
    }

    #[test]
    fn archivo_inexistente_reporta_la_ruta() {
        let error = AgentConfig::load(Path::new("no-existe-config.toml")).expect_err("falta");
        assert!(matches!(error, ConfigError::Io { .. }));
        assert!(error.to_string().contains("no-existe-config.toml"));
    }

    #[test]
    fn ot_desactivado_por_defecto() {
        let config = AgentConfig::default();
        assert!(!config.ot.enabled);
        assert!(config.ot.allowlist_file.is_none());
        assert_eq!(config.ot.host_key_env, "SC_OT_HMAC_KEY");
        assert_eq!(config.ot.host_key_file, PathBuf::from("./ot/.host-key"));
        assert_eq!(config.ot.max_entries, 64);
        assert_eq!(config.ot.cooldown_windows, 120);
        assert!(config.validate_ot().is_ok());
    }

    #[test]
    fn parsea_seccion_ot_desde_toml() {
        let config = AgentConfig::parse(
            r#"
            [ot]
            enabled = true
            allowlist_file = "ot/allowlist.txt"
            host_key_env = "MI_OT_HMAC"
            host_key_file = "ot/.host-key"
            max_entries = 32
            cooldown_windows = 0
            "#,
        )
        .expect("config OT válido");
        assert!(config.ot.enabled);
        assert_eq!(
            config.ot.allowlist_file,
            Some(PathBuf::from("ot/allowlist.txt"))
        );
        assert_eq!(config.ot.host_key_env, "MI_OT_HMAC");
        assert_eq!(config.ot.host_key_file, PathBuf::from("ot/.host-key"));
        assert_eq!(config.ot.max_entries, 32);
        assert_eq!(config.ot.cooldown_windows, 0);
        assert!(config.validate_ot().is_ok());
    }

    #[test]
    fn rechaza_claves_desconocidas_en_ot() {
        let error = AgentConfig::parse(
            "[ot]
foo = 1
",
        )
        .expect_err("typo");
        assert!(matches!(error, ConfigError::Parse { .. }));
    }

    #[test]
    fn validate_ot_rechaza_host_key_env_vacio() {
        let mut config = AgentConfig::default();
        config.ot.host_key_env = "   ".to_string();
        let error = config.validate_ot().expect_err("env vacío");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ot.host_key_env",
                ..
            }
        ));
    }

    #[test]
    fn validate_ot_rechaza_max_entries_fuera_de_rango() {
        for value in [0usize, 65] {
            let mut config = AgentConfig::default();
            config.ot.max_entries = value;
            let error = config.validate_ot().expect_err("max_entries inválido");
            assert!(matches!(
                error,
                ConfigError::Invalid {
                    field: "ot.max_entries",
                    ..
                }
            ));
        }
    }

    #[test]
    fn validate_ot_rechaza_enabled_sin_allowlist() {
        let mut config = AgentConfig::default();
        config.ot.enabled = true;
        let error = config.validate_ot().expect_err("sin allowlist");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ot.allowlist_file",
                ..
            }
        ));
    }

    #[test]
    fn validate_ot_rechaza_allowlist_vacia() {
        let mut config = AgentConfig::default();
        config.ot.allowlist_file = Some(PathBuf::from(""));
        let error = config.validate_ot().expect_err("ruta vacía");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ot.allowlist_file",
                ..
            }
        ));
    }

    #[test]
    fn ot_aislado_no_aborta_parse() {
        // Un error OT aislable no debe impedir el arranque del agente: el
        // arranque global sigue válido y `validate_ot()` lo reporta.
        let config = AgentConfig::parse(
            "[ot]
enabled = true
",
        )
        .expect("parse ok");
        assert!(config.validate().is_ok());
        assert!(config.validate_ot().is_err());
    }

    #[test]
    fn ot_host_key_se_resuelve_desde_entorno() {
        let mut config = AgentConfig::default();
        config.ot.host_key_env = "MI_OT_HMAC".to_string();
        config.ot.host_key_file = PathBuf::from("no-se-debe-leer");
        let resolved = config
            .resolve_ot_hmac_key_from(|key| (key == "MI_OT_HMAC").then(|| "clave-ot".to_string()))
            .expect("clave desde entorno");
        assert_eq!(resolved.key, b"clave-ot");
        assert!(!resolved.generated);
        assert!(resolved.path.is_none());
    }

    #[test]
    fn ot_host_key_se_genera_y_persiste() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = AgentConfig::default();
        config.ot.host_key_file = dir.path().join("ot-host-key");
        let first = config
            .resolve_ot_hmac_key_from(|_| None)
            .expect("genera clave");
        assert!(first.generated);
        assert_eq!(first.key.len(), HMAC_KEY_LEN);
        let second = config
            .resolve_ot_hmac_key_from(|_| None)
            .expect("relee clave");
        assert!(!second.generated);
        assert_eq!(first.key, second.key);
    }

    #[test]
    fn rutas_relativas_ot_se_resuelven_contra_el_config() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        std::fs::write(
            &config_path,
            b"[ot]
allowlist_file = \"ot/allowlist.txt\"
host_key_file = \"ot/.host-key\"
",
        )
        .expect("escribe config");
        let config = AgentConfig::load(&config_path).expect("config válido");
        assert_eq!(
            config.ot.allowlist_file,
            Some(dir.path().join("ot").join("allowlist.txt"))
        );
        assert_eq!(
            config.ot.host_key_file,
            dir.path().join("ot").join(".host-key")
        );
    }

    /// El default del archivo de clave OT se resuelve contra el directorio del
    /// `config.toml` (base del servicio), no contra el CWD.
    #[test]
    fn default_ot_host_key_se_resuelve_contra_el_config() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = AgentConfig::parse("[ot]\n").expect("config OT válido");
        config.resolve_paths_relative_to(dir.path());
        assert_eq!(
            config.ot.host_key_file,
            dir.path().join("ot").join(".host-key")
        );
    }

    /// Sin `--config` no hay base: la ruta queda relativa al directorio de
    /// trabajo del proceso, como documenta la CLI.
    #[test]
    fn ot_sin_config_conserva_la_ruta_relativa_al_cwd() {
        let config = AgentConfig::parse("[ot]\n").expect("config OT válido");
        assert_eq!(config.ot.host_key_file, PathBuf::from("./ot/.host-key"));
    }

    /// Con el default, la clave se crea en `ot/` bajo el directorio del config
    /// y se relee igual en el siguiente arranque.
    #[test]
    fn ot_host_key_default_se_genera_en_la_subcarpeta_del_config() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = AgentConfig::parse("[ot]\n").expect("config OT válido");
        config.resolve_paths_relative_to(dir.path());
        let path = dir.path().join("ot").join(".host-key");

        let first = config
            .resolve_ot_hmac_key_from(|_| None)
            .expect("genera clave");
        assert!(first.generated);
        assert_eq!(first.key.len(), HMAC_KEY_LEN);
        assert_eq!(first.path.as_deref(), Some(path.as_path()));
        assert_eq!(std::fs::read(&path).expect("lee clave").len(), HMAC_KEY_LEN);

        let second = config
            .resolve_ot_hmac_key_from(|_| None)
            .expect("relee clave");
        assert!(!second.generated);
        assert_eq!(first.key, second.key);
    }

    /// No hay fallback silencioso a la ruta heredada (`config/ot/.host-key`):
    /// una clave vieja allí no se usa ni se copia.
    #[test]
    fn ot_no_lee_la_ruta_heredada() {
        let dir = tempfile::tempdir().expect("tempdir");
        let legacy = dir.path().join("config").join("ot").join(".host-key");
        std::fs::create_dir_all(legacy.parent().expect("padre")).expect("crea directorio heredado");
        std::fs::write(&legacy, b"clave-heredada").expect("escribe clave heredada");

        let mut config = AgentConfig::parse("[ot]\n").expect("config OT válido");
        config.resolve_paths_relative_to(dir.path());
        let resolved = config
            .resolve_ot_hmac_key_from(|_| None)
            .expect("genera clave nueva");

        assert!(resolved.generated, "debe generar en la ruta nueva");
        assert_ne!(resolved.key, std::fs::read(&legacy).expect("lee heredada"));
        assert!(dir.path().join("ot").join(".host-key").is_file());
    }

    #[test]
    fn ot_host_key_vacia_es_error_claro() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = AgentConfig::parse("[ot]\n").expect("config OT válido");
        config.resolve_paths_relative_to(dir.path());
        let path = dir.path().join("ot").join(".host-key");
        std::fs::create_dir_all(path.parent().expect("padre")).expect("crea directorio");
        std::fs::write(&path, b"").expect("archivo vacío");

        let error = config
            .resolve_ot_hmac_key_from(|_| None)
            .expect_err("vacía debe fallar");
        assert!(matches!(
            error,
            ConfigError::Invalid {
                field: "ot.host_key_file",
                ..
            }
        ));
    }

    #[test]
    fn overrides_de_entorno_ot() {
        let mut config = AgentConfig::default();
        config
            .with_env_from(|key| match key {
                "SC_OT_ENABLED" => Some("yes".to_string()),
                "SC_OT_ALLOWLIST_FILE" => Some("/tmp/allowlist.txt".to_string()),
                _ => None,
            })
            .expect("overrides válidos");
        assert!(config.ot.enabled);
        assert_eq!(
            config.ot.allowlist_file,
            Some(PathBuf::from("/tmp/allowlist.txt"))
        );
    }

    #[test]
    fn overrides_de_entorno_siem_syslog() {
        let mut config = AgentConfig::default();
        assert!(config.siem.syslog_host.is_none());
        assert_eq!(config.siem.syslog_port, 514);
        assert!(config.siem.syslog_tls);
        assert!(!config.siem.allow_private);
        config
            .with_env_from(|key| match key {
                "SIEM_SYSLOG_HOST" => Some("siem.example.test".to_string()),
                "SIEM_SYSLOG_PORT" => Some("6514".to_string()),
                "SIEM_SYSLOG_TLS" => Some("false".to_string()),
                "SIEM_ALLOW_PRIVATE" => Some("1".to_string()),
                _ => None,
            })
            .expect("overrides válidos");
        assert_eq!(
            config.siem.syslog_host.as_deref(),
            Some("siem.example.test")
        );
        assert_eq!(config.siem.syslog_port, 6514);
        assert!(!config.siem.syslog_tls);
        assert!(config.siem.allow_private);
    }

    #[test]
    fn auto_update_apagado_por_defecto() {
        let config = AgentConfig::default();
        assert!(!config.auto_update.enabled);
        assert_eq!(
            config.auto_update.manifest_url,
            DEFAULT_AUTO_UPDATE_MANIFEST_URL
        );
    }

    #[test]
    fn overrides_de_entorno_auto_update() {
        let mut config = AgentConfig::default();
        config
            .with_env_from(|key| match key {
                "AUTO_UPDATE_ENABLED" => Some("true".to_string()),
                "AUTO_UPDATE_MANIFEST_URL" => {
                    Some("https://example.test/releases/auto-update.json".to_string())
                }
                _ => None,
            })
            .expect("overrides válidos");
        assert!(config.auto_update.enabled);
        assert_eq!(
            config.auto_update.manifest_url,
            "https://example.test/releases/auto-update.json"
        );
    }

    #[test]
    fn rechaza_auto_update_con_url_insegura() {
        let mut config = AgentConfig::default();
        config.auto_update.manifest_url = "http://example.test/auto-update.json".to_string();
        let error = config.validate().expect_err("http no permitido");
        assert!(
            matches!(error, ConfigError::Invalid { field, .. } if field == "auto_update.manifest_url")
        );
        config.auto_update.manifest_url = "https://127.0.0.1/auto-update.json".to_string();
        assert!(config.validate().is_err());
        config.auto_update.manifest_url = "https://usuario@example.test/a.json".to_string();
        assert!(config.validate().is_err());
    }

    #[test]
    fn discovery_defaults_apagado_y_pasivo() {
        let config = AgentConfig::default();
        assert!(!config.discovery.enabled);
        assert_eq!(config.discovery.mode, "passive");
        assert!(config.discovery.interfaces.is_empty());
        assert!(config.discovery.active_subnets.is_empty());
        assert_eq!(config.discovery.max_devices, 2048);
        assert_eq!(config.discovery.advert_report_hours, 24);
        assert_ne!(config.discovery.host_key_env, "SC_HMAC_KEY");
        assert_ne!(config.discovery.host_key_env, "SC_OT_HMAC_KEY");
        assert!(!config.discovery_effective_enabled());
    }

    #[test]
    fn parsea_el_sample_con_descubrimiento() {
        let config = AgentConfig::parse(&sample_toml()).expect("sample válido");
        assert!(!config.discovery.enabled);
        assert_eq!(config.discovery.mode, "passive");
        assert_eq!(config.discovery.max_devices, 2048);
        assert_eq!(config.discovery.advert_report_hours, 24);
        assert!(config.validate_discovery().is_ok());
    }

    #[test]
    fn discovery_interfaces_vacio_queda_deshabilitado() {
        let mut config = AgentConfig::default();
        config.discovery.enabled = true;
        assert!(config.validate_discovery().is_ok());
        assert!(!config.discovery_effective_enabled());
        config.discovery.interfaces =
            vec![r"\Device\NPF_{11111111-2222-3333-4444-555555555555}".to_string()];
        assert!(config.discovery_effective_enabled());
    }

    #[test]
    fn discovery_active_exige_subredes_y_modo_valido() {
        let mut config = AgentConfig::default();
        config.discovery.mode = "active".to_string();
        assert!(matches!(
            config.validate_discovery(),
            Err(ConfigError::Invalid {
                field: "discovery.active_subnets",
                ..
            })
        ));
        config.discovery.active_subnets = vec!["192.0.2.0/24".to_string()];
        assert!(config.validate_discovery().is_ok());
        config.discovery.mode = "scan".to_string();
        assert!(matches!(
            config.validate_discovery(),
            Err(ConfigError::Invalid {
                field: "discovery.mode",
                ..
            })
        ));
    }

    #[test]
    fn discovery_rechaza_interfaz_sin_formato_npf_y_topes() {
        let mut config = AgentConfig::default();
        config.discovery.interfaces = vec!["Ethernet".to_string()];
        assert!(matches!(
            config.validate_discovery(),
            Err(ConfigError::Invalid {
                field: "discovery.interfaces",
                ..
            })
        ));
        config.discovery.interfaces = vec![r"\Device\NPF_{aaaa}".to_string()];
        config.discovery.max_devices = 0;
        assert!(matches!(
            config.validate_discovery(),
            Err(ConfigError::Invalid {
                field: "discovery.max_devices",
                ..
            })
        ));
    }

    #[test]
    fn discovery_overrides_de_entorno() {
        let mut config = AgentConfig::default();
        config
            .with_env_from(|key| match key {
                "SC_DISCOVERY_ENABLED" => Some("true".to_string()),
                "SC_DISCOVERY_MODE" => Some("passive".to_string()),
                "SC_DISCOVERY_INTERFACES" => {
                    Some(r"\Device\NPF_{11111111-2222-3333-4444-555555555555}".to_string())
                }
                "SC_DISCOVERY_MAX_DEVICES" => Some("512".to_string()),
                "SC_DISCOVERY_ADVERT_REPORT_HOURS" => Some("12".to_string()),
                _ => None,
            })
            .expect("overrides válidos");
        assert!(config.discovery.enabled);
        assert_eq!(config.discovery.max_devices, 512);
        assert_eq!(config.discovery.advert_report_hours, 12);
        assert!(config.discovery_effective_enabled());
    }

    #[test]
    fn discovery_host_key_es_propia_y_no_lee_claves_ajenas() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = AgentConfig::default();
        config.discovery.host_key_file = dir.path().join("discovery-host-key");
        let resolved = config
            .resolve_discovery_hmac_key_from(|key| {
                (key == "SC_DISCOVERY_HMAC_KEY").then(|| "clave-discovery".to_string())
            })
            .expect("clave propia");
        assert_eq!(resolved.key, b"clave-discovery");
        // Solo existen claves de otros dominios: no se reutilizan; se usa el
        // archivo propio (aquí se genera una clave nueva de descubrimiento).
        let other_dir = tempfile::tempdir().expect("tempdir");
        let mut other = AgentConfig::default();
        other.discovery.host_key_file = other_dir.path().join("discovery-host-key");
        let no_fallback = other
            .resolve_discovery_hmac_key_from(|key| {
                (key == "SC_HMAC_KEY" || key == "SC_OT_HMAC_KEY").then(|| "clave-ajena".to_string())
            })
            .expect("clave propia generada");
        assert_ne!(no_fallback.key, b"clave-ajena");
        assert_eq!(no_fallback.key.len(), HMAC_KEY_LEN);
    }
}
