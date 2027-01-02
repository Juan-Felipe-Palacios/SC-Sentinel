//! sc-sentinel-agent — daemon headless SCNet.

use clap::Parser;
use sc_agent::discovery::{
    fetch_oui_to_cache, load_oui_cache, observe_frame, DeviceCache, DiscoveryStore, OuiFetch,
    DEVICE_TTL_SECS,
};
use sc_agent::{anomaly, baseline, update};
use sc_aggregate::{AggregatedWindow, AggregatorConfig, CaptureCounters, WindowAggregator};
use sc_capture::{
    list_interfaces, local_ips_for_interface, run_live_with_discovery, run_offline_with_discovery,
    start_local_ip_monitor, CaptureChannel, CaptureChannelPair, FlowProducer, LocalIpMonitor,
    LocalIpSet,
};
use sc_collector::{
    Collector, CollectorConfig, CollectorHandle, CollectorMetrics, ListenerConfig, ProtocolFilter,
};
use sc_config::{AgentConfig, CollectorSection};
use sc_detect::{Allowlist, Blacklist, BlacklistError, DetectorConfig, OtConfig, OtDetector};
use sc_geo::{GeoLite2Asn, GeoLite2Country, NoLookup};
use sc_sync::{
    build_envelope, rebase_device_id, Applied, DeviceInfo, IngestClient, Spool, SpoolConfig,
    SyncDecision, Syncer,
};
use sc_telemetry::status::{StatusConfig, StatusServer, StatusShared, WindowStatus, STATUS_ADDR};
use sc_telemetry::{logging, HealthRegistry};
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc as std_mpsc;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::signal;
use tokio::sync::{mpsc, watch, Mutex};

#[cfg(windows)]
mod service;
mod siem;

/// Tope para drenar la ventana activa del aggregator al apagar. Es más largo
/// que el de sync porque una ventana en curso puede estar escribiendo en el
/// spool y abortarla pierde hasta 30 s de captura (auditoría 0.1.16, H-16).
const WINDOW_DRAIN_TIMEOUT: Duration = Duration::from_secs(15);
/// Tope para drenar la cola de sync y el spool antes de salir.
const DRAIN_TIMEOUT: Duration = Duration::from_secs(5);
/// Vueltas máximas del drenaje final de sync (un batch de 10 por vuelta).
const DRAIN_ATTEMPTS: usize = 5;
/// Prefijo de los errores del refresco de la blacklist gestionada. Un éxito
/// posterior lo borra para que el dashboard no muestre un fallo ya superado.
const MANAGED_BLACKLIST_ERROR_PREFIX: &str = "blacklist gestionada:";
/// Prefijo de los errores del refresco periódico del feed de blacklist.
const FEED_BLACKLIST_ERROR_PREFIX: &str = "blacklist refresh:";
/// Presupuesto de drenaje continuo por ciclo de sync. Con el límite de device
/// de 60 req/min permite recuperar ~600 ventanas por ciclo sin bloquear el
/// loop indefinidamente cuando el backend sigue pidiendo backoff.
const SYNC_DRAIN_BUDGET: Duration = Duration::from_secs(600);
/// Registro OUI MA-L del IEEE (ADR-0042: descarga en runtime, nunca empaquetado).
const DISCOVERY_OUI_URL: &str = "https://standards-oui.ieee.org/oui/oui.csv";

/// Traduce la fase del auto-update al estado breve que expone `/status`.
fn publish_update_phase(shared: &StatusShared, phase: &update::UpdatePhase) {
    match phase {
        update::UpdatePhase::Checking => shared.set_update_status(
            "checking",
            None,
            Some("Revisando el manifiesto de la última versión…"),
        ),
        update::UpdatePhase::Downloading { version } => shared.set_update_status(
            "downloading",
            Some(version),
            Some("Descargando y verificando el paquete de actualización…"),
        ),
        update::UpdatePhase::Scheduled { version } => shared.set_update_status(
            "scheduled",
            Some(version),
            Some("Actualización programada; la GUI se cerrará para reemplazar sc-gui.exe."),
        ),
        update::UpdatePhase::UpToDate { current, remote } => {
            let message = if current == remote {
                format!("La versión instalada ({current}) ya es la última.")
            } else {
                // El instalado es más reciente que el publicado (p. ej. pre-release
                // o manifiesto desactualizado): no afirmar que el remoto es "la última".
                format!(
                    "La versión instalada ({current}) es más reciente que la publicada ({remote})."
                )
            };
            shared.set_update_status("up_to_date", Some(remote), Some(&message))
        }
        update::UpdatePhase::Result {
            version,
            exit_code,
            rolled_back,
        } => {
            if *exit_code == 0 && !*rolled_back {
                shared.set_update_status("updated", Some(version), Some("Actualización aplicada."));
            } else {
                shared.set_update_status(
                    "failed",
                    Some(version),
                    Some(&format!(
                        "la actualización terminó con código {exit_code} (rollback: {rolled_back})"
                    )),
                );
            }
        }
        update::UpdatePhase::Failed { message } => {
            shared.set_update_status("failed", None, Some(message));
        }
    }
}

/// `true` si aún cabe un backoff dentro del presupuesto del ciclo.
fn queda_presupuesto(transcurrido: Duration, backoff: Duration, presupuesto: Duration) -> bool {
    transcurrido + backoff < presupuesto
}
/// Intervalo entre sincronizaciones. Por defecto 15 min (900 s) para permitir
/// que el compute de Neon se suspenda entre syncs (scale-to-zero a los 5 min).
/// Sobrescribible con SC_SYNC_INTERVAL_SECS (mínimo 60 s).
fn sync_interval() -> Duration {
    let secs = std::env::var("SC_SYNC_INTERVAL_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(900);
    Duration::from_secs(secs.max(60))
}
/// Reintento del enrolamiento: el device no puede hacer nada hasta que lo inscriban.
const ENROLLMENT_RETRY: Duration = Duration::from_secs(60);
/// Cada cuántos ticks de 1 s se aplica la retención del spool (cota §9.4).
const RETENTION_EVERY_TICKS: u64 = 60;
/// El monitor de IPs vuelve a resolver la interfaz con esta cadencia. Cinco
/// segundos cubren un cambio DHCP sin esperar una ventana completa.
const LOCAL_IP_REFRESH_INTERVAL: Duration = Duration::from_secs(5);

#[derive(Parser, Debug)]
#[command(name = "sc-sentinel-agent", version, about = "SCNet agent daemon")]
struct Args {
    /// Fuerza el modo offline (pcap de fixture en lugar de captura live).
    #[arg(long)]
    offline: bool,
    /// Interfaz de captura live (nombre o descripción; ver `--list-interfaces`).
    #[arg(long)]
    interface: Option<String>,
    /// Lista las interfaces capturables y sale.
    #[arg(long)]
    list_interfaces: bool,
    #[arg(long)]
    fixture: Option<PathBuf>,
    #[arg(long)]
    endpoint: Option<String>,
    /// Ruta del `config.toml` (sin esto se usan defaults + overrides SC_*).
    #[arg(long)]
    config: Option<PathBuf>,
    /// Device id inscrito en el tenant (`dev_<uuid>`), o SC_SENTINEL_DEVICE_ID.
    /// Sin default a propósito: un id inventado termina en 403 del backend.
    #[arg(long, env = "SC_SENTINEL_DEVICE_ID")]
    device_id: Option<String>,
    /// Habilita el colector UDP aunque el config lo desactive.
    #[arg(long, conflicts_with = "no_collector")]
    collector: bool,
    /// Sin captura: solo colector UDP (fuente exclusiva, pcap-vs-flow §7).
    #[arg(long, conflicts_with_all = ["offline", "fixture", "interface"])]
    no_capture: bool,
    /// Deshabilita el colector aunque el config lo habilite.
    #[arg(long)]
    no_collector: bool,
    /// Puertos UDP del colector separados por coma; elegirlos lo habilita.
    #[arg(long = "collector-port", value_delimiter = ',', value_name = "PORT")]
    collector_ports: Vec<u16>,
    /// Deriva el `host_key` OT de una IPv4 y emite la línea de allowlist
    /// (`host_key protocolo puerto`) en stdout; no arranca el agente.
    ///
    /// Usá `--config` con el `config.toml` del servicio para que el archivo de
    /// la clave HMAC OT se resuelva contra su directorio, igual que al arrancar.
    #[arg(long = "derive-ot-host-key", value_name = "IPV4")]
    derive_ot_host_key: Option<Ipv4Addr>,
    /// Protocolo de la línea derivada: modbus, s7comm, s7comm_plus, dnp3 o iec104.
    #[arg(
        long = "ot-protocol",
        default_value = "modbus",
        value_name = "PROTOCOLO",
        requires = "derive_ot_host_key"
    )]
    ot_protocol: String,
    /// Puerto del servidor OT; por defecto, el canónico del protocolo.
    #[arg(
        long = "ot-port",
        value_name = "PUERTO",
        requires = "derive_ot_host_key"
    )]
    ot_port: Option<u16>,
}

/// Línea de allowlist para un maestro OT: `host_key protocolo puerto`.
///
/// Deriva el `host_key` con la misma función que la captura
/// (`sc_capture::ot_host_key_hex`, 32 hex en minúsculas) y valida el resultado
/// con `Allowlist::from_lines`, que es el parser real del archivo: una línea
/// que no cargue ahí no se emite.
fn ot_allowlist_line(
    key: &[u8],
    ip: Ipv4Addr,
    protocol_name: &str,
    port: Option<u16>,
) -> Result<String, String> {
    let protocol = sc_detect::protocol_from_name(protocol_name).ok_or_else(|| {
        format!(
            "protocolo no admitido: {protocol_name} (modbus, s7comm, s7comm_plus, dnp3, iec104)"
        )
    })?;
    let port = port.unwrap_or_else(|| protocol.canonical_port());
    let host_key = sc_capture::ot_host_key_hex(key, u32::from(ip) as u128);
    let line = format!("{host_key} {} {port}", protocol.as_str());
    Allowlist::from_lines(&line).map_err(|error| format!("línea generada inválida: {error}"))?;
    Ok(line)
}

/// Implementación de `--derive-ot-host-key`: resuelve la clave HMAC OT con la
/// precedencia del agente (variable → archivo → generada y persistida) y
/// escribe la línea en stdout. Nunca imprime la clave.
fn derive_ot_host_key(args: &Args, ip: Ipv4Addr) -> i32 {
    let config = match &args.config {
        Some(path) => AgentConfig::load(path),
        None => AgentConfig::from_env(),
    };
    let config = match config {
        Ok(config) => config,
        Err(error) => {
            eprintln!("sc-sentinel-agent: configuración inválida: {error}");
            return 2;
        }
    };
    let resolved = match config.resolve_ot_hmac_key() {
        Ok(resolved) => resolved,
        Err(error) => {
            eprintln!("sc-sentinel-agent: clave HMAC OT irresoluble: {error}");
            return 2;
        }
    };
    if resolved.generated {
        eprintln!(
            "sc-sentinel-agent: clave HMAC OT nueva persistida en {}; el agente debe usar el mismo archivo",
            config.ot.host_key_file.display()
        );
    }
    match ot_allowlist_line(&resolved.key, ip, &args.ot_protocol, args.ot_port) {
        Ok(line) => {
            println!("{line}");
            0
        }
        Err(error) => {
            eprintln!("sc-sentinel-agent: {error}");
            2
        }
    }
}

/// Tope de la descarga del feed upstream: el archivo real ronda 60 MB; por
/// encima de esto se rechaza para no llenar memoria con una respuesta hostil.
const MAX_BLACKLIST_BYTES: usize = 64 * 1024 * 1024;
/// Tope por página de la blacklist gestionada (el servidor limita a 10 000
/// entradas; 8 MiB deja margen para notas largas).
const MAX_MANAGED_PAGE_BYTES: usize = 8 * 1024 * 1024;

/// Lee el cuerpo con tope de tamaño. Un `Content-Length` mentiroso no basta:
/// se acumula lo recibido y se corta al superar el tope.
async fn read_limited_text(resp: reqwest::Response, max_bytes: usize) -> Result<String, String> {
    if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(format!(
                "respuesta demasiado grande ({len} bytes; tope {max_bytes})"
            ));
        }
    }
    let mut body: Vec<u8> = Vec::new();
    let mut resp = resp;
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if body.len() + chunk.len() > max_bytes {
            return Err(format!("respuesta supera el tope de {max_bytes} bytes"));
        }
        body.extend_from_slice(&chunk);
    }
    String::from_utf8(body).map_err(|e| format!("respuesta no UTF-8: {e}"))
}

/// Descarga el texto de una blacklist desde una URL (sin imprimir secretos).
async fn fetch_blacklist_text(url: &str) -> Result<String, String> {
    // Sin redirects: la validación del config solo vio la URL configurada y un
    // 3xx podría apuntar a loopback o a un rango privado (SSRF).
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    read_limited_text(resp, MAX_BLACKLIST_BYTES).await
}

/// Escribe el cache de forma atómica y solo si la lista tiene entradas válidas.
/// Una descarga corrupta no debe contaminar el cache offline del próximo arranque.
/// El fallo se devuelve para exponerlo: perder el cache en silencio deja al
/// próximo arranque con una lista vieja o sin lista.
fn write_blacklist_cache_atomically(
    cache_path: &std::path::Path,
    text: &str,
    list: &Blacklist,
) -> Result<(), String> {
    if list.is_empty() {
        return Ok(());
    }
    write_atomically(cache_path, text)
}

/// Cache de la blacklist gestionada. A diferencia del cache upstream, una
/// lista vacía sí se escribe: el operador puede borrar todas sus entradas.
fn write_managed_cache_atomically(cache_path: &std::path::Path, text: &str) -> Result<(), String> {
    write_atomically(cache_path, text)
}

/// `write` a `.tmp` + `rename` sobre el destino. Devuelve el motivo del fallo
/// con las dos rutas para que `/status` y el log lo identifiquen.
fn write_atomically(cache_path: &std::path::Path, text: &str) -> Result<(), String> {
    let tmp = PathBuf::from(format!("{}.tmp", cache_path.display()));
    std::fs::write(&tmp, text).map_err(|e| format!("escritura {}: {e}", tmp.display()))?;
    if let Err(e) = std::fs::rename(&tmp, cache_path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("renombrado a {}: {e}", cache_path.display()));
    }
    Ok(())
}

/// Capas de la blacklist aplicada (§8.7 del plan blacklist-bitwire):
/// `manual > upstream > local`. Se fusionan en el nodo, no en la nube.
#[derive(Debug, Clone, Default)]
struct BlacklistLayers {
    local: Blacklist,
    upstream: Blacklist,
    managed: Blacklist,
}

impl BlacklistLayers {
    fn merged(&self) -> Blacklist {
        sc_detect::merge_blacklists(&self.local, &self.upstream, &self.managed)
    }
}

/// El candado no toca la ruta caliente: solo lo toman las tareas de refresco.
/// Un candado envenenado no debe tumbar el agente.
fn lock_layers(
    layers: &std::sync::Mutex<BlacklistLayers>,
) -> std::sync::MutexGuard<'_, BlacklistLayers> {
    layers
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Página mínima de `/api/devices/<id>/blacklist` (contrato device-blacklist.v1).
#[derive(Debug, serde::Deserialize)]
struct ManagedBlacklistResponse {
    entries: Vec<String>,
    #[serde(default)]
    next_cursor: Option<String>,
}

enum FetchedManagedBlacklist {
    NotModified,
    Entries {
        entries: Vec<String>,
        etag: Option<String>,
    },
}

/// Descarga la blacklist gestionada siguiendo `next_cursor`. El ETag es global,
/// así que solo se manda en la primera petición: un 304 evita todo el resto.
async fn fetch_managed_blacklist(
    url: &str,
    token: Option<&str>,
    etag: Option<&str>,
) -> Result<FetchedManagedBlacklist, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        // Sin redirects: el host configurado ya se validó; un 3xx podría
        // redirigir a loopback o a la red privada del nodo.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;

    let mut entries: Vec<String> = Vec::new();
    let mut first_etag: Option<String> = None;
    let mut cursor: Option<String> = None;
    let mut first_page = true;

    loop {
        let mut request = client.get(url);
        if let Some(token) = token {
            request = request.header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"));
        }
        if first_page {
            if let Some(etag) = etag {
                request = request.header(reqwest::header::IF_NONE_MATCH, etag);
            }
        }
        if let Some(cursor) = cursor.as_deref() {
            request = request.query(&[("cursor", cursor)]);
        }

        let response = request.send().await.map_err(|e| e.to_string())?;
        if first_page && response.status() == reqwest::StatusCode::NOT_MODIFIED {
            return Ok(FetchedManagedBlacklist::NotModified);
        }
        if !response.status().is_success() {
            return Err(format!("HTTP {}", response.status()));
        }
        if first_page {
            first_etag = response
                .headers()
                .get(reqwest::header::ETAG)
                .and_then(|value| value.to_str().ok())
                .map(str::to_string);
        }

        let body = read_limited_text(response, MAX_MANAGED_PAGE_BYTES).await?;
        let page: ManagedBlacklistResponse =
            serde_json::from_str(&body).map_err(|e| format!("respuesta inválida: {e}"))?;
        entries.extend(page.entries);
        first_page = false;

        // Paginación defensiva: el tope del servidor es 10 000 entradas (§8.6).
        match page.next_cursor {
            Some(next) if !next.is_empty() && entries.len() < 10_000 => cursor = Some(next),
            _ => break,
        }
    }

    Ok(FetchedManagedBlacklist::Entries {
        entries,
        etag: first_etag,
    })
}

#[cfg(test)]
mod blacklist_cache_tests {
    use super::*;

    #[test]
    fn cache_atomico_solo_con_entradas_validas() {
        let dir = std::env::temp_dir().join(format!("sc-bl-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let cache = dir.join("blacklist.cache.txt");
        std::fs::write(&cache, "198.51.100.1\n").unwrap();

        let (list, discarded) = Blacklist::from_lines_lenient("203.0.113.5\nno-es-una-ip\n");
        assert_eq!(list.len(), 1);
        assert_eq!(discarded, 1);
        write_blacklist_cache_atomically(&cache, "203.0.113.5\n", &list).expect("cache escribible");
        assert_eq!(std::fs::read_to_string(&cache).unwrap(), "203.0.113.5\n");

        // Una lista vacía no sobreescribe el cache previo.
        write_blacklist_cache_atomically(&cache, "", &Blacklist::default())
            .expect("lista vacía es un no-op correcto");
        assert_eq!(std::fs::read_to_string(&cache).unwrap(), "203.0.113.5\n");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn el_fallo_de_escritura_del_cache_se_reporta() {
        let dir = std::env::temp_dir().join(format!("sc-bl-err-{}", std::process::id()));
        let cache = dir
            .join("subdirectorio-inexistente")
            .join("blacklist.cache.txt");
        let list = Blacklist::from_lines("203.0.113.5\n").expect("lista valida");

        let error = write_blacklist_cache_atomically(&cache, "203.0.113.5\n", &list)
            .expect_err("el destino no existe");
        assert!(error.contains("escritura"), "mensaje inesperado: {error}");
    }
}

/// Punto de entrada sync: en Windows decide primero si lo lanzó el SCM
/// (run as service) o si es una corrida CLI interactiva. Sin `#[tokio::main]`
/// porque `service_main` necesita un runtime construido ad-hoc por hilo.
fn main() {
    #[cfg(windows)]
    if service::enter() == service::RunMode::Service {
        return;
    }

    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("sc-sentinel-agent: runtime de tokio: {error}");
            std::process::exit(1);
        }
    };
    let code = runtime.block_on(run_cli());
    if code != 0 {
        std::process::exit(code);
    }
}

/// Camino CLI interactivo (clap sale solo con `--version` y ante errores de
/// parseo; `run_agent` devuelve el código de salida real del daemon).
async fn run_cli() -> i32 {
    let args = Args::parse();

    if let Some(ip) = args.derive_ot_host_key {
        return derive_ot_host_key(&args, ip);
    }

    // En modo CLI las señales vienen de la consola (Ctrl+C / SIGTERM). Como
    // servicio las aporta el SCM, que llama a `notify_shutdown_signal`.
    spawn_console_shutdown_listener();

    if args.list_interfaces {
        match list_interfaces() {
            Ok(interfaces) => {
                for iface in interfaces {
                    println!("{iface}");
                }
                return 0;
            }
            Err(error) => {
                eprintln!("sc-sentinel-agent: {error}");
                return 2;
            }
        }
    }

    run_agent(args).await
}

/// Ruta del fixture pcap de la demo offline.
///
/// Se busca en runtime (junto al binario, en sus ancestros y en los ancestros
/// del directorio de trabajo) para que el ejecutable no arrastre la ruta de
/// compilación embebida y siga siendo portable.
fn default_fixture_path() -> Option<PathBuf> {
    const FIXTURE: &str = "loopback-trace.pcap";
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for level in 0..=6 {
                let Some(ancestor) = dir.ancestors().nth(level) else {
                    break;
                };
                candidates.push(ancestor.join("fixtures").join(FIXTURE));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for level in 0..=3 {
            let Some(ancestor) = cwd.ancestors().nth(level) else {
                break;
            };
            candidates.push(ancestor.join("fixtures").join(FIXTURE));
        }
    }

    candidates.into_iter().find(|path| path.is_file())
}

/// Ciclo completo del agente con los datos ya parseados. Devuelve el código
/// de salida: 0 = apagado limpio (también el Stop del SCM), 2 = error de
/// configuración/argumentos, 1 = fallo de ejecución.
pub(crate) async fn run_agent(args: Args) -> i32 {
    // Config: archivo explícito (--config) o defaults del agente + overrides SC_*.
    let config = match &args.config {
        Some(path) => AgentConfig::load(path),
        None => AgentConfig::from_env(),
    };
    let mut config = match config {
        Ok(config) => config,
        Err(error) => {
            eprintln!("sc-sentinel-agent: configuración inválida: {error}");
            return 2;
        }
    };

    // Precedencia: archivo < SC_* < flags de CLI.
    let collector_enabled = if args.no_collector {
        Some(false)
    } else if args.collector {
        Some(true)
    } else {
        None
    };
    if let Err(error) = config.with_collector_cli(collector_enabled, &args.collector_ports) {
        eprintln!("sc-sentinel-agent: configuración del colector inválida: {error}");
        return 2;
    }

    // M5: en modo servicio todo el log va a archivo (no hay stdout visible).
    // La config puede elegir `log.file`; si no, default de ProgramData.
    #[cfg(windows)]
    let log_file = config
        .log
        .file
        .clone()
        .or_else(|| service::is_service().then(service::default_log_file));
    #[cfg(not(windows))]
    let log_file = config.log.file.clone();

    // El guard del writer no bloqueante DEBE sobrevivir hasta el final: si se
    // dropeara aquí, los últimos logs se perderían durante el drenaje.
    let _log_guard = match &log_file {
        Some(file) => match logging::init_file_level(&config.log.level, file) {
            Ok(guard) => Some(guard),
            Err(error) => {
                eprintln!(
                    "sc-sentinel-agent: no se pudo abrir el log {} : {error}",
                    file.display()
                );
                return 2;
            }
        },
        None => {
            logging::init_with_level(&config.log.level);
            None
        }
    };

    let device_id = match args.device_id.as_deref().map(str::trim) {
        Some(id) if !id.is_empty() => id.to_string(),
        _ => {
            eprintln!(
                "sc-sentinel-agent: falta el device id. Pasá --device-id dev_<uuid> o definí SC_SENTINEL_DEVICE_ID (el id sale de la tabla devices del dashboard)."
            );
            // Un servicio no tiene consola: sin esta linea el agent.log queda
            // vacio y la causa del arranque fallido es invisible.
            tracing::error!(
                event = "startup_failed",
                motivo = "device_id_ausente",
                "falta el device id: ni --device-id ni SC_SENTINEL_DEVICE_ID; el servicio no puede arrancar"
            );
            return 2;
        }
    };
    if !device_id.starts_with("dev_") {
        tracing::warn!(
            device_id = %device_id,
            "el device id no empieza por 'dev_'; el backend probablemente lo rechace"
        );
    }

    // Clave HMAC de host_mark: entorno → archivo persistido → nueva y persistida.
    let hmac_key = match config.resolve_hmac_key() {
        Ok(resolved) => {
            if resolved.generated {
                tracing::warn!(
                    event = "hmac_key_generated",
                    path = %resolved
                        .path
                        .as_deref()
                        .map(|path| path.display().to_string())
                        .unwrap_or_default(),
                    "clave HMAC de host_mark generada y persistida; conservá el archivo para no romper los host_key del dashboard"
                );
            }
            resolved.key
        }
        Err(error) => {
            eprintln!("sc-sentinel-agent: {error}");
            tracing::error!(
                event = "startup_failed",
                motivo = "hmac_key",
                "no se pudo resolver la clave HMAC de host_mark: {error}"
            );
            return 2;
        }
    };

    // El token no se acepta por CLI (argv queda en logs del servicio): se
    // resuelve desde el entorno/archivo con ACL y se mantiene en memoria.
    let api_key = match config.resolve_token() {
        Ok(token) => Some(token),
        Err(error) => {
            eprintln!("sc-sentinel-agent: {error}");
            tracing::error!(
                event = "startup_failed",
                motivo = "token",
                "no se pudo resolver el token de ingesta: {error}"
            );
            return 2;
        }
    };

    let health = HealthRegistry::new();

    // Geo lookup: la base GeoLite2 se resuelve en runtime (SC_GEOIP_DB o
    // <dir del binario>/geolite2/), nunca con una ruta compilada.
    // `geo_loaded` se publica en /status para que la GUI pueda mostrar si la
    // base GeoLite2 se cargó (sin ella los países salen vacíos).
    let (country_geo, geo_country_loaded): (Arc<dyn sc_geo::CountryLookup>, bool) =
        match GeoLite2Country::discover() {
            Ok(g) => {
                tracing::info!(
                    path = %g.path().display(),
                    "GeoIP: base GeoLite2 Country cargada"
                );
                (Arc::new(g), true)
            }
            Err(error) => {
                tracing::warn!(
                    %error,
                    "GeoIP Country no disponible: se usa NoLookup (los países quedan vacíos)"
                );
                (Arc::new(NoLookup), false)
            }
        };
    let (asn_geo, geo_asn_loaded): (Arc<dyn sc_geo::AsnLookup>, bool) =
        match GeoLite2Asn::discover() {
            Ok(g) => {
                tracing::info!(
                    path = %g.path().display(),
                    "GeoIP: base GeoLite2 ASN cargada"
                );
                (Arc::new(g), true)
            }
            Err(error) => {
                tracing::warn!(
                    %error,
                    "GeoIP ASN no disponible: se usa NoLookup (los ASN quedan vacíos)"
                );
                (Arc::new(NoLookup), false)
            }
        };
    let geo = country_geo;
    let geo_loaded = geo_country_loaded;

    // Aggregator config
    let agg_cfg = AggregatorConfig {
        window_seconds: 30,
        // El dashboard muestra IP y nombre de host; se anonimiza solo si la config lo pide.
        anonymize_hosts: config.privacy.anonymize_hosts,
        hmac_key,
        top_hosts: 50,
        top_ports: 50,
        top_countries: 30,
        top_asns: 30,
        max_alerts: 50,
    };

    // Motor determinista: evalúa cada ventana cerrada antes de persistirla en
    // el spool. La blacklist es opcional; si está configurada y no se puede
    // leer, el agente no arranca (mejor fallar que detectar a ciegas).
    // Blacklist: si se configura `blacklist_url`, se descarga desde ahí (p. ej.
    // el inbound.txt de bitwire-it/ipblocklist) y se cachea en `blacklist_file`
    // (o en un archivo por defecto) para uso offline. Sin URL, se usa el archivo
    // local como antes.
    // La lista de URL es la capa `upstream`; el archivo local es la capa `local`.
    let (local_blacklist, upstream_blacklist, blacklist_status) = if let Some(url) =
        &config.detection.blacklist_url
    {
        let cache_path = config
            .detection
            .blacklist_file
            .clone()
            .unwrap_or_else(|| PathBuf::from("./blacklist.cache.txt"));
        match fetch_blacklist_text(url).await {
            Ok(text) => {
                let (list, discarded) = Blacklist::from_lines_lenient(&text);
                if list.is_empty() {
                    eprintln!("sc-sentinel-agent: blacklist descargada sin entradas válidas ({discarded} líneas descartadas); se intenta el cache local");
                    match Blacklist::from_path(&cache_path) {
                        Ok(list) => (Blacklist::default(), list, "cache".to_string()),
                        Err(_) => {
                            eprintln!("sc-sentinel-agent: sin cache local de blacklist; se arranca sin blacklist");
                            (
                                Blacklist::default(),
                                Blacklist::default(),
                                "error".to_string(),
                            )
                        }
                    }
                } else {
                    if discarded > 0 {
                        health.note_error(format!("blacklist: {discarded} líneas descartadas"));
                        eprintln!("sc-sentinel-agent: blacklist descargada con {discarded} líneas descartadas");
                    }
                    // Escritura atómica y solo con al menos una entrada válida.
                    if let Err(error) = write_blacklist_cache_atomically(&cache_path, &text, &list)
                    {
                        health.note_error(format!("cache de blacklist: {error}"));
                        eprintln!(
                            "sc-sentinel-agent: no se pudo escribir el cache de blacklist ({error})"
                        );
                    }
                    (Blacklist::default(), list, "url".to_string())
                }
            }
            Err(error) => {
                eprintln!("sc-sentinel-agent: no se pudo descargar la blacklist ({error}); se intenta el cache local");
                match Blacklist::from_path(&cache_path) {
                    Ok(list) => (Blacklist::default(), list, "cache".to_string()),
                    Err(_) => {
                        eprintln!("sc-sentinel-agent: sin cache local de blacklist; se arranca sin blacklist");
                        (
                            Blacklist::default(),
                            Blacklist::default(),
                            "error".to_string(),
                        )
                    }
                }
            }
        }
    } else {
        match &config.detection.blacklist_file {
            Some(path) => match Blacklist::from_path(path) {
                Ok(list) => (list, Blacklist::default(), "file".to_string()),
                Err(error) => {
                    eprintln!("sc-sentinel-agent: blacklist inválida: {error}");
                    return 2;
                }
            },
            None => (
                Blacklist::default(),
                Blacklist::default(),
                "none".to_string(),
            ),
        }
    };

    // Cache de la blacklist gestionada (Fase 3): sirve para arrancar sin red y
    // para no perder la lista si el dashboard no responde.
    let managed_cache_path = config
        .detection
        .blacklist_file
        .clone()
        .map(|path| PathBuf::from(format!("{}.managed", path.display())))
        .unwrap_or_else(|| PathBuf::from("./blacklist.cache.managed.txt"));
    let managed_blacklist = if config.detection.managed_blacklist_url.is_some() {
        match Blacklist::from_path(&managed_cache_path) {
            Ok(list) => list,
            // Primer arranque: no hay cache todavía, no es un error.
            Err(BlacklistError::Io { source, .. })
                if source.kind() == std::io::ErrorKind::NotFound =>
            {
                Blacklist::default()
            }
            Err(error) => {
                // Un cache ilegible o corrupto no debe pasar inadvertido: el
                // agente arrancaría sin las entradas gestionadas sin decirlo.
                eprintln!("sc-sentinel-agent: cache de blacklist gestionada ilegible: {error}");
                health.note_error(format!("cache de blacklist gestionada: {error}"));
                Blacklist::default()
            }
        }
    } else {
        Blacklist::default()
    };
    let layers = Arc::new(std::sync::Mutex::new(BlacklistLayers {
        local: local_blacklist,
        upstream: upstream_blacklist,
        managed: managed_blacklist,
    }));
    let blacklist = lock_layers(&layers).merged();
    health
        .blacklist_entries
        .store(blacklist.len() as u64, std::sync::atomic::Ordering::Relaxed);
    let allowlist = match &config.detection.allowlist_file {
        Some(path) => match Blacklist::from_path(path) {
            Ok(list) => list,
            Err(error) => {
                eprintln!("sc-sentinel-agent: allowlist inválida: {error}");
                return 2;
            }
        },
        None => Blacklist::default(),
    };
    let detection = &config.detection;
    let detector_config = DetectorConfig {
        enabled: detection.enabled,
        max_alerts: agg_cfg.max_alerts,
        blacklist: Arc::new(blacklist),
        allowlist,
        port_scan_min_ports: detection.port_scan_min_ports,
        port_scan_min_connections: detection.port_scan_min_connections,
        port_scan_max_connections_per_port: detection.port_scan_max_connections_per_port,
        inbound_scan_enabled: detection.inbound_scan_enabled,
        inbound_scan_min_ports: detection.inbound_scan_min_ports,
        inbound_scan_min_connections: detection.inbound_scan_min_connections,
        inbound_scan_max_connections_per_port: detection.inbound_scan_max_connections_per_port,
        dns_min_queries: detection.dns_min_queries,
        dns_min_bytes: detection.dns_min_bytes,
        dns_min_avg_bytes: detection.dns_min_avg_bytes,
        volume_min_bytes: detection.volume_min_bytes,
        drop_ratio_percent: detection.drop_ratio_percent,
        min_drops: detection.min_drops,
        min_parse_errors: detection.min_parse_errors,
    };
    if !detector_config.enabled {
        tracing::warn!(
            event = "detection_disabled",
            "motor determinista deshabilitado por configuración"
        );
    }

    // OT (M6): configuración aislable. Un error aquí deshabilita OT pero
    // mantiene la captura y la detección IT, publicando configuration_error
    // en /status. Nunca se sustituye por una allowlist vacía.
    let mut ot_enabled = config.ot.enabled;
    let mut ot_configuration_error: Option<String> = None;
    if ot_enabled {
        if let Err(error) = config.validate_ot() {
            ot_enabled = false;
            ot_configuration_error = Some("ot: configuración inválida".to_string());
            tracing::warn!(event = "ot_configuration_error", %error, "OT deshabilitado por configuración");
        }
    }
    let mut ot_hmac_key_bytes: Option<Vec<u8>> = None;
    let ot_detector: Option<OtDetector> = if ot_enabled {
        // Clave HMAC OT específica (no reutiliza la de IT).
        let ot_hmac_key = match config.resolve_ot_hmac_key() {
            Ok(resolved) => {
                if resolved.generated {
                    tracing::warn!(
                        event = "ot_hmac_key_generated",
                        "clave HMAC OT generada y persistida"
                    );
                }
                resolved.key
            }
            Err(error) => {
                ot_enabled = false;
                ot_configuration_error = Some("ot: clave HMAC irresoluble".to_string());
                tracing::warn!(event = "ot_configuration_error", %error, "OT deshabilitado");
                Vec::new()
            }
        };
        if !ot_enabled {
            None
        } else {
            ot_hmac_key_bytes = Some(ot_hmac_key.clone());
            // Allowlist: archivo obligatorio si OT está habilitado.
            let allowlist = match &config.ot.allowlist_file {
                Some(path) => match Allowlist::from_path(path) {
                    Ok(list) => list,
                    Err(error) => {
                        ot_enabled = false;
                        ot_configuration_error = Some("ot: allowlist inválida".to_string());
                        tracing::warn!(event = "ot_configuration_error", %error, "OT deshabilitado");
                        Allowlist::default()
                    }
                },
                None => {
                    ot_enabled = false;
                    ot_configuration_error = Some("ot: allowlist ausente".to_string());
                    tracing::warn!(
                        event = "ot_configuration_error",
                        "OT deshabilitado: falta allowlist"
                    );
                    Allowlist::default()
                }
            };
            if !ot_enabled {
                ot_hmac_key_bytes = None;
                None
            } else {
                let ot_config = OtConfig {
                    allowlist,
                    max_events: config.ot.max_entries,
                    cooldown_windows: config.ot.cooldown_windows,
                };
                Some(OtDetector::new(ot_config))
            }
        }
    } else {
        None
    };
    if !ot_enabled && config.ot.enabled {
        tracing::warn!(event = "ot_disabled", "OT deshabilitado");
    }

    // Channels
    let (snap_tx, mut snap_rx) = mpsc::channel::<AggregatedWindow>(1000);

    // Setup capture
    let use_offline = args.offline || args.fixture.is_some();
    // La ruta del fixture se resuelve en runtime: el binario no lleva la ruta
    // de compilación embebida. Prioridad: --fixture, luego el árbol de
    // desarrollo (junto al binario o en sus ancestros).
    let fixture_path = args.fixture.clone().or_else(default_fixture_path);

    // Mantiene vivo el monitor de IPs hasta el apagado del agente. En modos
    // sin captura live queda en `None`.
    let mut _local_ip_monitor: Option<LocalIpMonitor> = None;

    // Descubrimiento pasivo (v0.2.0, tarea 2.3): opt-in, requiere interfaces
    // explícitas y clave HMAC propia. Cualquier fallo lo deja deshabilitado con
    // motivo en /status; nunca usa «todas» ni una clave de otro dominio.
    let mut discovery_degraded: Option<String> = None;
    let mut discovery_key: Option<Vec<u8>> = None;
    let discovery_enabled = if config.discovery.enabled {
        match config.validate_discovery() {
            Err(error) => {
                discovery_degraded = Some(error.to_string());
                false
            }
            Ok(()) if config.discovery.interfaces.is_empty() => {
                discovery_degraded = Some("discovery: interfaces vacío; deshabilitado".to_string());
                false
            }
            Ok(()) => match config.resolve_discovery_hmac_key() {
                Ok(resolved) => {
                    discovery_key = Some(resolved.key);
                    true
                }
                Err(error) => {
                    discovery_degraded = Some(error.to_string());
                    false
                }
            },
        }
    } else {
        false
    };

    let mut capture = if args.no_capture {
        // Solo colector (M4): sin captura live ni offline; el pipeline sigue
        // idéntico pero el canal de captura no recibe nada. Así el colector
        // UDP es la única fuente (política de fuente exclusiva).
        tracing::info!(
            event = "no_capture",
            "collector-only: captura deshabilitada"
        );
        // Canal de captura vacío: su Tx se descarta, así que el rx cierra al
        // instante y el reenvío termina (el brazo del select queda desactivado).
        CaptureChannel::new()
    } else if use_offline {
        let Some(fixture) = fixture_path.as_ref() else {
            eprintln!(
                "sc-sentinel-agent: no se encontró el fixture pcap; indica la ruta con --fixture <ruta>"
            );
            return 2;
        };
        match run_offline_with_discovery(
            fixture,
            LocalIpSet::default(),
            ot_hmac_key_bytes.clone(),
            discovery_enabled,
        ) {
            Ok(capture) => capture,
            Err(error) => {
                tracing::error!(event = "offline_load_failed", %error, "no se pudo abrir el fixture pcap");
                return 1;
            }
        }
    } else {
        match args.interface.as_deref() {
            Some(iface) => {
                tracing::info!(interface = iface, "captura live");
                // §5: sin las IPs locales el parser descarta todo el tráfico (IPs no locales).
                let initial = match local_ips_for_interface(iface) {
                    Ok(local) => local,
                    Err(error) => {
                        tracing::error!(event = "interface_lookup_failed", %error, interface = iface, "no se pudo resolver la interfaz");
                        return 1;
                    }
                };

                let usable = initial.has_usable_ipv4();
                health.note_local_ips(usable, initial.ipv4_count() as u64);
                if !usable {
                    tracing::warn!(
                        event = "local_ips_degraded",
                        interface = iface,
                        ipv4_count = initial.ipv4_count(),
                        ipv6_count = initial.ipv6_count(),
                        "sin IPv4 no APIPA al arrancar: captura degradada hasta el próximo refresco"
                    );
                }

                let (ip_tx, ip_rx) = std_mpsc::channel();
                let ip_dirty = Arc::new(AtomicBool::new(false));
                let ip_dirty_monitor = Arc::clone(&ip_dirty);
                let health_monitor = health.clone();
                match start_local_ip_monitor(
                    iface.to_string(),
                    initial.clone(),
                    LOCAL_IP_REFRESH_INTERVAL,
                    local_ips_for_interface,
                    move |set, changed| {
                        health_monitor
                            .note_local_ips(set.has_usable_ipv4(), set.ipv4_count() as u64);
                        if changed {
                            let _ = ip_tx.send(set.clone());
                            ip_dirty_monitor.store(true, Ordering::Release);
                        }
                    },
                ) {
                    Ok(monitor) => _local_ip_monitor = Some(monitor),
                    Err(error) => tracing::error!(
                        event = "local_ip_monitor_start_failed",
                        %error,
                        "no se pudo iniciar el monitor de IPs locales"
                    ),
                }

                match run_live_with_discovery(
                    iface,
                    initial,
                    ip_rx,
                    ip_dirty,
                    ot_hmac_key_bytes.clone(),
                    discovery_enabled,
                ) {
                    Ok(capture) => capture,
                    Err(error) => {
                        tracing::error!(event = "capture_start_failed", %error, interface = iface, "no se pudo abrir la captura");
                        return 1;
                    }
                }
            }
            None => {
                eprintln!(
                    "sc-sentinel-agent: sin --offline/--fixture hay que indicar --interface (o correr --list-interfaces para ver las disponibles)"
                );
                return 2;
            }
        }
    };

    let discovery_rx = capture.discovery.take();

    // §9: el aggregator publica los contadores crudos de captura en cada snapshot
    // (sin esperar un tick periódico, que dejaba el primer health en 0).
    let capture_counters = if args.no_capture {
        CaptureCounters {
            packets_seen: None,
            packets_dropped: None,
            parse_errors: None,
        }
    } else {
        CaptureCounters {
            packets_seen: Some(capture.packets_seen.clone()),
            packets_dropped: Some(capture.drops.clone()),
            parse_errors: Some(capture.parse_errors.clone()),
        }
    };

    // Merge de fuentes: captura y colector escriben al mismo canal y el
    // aggregator sigue consumiendo un único Receiver (no se modifica).
    let CaptureChannelPair {
        channel: merged_channel,
        producer: merged_producer,
    } = CaptureChannelPair::new();

    let mut collector_handle =
        start_collector(&config.collector, merged_producer.clone(), health.clone()).await;

    // Dedup pcap+flow (pcap-vs-flow §7): la decisión de diseño es "fuente
    // exclusiva por segmento" — si la captura live y el colector atienden el
    // mismo segmento, el mismo tráfico entra dos veces al aggregator. El agente
    // no puede saber si hay solape real, así que advierte una sola vez al
    // arranque para que el operador revise la topología.
    if source_overlap(!use_offline && !args.no_capture, config.collector.enabled) {
        tracing::warn!(
            event = "source_overlap",
            "captura live y colector activos a la vez: si ambos ven el mismo segmento, el tráfico se contaría doble; usar una sola fuente por segmento (docs/testing/pcap-vs-flow.md §7)"
        );
    }

    let mut capture_rx = capture.rx;
    let forward_producer = merged_producer.clone();
    let mut capture_forward = tokio::spawn(async move {
        while let Some(update) = capture_rx.recv().await {
            // `send` aplica backpressure: si el aggregator se atrasa, el
            // descarte ocurre en el canal de captura, donde ya se cuenta.
            if forward_producer.send(update).await.is_err() {
                break;
            }
        }
    });
    // Sin este drop el canal quedaría abierto y el aggregator nunca drenaría.
    drop(merged_producer);

    let aggregator = WindowAggregator::new(agg_cfg, geo.clone(), asn_geo.clone(), health.clone())
        .with_capture_counters(capture_counters);
    let mut aggregator_handle = tokio::spawn(async move {
        aggregator.run(merged_channel.rx, snap_tx).await;
    });

    // Setup sync/spool
    let spool_config = SpoolConfig {
        path: config.spool.path.clone(),
        max_bytes: config.spool.max_bytes,
        max_age_days: config.spool.max_age_days,
    };
    let endpoint = args
        .endpoint
        .clone()
        .unwrap_or_else(|| config.ingest.url.clone());
    tracing::info!(
        endpoint = %endpoint,
        spool = %spool_config.path.display(),
        compression = %config.ingest.compression,
        "config cargada"
    );
    let spool = match Spool::open(spool_config) {
        Ok(spool) => Arc::new(Mutex::new(spool)),
        Err(error) => {
            tracing::error!(event = "spool_open_failed", %error, "no se pudo abrir el spool local");
            return 1;
        }
    };

    // Línea base local de anomalías (Fase 10): SQLite por device. Un fallo al
    // abrirla no detiene el agente; solo desactiva los candidatos.
    let ml_store = if config.ml.enabled {
        match baseline::BaselineStore::open(&config.ml.baseline_path) {
            Ok(store) => Some(Arc::new(Mutex::new(store))),
            Err(error) => {
                tracing::warn!(
                    event = "baseline_open_failed",
                    %error,
                    "no se pudo abrir la línea base de anomalías; se sigue sin candidatos"
                );
                None
            }
        }
    } else {
        None
    };

    // §9: publica el tamaño real del spool (0 = vacío) en cada snapshot de health.
    let spool_health = health.clone();
    let spool_stats = spool.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(1));
        let mut ticks: u64 = 0;
        loop {
            ticker.tick().await;
            let mut spool = spool_stats.lock().await;
            let bytes = spool.len_bytes().unwrap_or(0);
            spool_health.spool_bytes.store(bytes, Ordering::Relaxed);
            let ot_pending = spool.pending_ot_batches().unwrap_or(0);
            spool_health
                .ot_pending_batches
                .store(ot_pending, Ordering::Relaxed);
            // §9.4: la cota (edad y 500 MB) se aplica aunque el backend esté caído.
            ticks += 1;
            if ticks % RETENTION_EVERY_TICKS == 0 {
                let report = spool.enforce_retention(chrono::Utc::now().timestamp());
                if report.dropped_windows > 0 {
                    tracing::warn!(
                        event = "spool_retention",
                        dropped_windows = report.dropped_windows,
                        dropped_bytes = report.dropped_bytes,
                        "spool: ventanas descartadas por retención"
                    );
                }
            }
        }
    });
    let device = DeviceInfo {
        id: device_id,
        agent_version: env!("CARGO_PKG_VERSION").to_string(),
        boot_id: current_boot_id(),
    };
    // F1: endpoint local para la GUI (127.0.0.1:8387). No lleva autenticación,
    // así que solo se abre en loopback. Si el puerto está ocupado, el agente
    // sigue funcionando y la GUI mostrará "Desconectado".
    // Se crea antes del publicador de ventanas: este es quien alimenta el
    // historial que `/status` expone a la GUI.
    // En Windows el modo refleja si el proceso corre bajo el SCM; en Linux no
    // hay servicio integrado, así que siempre es consola.
    #[cfg(windows)]
    let agent_mode = if service::is_service() {
        "service".to_string()
    } else {
        "console".to_string()
    };
    #[cfg(not(windows))]
    let agent_mode = "console".to_string();
    let status_shared = StatusShared::new(
        health.clone(),
        StatusConfig {
            agent_version: env!("CARGO_PKG_VERSION").to_string(),
            device_id: device.id.clone(),
            mode: agent_mode,
            capture_enabled: !args.no_capture,
            collector_ports: if config.collector.enabled {
                config
                    .collector
                    .listeners
                    .iter()
                    .map(|listener| listener.port)
                    .collect()
            } else {
                Vec::new()
            },
            geo_loaded,
            geo_country_loaded,
            geo_asn_loaded,
            // La interfaz que el agente ya usa para capturar: no se relee del
            // binPath del SCM, que puede estar editado a mano.
            interface: args.interface.clone(),
            ot_enabled,
            ot_configuration_error: ot_configuration_error.clone(),
        },
    );
    status_shared.set_blacklist_status(Some(blacklist_status));
    status_shared.set_sync_interval_seconds(sync_interval().as_secs());
    // El mismo token del device autentica la descarga de la blacklist gestionada.
    let managed_token = api_key.clone();
    let siem_runtime = siem::SiemRuntime::new(&config.siem, &endpoint, managed_token.clone());
    let control_runtime = anomaly::ControlRuntime::new(
        &endpoint,
        managed_token.clone(),
        ml_store.clone(),
        device.id.clone(),
    );
    // El runtime se crea siempre para atender el botón de Ajustes de la GUI
    // (`POST /update-now`); el ciclo periódico automático solo corre si
    // `auto_update.enabled = true` (opt-in, ADR-0035).
    let update_runtime = update::UpdateRuntime::manual(&config.auto_update);
    let auto_update_enabled = config.auto_update.enabled;
    status_shared.set_update_status("idle", None, None);
    let client = match IngestClient::new(endpoint, api_key) {
        Ok(client) => client,
        Err(error) => {
            tracing::error!(event = "ingest_client_failed", %error, "no se pudo crear el cliente de ingest");
            return 1;
        }
    };

    // Canal para refrescar la blacklist en caliente (Fase 2): el refresco envía
    // la lista nueva por aquí y el task del spooler la aplica sin lock.
    let (bl_tx, bl_rx) = mpsc::channel::<Arc<Blacklist>>(1);
    // Canal de apagado: se crea aquí para que el spooler y el refresco lo observen.
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let spooler_shutdown = shutdown_rx.clone();

    // Descubrimiento pasivo (tarea 2.3): estado en /status y tarea que consume
    // el canal de captura 2.1. Sin interfaces o sin clave queda deshabilitado y
    // el motivo se publica en /status.
    status_shared.set_discovery_mode(discovery_enabled.then_some(config.discovery.mode.as_str()));
    if discovery_enabled {
        status_shared.set_discovery_listeners(config.discovery.interfaces.clone());
    }
    status_shared.set_discovery_degraded(discovery_degraded.as_deref());
    let oui_table = if discovery_enabled {
        load_oui_cache(&config.discovery.oui_cache).map(Arc::new)
    } else {
        None
    };
    status_shared.set_oui_loaded(oui_table.is_some(), None);
    // Última foto de la caché compartida entre la tarea de descubrimiento y el
    // spooler que arma la ventana (bloque `devices`, tarea 2.6).
    let discovery_records: Arc<std::sync::Mutex<Vec<sc_agent::discovery::DeviceRecord>>> =
        Arc::new(std::sync::Mutex::new(Vec::new()));
    if discovery_enabled {
        if let (Some(disc), Some(key)) = (discovery_rx, discovery_key.clone()) {
            let mut rx = disc.rx;
            let store = match DiscoveryStore::open(&config.discovery.local_db) {
                Ok(store) => Some(Arc::new(std::sync::Mutex::new(store))),
                Err(error) => {
                    tracing::warn!(
                        event = "discovery_store_failed",
                        %error,
                        "almacén local de descubrimiento no disponible"
                    );
                    status_shared.set_discovery_degraded(Some(
                        "almacén local de descubrimiento no disponible",
                    ));
                    None
                }
            };
            let task_status = status_shared.clone();
            let task_oui = oui_table.clone();
            let task_device = device.id.clone();
            let max_devices = config.discovery.max_devices;
            let mut shutdown_disc = shutdown_rx.clone();
            let task_records = discovery_records.clone();
            tokio::spawn(async move {
                let mut cache = DeviceCache::new(max_devices, DEVICE_TTL_SECS);
                let mut ticker = tokio::time::interval(Duration::from_secs(30));
                loop {
                    tokio::select! {
                        maybe = rx.recv() => match maybe {
                            Some(frame) => {
                                let now = chrono::Utc::now().timestamp();
                                if let Some(record) = observe_frame(
                                    &mut cache,
                                    &frame,
                                    &key,
                                    &task_device,
                                    task_oui.as_deref(),
                                    now,
                                ) {
                                    if let Some(store) = &store {
                                        if let Ok(guard) = store.lock() {
                                            if let Err(error) = guard.upsert(&record) {
                                                tracing::warn!(
                                                    event = "discovery_upsert_failed",
                                                    %error,
                                                    "no se pudo persistir el dispositivo"
                                                );
                                            }
                                        }
                                    }
                                    task_status.set_devices_seen(cache.len() as u64);
                                    if let Ok(mut guard) = task_records.lock() {
                                        *guard = cache.records();
                                    }
                                }
                            }
                            None => break,
                        },
                        _ = ticker.tick() => {
                            let now = chrono::Utc::now().timestamp();
                            cache.expire(now);
                            task_status.set_devices_seen(cache.len() as u64);
                            if let Ok(mut guard) = task_records.lock() {
                                *guard = cache.records();
                            }
                            if let Some(store) = &store {
                                if let Ok(guard) = store.lock() {
                                    let _ = guard.prune_older_than(now - DEVICE_TTL_SECS);
                                }
                            }
                        }
                        _ = shutdown_disc.changed() => break,
                    }
                }
            });
        }
        // Registro OUI: si no hay caché local válida se intenta una descarga
        // puntual con techo de bytes y escritura atómica (ADR-0042).
        if oui_table.is_none() {
            let path = config.discovery.oui_cache.clone();
            let status_oui = status_shared.clone();
            tokio::spawn(async move {
                match fetch_oui_to_cache(DISCOVERY_OUI_URL, &path, None).await {
                    Ok(OuiFetch::Updated {
                        emitted_at,
                        entries,
                    }) => {
                        status_oui.set_oui_loaded(true, Some(&emitted_at));
                        tracing::info!(event = "oui_loaded", entries, "registro OUI cargado");
                    }
                    Ok(OuiFetch::NotModified) => {}
                    Err(error) => {
                        status_oui.set_oui_loaded(false, None);
                        tracing::warn!(
                            event = "oui_fetch_failed",
                            %error,
                            "sin datos de fabricante"
                        );
                    }
                }
            });
        }
    }
    let spooler_health = health.clone();

    // Process snapshots
    let spool_clone = spool.clone();
    let device_clone = device.clone();
    let status_windows = status_shared.clone();
    let ml_store_spooler = ml_store.clone();
    let discovery_records_spooler = discovery_records.clone();
    let discovery_mode_spooler = config.discovery.mode.clone();
    let discovery_max_devices = config.discovery.max_devices;
    let anonymize_hosts = config.privacy.anonymize_hosts;
    let spooler_handle = tokio::spawn(async move {
        let mut last_reported_devices: std::collections::HashMap<String, i64> =
            std::collections::HashMap::new();
        let mut anomaly_tracker = anomaly::AnomalyTracker::new();
        let mut ot_detector = ot_detector;
        let mut detector_config = detector_config;
        let mut bl_rx = bl_rx;
        let mut shutdown_rx = spooler_shutdown;
        let health = spooler_health;
        let seq_base = sequence_base();
        loop {
            let frame = tokio::select! {
                // `recv()` devuelve None cuando el aggregator cierra el canal
                // (fin de captura o abort por drenaje agotado). Sin este brazo
                // el spooler seguia esperando `shutdown_rx`, que se envia
                // recien DESPUES de este join: deadlock en el apagado. Ese
                // defecto impedia emitir `spool_flushed` y terminar (0.1.15).
                maybe = snap_rx.recv() => match maybe {
                    Some(frame) => frame,
                    None => break,
                },
                Some(bl) = bl_rx.recv() => {
                    detector_config.blacklist = bl;
                    health.blacklist_entries.store(detector_config.blacklist.len() as u64, Ordering::Relaxed);
                    continue;
                }
                _ = shutdown_rx.changed() => break,
            };
            let AggregatedWindow {
                window,
                mut snapshot,
                signals,
                ot_observations,
            } = frame;
            let detected =
                sc_detect::detect_and_apply(&window, &signals, &detector_config, &mut snapshot);
            if let Some(store) = &ml_store_spooler {
                let store = store.lock().await;
                if !snapshot.alerts.is_empty() {
                    let _ = store.freeze(&device_clone.id);
                }
                if let Some(candidate) = anomaly_tracker.observe(
                    &store,
                    &device_clone.id,
                    &window.start.to_rfc3339(),
                    &snapshot,
                ) {
                    snapshot.anomaly_candidate = Some(candidate);
                }
            }
            // OT pasivo (M6): alimenta el detector con las observaciones normalizadas
            // capturadas en esta ventana y pobla `snapshot.ot`.
            if !ot_observations.is_empty() {
                if let Some(detector) = ot_detector.as_mut() {
                    let events = detector.observe(window.sequence, &ot_observations);
                    snapshot.ot = Some(sc_detect::build_ot_block(
                        events,
                        &ot_observations,
                        &window.start.to_rfc3339(),
                        &window.end.to_rfc3339(),
                    ));
                }
            }
            // Señales OT de salud (M6): derivadas del bloque `ot` de la ventana,
            // condicionales: si `snapshot.ot` es None se omiten (skip_serializing_if).
            if let Some(ot) = &snapshot.ot {
                let mut host_keys: std::collections::BTreeSet<&str> =
                    std::collections::BTreeSet::new();
                for ep in &ot.endpoints {
                    host_keys.insert(ep.host_key.as_str());
                }
                snapshot.health.ot_assets_count = Some(host_keys.len() as u64);
                let mut names: Vec<String> = ot.protocols.iter().map(|p| p.name.clone()).collect();
                names.sort();
                names.dedup();
                if names.len() > 8 {
                    names.truncate(8);
                }
                snapshot.health.ot_protocols = Some(names);
                snapshot.health.ot_events_count = Some(ot.events.len() as u64);
            }
            if !detected.alerts.is_empty() {
                tracing::debug!(
                    event = "alerts_detected",
                    count = detected.alerts.len(),
                    window = %window.id,
                    "alertas deterministas generadas"
                );
            }
            // Inventario LAN (tarea 2.6): bloque delta/coalescido y señal
            // `health.devices_seen`; nunca se guarda en snapshot_json en la web.
            if discovery_enabled {
                let records = discovery_records_spooler
                    .lock()
                    .map(|guard| guard.clone())
                    .unwrap_or_default();
                snapshot.health.devices_seen = Some(records.len() as u64);
                snapshot.health.discovery_mode = Some(discovery_mode_spooler.clone());
                snapshot.health.discovery_capable = Some(true);
                snapshot.health.inventory_schema_version = Some(1);
                if let Some(block) = sc_agent::discovery::build_device_block(
                    &records,
                    &mut last_reported_devices,
                    discovery_max_devices,
                    anonymize_hosts,
                ) {
                    snapshot.devices = Some(block);
                }
            }
            let now = chrono::Utc::now();
            // Historial para `/status`: se registra al construir la ventana y no
            // al enviarla, porque un 2xx borra la fila del spool (ADR-0008) y la
            // GUI necesita el histórico reciente para su tabla y su gráfico.
            status_windows.set_ot_events_last_window(
                snapshot.ot.as_ref().map(|ot| ot.events.len()).unwrap_or(0),
            );
            status_windows.record_window(WindowStatus {
                start_at: window
                    .start
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                packets_seen: snapshot.health.packets_seen,
                packets_dropped: snapshot.health.packets_dropped,
                parse_errors: snapshot.health.parse_errors,
                top_countries: snapshot
                    .top_countries
                    .iter()
                    .map(|c| c.country.clone())
                    .collect(),
            });
            // Las ventanas sin tráfico y sin alertas no se persisten: spolearlas
            // despertaba el cómputo de Neon cada intervalo sin aportar datos.
            let no_traffic = signals.hosts.is_empty()
                && signals.ports.is_empty()
                && snapshot.top_hosts.is_empty()
                && snapshot.top_ports.is_empty()
                && snapshot.top_countries.is_empty()
                && snapshot.top_asns.is_empty()
                && snapshot.ot.is_none()
                && snapshot.devices.is_none();
            if should_skip_window(no_traffic, detected.alerts.len()) {
                tracing::debug!(
                    event = "empty_window_skipped",
                    window = %window.id,
                    "ventana sin tráfico ni alertas: no se persiste en el spool"
                );
                continue;
            }
            let mut s = spool_clone.lock().await;
            // La secuencia vive en el spool: un contador en memoria reiniciaba en 1 en
            // cada arranque y el backend descartaba las ventanas como duplicadas (§9.2).
            // El base por época mantiene los ids crecientes aunque el spool sea nuevo.
            let seq = match s.next_sequence() {
                Ok(v) => seq_base + v,
                Err(_) => continue,
            };
            let window_id = format!("win_{:016x}", seq);
            // Los extremos son los de la ventana real agregada (alineada a 30 s),
            // no el instante en que el spool la persiste.
            let env = build_envelope(
                &device_clone,
                window_id.clone(),
                seq,
                window.start.timestamp(),
                window.end.timestamp(),
                &snapshot,
            );
            match serde_json::to_vec(&env) {
                Ok(json) => {
                    if let Err(error) = s.push_uncompressed(&window_id, &json, now.timestamp()) {
                        tracing::error!(
                            event = "spool_push_failed",
                            %window_id,
                            %error,
                            "no se pudo persistir la ventana en el spool"
                        );
                    }
                }
                Err(error) => tracing::error!(
                    event = "envelope_serialize_failed",
                    %window_id,
                    %error,
                    "no se pudo serializar la ventana"
                ),
            }
        }
    });

    // Sync loop: solo un 2xx borra del spool (spec §9.2).
    // shutdown_tx/shutdown_rx ya creados arriba (Fase 2).
    let spool_sync = spool.clone();
    // F1: endpoint local para la GUI (127.0.0.1:8387). No lleva autenticación,
    // así que solo se abre en loopback. Si el puerto está ocupado, el agente
    // Permite una segunda instancia (demo/temporal) sin chocar con el servicio,
    // que ya ocupa el puerto por defecto. Solo loopback: no es configurable la
    // interfaz, únicamente el puerto.
    let status_addr = std::env::var("SC_STATUS_ADDR").unwrap_or_else(|_| STATUS_ADDR.to_string());
    match status_addr.parse::<std::net::SocketAddr>() {
        Ok(addr) => match StatusServer::bind(addr, status_shared.clone()).await {
            Ok(server) => tracing::info!(
                event = "status_server_started",
                addr = %server.local_addr(),
                "endpoint de estado local activo"
            ),
            Err(error) => tracing::warn!(
                event = "status_server_failed",
                %error,
                "el endpoint de estado local no se pudo abrir; la GUI quedará en Desconectado"
            ),
        },
        Err(error) => tracing::warn!(
            event = "status_addr_invalid",
            %error,
            "dirección del endpoint de estado inválida"
        ),
    }

    // Refresco periódico de la blacklist (Fase 2): solo si hay URL y refresh_hours > 0.
    let refresh_url = config.detection.blacklist_url.clone();
    let refresh_hours = config.detection.blacklist_refresh_hours;
    let refresh_cache_path = config
        .detection
        .blacklist_file
        .clone()
        .unwrap_or_else(|| PathBuf::from("./blacklist.cache.txt"));
    if let Some(url) = refresh_url {
        if refresh_hours > 0 {
            let hours = refresh_hours;
            let cache_path = refresh_cache_path;
            let health_refresh = health.clone();
            let tx = bl_tx.clone();
            let mut shutdown_refresh = shutdown_rx.clone();
            let layers_refresh = Arc::clone(&layers);
            tokio::spawn(async move {
                let interval = Duration::from_secs(hours * 3600);
                let mut ticker = tokio::time::interval(interval);
                ticker.tick().await; // saltar el primer disparo inmediato
                loop {
                    tokio::select! {
                        _ = ticker.tick() => {}
                        _ = shutdown_refresh.changed() => { return; }
                    }
                    match fetch_blacklist_text(&url).await {
                        Ok(text) => {
                            let (list, discarded) = Blacklist::from_lines_lenient(&text);
                            if list.is_empty() {
                                health_refresh.note_error(format!(
                                    "{FEED_BLACKLIST_ERROR_PREFIX} lista vacía"
                                ));
                                continue;
                            }
                            health_refresh.clear_error_with_prefix(FEED_BLACKLIST_ERROR_PREFIX);
                            if discarded > 0 {
                                health_refresh.note_error(format!(
                                    "blacklist: {discarded} líneas descartadas"
                                ));
                            }
                            if let Err(error) =
                                write_blacklist_cache_atomically(&cache_path, &text, &list)
                            {
                                health_refresh.note_error(format!("cache de blacklist: {error}"));
                                eprintln!(
                                    "sc-sentinel-agent: no se pudo escribir el cache de blacklist ({error})"
                                );
                            }
                            let merged = {
                                let mut guard = lock_layers(&layers_refresh);
                                guard.upstream = list;
                                guard.merged()
                            };
                            health_refresh
                                .blacklist_entries
                                .store(merged.len() as u64, Ordering::Relaxed);
                            let _ = tx.send(Arc::new(merged)).await;
                        }
                        Err(error) => {
                            health_refresh
                                .note_error(format!("{FEED_BLACKLIST_ERROR_PREFIX} {error}"));
                        }
                    }
                }
            });
        }
    }

    // Blacklist gestionada (Fase 3): se descarga en cada sync con ETag y se
    // fusiona como capa prioritaria. Un fallo mantiene la última lista conocida.
    if let Some(url) = config.detection.managed_blacklist_url.clone() {
        let tx = bl_tx.clone();
        let health_managed = health.clone();
        let mut shutdown_managed = shutdown_rx.clone();
        let layers_managed = Arc::clone(&layers);
        let cache_path = managed_cache_path.clone();
        let token = managed_token;
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(sync_interval());
            let mut etag: Option<String> = None;
            loop {
                tokio::select! {
                    _ = ticker.tick() => {}
                    _ = shutdown_managed.changed() => return,
                }
                match fetch_managed_blacklist(&url, token.as_deref(), etag.as_deref()).await {
                    Ok(FetchedManagedBlacklist::NotModified) => {
                        // El 304 confirma que la lista sigue al día: el error de
                        // una descarga anterior ya no describe el estado actual.
                        health_managed.clear_error_with_prefix(MANAGED_BLACKLIST_ERROR_PREFIX);
                    }
                    Ok(FetchedManagedBlacklist::Entries {
                        entries,
                        etag: new_etag,
                    }) => {
                        health_managed.clear_error_with_prefix(MANAGED_BLACKLIST_ERROR_PREFIX);
                        let text = entries.join("\n");
                        let (list, discarded) = Blacklist::from_lines_lenient(&text);
                        if discarded > 0 {
                            health_managed.note_error(format!(
                                "blacklist gestionada: {discarded} entradas descartadas"
                            ));
                        }
                        if let Err(error) = write_managed_cache_atomically(&cache_path, &text) {
                            health_managed.note_error(format!("cache de blacklist: {error}"));
                            eprintln!(
                                "sc-sentinel-agent: no se pudo escribir el cache de blacklist gestionada ({error})"
                            );
                        }
                        let merged = {
                            let mut guard = lock_layers(&layers_managed);
                            guard.managed = list;
                            guard.merged()
                        };
                        health_managed
                            .blacklist_entries
                            .store(merged.len() as u64, Ordering::Relaxed);
                        etag = new_etag;
                        let _ = tx.send(Arc::new(merged)).await;
                    }
                    Err(error) => {
                        health_managed
                            .note_error(format!("{MANAGED_BLACKLIST_ERROR_PREFIX} {error}"));
                    }
                }
            }
        });
    }

    // Auto-update (Fase 7, ADR-0035): el ciclo periódico cada 24 h solo corre
    // con opt-in (`enabled = true`); el disparo manual (`POST /update-now`)
    // atiende al botón de Ajustes de la GUI aunque el opt-in esté apagado.
    {
        let mut shutdown_update = shutdown_rx.clone();
        let update_shared = status_shared.clone();
        tokio::spawn(async move {
            let mut ticker =
                tokio::time::interval(Duration::from_secs(update::CHECK_INTERVAL_SECS));
            loop {
                tokio::select! {
                    _ = ticker.tick(), if auto_update_enabled => {}
                    _ = update_shared.wait_update_request() => {
                        tracing::info!(
                            event = "auto_update_manual_requested",
                            "actualización manual solicitada desde la GUI"
                        );
                    }
                    _ = shutdown_update.changed() => return,
                }
                let result = update_runtime
                    .run_once_with(|phase| {
                        publish_update_phase(&update_shared, phase);
                    })
                    .await;
                if let Err(error) = result {
                    tracing::warn!(
                        event = "auto_update_failed",
                        %error,
                        "la consulta o aplicación de auto-update falló"
                    );
                    update_shared.set_update_status(
                        "failed",
                        None,
                        Some(&format!("la actualización falló: {error}")),
                    );
                }
            }
        });
    }

    let sync_handle = tokio::spawn(sync_loop(
        spool_sync,
        client,
        siem_runtime,
        control_runtime,
        device.id.clone(),
        status_shared,
        shutdown_rx,
    ));

    // Apagado ordenado: primera señal (o fin de la captura) drena y persiste;
    // una segunda señal fuerza la salida con código != 0 (plan M1 §6).
    spawn_forced_exit_watchdog();
    let mut aggregator_done = false;
    tokio::select! {
        _ = wait_shutdown_signal(1) => {
            tracing::info!(event = "shutdown_signal", "señal de apagado: drenando pipeline");
        }
        // En modo solo colector la tarea de reenvío termina al instante (el
        // canal de captura está vacío): con `if` desactivo ese brazo para que
        // no apague el agente (la vida útil la dan colector + sync).
        _ = &mut capture_forward, if !args.no_capture => {
            tracing::info!(
                event = "capture_finished",
                "captura finalizada (offline): drenando pipeline"
            );
        }
        _ = &mut aggregator_handle => {
            tracing::info!(event = "capture_finished", "captura finalizada: drenando pipeline");
            aggregator_done = true;
        }
    }

    #[cfg(windows)]
    {
        // SCM Stop: informa StopPending antes del drenaje (puede tardar hasta
        // WINDOW_DRAIN_TIMEOUT + DRAIN_TIMEOUT) para que el SCM no declare timeout.
        crate::service::report_stop_pending();
    }

    // El colector mantiene abierto el canal de merge: se corta y espera a que
    // libere sus sockets antes de drenar la ventana activa.
    if let Some(handle) = collector_handle.take() {
        let addrs = handle.local_addrs().to_vec();
        handle.shutdown().await;
        tracing::info!(
            event = "collector_stopped",
            listeners = ?addrs,
            "colector UDP detenido"
        );
    }

    // 1) Ventana activa: se emite cuando el aggregator cierra el canal de snapshots.
    if !aggregator_done
        && tokio::time::timeout(WINDOW_DRAIN_TIMEOUT, &mut aggregator_handle)
            .await
            .is_err()
    {
        tracing::warn!(
            event = "window_dropped",
            "drenaje agotado: se descarta la ventana en curso"
        );
        // Pérdida de datos: además del log, queda visible en `/status`.
        health.note_error("drenaje agotado: ventana de captura descartada".to_string());
        aggregator_handle.abort();
    }
    let _ = spooler_handle.await;

    // 2) Sync final: envía lo que quede y corta el loop.
    let _ = shutdown_tx.send(true);
    if tokio::time::timeout(DRAIN_TIMEOUT, sync_handle)
        .await
        .is_err()
    {
        tracing::warn!(
            event = "sync_drain_timeout",
            "el loop de sync no terminó dentro del tope"
        );
    }

    // 3) Flush: consolida el WAL y deja el spool listo para el próximo arranque.
    let pending = match spool.lock().await.flush() {
        Ok(pending) => pending,
        Err(error) => {
            tracing::error!(event = "spool_flush_failed", %error, "no se pudo persistir el spool");
            return 1;
        }
    };
    tracing::info!(
        event = "spool_flushed",
        pending,
        "spool persistido: salida limpia"
    );

    0
}

/// ¿Hay solape potencial de fuentes? Captura pcap live y colector activos a la
/// vez (docs/testing/pcap-vs-flow.md §7: fuente exclusiva por segmento).
fn source_overlap(live_capture: bool, collector_enabled: bool) -> bool {
    live_capture && collector_enabled
}

/// Abre los listeners configurados y devuelve el handle para cortarlos al
/// apagar. Un fallo de bind no es fatal: la captura local sigue funcionando y
/// el error se publica en el health del agente.
async fn start_collector(
    section: &CollectorSection,
    producer: FlowProducer,
    health: Arc<HealthRegistry>,
) -> Option<CollectorHandle> {
    if !section.enabled {
        tracing::info!(event = "collector_disabled", "colector UDP deshabilitado");
        return None;
    }

    let listeners: Vec<ListenerConfig> = section
        .listeners
        .iter()
        .map(|listener| {
            let protocol = ProtocolFilter::parse(&listener.protocol).unwrap_or_else(|| {
                tracing::warn!(
                    protocol = %listener.protocol,
                    "protocolo de colector desconocido; se usa auto"
                );
                ProtocolFilter::Auto
            });
            ListenerConfig::new(listener.port).with_protocol(protocol)
        })
        .collect();
    if listeners.is_empty() {
        tracing::warn!(
            event = "collector_without_listeners",
            "el colector está habilitado sin listeners; no se abre ningún socket"
        );
        return None;
    }

    let config = CollectorConfig {
        bind_addr: section.bind_addr,
        listeners,
        template_cache_capacity: section.template_cache_capacity,
        template_cache_ttl_secs: section.template_cache_ttl_secs,
    };
    tracing::info!(
        event = "collector_starting",
        bind_addr = %section.bind_addr,
        listeners = ?section
            .listeners
            .iter()
            .map(|listener| (listener.port, listener.protocol.as_str()))
            .collect::<Vec<_>>(),
        cache_capacity = section.template_cache_capacity,
        cache_ttl_secs = section.template_cache_ttl_secs,
        "abriendo colector UDP"
    );

    // T4.1: se conserva una copia del Arc para espejar las métricas del
    // colector hacia HealthRegistry (el handle no las expone).
    let metrics = CollectorMetrics::new();
    match Collector::new(config, producer, metrics.clone())
        .start()
        .await
    {
        Ok(handle) => {
            tracing::info!(
                event = "collector_started",
                listeners = ?handle.local_addrs(),
                "colector UDP activo"
            );
            // Espejo 1 s: mismo patrón que spool_bytes. publica collector_* en
            // cada snapshot de health (T4.1).
            let mirror_health = health.clone();
            tokio::spawn(async move {
                let mut ticker = tokio::time::interval(Duration::from_secs(1));
                loop {
                    ticker.tick().await;
                    let snap = metrics.snapshot();
                    mirror_health.set_collector_stats(
                        snap.packets_received,
                        snap.packets_dropped,
                        snap.parse_errors,
                        snap.templates_cached,
                        snap.flows_normalized,
                    );
                }
            });
            Some(handle)
        }
        Err(error) => {
            tracing::error!(
                event = "collector_start_failed",
                %error,
                "no se pudo abrir el colector; el agente sigue solo con la captura pcap"
            );
            health.note_error(format!("collector: {error}"));
            None
        }
    }
}

/// Resultado de una pasada de sync.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SyncOutcome {
    /// No quedan batches pendientes.
    Drained,
    /// 429 o error transitorio: reintentar tras el backoff.
    Retry,
    /// 401/403: el device debe re-enrolarse.
    Enrollment,
}

/// Loop de sync: drena el spool en ciclos acotados y respeta el backoff del
/// `Syncer`. Al recibir el apagado drena una última vez (acotado) y termina.
async fn sync_loop(
    spool: Arc<Mutex<Spool>>,
    client: IngestClient,
    siem_runtime: Option<siem::SiemRuntime>,
    control_runtime: Option<anomaly::ControlRuntime>,
    device_id: String,
    status: Arc<StatusShared>,
    mut shutdown: watch::Receiver<bool>,
) {
    let mut syncer = Syncer::new();
    let mut interval = tokio::time::interval(sync_interval());

    'sync: loop {
        // El tick periódico y el disparo manual (`POST /sync-now`) hacen el
        // mismo trabajo; cambia solo qué despertó al loop.
        let manual = tokio::select! {
            _ = interval.tick() => false,
            _ = status.wait_sync_request() => true,
            _ = shutdown.changed() => break,
        };
        if manual {
            tracing::info!(
                event = "sync_manual_triggered",
                "sync manual solicitado por /sync-now"
            );
        }

        // El poll syslog sigue el intervalo de sync configurado (ADR-0036).
        if let Some(runtime) = &siem_runtime {
            runtime.run_once().await;
        }
        // Comandos de línea base (approve/reset) al mismo ritmo (Fase 10).
        if let Some(runtime) = &control_runtime {
            runtime.run_once().await;
        }

        let delay = match run_sync_cycle(
            &spool,
            &client,
            &mut syncer,
            &device_id,
            &status,
            &mut shutdown,
        )
        .await
        {
            Some(delay) => delay,
            None => break 'sync,
        };

        if delay.is_zero() {
            continue;
        }
        tokio::select! {
            _ = tokio::time::sleep(delay) => {}
            _ = shutdown.changed() => break,
        }
    }

    tracing::info!(
        event = "sync_final_drain",
        "drenaje final del spool antes de salir"
    );
    drain_spool(&spool, &client, &mut syncer, &device_id, &status).await;
}

/// Ejecuta un ciclo de sync (drenaje del spool con backoff). Devuelve la
/// espera antes del próximo ciclo, o `None` si llegó el apagado.
async fn run_sync_cycle(
    spool: &Arc<Mutex<Spool>>,
    client: &IngestClient,
    syncer: &mut Syncer,
    device_id: &str,
    status: &StatusShared,
    shutdown: &mut watch::Receiver<bool>,
) -> Option<Duration> {
    if syncer.enrollment_required() {
        tracing::warn!("sync: el device necesita enrolarse; batches retenidos en el spool");
        return Some(ENROLLMENT_RETRY);
    }

    // Un 429 no espera al próximo tick: se reintenta dentro del mismo ciclo
    // hasta vaciar el spool o agotar el presupuesto.
    let inicio = tokio::time::Instant::now();
    loop {
        match sync_pass(spool, client, syncer, device_id, status).await {
            SyncOutcome::Drained => return Some(Duration::ZERO),
            SyncOutcome::Enrollment => return Some(syncer.delay()),
            SyncOutcome::Retry => {
                let backoff = syncer.delay();
                if !queda_presupuesto(inicio.elapsed(), backoff, SYNC_DRAIN_BUDGET) {
                    return Some(backoff);
                }
                tokio::select! {
                    _ = tokio::time::sleep(backoff) => {}
                    _ = shutdown.changed() => return None,
                }
            }
        }
    }
}

/// Envía hasta 10 batches del spool por vuelta hasta vaciarlo o recibir una
/// respuesta que obligue a parar (429, error transitorio o re-enrolamiento).
async fn sync_pass(
    spool: &Arc<Mutex<Spool>>,
    client: &IngestClient,
    syncer: &mut Syncer,
    device_id: &str,
    status: &StatusShared,
) -> SyncOutcome {
    loop {
        let batches = {
            let mut s = spool.lock().await;
            match s.next_batch(10) {
                Ok(batches) => batches,
                Err(error) => {
                    // Un fallo de lectura no significa spool vacío: reintentar
                    // con backoff en vez de dar la pasada por drenada.
                    tracing::error!(
                        event = "spool_read_failed",
                        %error,
                        "no se pudo leer el spool; se reintentará"
                    );
                    return SyncOutcome::Retry;
                }
            }
        };

        if batches.is_empty() {
            return SyncOutcome::Drained;
        }

        // Cada ventana se parsea y se rebasa; las malformadas van directo a
        // dead-letter y no bloquean al resto del lote.
        let mut valid: Vec<(i64, String, sc_core::IngestEnvelope)> = Vec::new();
        let mut decisions: Vec<(i64, String, SyncDecision)> = Vec::new();
        for batch in batches {
            match serde_json::from_slice::<sc_core::IngestEnvelope>(&batch.payload) {
                Ok(mut env) => {
                    if rebase_device_id(&mut env, device_id) {
                        tracing::info!(
                            event = "sync_rebased_device",
                            window_id = %batch.window_id,
                            device_id = %device_id,
                            "sync: ventana reasignada al device enrolado"
                        );
                    }
                    valid.push((batch.row_id, batch.window_id, env));
                }
                Err(_) => {
                    decisions.push((batch.row_id, batch.window_id, SyncDecision::InvalidContract))
                }
            }
        }

        // Una sola petición por lote de hasta 10 ventanas.
        if !valid.is_empty() {
            let row_ids: Vec<i64> = valid.iter().map(|(row_id, _, _)| *row_id).collect();
            let window_ids: Vec<String> = valid.iter().map(|(_, id, _)| id.clone()).collect();
            let envs: Vec<sc_core::IngestEnvelope> =
                valid.into_iter().map(|(_, _, env)| env).collect();
            let mut batch_decisions = client.post_envelopes(&envs).await;
            // 413 del servidor: el lote completo supera el tope de cuerpo. Se
            // reintenta ventana por ventana antes de mandar nada a dead-letter.
            if envs.len() > 1
                && batch_decisions
                    .iter()
                    .all(|decision| *decision == SyncDecision::TooLarge)
            {
                let mut singles = Vec::with_capacity(envs.len());
                for env in &envs {
                    singles.push(
                        client
                            .post_envelopes(std::slice::from_ref(env))
                            .await
                            .pop()
                            .unwrap_or(SyncDecision::Transport),
                    );
                }
                batch_decisions = singles;
            }
            for ((row_id, window_id), decision) in
                row_ids.into_iter().zip(window_ids).zip(batch_decisions)
            {
                decisions.push((row_id, window_id, decision));
            }
        }

        for (row_id, window_id, decision) in decisions {
            let applied = {
                let mut s = spool.lock().await;
                syncer.apply(&mut s, row_id, &decision)
            };

            match applied {
                Ok(Applied::Confirmed) => {
                    tracing::info!(
                        event = "sync_confirmed",
                        window_id = %window_id,
                        "sync: ventana aceptada por el backend"
                    );
                    status.note_sync(&window_id);
                }
                Ok(Applied::DeadLettered) => {
                    tracing::warn!(window_id = %window_id, ?decision, "sync: batch a dead-letter");
                }
                Ok(Applied::EnrollmentRequired) => {
                    tracing::error!(
                        window_id = %window_id,
                        "sync: 401/403, re-enrolar el device"
                    );
                    return SyncOutcome::Enrollment;
                }
                Ok(Applied::Retained) => {
                    tracing::warn!(
                        window_id = %window_id,
                        ?decision,
                        "sync: batch retenido para reintento"
                    );
                    return SyncOutcome::Retry;
                }
                Err(error) => {
                    tracing::error!(
                        window_id = %window_id,
                        %error,
                        "sync: no se pudo aplicar la decisión al spool"
                    );
                    return SyncOutcome::Retry;
                }
            }
        }
    }
}

/// Best-effort al apagar: vacía el spool sin esperar backoff ni enrolamiento.
async fn drain_spool(
    spool: &Arc<Mutex<Spool>>,
    client: &IngestClient,
    syncer: &mut Syncer,
    device_id: &str,
    status: &StatusShared,
) {
    for _ in 0..DRAIN_ATTEMPTS {
        if syncer.enrollment_required() {
            break;
        }
        let pending = { spool.lock().await.pending_count().unwrap_or(0) };
        if pending == 0 {
            break;
        }
        if sync_pass(spool, client, syncer, device_id, status).await != SyncOutcome::Drained {
            // El backend pidió backoff o el device debe re-enrolarse: no tiene
            // sentido bloquear el apagado.
            break;
        }
    }

    let pending = { spool.lock().await.pending_count().unwrap_or(0) };
    if pending == 0 {
        tracing::info!(
            event = "spool_drained",
            "sin batches pendientes tras el drenaje"
        );
    } else {
        tracing::warn!(
            event = "spool_pending",
            pending,
            "quedan batches en el spool para el próximo arranque"
        );
    }
}

/// Emisor de las señales de apagado.
///
/// Cada señal (Ctrl+C, SIGTERM o el Stop del SCM) incrementa el contador. La
/// primera ordena el drenaje del pipeline; la segunda fuerza la salida
/// inmediata con código != 0 (plan M1 §6).
///
/// El CONTEO es lo que hace posible distinguir "primera" de "segunda": el
/// watchdog y el drenaje esperan a la misma fuente, así que con un simple
/// booleano una sola señal del SCM despertaba a los dos y el watchdog
/// abortaba el drenaje (el servicio moría con 130 y el SCM reportaba 1067
/// en lugar del código de salida real).
static SHUTDOWN: OnceLock<watch::Sender<u32>> = OnceLock::new();

/// Canal de señales de apagado (el emisor vive en un static).
fn shutdown_sender() -> &'static watch::Sender<u32> {
    SHUTDOWN.get_or_init(|| watch::channel(0).0)
}

/// Registra una señal de apagado.
pub(crate) fn notify_shutdown_signal() {
    shutdown_sender().send_modify(|count| *count += 1);
}

/// Espera a que se acumulen `objetivo` señales de apagado.
async fn wait_shutdown_signal(objetivo: u32) {
    let mut senales = shutdown_sender().subscribe();
    loop {
        if *senales.borrow_and_update() >= objetivo {
            return;
        }
        if senales.changed().await.is_err() {
            return;
        }
    }
}

/// Escucha las señales de la consola (Ctrl+C y SIGTERM) y las cuenta.
///
/// Se registra UNA sola vez y se cuenta cada pulsación: si el drenaje y el
/// watchdog tuvieran cada uno su propio listener, una sola señal los
/// despertaría a los dos y el watchdog abortaría el drenaje.
fn spawn_console_shutdown_listener() {
    tokio::spawn(async {
        #[cfg(unix)]
        {
            let mut terminate = match signal::unix::signal(signal::unix::SignalKind::terminate()) {
                Ok(handler) => handler,
                Err(error) => {
                    tracing::error!(%error, "no se pudo registrar SIGTERM; solo Ctrl+C");
                    loop {
                        if signal::ctrl_c().await.is_err() {
                            return;
                        }
                        notify_shutdown_signal();
                    }
                }
            };
            loop {
                tokio::select! {
                    _ = signal::ctrl_c() => {}
                    _ = terminate.recv() => {}
                }
                notify_shutdown_signal();
            }
        }
        #[cfg(not(unix))]
        {
            loop {
                if signal::ctrl_c().await.is_err() {
                    return;
                }
                notify_shutdown_signal();
            }
        }
    });
}

/// Identificador de arranque (1..64 caracteres en el contrato).
/// Linux lo lee del kernel; el resto usa un UUID por proceso, que es estable
/// durante toda la vida del agente aunque no identifique al SO.
fn current_boot_id() -> String {
    #[cfg(target_os = "linux")]
    {
        if let Ok(id) = std::fs::read_to_string("/proc/sys/kernel/random/boot_id") {
            let id = id.trim();
            if !id.is_empty() {
                return id.to_string();
            }
        }
    }
    uuid::Uuid::new_v4().to_string()
}

/// Base de la secuencia de ventanas: segundos desde la época. Mantiene los ids
/// crecientes aunque el spool se recree y evita colisiones de idempotencia.
fn sequence_base() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Una ventana sin tráfico y sin alertas no se spopea: spoolarla despierta el
/// cómputo de Neon cada intervalo sin aportar datos. `/status` la registra
/// antes (`record_window`), así que el histórico de la GUI no se pierde.
fn should_skip_window(no_traffic: bool, alert_count: usize) -> bool {
    no_traffic && alert_count == 0
}

fn spawn_forced_exit_watchdog() {
    tokio::spawn(async {
        // Segunda señal: en modo servicio el SCM solo envía una, así que el
        // watchdog espera a la segunda para forzar la salida sin drenar.
        wait_shutdown_signal(2).await;
        tracing::error!(
            event = "shutdown_forced",
            "segunda señal: salida inmediata sin drenar"
        );
        std::process::exit(130);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use sc_capture::Direction;
    use sc_core::{FlowKey, Protocol};
    use tokio::net::UdpSocket;

    #[test]
    fn ventana_vacia_sin_alertas_se_omite() {
        assert!(should_skip_window(true, 0));
    }

    #[test]
    fn ventana_vacia_con_alerta_se_persiste() {
        assert!(!should_skip_window(true, 1));
    }

    #[test]
    fn ventana_con_trafico_se_persiste() {
        assert!(!should_skip_window(false, 0));
    }

    /// La 1ª señal de apagado ordena el drenaje; la 2ª fuerza la salida.
    ///
    /// El SCM solo envía UN Stop: con un contador el watchdog espera a la
    /// segunda señal y el drainage puede completarse (antes el watchdog
    /// abortaba el drenaje y el servicio moría con exit 130 → 1067).
    #[tokio::test]
    async fn la_primera_senal_drena_y_la_segunda_forza_la_salida() {
        let mut senales = shutdown_sender().subscribe();
        let base = *senales.borrow_and_update();

        // Nadie ha señalado todavía: el watchdog sigue esperando.
        let antes = tokio::time::timeout(
            std::time::Duration::from_millis(50),
            wait_shutdown_signal(base + 2),
        )
        .await;
        assert!(antes.is_err(), "no debe resolverse sin señales");

        // Primera señal: suficiente para drenar, insuficiente para forzar.
        notify_shutdown_signal();
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            wait_shutdown_signal(base + 1),
        )
        .await
        .expect("la primera señal debe habilitar el drenaje");
        assert!(
            tokio::time::timeout(
                std::time::Duration::from_millis(50),
                wait_shutdown_signal(base + 2),
            )
            .await
            .is_err(),
            "la primera señal no debe forzar la salida"
        );

        // Segunda señal: ahora sí, salida forzada.
        notify_shutdown_signal();
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            wait_shutdown_signal(base + 2),
        )
        .await
        .expect("la segunda señal debe forzar la salida");
    }

    #[test]
    fn boot_id_resuelto_cabe_en_el_contrato() {
        let boot_id = current_boot_id();
        assert!(!boot_id.is_empty());
        assert!(boot_id.chars().count() <= 64);
    }

    #[test]
    fn cli_parsea_puertos_del_colector_separados_por_coma() {
        let args = Args::try_parse_from(["sc-sentinel-agent", "--collector-port", "2055,4739"])
            .expect("puertos válidos");
        assert_eq!(args.collector_ports, vec![2055, 4739]);
        assert!(!args.collector);
        assert!(!args.no_collector);
    }

    #[test]
    fn cli_rechaza_habilitar_y_deshabilitar_a_la_vez() {
        let error = Args::try_parse_from(["sc-sentinel-agent", "--collector", "--no-collector"])
            .expect_err("flags contradictorios");
        assert_eq!(error.kind(), clap::error::ErrorKind::ArgumentConflict);
    }

    /// Ethernet + IPv4 + TCP con un request Modbus de 10.0.0.1:1234 a
    /// 10.0.0.2:502, para comparar la CLI con el pipeline real.
    fn modbus_request_packet() -> Vec<u8> {
        let payload: [u8; 8] = [0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x01, 0x03];
        let mut tcp = Vec::new();
        tcp.extend_from_slice(&1234u16.to_be_bytes());
        tcp.extend_from_slice(&502u16.to_be_bytes());
        tcp.extend_from_slice(&1u32.to_be_bytes());
        tcp.extend_from_slice(&[0, 0, 0, 1]);
        tcp.push(0x50);
        tcp.push(0x18);
        tcp.extend_from_slice(&[0x05, 0xb4, 0, 0, 0, 0]);
        tcp.extend_from_slice(&payload);

        let mut packet = vec![0u8; 12];
        packet.extend_from_slice(&[0x08, 0x00]);
        packet.push(0x45);
        packet.push(0);
        packet.extend_from_slice(&((20 + tcp.len()) as u16).to_be_bytes());
        packet.extend_from_slice(&[0, 1, 0x40, 0]);
        packet.push(64);
        packet.push(6);
        packet.extend_from_slice(&[0, 0]);
        packet.extend_from_slice(&[10, 0, 0, 1]);
        packet.extend_from_slice(&[10, 0, 0, 2]);
        packet.extend_from_slice(&tcp);
        packet
    }

    #[test]
    fn la_cli_deriva_el_mismo_host_key_que_la_captura() {
        let key = b"ot-test-key";
        let ip = Ipv4Addr::new(10, 0, 0, 1);
        let line = ot_allowlist_line(key, ip, "modbus", None).expect("línea derivada");
        assert_eq!(
            line,
            format!(
                "{} modbus 502",
                sc_capture::ot_host_key_hex(key, u32::from(ip) as u128)
            )
        );

        let (_, ot) = sc_capture::parse_packet(
            &LocalIpSet::default(),
            &modbus_request_packet(),
            0,
            Some(key),
        )
        .expect("sin error");
        let ot = ot.expect("observación Modbus");
        assert_eq!(
            ot.client,
            line.split(' ').next().unwrap(),
            "la línea de la allowlist debe ser el mismo host_key que emite la captura"
        );
    }

    #[test]
    fn la_linea_derivada_valida_en_la_allowlist_y_usa_el_puerto_canonico() {
        let key = b"ot-test-key";
        let line = ot_allowlist_line(key, Ipv4Addr::new(192, 168, 1, 10), "iec104", None)
            .expect("línea derivada");
        assert!(line.ends_with(" iec104 2404"), "{line}");

        let parsed = Allowlist::from_lines(&line).expect("la allowlist acepta la línea");
        assert_eq!(parsed.len(), 1);
        assert!(parsed.allows(
            line.split(' ').next().unwrap(),
            sc_detect::protocol_from_name("iec104").unwrap(),
            2404
        ));

        let custom = ot_allowlist_line(key, Ipv4Addr::new(192, 168, 1, 10), "modbus", Some(8502))
            .expect("puerto no canónico explícito");
        assert!(custom.ends_with(" modbus 8502"), "{custom}");

        assert!(
            ot_allowlist_line(key, Ipv4Addr::new(192, 168, 1, 10), "bacnet", None).is_err(),
            "un protocolo fuera de la allowlist no debe emitir línea"
        );
    }

    #[test]
    fn la_cli_rechaza_nombres_de_host_y_acepta_ipv4() {
        assert!(Args::try_parse_from([
            "sc-sentinel-agent",
            "--derive-ot-host-key",
            "plc01.planta.local"
        ])
        .is_err());
        assert!(
            Args::try_parse_from(["sc-sentinel-agent", "--derive-ot-host-key", "::1"]).is_err(),
            "solo se admiten IPv4"
        );

        let args = Args::try_parse_from(["sc-sentinel-agent", "--derive-ot-host-key", "10.0.0.1"])
            .expect("IPv4 válida");
        assert_eq!(args.derive_ot_host_key, Some(Ipv4Addr::new(10, 0, 0, 1)));
        assert_eq!(args.ot_protocol, "modbus");
        assert_eq!(args.ot_port, None);
    }

    #[test]
    fn solape_de_fuentes_solo_con_captura_live_y_colector() {
        assert!(source_overlap(true, true));
        assert!(
            !source_overlap(false, true),
            "offline/fixture no captura la red"
        );
        assert!(!source_overlap(true, false));
        assert!(!source_overlap(false, false));
    }

    fn nf5_datagram() -> Vec<u8> {
        let mut packet = Vec::with_capacity(72);
        packet.extend_from_slice(&5u16.to_be_bytes());
        packet.extend_from_slice(&1u16.to_be_bytes());
        packet.extend_from_slice(&[0u8; 16]); // uptime, secs, nsecs, secuencia
        packet.extend_from_slice(&[0u8; 4]); // engine + sampling
        packet.extend_from_slice(&[192, 168, 1, 41, 8, 8, 8, 8]);
        packet.extend_from_slice(&[0u8; 4]); // next hop
        packet.extend_from_slice(&[0u8; 4]); // input + output
        packet.extend_from_slice(&10u32.to_be_bytes());
        packet.extend_from_slice(&1_500u32.to_be_bytes());
        packet.extend_from_slice(&[0u8; 8]); // first + last
        packet.extend_from_slice(&51_234u16.to_be_bytes());
        packet.extend_from_slice(&443u16.to_be_bytes());
        packet.extend_from_slice(&[0, 0x10, 6, 0]);
        packet.extend_from_slice(&[0u8; 4]); // src_as + dst_as
        packet.extend_from_slice(&[0u8; 4]); // masks + pad
        packet
    }

    #[tokio::test]
    async fn merge_de_captura_y_colector_entrega_ambos_flujos() {
        let capture = CaptureChannelPair::new();
        let CaptureChannelPair {
            channel: mut merged_channel,
            producer: merged_producer,
        } = CaptureChannelPair::new();

        // Mismo puente que usa main para volcar la captura al canal de merge.
        let mut capture_rx = capture.channel.rx;
        let forward_tx = merged_producer.clone();
        let forward = tokio::spawn(async move {
            while let Some(update) = capture_rx.recv().await {
                if forward_tx.send(update).await.is_err() {
                    break;
                }
            }
        });

        let collector_config =
            CollectorConfig::new([0]).with_bind_addr("127.0.0.1".parse().expect("loopback"));
        let collector = Collector::new(
            collector_config,
            merged_producer.clone(),
            CollectorMetrics::new(),
        )
        .start()
        .await
        .expect("colector en loopback");
        drop(merged_producer);

        capture
            .producer
            .try_push(sc_capture::FlowUpdate {
                ts: 0,
                flow: FlowKey {
                    src_ip: 1,
                    dst_ip: 2,
                    src_port: 1000,
                    dst_port: 80,
                    protocol: Protocol::Tcp,
                },
                bytes: 100,
                packets: 1,
                direction: Direction::Out,
                ot: None,
            })
            .expect("push de captura");

        let sender = UdpSocket::bind("127.0.0.1:0").await.expect("socket UDP");
        sender
            .send_to(&nf5_datagram(), collector.local_addrs()[0])
            .await
            .expect("envío de flujo UDP");

        let mut ports = Vec::new();
        for _ in 0..2 {
            let update = tokio::time::timeout(Duration::from_secs(2), merged_channel.rx.recv())
                .await
                .expect("timeout esperando los dos flujos")
                .expect("canal abierto");
            ports.push(update.flow.dst_port);
        }
        ports.sort_unstable();
        assert_eq!(ports, vec![80, 443]);

        collector.shutdown().await;
        forward.abort();
    }

    /// El presupuesto corta el ciclo antes de que un backoff lo exceda.
    #[test]
    fn el_presupuesto_de_drenaje_corta_antes_de_excederse() {
        assert!(queda_presupuesto(
            Duration::ZERO,
            Duration::from_secs(3),
            SYNC_DRAIN_BUDGET
        ));
        assert!(queda_presupuesto(
            Duration::from_secs(590),
            Duration::from_secs(9),
            SYNC_DRAIN_BUDGET
        ));
        assert!(!queda_presupuesto(
            Duration::from_secs(590),
            Duration::from_secs(10),
            SYNC_DRAIN_BUDGET
        ));
        assert!(!queda_presupuesto(
            SYNC_DRAIN_BUDGET,
            Duration::from_secs(1),
            SYNC_DRAIN_BUDGET
        ));
    }
}
