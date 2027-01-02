// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Cliente del endpoint loopback `/status` del agente (F3).
//!
//! El contrato lo define `sc-telemetry::status::AgentStatus`. Aquí se
//! deserializa con `#[serde(default)]` en todos los campos para que un agente
//! más nuevo (o más viejo) no rompa la GUI: lo que falte queda en su valor por
//! defecto y se muestra como ausente.
//!
//! La URL se puede redirigir con `SC_GUI_STATUS_URL`, pensado para comprobar la
//! degradación (por ejemplo `http://127.0.0.1:9/status`) sin tocar el servicio.
//!
//! El cliente es HTTP/1.1 mínimo sobre `std::net::TcpStream`: el endpoint es
//! loopback y sin TLS, así que no se enlaza reqwest (ni tokio/hyper/rustls) en
//! la GUI. Solo se acepta `http://`; cualquier otra URL degrada a sin respuesta.

use crate::actions::ServiceState;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Endpoint local que publica el agente cuando corre como servicio o consola.
pub const DEFAULT_STATUS_URL: &str = "http://127.0.0.1:8387/status";

/// Cadencia del poller: el mismo segundo que el refresco de la ventana.
pub const POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Cadencia de la consulta al SCM en el hilo del poller: antes se hacía cada
/// segundo en el hilo de UI; el servicio no cambia de estado en ese plazo.
pub const SERVICE_POLL_INTERVAL: Duration = Duration::from_secs(3);

/// Timeout del GET: loopback, así que 2 s ya distingue "colgado" de "lento".
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(2);

/// Tope de la cabecera HTTP y del cuerpo: `/status` ronda los 9 KB.
const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_BODY_BYTES: usize = 1024 * 1024;

/// Cuerpo de `GET /status` tal como lo publica el agente.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct StatusSnapshot {
    #[serde(default)]
    pub agent_version: String,
    #[serde(default)]
    pub device_id: String,
    /// `ok` o `disabled` (modo collector-only con `--no-capture`).
    #[serde(default)]
    pub capture_status: String,
    #[serde(default)]
    pub packets_seen: u64,
    #[serde(default)]
    pub packets_dropped: u64,
    #[serde(default)]
    pub parse_errors: u64,
    #[serde(default)]
    pub queue_depth: u64,
    #[serde(default)]
    pub spool_bytes: u64,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub collector_ports: Vec<u16>,
    #[serde(default)]
    pub geo_loaded: bool,
    #[serde(default)]
    pub last_sync_at: Option<String>,
    /// Intervalo efectivo de sync publicado por el agente (0 = agente anterior).
    #[serde(default)]
    pub sync_interval_seconds: u64,
    /// Siempre `running` mientras haya proceso que responda: el estado real del
    /// servicio lo da el SCM (`crate::scm`).
    #[serde(default)]
    pub service_state: String,
    /// `service` (SCM) o `console` (CLI interactivo).
    #[serde(default)]
    pub mode: String,
    /// Segundos desde el arranque del proceso; `None` con un agente anterior.
    #[serde(default)]
    pub uptime_seconds: Option<u64>,
    /// Interfaz de captura que el agente usa; `None` en modo colector.
    #[serde(default)]
    pub interface: Option<String>,
    /// Últimas ventanas construidas por el agente (máx. 60). Vacío con un
    /// agente anterior: la GUI cae al spool y luego al ring-buffer.
    #[serde(default)]
    pub windows: Vec<WindowStatus>,
    /// Instante en que el poller completó un fetch exitoso. No se deserializa
    /// del JSON; el poller lo sella antes de enviar por el canal (WP2).
    /// Usado por la UI para calcular `poll_age_ms = now - fetched_at`.
    #[serde(skip)]
    pub fetched_at: Option<Instant>,

    /// Duración del GET en el hilo del poller (ms). No se deserializa del
    /// JSON; el poller lo sella antes de publicar (WP2).
    #[serde(skip)]
    pub poll_fetch_ms: Option<u64>,

    /// Estado del conjunto de IPs locales; `None` con un agente anterior.
    #[serde(default)]
    pub local_ips_usable: Option<bool>,
    #[serde(default)]
    pub local_ips_ipv4: Option<u64>,
    #[serde(default)]
    pub local_ips_last_refresh: Option<String>,
    /// Estado del ciclo de actualización publicado por el agente (vacío en un
    /// agente anterior).
    #[serde(default)]
    pub update_state: String,
    #[serde(default)]
    pub update_version: Option<String>,
    #[serde(default)]
    pub update_message: Option<String>,
    /// Modo de descubrimiento vigente; `None` con un agente anterior.
    #[serde(default)]
    pub discovery_mode: Option<String>,
    #[serde(default)]
    pub devices_seen: u64,
    #[serde(default)]
    pub oui_loaded: bool,
    #[serde(default)]
    pub oui_fetched_at: Option<String>,
    #[serde(default)]
    pub listeners: Vec<String>,
    #[serde(default)]
    pub degraded: Option<String>,
}

/// Contadores de una ventana tal como los publica `/status`. Solo conteos.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize)]
pub struct WindowStatus {
    #[serde(default)]
    pub start_at: Option<String>,
    #[serde(default)]
    pub packets_seen: u64,
    #[serde(default)]
    pub packets_dropped: u64,
    #[serde(default)]
    pub parse_errors: u64,
    #[serde(default)]
    pub top_countries: Vec<String>,
}

impl StatusSnapshot {
    /// Segundos desde el último sync confirmado; `None` si nunca sincronizó o
    /// si el timestamp no es RFC 3339.
    pub fn sync_age_secs(&self, now: DateTime<Utc>) -> Option<i64> {
        Some((now - self.sync_instant()?).num_seconds().max(0))
    }

    /// Instante del último sync confirmado, `None` si nunca sincronizó o el
    /// timestamp no es RFC 3339.
    pub fn sync_instant(&self) -> Option<DateTime<Utc>> {
        let raw = self.last_sync_at.as_deref()?;
        DateTime::parse_from_rfc3339(raw)
            .ok()
            .map(|when| when.with_timezone(&Utc))
    }
}

/// URL efectiva del endpoint, con override por entorno para pruebas.
pub fn status_url() -> String {
    std::env::var("SC_GUI_STATUS_URL").unwrap_or_else(|_| DEFAULT_STATUS_URL.to_string())
}

/// Destino HTTP parseado de `SC_GUI_STATUS_URL` (solo `http://`).
#[derive(Debug, Clone, PartialEq, Eq)]
struct HttpTarget {
    host: String,
    port: u16,
    path: String,
}

/// Parsea `http://host[:puerto][/ruta]`; rechaza esquemas distintos de HTTP,
/// controles (inyección de cabeceras) y autoridades vacías.
fn parse_http_url(url: &str) -> Option<HttpTarget> {
    let rest = url.strip_prefix("http://")?;
    if rest.is_empty()
        || rest
            .bytes()
            .any(|byte| byte.is_ascii_control() || byte == b' ' || byte == b'#')
    {
        return None;
    }
    let (authority, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, "/"),
    };
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    let (host, port) = if let Some(after_bracket) = authority.strip_prefix('[') {
        let (host, remainder) = after_bracket.split_once(']')?;
        if host.is_empty() {
            return None;
        }
        let port = if remainder.is_empty() {
            80
        } else {
            remainder.strip_prefix(':')?.parse().ok()?
        };
        (host.to_string(), port)
    } else if let Some((host, port)) = authority.rsplit_once(':') {
        if host.is_empty() {
            return None;
        }
        (host.to_string(), port.parse().ok()?)
    } else {
        (authority.to_string(), 80)
    };
    if host.is_empty() {
        return None;
    }
    Some(HttpTarget {
        host,
        port,
        path: path.to_string(),
    })
}

#[derive(Debug, PartialEq, Eq)]
struct ResponseHead {
    content_length: Option<usize>,
    chunked: bool,
}

/// Valida `HTTP/1.x 2xx` y extrae longitud y codificación del cuerpo.
fn parse_response_head(head: &str) -> Option<ResponseHead> {
    let mut lines = head.split("\r\n");
    let mut status = lines.next()?.split_whitespace();
    let version = status.next()?;
    if !version.starts_with("HTTP/1.") {
        return None;
    }
    let code: u16 = status.next()?.parse().ok()?;
    if !(200..300).contains(&code) {
        return None;
    }
    let mut content_length = None;
    let mut chunked = false;
    for line in lines {
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => content_length = Some(value.trim().parse().ok()?),
            "transfer-encoding"
                if value
                    .to_ascii_lowercase()
                    .split(',')
                    .any(|token| token.trim() == "chunked") =>
            {
                chunked = true;
            }
            _ => {}
        }
    }
    Some(ResponseHead {
        content_length,
        chunked,
    })
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// Decodifica un cuerpo `Transfer-Encoding: chunked` completo.
fn decode_chunked(mut body: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let line_end = find_bytes(body, b"\r\n")?;
        let size_line = std::str::from_utf8(&body[..line_end]).ok()?;
        let size_hex = size_line.split(';').next()?.trim();
        let size = usize::from_str_radix(size_hex, 16).ok()?;
        body = &body[line_end + 2..];
        if size == 0 {
            return Some(out);
        }
        let chunk_end = size.checked_add(2)?;
        if out.len().saturating_add(size) > MAX_BODY_BYTES || body.len() < chunk_end {
            return None;
        }
        out.extend_from_slice(&body[..size]);
        if &body[size..chunk_end] != b"\r\n" {
            return None;
        }
        body = &body[chunk_end..];
    }
}

fn read_until_deadline(
    stream: &mut TcpStream,
    buffer: &mut Vec<u8>,
    deadline: Instant,
    limit: usize,
) -> Option<usize> {
    let remaining = deadline.checked_duration_since(Instant::now())?;
    if remaining.is_zero() {
        return None;
    }
    stream.set_read_timeout(Some(remaining)).ok()?;
    let mut chunk = [0u8; 4096];
    let read = stream.read(&mut chunk).ok()?;
    if read == 0 {
        return Some(0);
    }
    if buffer.len().saturating_add(read) > limit {
        return None;
    }
    buffer.extend_from_slice(&chunk[..read]);
    Some(read)
}

/// Un `GET /status` con timeout corto. `None` = agente ausente, colgado o
/// respuesta inválida.
pub fn fetch(url: &str) -> Option<StatusSnapshot> {
    let target = parse_http_url(url)?;
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    let addrs: Vec<SocketAddr> = (target.host.as_str(), target.port)
        .to_socket_addrs()
        .ok()?
        .collect();
    let mut stream = addrs.iter().find_map(|addr| {
        let remaining = deadline.checked_duration_since(Instant::now())?;
        if remaining.is_zero() {
            return None;
        }
        TcpStream::connect_timeout(addr, remaining).ok()
    })?;
    let remaining = deadline.checked_duration_since(Instant::now())?;
    stream.set_write_timeout(Some(remaining)).ok()?;

    let host_header = if target.host.contains(':') {
        format!("[{}]:{}", target.host, target.port)
    } else {
        format!("{}:{}", target.host, target.port)
    };
    let request = format!(
        "GET {} HTTP/1.1\r\nHost: {}\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
        target.path, host_header
    );
    stream.write_all(request.as_bytes()).ok()?;

    let mut raw = Vec::with_capacity(4096);
    let header_end = loop {
        if let Some(index) = find_bytes(&raw, b"\r\n\r\n") {
            break index + 4;
        }
        if raw.len() > MAX_HEADER_BYTES {
            return None;
        }
        if read_until_deadline(&mut stream, &mut raw, deadline, MAX_HEADER_BYTES + 4)? == 0 {
            return None;
        }
    };
    let head = std::str::from_utf8(&raw[..header_end]).ok()?;
    let parsed = parse_response_head(head)?;

    let mut body = raw[header_end..].to_vec();
    if parsed.chunked {
        while read_until_deadline(&mut stream, &mut body, deadline, MAX_BODY_BYTES)? != 0 {}
        body = decode_chunked(&body)?;
    } else if let Some(expected) = parsed.content_length {
        if expected > MAX_BODY_BYTES {
            return None;
        }
        if body.len() > expected {
            body.truncate(expected);
        }
        while body.len() < expected {
            if read_until_deadline(&mut stream, &mut body, deadline, MAX_BODY_BYTES)? == 0 {
                return None;
            }
        }
        body.truncate(expected);
    } else {
        while read_until_deadline(&mut stream, &mut body, deadline, MAX_BODY_BYTES)? != 0 {}
    }
    serde_json::from_slice(&body).ok()
}

fn connect_target(target: &HttpTarget, deadline: Instant) -> Option<TcpStream> {
    let addrs: Vec<SocketAddr> = (target.host.as_str(), target.port)
        .to_socket_addrs()
        .ok()?
        .collect();
    addrs.iter().find_map(|addr| {
        let remaining = deadline.checked_duration_since(Instant::now())?;
        if remaining.is_zero() {
            return None;
        }
        TcpStream::connect_timeout(addr, remaining).ok()
    })
}

/// Pide al agente un ciclo de actualización manual (`POST /update-now`). El
/// cuerpo de la respuesta no importa: 202 = aceptado, 404 = agente anterior
/// sin endpoint, 401 = token de estado requerido.
pub fn request_update() -> Result<(), String> {
    request_update_url(&status_url())
}

fn request_update_url(url: &str) -> Result<(), String> {
    let target = parse_http_url(url)
        .ok_or_else(|| "URL de estado inválida; solo se admite http://".to_string())?;
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    let mut stream = connect_target(&target, deadline)
        .ok_or_else(|| "No se pudo conectar con el agente".to_string())?;
    let remaining = deadline
        .checked_duration_since(Instant::now())
        .ok_or_else(|| "No se pudo conectar con el agente".to_string())?;
    stream
        .set_write_timeout(Some(remaining))
        .map_err(|_| "No se pudo configurar el timeout de escritura".to_string())?;
    let host_header = if target.host.contains(':') {
        format!("[{}]:{}", target.host, target.port)
    } else {
        format!("{}:{}", target.host, target.port)
    };
    let request = format!(
        "POST /update-now HTTP/1.1\r\nHost: {host_header}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|_| "No se pudo enviar la solicitud al agente".to_string())?;

    let mut raw = Vec::with_capacity(256);
    loop {
        if find_bytes(&raw, b"\r\n\r\n").is_some() || raw.len() >= 8192 {
            break;
        }
        match read_until_deadline(&mut stream, &mut raw, deadline, 8192) {
            Some(0) | None => break,
            Some(_) => {}
        }
    }
    let head = String::from_utf8_lossy(&raw);
    let code = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| "Respuesta inválida del agente".to_string())?;
    match code {
        202 => Ok(()),
        401 => Err("El agente exige el token de estado (SC_STATUS_TOKEN)".to_string()),
        404 => Err("El agente instalado no admite actualización manual".to_string()),
        other => Err(format!("El agente respondió HTTP {other}")),
    }
}

/// Resultado de un ciclo del poller: `/status` y estado real del SCM.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollUpdate {
    pub snapshot: Option<StatusSnapshot>,
    pub service: ServiceState,
}

/// Agrupa el uptime con la misma granularidad con la que se pinta
/// (`human_uptime`): segundos < 60, minutos < 1 día, horas después.
fn uptime_bucket(secs: u64) -> u64 {
    if secs < 60 {
        secs
    } else if secs < 86_400 {
        secs / 60
    } else {
        secs / 3600
    }
}

fn snapshot_same_display(a: &StatusSnapshot, b: &StatusSnapshot) -> bool {
    a.agent_version == b.agent_version
        && a.device_id == b.device_id
        && a.capture_status == b.capture_status
        && a.packets_seen == b.packets_seen
        && a.packets_dropped == b.packets_dropped
        && a.parse_errors == b.parse_errors
        && a.queue_depth == b.queue_depth
        && a.spool_bytes == b.spool_bytes
        && a.last_error == b.last_error
        && a.collector_ports == b.collector_ports
        && a.geo_loaded == b.geo_loaded
        && a.last_sync_at == b.last_sync_at
        && a.sync_interval_seconds == b.sync_interval_seconds
        && a.service_state == b.service_state
        && a.mode == b.mode
        && a.uptime_seconds.map(uptime_bucket) == b.uptime_seconds.map(uptime_bucket)
        && a.interface == b.interface
        && a.windows == b.windows
        && a.local_ips_usable == b.local_ips_usable
        && a.local_ips_ipv4 == b.local_ips_ipv4
        && a.local_ips_last_refresh == b.local_ips_last_refresh
        && a.update_state == b.update_state
        && a.update_version == b.update_version
        && a.update_message == b.update_message
}

impl PollUpdate {
    /// `true` si el frame visible no cambiaría (ignora `fetched_at`/duración del
    /// GET y agrupa el uptime por minuto/hora como hace la cabecera).
    pub fn same_display(&self, other: &PollUpdate) -> bool {
        self.service == other.service
            && match (&self.snapshot, &other.snapshot) {
                (Some(a), Some(b)) => snapshot_same_display(a, b),
                (None, None) => true,
                _ => false,
            }
    }
}

/// Buzón de un solo slot: el poller pisa el resultado anterior en vez de
/// encolar uno por segundo mientras la ventana minimizada no llama a `update()`.
#[derive(Default)]
struct LatestSlot {
    latest: Mutex<Option<PollUpdate>>,
}

impl LatestSlot {
    fn publish(&self, update: PollUpdate) {
        let mut slot = self
            .latest
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *slot = Some(update);
    }

    fn take(&self) -> Option<PollUpdate> {
        self.latest
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take()
    }
}

/// Hilo de sondeo: publica `/status` y el estado del SCM, y avisa a la UI
/// solo cuando lo visible cambia (o cuando se pide «Refrescar»).
pub struct Poller {
    latest: Arc<LatestSlot>,
    refresh_requested: Arc<AtomicBool>,
    visible: Arc<AtomicBool>,
    wake: SyncSender<()>,
    last_poll_ok: Arc<Mutex<Option<Instant>>>,
}

impl Poller {
    pub fn spawn(
        url: String,
        service_probe: fn() -> ServiceState,
        on_change: impl Fn() + Send + 'static,
    ) -> Self {
        let latest = Arc::new(LatestSlot::default());
        let refresh_requested = Arc::new(AtomicBool::new(false));
        let visible = Arc::new(AtomicBool::new(true));
        let last_poll_ok = Arc::new(Mutex::new(None));
        let (wake, wake_rx) = sync_channel(1);

        let slot = Arc::clone(&latest);
        let refresh = Arc::clone(&refresh_requested);
        let visible_thread = Arc::clone(&visible);
        let poll_ok = Arc::clone(&last_poll_ok);
        thread::Builder::new()
            .name("sc-status-poller".to_string())
            .spawn(move || {
                let mut service = ServiceState::Unknown;
                let mut last_service_query: Option<Instant> = None;
                let mut last_published: Option<PollUpdate> = None;
                loop {
                    let manual = refresh.swap(false, Ordering::Relaxed);
                    let t0 = Instant::now();
                    let mut snapshot = fetch(&url);
                    let fetch_elapsed = t0.elapsed();
                    if snapshot.is_some() {
                        *poll_ok
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner()) =
                            Some(Instant::now());
                    }
                    if let Some(ref mut s) = snapshot {
                        s.fetched_at = Some(Instant::now());
                        s.poll_fetch_ms = Some(fetch_elapsed.as_millis() as u64);
                    }
                    let service_due = last_service_query
                        .map(|at| at.elapsed() >= SERVICE_POLL_INTERVAL)
                        .unwrap_or(true);
                    let service_changed = service_due || manual;
                    if service_changed {
                        service = service_probe();
                        last_service_query = Some(Instant::now());
                    }
                    let update = PollUpdate { snapshot, service };
                    let changed = last_published
                        .as_ref()
                        .map_or(true, |previous| !previous.same_display(&update));
                    let previous_service = last_published.as_ref().map(|previous| previous.service);
                    slot.publish(update.clone());
                    // Minimizada no se despierta la UI por cambios de datos; un
                    // cambio de estado del servicio sí (dispara el globo).
                    let service_transition =
                        previous_service.is_some() && previous_service != Some(update.service);
                    if manual
                        || (changed
                            && (visible_thread.load(Ordering::Relaxed) || service_transition))
                    {
                        on_change();
                    }
                    last_published = Some(update);
                    let _ = wake_rx.recv_timeout(POLL_INTERVAL);
                }
            })
            .expect("no se pudo crear el hilo del poller");
        Self {
            latest,
            refresh_requested,
            visible,
            wake,
            last_poll_ok,
        }
    }

    /// La ventana minimizada no programa repintados: el poller sigue sondeando
    /// y actualizando el buzón, pero no despierta la UI por cambios de datos.
    pub fn set_visible(&self, visible: bool) {
        self.visible.store(visible, Ordering::Relaxed);
    }

    /// Pide un ciclo inmediato (botón «Refrescar») sin bloquear el hilo de UI.
    pub fn request_refresh(&self) {
        self.refresh_requested.store(true, Ordering::Relaxed);
        let _ = self.wake.try_send(());
    }

    /// Instante del último `GET /status` exitoso, actualizado por el poller
    /// aunque la UI no se repinte en cada ciclo.
    pub fn last_poll_ok(&self) -> Option<Instant> {
        *self
            .last_poll_ok
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Último resultado publicado desde el frame anterior. `None` = sin novedades.
    pub fn try_latest(&mut self) -> Option<PollUpdate> {
        self.latest.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Respuesta real de `curl http://127.0.0.1:8387/status` (2026-11-12).
    const FIXTURE: &str = r#"{"agent_version":"0.1.4","device_id":"dev_fe4b1eb6-da3c-4d58-8e17-b09ed2798a71","capture_status":"disabled","packets_seen":0,"packets_dropped":0,"parse_errors":0,"queue_depth":0,"spool_bytes":0,"last_error":null,"collector_ports":[2056,4739],"geo_loaded":true,"last_sync_at":"2026-11-12T21:36:02.000Z","service_state":"running","mode":"service"}"#;

    #[test]
    fn deserializa_el_json_real_del_agente() {
        let snapshot: StatusSnapshot = serde_json::from_str(FIXTURE).expect("fixture válido");
        assert_eq!(snapshot.agent_version, "0.1.4");
        assert_eq!(
            snapshot.device_id,
            "dev_fe4b1eb6-da3c-4d58-8e17-b09ed2798a71"
        );
        assert_eq!(snapshot.capture_status, "disabled");
        assert_eq!(snapshot.collector_ports, vec![2056, 4739]);
        assert!(snapshot.geo_loaded);
        assert_eq!(snapshot.mode, "service");
        assert_eq!(snapshot.last_error, None);
    }

    #[test]
    fn un_json_parcial_no_rompe_la_gui() {
        let snapshot: StatusSnapshot =
            serde_json::from_str(r#"{"agent_version":"9.9.9"}"#).expect("defaults");
        assert_eq!(snapshot.agent_version, "9.9.9");
        assert_eq!(snapshot.spool_bytes, 0);
        assert!(snapshot.last_sync_at.is_none());
        assert!(snapshot.collector_ports.is_empty());
    }

    #[test]
    fn un_agente_antiguo_deja_los_campos_nuevos_vacios() {
        let snapshot: StatusSnapshot = serde_json::from_str(FIXTURE).unwrap();
        assert!(snapshot.uptime_seconds.is_none());
        assert!(snapshot.interface.is_none());
        assert!(snapshot.windows.is_empty());
        assert!(snapshot.local_ips_usable.is_none());
        assert!(snapshot.local_ips_last_refresh.is_none());
    }

    #[test]
    fn lee_uptime_interfaz_y_ventanas_cuando_el_agente_los_expone() {
        let raw = r#"{"device_id":"dev_x","uptime_seconds":120,
            "interface":"\\Device\\NPF_{G}",
            "windows":[{"start_at":"2026-11-13T00:00:00.000Z","packets_seen":10,
                        "packets_dropped":1,"parse_errors":0}]}"#;
        let snapshot: StatusSnapshot = serde_json::from_str(raw).expect("json con campos nuevos");
        assert_eq!(snapshot.uptime_seconds, Some(120));
        assert_eq!(snapshot.interface.as_deref(), Some("\\Device\\NPF_{G}"));
        assert_eq!(snapshot.windows.len(), 1);
        assert_eq!(snapshot.windows[0].packets_seen, 10);
        assert_eq!(snapshot.windows[0].parse_errors, 0);
    }

    #[test]
    fn lee_el_estado_de_ips_locales_cuando_el_agente_lo_expone() {
        let raw = r#"{"capture_status":"degraded","local_ips_usable":false,
            "local_ips_ipv4":0,"local_ips_last_refresh":"2026-11-17T00:00:05.000Z"}"#;
        let snapshot: StatusSnapshot = serde_json::from_str(raw).expect("json con IPs locales");
        assert_eq!(snapshot.local_ips_usable, Some(false));
        assert_eq!(snapshot.local_ips_ipv4, Some(0));
        assert_eq!(
            snapshot.local_ips_last_refresh.as_deref(),
            Some("2026-11-17T00:00:05.000Z")
        );
    }

    #[test]
    fn calcula_la_antiguedad_del_ultimo_sync() {
        let snapshot: StatusSnapshot = serde_json::from_str(FIXTURE).unwrap();
        let now = DateTime::parse_from_rfc3339("2026-11-12T21:41:02.000Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(snapshot.sync_age_secs(now), Some(300));
    }

    #[test]
    fn sin_sync_no_hay_antiguedad() {
        let now = Utc::now();
        assert_eq!(StatusSnapshot::default().sync_age_secs(now), None);
    }

    #[test]
    fn parsea_la_url_http_loopback() {
        assert_eq!(
            parse_http_url("http://127.0.0.1:8387/status"),
            Some(HttpTarget {
                host: "127.0.0.1".to_string(),
                port: 8387,
                path: "/status".to_string(),
            })
        );
        assert_eq!(
            parse_http_url("http://localhost/status"),
            Some(HttpTarget {
                host: "localhost".to_string(),
                port: 80,
                path: "/status".to_string(),
            })
        );
        assert_eq!(
            parse_http_url("http://[::1]:8387/status"),
            Some(HttpTarget {
                host: "::1".to_string(),
                port: 8387,
                path: "/status".to_string(),
            })
        );
        assert_eq!(parse_http_url("https://127.0.0.1:8387/status"), None);
        assert_eq!(parse_http_url("http:///status"), None);
        assert_eq!(parse_http_url("http://user@127.0.0.1:8387/status"), None);
        assert_eq!(parse_http_url("http://127.0.0.1:8387/status#frag"), None);
        assert_eq!(parse_http_url("http://127.0.0.1:8387/status\r\nX: y"), None);
    }

    #[test]
    fn rechaza_chunked_con_tamano_desbordado() {
        assert_eq!(
            decode_chunked(b"ffffffffffffffff\r\nabc\r\n0\r\n\r\n"),
            None
        );
        assert_eq!(decode_chunked(b"ffffffffffffffff\r\n"), None);
    }

    #[test]
    fn decodifica_un_cuerpo_chunked() {
        assert_eq!(
            decode_chunked(b"4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n"),
            Some(b"{\"a\":1}".to_vec())
        );
        assert_eq!(decode_chunked(b"4\r\nabc\r\n0\r\n\r\n"), None);
    }

    fn update(version: &str, service: ServiceState) -> PollUpdate {
        PollUpdate {
            snapshot: Some(StatusSnapshot {
                agent_version: version.to_string(),
                ..Default::default()
            }),
            service,
        }
    }

    #[test]
    fn el_buzon_solo_conserva_el_ultimo_resultado() {
        let slot = LatestSlot::default();
        assert!(slot.take().is_none());
        slot.publish(update("primero", ServiceState::Running));
        slot.publish(PollUpdate {
            snapshot: None,
            service: ServiceState::Stopped,
        });
        slot.publish(update("ultimo", ServiceState::Running));
        let latest = slot.take().expect("hay resultado");
        assert_eq!(
            latest.snapshot.expect("snapshot final").agent_version,
            "ultimo"
        );
        assert_eq!(latest.service, ServiceState::Running);
        assert!(slot.take().is_none());
        slot.publish(PollUpdate {
            snapshot: None,
            service: ServiceState::Unknown,
        });
        assert_eq!(slot.take().expect("fallo").snapshot, None);
    }

    #[test]
    fn same_display_ignora_la_duracion_del_get_y_agrupa_el_uptime() {
        let base = PollUpdate {
            snapshot: Some(StatusSnapshot {
                agent_version: "0.1.18".to_string(),
                packets_seen: 10,
                uptime_seconds: Some(120),
                fetched_at: Some(Instant::now()),
                poll_fetch_ms: Some(3),
                ..Default::default()
            }),
            service: ServiceState::Running,
        };
        let mut other = base.clone();
        if let Some(snapshot) = other.snapshot.as_mut() {
            snapshot.poll_fetch_ms = Some(9);
            snapshot.uptime_seconds = Some(125);
        }
        assert!(base.same_display(&other));
        if let Some(snapshot) = other.snapshot.as_mut() {
            snapshot.packets_seen = 11;
        }
        assert!(!base.same_display(&other));
        let stopped = PollUpdate {
            service: ServiceState::Stopped,
            ..base.clone()
        };
        assert!(!base.same_display(&stopped));
    }

    fn serve_once(response: String) -> (String, thread::JoinHandle<()>) {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").expect("listener loopback");
        let addr = listener.local_addr().expect("dirección local");
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("aceptar cliente");
            let mut request = [0u8; 1024];
            let _ = stream.read(&mut request);
            let _ = stream.write_all(response.as_bytes());
        });
        (format!("http://{addr}/status"), handle)
    }

    #[test]
    fn descarga_el_estado_por_http_loopback() {
        let response = format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
            FIXTURE.len(),
            FIXTURE
        );
        let (url, server) = serve_once(response);
        let snapshot = fetch(&url).expect("snapshot por loopback");
        server.join().expect("servidor de prueba");
        assert_eq!(snapshot.agent_version, "0.1.4");
        assert_eq!(snapshot.capture_status, "disabled");
    }

    #[test]
    fn acepta_cuerpo_chunked_del_endpoint() {
        let (first, second) = FIXTURE.split_at(10);
        let body = format!(
            "{:x}\r\n{}\r\n{:x}\r\n{}\r\n0\r\n\r\n",
            first.len(),
            first,
            second.len(),
            second
        );
        let response = format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n{body}"
        );
        let (url, server) = serve_once(response);
        let snapshot = fetch(&url).expect("snapshot chunked");
        server.join().expect("servidor de prueba");
        assert_eq!(snapshot.agent_version, "0.1.4");
    }

    #[test]
    fn una_respuesta_no_200_no_devuelve_snapshot() {
        let response =
            "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string();
        let (url, server) = serve_once(response);
        assert_eq!(fetch(&url), None);
        server.join().expect("servidor de prueba");
    }

    #[test]
    fn solicita_actualizacion_manual_por_loopback() {
        let response =
            "HTTP/1.1 202 Accepted\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string();
        let (url, server) = serve_once(response);
        request_update_url(&url).expect("202 aceptado");
        server.join().expect("servidor de prueba");
    }

    #[test]
    fn update_manual_distingue_404_y_401() {
        let response =
            "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string();
        let (url, server) = serve_once(response);
        assert!(request_update_url(&url).is_err());
        server.join().expect("servidor de prueba");

        let response =
            "HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
                .to_string();
        let (url, server) = serve_once(response);
        assert!(request_update_url(&url).is_err());
        server.join().expect("servidor de prueba");
    }

    #[test]
    fn lee_el_estado_de_actualizacion_cuando_el_agente_lo_expone() {
        let raw = r#"{"update_state":"scheduled","update_version":"0.1.19",
            "update_message":"Actualización programada"}"#;
        let snapshot: StatusSnapshot = serde_json::from_str(raw).expect("json de update");
        assert_eq!(snapshot.update_state, "scheduled");
        assert_eq!(snapshot.update_version.as_deref(), Some("0.1.19"));
        assert_eq!(
            snapshot.update_message.as_deref(),
            Some("Actualización programada")
        );
    }
}
