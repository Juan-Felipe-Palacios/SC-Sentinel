// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Endpoint de estado local para la GUI de administración (`sc-gui`).
//!
//! Escucha **solo** en loopback: no hay autenticación, así que la única
//! defensa es que el socket no salga del equipo. `StatusServer::bind` rechaza
//! cualquier dirección no loopback (incluida `0.0.0.0`) y el puerto se fija en
//! 8387 para que la GUI no tenga que descubrirlo.
//!
//! El JSON no incluye el token ni la URL de ingesta: `device_id` basta para
//! que la GUI muestre qué device está publicando. Los secretos viven solo en
//! el `Environment` del servicio.

use crate::HealthRegistry;
use chrono::{SecondsFormat, TimeZone, Utc};
use http_body_util::Full;
use hyper::body::{Bytes, Incoming};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::Serialize;
use std::collections::VecDeque;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::Notify;
use tokio::task::JoinHandle;

/// Dirección fija del endpoint. Loopback por diseño (spec §19).
pub const STATUS_ADDR: &str = "127.0.0.1:8387";

const CONTENT_TYPE_JSON: &str = "application/json";

/// Cuántas ventanas recientes expone `/status`. Tope duro: 60 × ~70 B ≈ 4 KB.
pub const WINDOW_HISTORY: usize = 60;

/// Contadores de una ventana ya construida, para la tabla y el gráfico de la GUI.
/// Solo conteos y la marca de inicio: nada de IPs ni contenido de paquetes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WindowStatus {
    pub start_at: String,
    pub packets_seen: u64,
    pub packets_dropped: u64,
    pub parse_errors: u64,
    /// Códigos de país (ISO 3166-1 alpha-2) observados en esta ventana,
    /// ordenados por volumen. Vacío si no hay GeoIP o no hubo tráfico.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub top_countries: Vec<String>,
}

/// Fallos al publicar el endpoint.
#[derive(Debug)]
pub enum StatusError {
    /// La dirección pedida no es loopback: el endpoint no tiene autenticación.
    NotLoopback(SocketAddr),
    /// El socket no se pudo abrir (puerto ocupado, permisos).
    Bind {
        addr: SocketAddr,
        source: std::io::Error,
    },
}

impl std::fmt::Display for StatusError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StatusError::NotLoopback(addr) => write!(
                f,
                "el endpoint de estado solo puede escuchar en loopback; se pidió {addr}"
            ),
            StatusError::Bind { addr, source } => {
                write!(
                    f,
                    "no se pudo abrir el endpoint de estado en {addr}: {source}"
                )
            }
        }
    }
}

impl std::error::Error for StatusError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            StatusError::Bind { source, .. } => Some(source),
            StatusError::NotLoopback(_) => None,
        }
    }
}

/// Cuerpo de `GET /status`. Contrato estable de `/status`; sc-gui lo consume
/// por polling (F3) y deserializa con valores por defecto, así que añadir
/// campos aquí no rompe a un cliente anterior.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AgentStatus {
    pub agent_version: String,
    pub device_id: String,
    /// `ok` (captura o colector activos), `degraded` (captura live sin IPv4
    /// utilizable) o `disabled` (modo collector-only).
    pub capture_status: String,
    pub packets_seen: u64,
    pub packets_dropped: u64,
    pub parse_errors: u64,
    pub queue_depth: u64,
    pub spool_bytes: u64,
    pub last_error: Option<String>,
    pub collector_ports: Vec<u16>,
    pub geo_loaded: bool,
    #[serde(default)]
    pub geo_country_loaded: bool,
    #[serde(default)]
    pub geo_asn_loaded: bool,
    pub last_sync_at: Option<String>,
    /// Intervalo efectivo de sync del agente (segundos). La GUI deriva el
    /// umbral de "dato viejo" como `max(5 min, 2 × intervalo)`.
    pub sync_interval_seconds: u64,
    /// `running` mientras el endpoint responda; el estado real del SCM lo
    /// consulta la GUI con `QueryServiceStatus` (F3), porque si el servicio
    /// está detenido no hay proceso que pueda contestar aquí.
    pub service_state: String,
    /// `service` (lanzado por el SCM) o `console` (CLI interactivo).
    pub mode: String,
    /// Segundos desde el arranque **del proceso** (se reinicia con el servicio).
    /// Opcional: un agente anterior no lo envía y la GUI muestra «—».
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uptime_seconds: Option<u64>,
    /// Interfaz de captura que el agente tiene en memoria (`--interface`).
    /// `None` en modo colector puro o con `--offline`/`--fixture`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interface: Option<String>,
    /// Últimas ventanas construidas (máx. `WINDOW_HISTORY`), de más vieja a más
    /// nueva. El spool no sirve para esto: un 2xx lo vacía (ADR-0008).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub windows: Vec<WindowStatus>,
    /// OT habilitado en esta instancia.
    #[serde(default)]
    pub ot_enabled: bool,
    /// Error de configuración OT sanitizado (sin rutas ni valores), si lo hay.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ot_configuration_error: Option<String>,
    /// Eventos OT de la última ventana procesada.
    #[serde(default)]
    pub ot_events_last_window: usize,
    /// Batches del spool que contienen OT.
    #[serde(default)]
    pub ot_pending_batches: usize,
    /// Origen de la blacklist aplicada: `url`, `cache`, `file`, `error` o `none`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blacklist_status: Option<String>,
    /// Estado del conjunto de IPs locales que usa el parser.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_ips_usable: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_ips_ipv4: Option<u64>,
    /// Hora del último refresco exitoso del monitor, no la hora del request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_ips_last_refresh: Option<String>,
    /// Último estado conocido del ciclo de actualización: `idle`, `checking`,
    /// `downloading`, `scheduled`, `up_to_date`, `updated` o `failed`.
    /// Vacío con un agente anterior.
    #[serde(default)]
    pub update_state: String,
    /// Versión remota que se está descargando/aplicando, si se conoce.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub update_version: Option<String>,
    /// Detalle legible del último estado de actualización (sin secretos).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub update_message: Option<String>,
    /// Modo de descubrimiento vigente (`passive`/`active`), si está activo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discovery_mode: Option<String>,
    /// Dispositivos distintos observados (derivado; nunca MAC, IP ni hostname).
    #[serde(default)]
    pub devices_seen: u64,
    /// Registro OUI cargado y parseado.
    #[serde(default)]
    pub oui_loaded: bool,
    /// Hora UTC de la última carga/descarga válida del registro OUI.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oui_fetched_at: Option<String>,
    /// Fuentes/tapas de escucha del descubrimiento (solo interfaces configuradas).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub listeners: Vec<String>,
    /// Motivo de degradación del descubrimiento, si lo hay (sin datos de clase C).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub degraded: Option<String>,
}

/// Estado breve del ciclo de actualización, publicado en `/status`.
#[derive(Debug, Clone, Default)]
pub struct UpdateStatus {
    pub state: String,
    pub version: Option<String>,
    pub message: Option<String>,
}

/// Datos que no cambian mientras el agente corre.
#[derive(Debug, Clone)]
pub struct StatusConfig {
    pub agent_version: String,
    pub device_id: String,
    pub mode: String,
    pub capture_enabled: bool,
    pub collector_ports: Vec<u16>,
    pub geo_loaded: bool,
    pub geo_country_loaded: bool,
    pub geo_asn_loaded: bool,
    /// Interfaz pasada por `--interface`; `None` si no hay captura live.
    pub interface: Option<String>,
    /// OT habilitado.
    pub ot_enabled: bool,
    /// Error de configuración OT sanitizado.
    pub ot_configuration_error: Option<String>,
}

/// Estado compartido entre el agente y el endpoint.
#[derive(Debug)]
pub struct StatusShared {
    health: Arc<HealthRegistry>,
    config: StatusConfig,
    /// Segundos unix del último 2xx; 0 = nunca sincronizó.
    last_sync_unix: AtomicI64,
    last_sync_window: Mutex<Option<String>>,
    /// Segundos unix del arranque del proceso: base del uptime de `/status`.
    started_unix: i64,
    /// Anillo de las últimas ventanas publicadas hacia `/status`.
    windows: Mutex<VecDeque<WindowStatus>>,
    ot_enabled: AtomicBool,
    ot_configuration_error: Mutex<Option<String>>,
    ot_events_last_window: AtomicU64,
    blacklist_status: Mutex<Option<String>>,
    /// Intervalo efectivo de sync del agente (segundos); 900 = default 15 min.
    sync_interval_seconds: AtomicU64,
    /// Disparo manual de sync (`POST /sync-now`). El loop de sync hace
    /// `wait_sync_request()`; el endpoint solo avisa, no toca el spool.
    sync_notify: Notify,
    /// Disparo manual de actualización (`POST /update-now`).
    update_notify: Notify,
    /// Último estado del ciclo de actualización, para `/status`.
    update_status: Mutex<UpdateStatus>,
    discovery_mode: Mutex<Option<String>>,
    devices_seen: AtomicU64,
    oui_loaded: AtomicBool,
    oui_fetched_at: Mutex<Option<String>>,
    listeners: Mutex<Vec<String>>,
    degraded: Mutex<Option<String>>,
}

impl StatusShared {
    pub fn new(health: Arc<HealthRegistry>, config: StatusConfig) -> Arc<Self> {
        Arc::new(Self {
            health,
            config: config.clone(),
            last_sync_unix: AtomicI64::new(0),
            last_sync_window: Mutex::new(None),
            started_unix: Utc::now().timestamp(),
            windows: Mutex::new(VecDeque::with_capacity(WINDOW_HISTORY)),
            ot_enabled: AtomicBool::new(config.ot_enabled),
            ot_configuration_error: Mutex::new(config.ot_configuration_error.clone()),
            ot_events_last_window: AtomicU64::new(0),
            blacklist_status: Mutex::new(None),
            sync_interval_seconds: AtomicU64::new(900),
            sync_notify: Notify::new(),
            update_notify: Notify::new(),
            update_status: Mutex::new(UpdateStatus {
                state: "idle".to_string(),
                version: None,
                message: None,
            }),
            discovery_mode: Mutex::new(None),
            devices_seen: AtomicU64::new(0),
            oui_loaded: AtomicBool::new(false),
            oui_fetched_at: Mutex::new(None),
            listeners: Mutex::new(Vec::new()),
            degraded: Mutex::new(None),
        })
    }

    /// Registra una ventana confirmada por el backend (solo un 2xx llega acá).
    pub fn note_sync(&self, window_id: &str) {
        self.last_sync_unix
            .store(Utc::now().timestamp(), Ordering::Relaxed);
        if let Ok(mut slot) = self.last_sync_window.lock() {
            *slot = Some(window_id.to_string());
        }
    }

    pub fn report(&self) -> AgentStatus {
        let health = self.health.snapshot();
        let local_ips = self.health.local_ip_health();
        let capture_status = if !self.config.capture_enabled {
            "disabled".to_string()
        } else if local_ips.checked && !local_ips.usable {
            "degraded".to_string()
        } else {
            "ok".to_string()
        };
        AgentStatus {
            agent_version: self.config.agent_version.clone(),
            device_id: self.config.device_id.clone(),
            capture_status,
            packets_seen: health.packets_seen,
            packets_dropped: health.packets_dropped,
            parse_errors: health.parse_errors,
            queue_depth: health.queue_depth.unwrap_or(0),
            spool_bytes: health.spool_bytes.unwrap_or(0),
            last_error: health.last_error,
            collector_ports: self.config.collector_ports.clone(),
            geo_loaded: self.config.geo_loaded,
            geo_country_loaded: self.config.geo_country_loaded,
            geo_asn_loaded: self.config.geo_asn_loaded,
            last_sync_at: self.last_sync_at(),
            sync_interval_seconds: self.sync_interval_seconds.load(Ordering::Relaxed),
            service_state: "running".to_string(),
            mode: self.config.mode.clone(),
            uptime_seconds: Some(self.uptime_seconds()),
            interface: self.config.interface.clone(),
            windows: self.window_history(),
            ot_enabled: self.ot_enabled.load(Ordering::Relaxed),
            ot_configuration_error: self
                .ot_configuration_error
                .lock()
                .ok()
                .and_then(|g| g.clone()),
            ot_events_last_window: self.ot_events_last_window.load(Ordering::Relaxed) as usize,
            ot_pending_batches: self.health.ot_pending_batches.load(Ordering::Relaxed) as usize,
            local_ips_usable: local_ips.checked.then_some(local_ips.usable),
            local_ips_ipv4: local_ips.checked.then_some(local_ips.ipv4),
            local_ips_last_refresh: local_ips.last_refresh_unix.and_then(|unix| {
                Utc.timestamp_opt(unix, 0)
                    .single()
                    .map(|when| when.to_rfc3339_opts(SecondsFormat::Millis, true))
            }),
            blacklist_status: self
                .blacklist_status
                .lock()
                .ok()
                .and_then(|guard| guard.clone()),
            update_state: self
                .update_status
                .lock()
                .ok()
                .map(|guard| guard.state.clone())
                .unwrap_or_default(),
            update_version: self
                .update_status
                .lock()
                .ok()
                .and_then(|guard| guard.version.clone()),
            update_message: self
                .update_status
                .lock()
                .ok()
                .and_then(|guard| guard.message.clone()),
            discovery_mode: self
                .discovery_mode
                .lock()
                .ok()
                .and_then(|guard| guard.clone()),
            devices_seen: self.devices_seen.load(Ordering::Relaxed),
            oui_loaded: self.oui_loaded.load(Ordering::Relaxed),
            oui_fetched_at: self
                .oui_fetched_at
                .lock()
                .ok()
                .and_then(|guard| guard.clone()),
            listeners: self
                .listeners
                .lock()
                .map(|guard| guard.clone())
                .unwrap_or_default(),
            degraded: self.degraded.lock().ok().and_then(|guard| guard.clone()),
        }
    }

    /// Registra una ventana recién construida. Descarta por delante al llenarse.
    pub fn record_window(&self, window: WindowStatus) {
        if let Ok(mut windows) = self.windows.lock() {
            if windows.len() == WINDOW_HISTORY {
                windows.pop_front();
            }
            windows.push_back(window);
        }
    }

    /// Actualiza el conteo de eventos OT de la última ventana procesada.
    pub fn set_ot_events_last_window(&self, count: usize) {
        self.ot_events_last_window
            .store(count as u64, Ordering::Relaxed);
    }

    /// Marca OT como habilitado/deshabilitado en runtime.
    pub fn set_ot_enabled(&self, enabled: bool) {
        self.ot_enabled.store(enabled, Ordering::Relaxed);
    }

    /// Establece el error de configuración OT sanitizado.
    pub fn set_ot_configuration_error(&self, error: Option<String>) {
        if let Ok(mut slot) = self.ot_configuration_error.lock() {
            *slot = error;
        }
    }

    /// Pide un sync fuera de ciclo (`POST /sync-now`). Best-effort: si el loop
    /// ya está despierto, la notificación se pierde y el próximo tick lo cubre.
    pub fn request_sync(&self) {
        self.sync_notify.notify_one();
    }

    /// Espera el próximo disparo manual. Cancel-safe: el loop lo combina con el
    /// ticker en `tokio::select!`.
    pub async fn wait_sync_request(&self) {
        self.sync_notify.notified().await;
    }

    /// Publica el intervalo efectivo de sync para que la GUI derive su umbral.
    /// Piso de 60 s y techo de 24 h: un valor absurdo no debe inflar el umbral.
    pub fn set_sync_interval_seconds(&self, seconds: u64) {
        self.sync_interval_seconds
            .store(seconds.clamp(60, 24 * 60 * 60), Ordering::Relaxed);
    }

    /// Publica en `/status` el origen de la blacklist aplicada.
    pub fn set_blacklist_status(&self, status: Option<String>) {
        if let Ok(mut slot) = self.blacklist_status.lock() {
            *slot = status;
        }
    }

    /// Pide un ciclo de actualización manual (`POST /update-now`).
    pub fn request_update(&self) {
        self.update_notify.notify_one();
    }

    /// Espera el próximo disparo manual de actualización.
    pub async fn wait_update_request(&self) {
        self.update_notify.notified().await;
    }

    /// Publica el modo de descubrimiento vigente.
    pub fn set_discovery_mode(&self, mode: Option<&str>) {
        if let Ok(mut slot) = self.discovery_mode.lock() {
            *slot = mode.map(str::to_string);
        }
    }

    /// Publica el conteo de dispositivos descubiertos (solo un número).
    pub fn set_devices_seen(&self, count: u64) {
        self.devices_seen.store(count, Ordering::Relaxed);
    }

    /// Publica si el registro OUI está cargado y cuándo se obtuvo.
    pub fn set_oui_loaded(&self, loaded: bool, fetched_at: Option<&str>) {
        self.oui_loaded.store(loaded, Ordering::Relaxed);
        if let Ok(mut slot) = self.oui_fetched_at.lock() {
            *slot = fetched_at.map(str::to_string);
        }
    }

    /// Publica las interfaces donde el descubrimiento observa tráfico.
    pub fn set_discovery_listeners(&self, listeners: Vec<String>) {
        if let Ok(mut slot) = self.listeners.lock() {
            *slot = listeners;
        }
    }

    /// Publica el motivo de degradación del descubrimiento (sin clase C).
    pub fn set_discovery_degraded(&self, reason: Option<&str>) {
        if let Ok(mut slot) = self.degraded.lock() {
            *slot = reason.map(str::to_string);
        }
    }

    /// Publica el estado breve del ciclo de actualización en `/status`.
    pub fn set_update_status(&self, state: &str, version: Option<&str>, message: Option<&str>) {
        if let Ok(mut slot) = self.update_status.lock() {
            slot.state = state.to_string();
            slot.version = version.map(str::to_string);
            slot.message = message.map(str::to_string);
        }
    }

    fn window_history(&self) -> Vec<WindowStatus> {
        self.windows
            .lock()
            .map(|windows| windows.iter().cloned().collect())
            .unwrap_or_default()
    }

    /// Segundos desde el arranque del proceso (nunca negativo si el reloj salta).
    fn uptime_seconds(&self) -> u64 {
        Utc::now()
            .timestamp()
            .saturating_sub(self.started_unix)
            .max(0) as u64
    }

    fn last_sync_at(&self) -> Option<String> {
        let secs = self.last_sync_unix.load(Ordering::Relaxed);
        if secs <= 0 {
            return None;
        }
        Utc.timestamp_opt(secs, 0)
            .single()
            .map(|dt| dt.to_rfc3339_opts(SecondsFormat::Millis, true))
    }
}

/// Servidor HTTP mínimo de la GUI (un solo hilo de aceptación + una tarea por
/// conexión). Se apaga solo cuando cae el proceso del agente.
#[derive(Debug)]
pub struct StatusServer {
    addr: SocketAddr,
    handle: JoinHandle<()>,
}

impl StatusServer {
    /// Abre el socket. Rechaza cualquier dirección que no sea loopback: el
    /// endpoint no tiene autenticación y no debe ser alcanzable desde la red.
    pub async fn bind(addr: SocketAddr, shared: Arc<StatusShared>) -> Result<Self, StatusError> {
        if !addr.ip().is_loopback() {
            return Err(StatusError::NotLoopback(addr));
        }
        let listener = TcpListener::bind(addr)
            .await
            .map_err(|source| StatusError::Bind { addr, source })?;
        let addr = listener
            .local_addr()
            .map_err(|source| StatusError::Bind { addr, source })?;
        let handle = tokio::spawn(accept_loop(listener, shared));
        Ok(Self { addr, handle })
    }

    /// Dirección real (útil cuando se pidió el puerto 0 en pruebas).
    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    /// Corta el endpoint (apagado ordenado del agente).
    pub fn stop(&self) {
        self.handle.abort();
    }
}

async fn accept_loop(listener: TcpListener, shared: Arc<StatusShared>) {
    loop {
        match listener.accept().await {
            Ok((stream, _peer)) => {
                let shared = shared.clone();
                tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let service = service_fn(move |request| {
                        let shared = shared.clone();
                        async move { respond(request, shared).await }
                    });
                    // Un cliente que corta la conexión no debe dejar ruido en el log.
                    let _ = hyper::server::conn::http1::Builder::new()
                        .serve_connection(io, service)
                        .await;
                });
            }
            Err(_) => {
                // Sin este respiro, un error persistente de `accept` giraría en
                // vacío gastando CPU.
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
}

async fn respond(
    request: Request<Incoming>,
    shared: Arc<StatusShared>,
) -> Result<Response<Full<Bytes>>, Infallible> {
    let path = request.uri().path();
    let is_get = request.method() == Method::GET;
    let is_post = request.method() == Method::POST;

    let response = match path {
        "/status" if is_get => {
            let body = serde_json::to_vec(&shared.report())
                .unwrap_or_else(|_| br#"{"error":"serialization_failed"}"#.to_vec());
            json(StatusCode::OK, body)
        }
        "/status" => json(
            StatusCode::METHOD_NOT_ALLOWED,
            br#"{"error":"method_not_allowed"}"#.to_vec(),
        ),
        // Disparo manual de sync (SYNC-30). Solo loopback, como el resto del
        // endpoint; no lleva autenticación por la misma razón que `/status`.
        "/sync-now" if is_post => {
            if !sync_token_ok(&request) {
                json(
                    StatusCode::UNAUTHORIZED,
                    br#"{"error":"unauthorized"}"#.to_vec(),
                )
            } else {
                shared.request_sync();
                json(StatusCode::ACCEPTED, br#"{"status":"accepted"}"#.to_vec())
            }
        }
        "/sync-now" => json(
            StatusCode::METHOD_NOT_ALLOWED,
            br#"{"error":"method_not_allowed"}"#.to_vec(),
        ),
        // Disparo manual de actualización (botón de Ajustes de la GUI). Mismo
        // loopback y mismo token opcional que `/sync-now`; el ciclo sigue
        // validando manifiesto HTTPS, tamaño, SHA-256 y verify-agent.ps1.
        "/update-now" if is_post => {
            if !sync_token_ok(&request) {
                json(
                    StatusCode::UNAUTHORIZED,
                    br#"{"error":"unauthorized"}"#.to_vec(),
                )
            } else {
                shared.request_update();
                json(StatusCode::ACCEPTED, br#"{"status":"accepted"}"#.to_vec())
            }
        }
        "/update-now" => json(
            StatusCode::METHOD_NOT_ALLOWED,
            br#"{"error":"method_not_allowed"}"#.to_vec(),
        ),
        // Cualquier otra ruta es 404, incluso con el método correcto.
        _ => json(StatusCode::NOT_FOUND, br#"{"error":"not_found"}"#.to_vec()),
    };

    Ok(response)
}

/// Token opcional del disparo manual. Si `SC_STATUS_TOKEN` no está definido, el
/// endpoint queda como el resto de `/status`: solo loopback y sin auth.
fn sync_token_ok(request: &Request<Incoming>) -> bool {
    match std::env::var("SC_STATUS_TOKEN") {
        Ok(expected) if !expected.is_empty() => request
            .headers()
            .get("x-status-token")
            .and_then(|value| value.to_str().ok())
            .map(|value| value == expected)
            .unwrap_or(false),
        _ => true,
    }
}

fn json(status: StatusCode, body: Vec<u8>) -> Response<Full<Bytes>> {
    Response::builder()
        .status(status)
        .header("content-type", CONTENT_TYPE_JSON)
        .header("cache-control", "no-store")
        .header("connection", "close")
        .body(Full::new(Bytes::from(body)))
        .expect("respuesta JSON bien formada")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::HealthRegistry;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn shared() -> Arc<StatusShared> {
        let health = HealthRegistry::new();
        health.packets_seen.store(1_682_219, Ordering::Relaxed);
        health.packets_dropped.store(0, Ordering::Relaxed);
        health.parse_errors.store(3, Ordering::Relaxed);
        health.queue_depth.store(3, Ordering::Relaxed);
        health.spool_bytes.store(0, Ordering::Relaxed);
        StatusShared::new(
            health,
            StatusConfig {
                agent_version: "0.1.5".to_string(),
                device_id: "dev_fe4b1eb6".to_string(),
                mode: "service".to_string(),
                capture_enabled: false,
                collector_ports: vec![2056, 4739],
                geo_loaded: true,
                geo_country_loaded: true,
                geo_asn_loaded: true,
                interface: None,
                ot_enabled: false,
                ot_configuration_error: None,
            },
        )
    }

    fn config_for(addr: &str) -> SocketAddr {
        addr.parse().expect("dirección de prueba")
    }

    #[test]
    fn report_serializa_los_campos_del_contrato_y_ningun_secreto() {
        let status = shared();
        status.note_sync("win_000000006af60b99");
        let json = serde_json::to_string(&status.report()).unwrap();

        for field in [
            "agent_version",
            "device_id",
            "capture_status",
            "packets_seen",
            "packets_dropped",
            "parse_errors",
            "queue_depth",
            "spool_bytes",
            "last_error",
            "collector_ports",
            "geo_loaded",
            "last_sync_at",
            "service_state",
            "uptime_seconds",
        ] {
            assert!(json.contains(field), "falta {field} en {json}");
        }
        assert!(!json.to_lowercase().contains("token"));
        assert!(!json.contains("sc_dev_"));
        assert!(json.contains("\"packets_seen\":1682219"));
        assert!(json.contains("\"collector_ports\":[2056,4739]"));
        assert!(json.contains("\"capture_status\":\"disabled\""));
        assert!(json.contains("\"last_sync_at\":\""));
        // El intervalo viaja para que la GUI derive su umbral (SYNC-30).
        assert!(json.contains("\"sync_interval_seconds\":900"));
    }

    #[test]
    fn el_intervalo_de_sync_se_publica_y_tiene_piso() {
        let status = shared();
        status.set_sync_interval_seconds(60);
        assert_eq!(status.report().sync_interval_seconds, 60);
        // Un valor menor al mínimo del agente se eleva a 60 s.
        status.set_sync_interval_seconds(1);
        assert_eq!(status.report().sync_interval_seconds, 60);
        status.set_sync_interval_seconds(u64::MAX);
        assert_eq!(status.report().sync_interval_seconds, 24 * 60 * 60);
    }

    #[test]
    fn captura_live_sin_ipv4_utilizable_es_degraded() {
        let health = HealthRegistry::new();
        health.note_local_ips(false, 0);
        let status = StatusShared::new(
            health,
            StatusConfig {
                agent_version: "0.1.8".to_string(),
                device_id: "dev_test".to_string(),
                mode: "service".to_string(),
                capture_enabled: true,
                collector_ports: vec![],
                geo_loaded: false,
                geo_country_loaded: false,
                geo_asn_loaded: false,
                interface: Some("test0".to_string()),
                ot_enabled: false,
                ot_configuration_error: None,
            },
        );

        let degraded = status.report();
        assert_eq!(degraded.capture_status, "degraded");
        assert_eq!(degraded.local_ips_usable, Some(false));
        assert_eq!(degraded.local_ips_ipv4, Some(0));
        assert!(degraded.local_ips_last_refresh.is_some());

        let json = serde_json::to_string(&degraded).unwrap();
        assert!(json.contains("\"capture_status\":\"degraded\""));
        assert!(json.contains("\"local_ips_usable\":false"));
    }

    #[test]
    fn captura_live_con_ipv4_utilizable_vuelve_a_ok() {
        let health = HealthRegistry::new();
        health.note_local_ips(true, 1);
        let status = StatusShared::new(
            health,
            StatusConfig {
                agent_version: "0.1.8".to_string(),
                device_id: "dev_test".to_string(),
                mode: "service".to_string(),
                capture_enabled: true,
                collector_ports: vec![],
                geo_loaded: false,
                geo_country_loaded: false,
                geo_asn_loaded: false,
                interface: Some("test0".to_string()),
                ot_enabled: false,
                ot_configuration_error: None,
            },
        );
        assert_eq!(status.report().capture_status, "ok");
    }

    #[test]
    fn el_anillo_de_ventanas_respeta_el_tope_y_el_orden() {
        let status = shared();
        assert!(status.report().windows.is_empty());

        for index in 0..(WINDOW_HISTORY + 5) {
            status.record_window(WindowStatus {
                start_at: format!("2026-11-13T00:00:{index:02}.000Z"),
                packets_seen: index as u64,
                packets_dropped: 0,
                parse_errors: 0,
                top_countries: Vec::new(),
            });
        }

        let windows = status.report().windows;
        assert_eq!(windows.len(), WINDOW_HISTORY);
        // El primero que sobrevive es el 6.º registrado: 5 fell off por delante.
        assert_eq!(windows.first().unwrap().packets_seen, 5);
        assert_eq!(
            windows.last().unwrap().packets_seen,
            (WINDOW_HISTORY + 4) as u64
        );
    }

    #[test]
    fn las_ventanas_se_omiten_si_no_hay_ninguna() {
        let json = serde_json::to_string(&shared().report()).unwrap();
        assert!(!json.contains("\"windows\""), "{json}");
    }

    #[test]
    fn la_interfaz_se_omite_cuando_no_hay_captura_live() {
        let json = serde_json::to_string(&shared().report()).unwrap();
        assert!(
            !json.contains("\"interface\""),
            "sin interfaz no debe aparecer: {json}"
        );
    }

    #[test]
    fn la_interfaz_se_publica_si_el_agente_la_tiene_en_memoria() {
        let config = StatusConfig {
            agent_version: "0.1.5".to_string(),
            device_id: "dev_x".to_string(),
            mode: "service".to_string(),
            capture_enabled: true,
            collector_ports: Vec::new(),
            geo_loaded: false,
            geo_country_loaded: false,
            geo_asn_loaded: false,
            interface: Some("\\\\Device\\\\NPF_{GUID}".to_string()),
            ot_enabled: false,
            ot_configuration_error: None,
        };
        let status = StatusShared::new(Arc::new(HealthRegistry::default()), config);
        let json = serde_json::to_string(&status.report()).unwrap();
        assert!(json.contains("NPF_{GUID}"), "{json}");

        // Y con uptime: es un número, no un nulo.
        let uptime = status.report().uptime_seconds.unwrap();
        assert!(
            uptime < 5,
            "un agente recién arrancado no puede llevar {uptime} s"
        );
    }

    #[test]
    fn sin_sync_reporta_last_sync_at_nulo() {
        let status = shared();
        assert!(status.report().last_sync_at.is_none());
        assert!(serde_json::to_string(&status.report())
            .unwrap()
            .contains("\"last_sync_at\":null"));
    }

    #[tokio::test]
    async fn bind_rechaza_0_0_0_0() {
        let error = StatusServer::bind(config_for("0.0.0.0:8387"), shared())
            .await
            .expect_err("0.0.0.0 no debe aceptarse");
        assert!(matches!(error, StatusError::NotLoopback(_)));
        assert!(error.to_string().contains("loopback"));
    }

    #[tokio::test]
    async fn bind_rechaza_una_ip_de_la_red_local() {
        let error = StatusServer::bind(config_for("192.168.1.10:8387"), shared())
            .await
            .expect_err("una IP de LAN no debe aceptarse");
        assert!(matches!(error, StatusError::NotLoopback(_)));
    }

    #[tokio::test]
    async fn sirve_status_y_404_en_el_resto() {
        let server = StatusServer::bind(config_for("127.0.0.1:0"), shared())
            .await
            .expect("loopback debe abrir");
        let addr = server.local_addr();

        let (status, body) = request(addr, "GET /status HTTP/1.1").await;
        assert_eq!(status, 200);
        assert!(body.contains("\"device_id\":\"dev_fe4b1eb6\""));
        assert!(body.contains("\"service_state\":\"running\""));

        let (status, body) = request(addr, "GET /otra HTTP/1.1").await;
        assert_eq!(status, 404);
        assert!(body.contains("not_found"));

        let (status, _) = request(addr, "POST /status HTTP/1.1").await;
        assert_eq!(status, 405);

        server.stop();
    }

    #[tokio::test]
    async fn acepta_sync_manual_por_loopback() {
        let server = StatusServer::bind(config_for("127.0.0.1:0"), shared())
            .await
            .expect("loopback debe abrir");
        let addr = server.local_addr();

        let (status, body) = request(addr, "POST /sync-now HTTP/1.1").await;
        assert_eq!(status, 202);
        assert!(body.contains("\"status\":\"accepted\""), "{body}");

        // Solo POST: GET no dispara nada.
        let (status, _) = request(addr, "GET /sync-now HTTP/1.1").await;
        assert_eq!(status, 405);

        server.stop();
    }

    #[tokio::test]
    async fn acepta_update_manual_y_publica_estado() {
        let shared = shared();
        let server = StatusServer::bind(config_for("127.0.0.1:0"), shared.clone())
            .await
            .expect("loopback debe abrir");
        let addr = server.local_addr();

        let (status, body) = request(addr, "POST /update-now HTTP/1.1").await;
        assert_eq!(status, 202);
        assert!(body.contains("\"status\":\"accepted\""), "{body}");

        let (status, _) = request(addr, "GET /update-now HTTP/1.1").await;
        assert_eq!(status, 405);

        let waiter = shared.clone();
        let handle = tokio::spawn(async move {
            waiter.wait_update_request().await;
        });
        tokio::time::timeout(Duration::from_secs(1), handle)
            .await
            .expect("el disparo de update debe despertar al loop")
            .expect("la tarea no debe fallar");

        let report = shared.report();
        assert_eq!(report.update_state, "idle");
        shared.set_update_status("scheduled", Some("0.1.19"), Some("ok"));
        let report = shared.report();
        assert_eq!(report.update_state, "scheduled");
        assert_eq!(report.update_version.as_deref(), Some("0.1.19"));
        assert_eq!(report.update_message.as_deref(), Some("ok"));

        server.stop();
    }

    #[tokio::test]
    async fn el_disparo_manual_despierta_al_loop_de_sync() {
        let status = shared();
        let waiter = status.clone();
        let handle = tokio::spawn(async move {
            waiter.wait_sync_request().await;
        });

        status.request_sync();
        tokio::time::timeout(Duration::from_secs(1), handle)
            .await
            .expect("el disparo debe despertar al loop")
            .expect("la tarea no debe fallar");
    }

    async fn request(addr: SocketAddr, request_line: &str) -> (u16, String) {
        let mut stream = tokio::net::TcpStream::connect(addr)
            .await
            .expect("conexión");
        let raw = format!("{request_line}\r\nhost: {addr}\r\nconnection: close\r\n\r\n");
        stream.write_all(raw.as_bytes()).await.expect("escritura");
        let mut response = String::new();
        stream.read_to_string(&mut response).await.expect("lectura");
        let status = response
            .split_whitespace()
            .nth(1)
            .and_then(|code| code.parse().ok())
            .expect("código de estado");
        (status, response)
    }
}
