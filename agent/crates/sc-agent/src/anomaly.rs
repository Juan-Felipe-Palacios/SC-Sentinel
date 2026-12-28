// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Candidatos de anomalía y comandos de línea base (Fase 10, ADR-0038).

use crate::baseline::{hour_bucket, BaselineStore};
use sc_core::{AnomalyCandidate, WindowSnapshot};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

const CONTROL_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct AnomalyTracker {
    current_hour: Option<String>,
    bytes_in: f64,
    bytes_out: f64,
    packets: f64,
    hosts_observed: f64,
    alert_count: f64,
}

impl AnomalyTracker {
    pub fn new() -> Self {
        Self::default()
    }

    fn values(&self) -> Vec<(String, f64)> {
        vec![
            ("bytes_in".to_string(), self.bytes_in),
            ("bytes_out".to_string(), self.bytes_out),
            ("packets".to_string(), self.packets),
            ("hosts_observed".to_string(), self.hosts_observed),
            ("alert_count".to_string(), self.alert_count),
        ]
    }

    /// Acumula la ventana en la hora actual. Al cambiar de hora evalúa la hora
    /// cerrada y devuelve el candidato (si existe) para adjuntarlo al snapshot.
    pub fn observe(
        &mut self,
        store: &BaselineStore,
        device_id: &str,
        window_start: &str,
        snapshot: &WindowSnapshot,
    ) -> Option<AnomalyCandidate> {
        let hour = hour_bucket(window_start);
        let win = window_values(snapshot);
        let mut candidate = None;
        if !snapshot.alerts.is_empty() {
            let _ = store.freeze(device_id);
        }
        match &self.current_hour {
            Some(prev) if prev != &hour => {
                if let Ok(result) = store.evaluate(device_id, prev, &self.values()) {
                    candidate = result;
                }
                self.reset_bucket();
                self.current_hour = Some(hour);
            }
            None => self.current_hour = Some(hour),
            _ => {}
        }
        self.bytes_in += win[0];
        self.bytes_out += win[1];
        self.packets += win[2];
        self.hosts_observed += win[3];
        self.alert_count += win[4];
        candidate
    }

    fn reset_bucket(&mut self) {
        self.bytes_in = 0.0;
        self.bytes_out = 0.0;
        self.packets = 0.0;
        self.hosts_observed = 0.0;
        self.alert_count = 0.0;
    }
}

fn window_values(snapshot: &WindowSnapshot) -> [f64; 5] {
    let totals = snapshot.totals.as_ref();
    let bytes_in = totals
        .map(|t| t.bytes_in as f64)
        .unwrap_or_else(|| snapshot.top_hosts.iter().map(|h| h.bytes_in as f64).sum());
    let bytes_out = totals
        .map(|t| t.bytes_out as f64)
        .unwrap_or_else(|| snapshot.top_hosts.iter().map(|h| h.bytes_out as f64).sum());
    let packets = totals
        .map(|t| t.packets as f64)
        .unwrap_or_else(|| snapshot.top_hosts.iter().map(|h| h.packets as f64).sum());
    [
        bytes_in,
        bytes_out,
        packets,
        snapshot.top_hosts.len() as f64,
        snapshot.alerts.len() as f64,
    ]
}

fn control_endpoint(endpoint: &str, action: &str) -> Option<String> {
    let base = endpoint.trim_end_matches('/');
    if let Some(prefix) = base.strip_suffix("/api/ingest") {
        Some(format!("{prefix}/api/ingest/control/{action}"))
    } else if base.ends_with("/api/ingest/control/poll")
        || base.ends_with("/api/ingest/control/ack")
    {
        Some(format!(
            "{}/api/ingest/control/{action}",
            base.trim_end_matches("/api/ingest/control/poll")
                .trim_end_matches("/api/ingest/control/ack")
                .trim_end_matches('/')
        ))
    } else {
        None
    }
}

pub struct ControlRuntime {
    poll_url: String,
    ack_url: String,
    token: String,
    device_id: String,
    store: Arc<Mutex<BaselineStore>>,
    client: reqwest::Client,
}

impl ControlRuntime {
    pub fn new(
        endpoint: &str,
        token: Option<String>,
        store: Option<Arc<Mutex<BaselineStore>>>,
        device_id: String,
    ) -> Option<Self> {
        let token = token?;
        let store = store?;
        let poll_url = control_endpoint(endpoint, "poll")?;
        let ack_url = control_endpoint(endpoint, "ack")?;
        let client = reqwest::Client::builder()
            .timeout(CONTROL_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .ok()?;
        Some(Self {
            poll_url,
            ack_url,
            token,
            device_id,
            store,
            client,
        })
    }

    pub async fn run_once(&self) {
        let response = match self
            .client
            .post(&self.poll_url)
            .header(
                reqwest::header::AUTHORIZATION,
                format!("Bearer {}", self.token),
            )
            .json(&serde_json::json!({ "device_id": self.device_id }))
            .send()
            .await
        {
            Ok(response) if response.status().is_success() => response,
            _ => return,
        };
        let body: serde_json::Value = match response.json().await {
            Ok(value) => value,
            Err(_) => return,
        };
        let commands = match body.get("commands").and_then(|c| c.as_array()) {
            Some(commands) => commands.clone(),
            None => return,
        };
        if commands.is_empty() {
            return;
        }
        let mut results = Vec::new();
        for command in commands.iter().take(20) {
            let id = match command.get("id").and_then(|v| v.as_i64()) {
                Some(id) => id,
                None => continue,
            };
            let action = command
                .get("action")
                .and_then(|v| v.as_str())
                .unwrap_or_default();
            let outcome = {
                let store = self.store.lock().await;
                match action {
                    "approve" => store
                        .approve(&self.device_id)
                        .map(|_| "applied")
                        .map_err(|e| e.to_string()),
                    "reset" => store
                        .reset(&self.device_id)
                        .map(|_| "applied")
                        .map_err(|e| e.to_string()),
                    other => Err(format!("acción no soportada: {other}")),
                }
            };
            match outcome {
                Ok(status) => results.push(serde_json::json!({ "id": id, "outcome": status })),
                Err(error) => results.push(serde_json::json!({
                    "id": id, "outcome": "failed", "error": error
                })),
            }
        }
        let _ = self
            .client
            .post(&self.ack_url)
            .header(
                reqwest::header::AUTHORIZATION,
                format!("Bearer {}", self.token),
            )
            .json(&serde_json::json!({ "results": results }))
            .send()
            .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deriva_endpoints_de_poll_y_ack_desde_ingest() {
        assert_eq!(
            control_endpoint("https://example.test/api/ingest", "poll").as_deref(),
            Some("https://example.test/api/ingest/control/poll")
        );
        assert_eq!(
            control_endpoint("https://example.test/api/ingest/", "ack").as_deref(),
            Some("https://example.test/api/ingest/control/ack")
        );
        assert_eq!(control_endpoint("https://example.test/otro", "poll"), None);
    }
}
