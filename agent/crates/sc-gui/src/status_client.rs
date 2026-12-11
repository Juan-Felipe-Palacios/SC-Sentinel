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

use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::sync::mpsc::{channel, Receiver};
use std::thread;
use std::time::{Duration, Instant};

/// Endpoint local que publica el agente cuando corre como servicio o consola.
pub const DEFAULT_STATUS_URL: &str = "http://127.0.0.1:8387/status";

/// Cadencia del poller: el mismo segundo que el refresco de la ventana.
pub const POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Timeout del GET: loopback, así que 2 s ya distingue "colgado" de "lento".
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(2);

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

    /// Duración del fetch de reqwest en el hilo del poller (ms). No se
    /// deserializa del JSON; el poller lo sella antes de enviar (WP2).
    #[serde(skip)]
    pub poll_fetch_ms: Option<u64>,

    /// Estado del conjunto de IPs locales; `None` con un agente anterior.
    #[serde(default)]
    pub local_ips_usable: Option<bool>,
    #[serde(default)]
    pub local_ips_ipv4: Option<u64>,
    #[serde(default)]
    pub local_ips_last_refresh: Option<String>,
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

/// Un `GET` con timeout corto. `None` = agente ausente, colgado o answer rara.
pub fn fetch(url: &str) -> Option<StatusSnapshot> {
    let client = reqwest::blocking::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .ok()?;
    client
        .get(url)
        .send()
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .ok()
}

/// Hilo de sondeo: envía el resultado de cada intento (éxito o `None`).
pub struct Poller {
    rx: Receiver<Option<StatusSnapshot>>,
}

impl Poller {
    pub fn spawn(url: String) -> Self {
        let (tx, rx) = channel();
        thread::spawn(move || loop {
            let t0 = Instant::now();
            let mut snapshot = fetch(&url);
            let fetch_elapsed = t0.elapsed();
            if let Some(ref mut s) = snapshot {
                s.fetched_at = Some(Instant::now());
                s.poll_fetch_ms = Some(fetch_elapsed.as_millis() as u64);
            }
            if tx.send(snapshot).is_err() {
                break; // la ventana se cerró
            }
            thread::sleep(POLL_INTERVAL);
        });
        Self { rx }
    }

    /// Último resultado recibido desde el frame anterior. `None` = sin novedades.
    pub fn try_latest(&mut self) -> Option<Option<StatusSnapshot>> {
        let mut latest = None;
        while let Ok(item) = self.rx.try_recv() {
            latest = Some(item);
        }
        latest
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
}
