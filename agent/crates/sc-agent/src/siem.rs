// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Envío syslog del agente (Fase 6, ADR-0036).
//
// El agente consulta `GET /api/ingest/siem/poll` con el Bearer del device,
// envía cada evento por syslog RFC 5424 (TCP o TLS verificado) y confirma con
// `POST /api/ingest/siem/ack`. `SIEM_ALLOW_PRIVATE=1` solo se aplica en el
// nodo; sin esa variable se bloquean destinos loopback, privados y link-local.

use sc_config::SiemSection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::{ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Deserialize)]
struct PollResponse {
    #[serde(default)]
    events: Vec<SiemEvent>,
}

#[derive(Debug, Clone, Deserialize)]
struct SiemEvent {
    id: i64,
    #[allow(dead_code)]
    event_type: String,
    payload: Value,
}

#[derive(Debug, Serialize)]
struct AckRequest {
    results: Vec<AckResult>,
}

#[derive(Debug, Serialize)]
struct AckResult {
    id: i64,
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// Deriva poll/ack desde la URL de ingest (`.../api/ingest`).
pub fn siem_endpoints(ingest_url: &str) -> (String, String) {
    let trimmed = ingest_url.trim_end_matches('/');
    let base = trimmed.strip_suffix("/api/ingest").unwrap_or(trimmed);
    (
        format!("{base}/api/ingest/siem/poll"),
        format!("{base}/api/ingest/siem/ack"),
    )
}

/// Destino bloqueado salvo `SIEM_ALLOW_PRIVATE=1` (solo nodo).
pub fn is_blocked_destination(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
        }
        IpAddr::V6(v6) => {
            let segments = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || (segments[0] & 0xffc0) == 0xfe80
                || (segments[0] & 0xfe00) == 0xfc00
                || v6.to_ipv4_mapped().is_some_and(|v4| {
                    v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
                })
        }
    }
}

fn severity_code(payload: &Value) -> u8 {
    match payload.get("severity").and_then(Value::as_str) {
        Some("critical") => 2,
        Some("high") => 3,
        Some("medium") => 4,
        Some("low") => 5,
        _ => 6,
    }
}

fn syslog_hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "sc-sentinel".to_string())
}

/// RFC 5424: `<PRI>1 TIMESTAMP HOSTNAME sc-sentinel - EVENT - JSON`.
pub fn format_syslog_line(payload: &Value) -> String {
    let pri = 16 * 8 + severity_code(payload);
    let msgid = payload
        .get("type")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty() && value.len() <= 32)
        .unwrap_or("event");
    let ts = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ");
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    format!(
        "<{pri}>1 {ts} {} sc-sentinel - {msgid} - {body}",
        syslog_hostname()
    )
}

async fn resolve_destination(
    host: &str,
    port: u16,
    allow_private: bool,
) -> Result<SocketAddr, String> {
    let mut candidates: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| format!("resolve: {error}"))?
        .collect();
    if candidates.is_empty() {
        return Err("resolve: sin direcciones".to_string());
    }
    if !allow_private {
        if let Some(blocked) = candidates
            .iter()
            .find(|addr| is_blocked_destination(addr.ip()))
        {
            return Err(format!("destination_blocked: {}", blocked.ip()));
        }
    }
    Ok(candidates.remove(0))
}

async fn send_syslog_line(
    host: &str,
    port: u16,
    tls: bool,
    allow_private: bool,
    line: &str,
) -> Result<(), String> {
    let addr = resolve_destination(host, port, allow_private).await?;
    let stream = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(addr))
        .await
        .map_err(|_| "connect_timeout".to_string())?
        .map_err(|error| format!("connect: {error}"))?;
    if tls {
        let mut roots = RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let config = ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth();
        let connector = TlsConnector::from(Arc::new(config));
        let server_name = ServerName::try_from(host.to_string())
            .map_err(|_| "invalid_server_name".to_string())?;
        let mut tls_stream =
            tokio::time::timeout(CONNECT_TIMEOUT, connector.connect(server_name, stream))
                .await
                .map_err(|_| "tls_timeout".to_string())?
                .map_err(|error| format!("tls: {error}"))?;
        tls_stream
            .write_all(line.as_bytes())
            .await
            .map_err(|error| format!("write: {error}"))?;
        tls_stream
            .write_all(b"\n")
            .await
            .map_err(|error| format!("write: {error}"))?;
        tls_stream
            .flush()
            .await
            .map_err(|error| format!("flush: {error}"))?;
        return Ok(());
    }
    let mut stream = stream;
    stream
        .write_all(line.as_bytes())
        .await
        .map_err(|error| format!("write: {error}"))?;
    stream
        .write_all(b"\n")
        .await
        .map_err(|error| format!("write: {error}"))?;
    stream
        .flush()
        .await
        .map_err(|error| format!("flush: {error}"))?;
    Ok(())
}

pub struct SiemRuntime {
    section: SiemSection,
    poll_url: String,
    ack_url: String,
    token: String,
    http: reqwest::Client,
}

impl SiemRuntime {
    /// `None` cuando syslog no está configurado o falta el token.
    pub fn new(section: &SiemSection, ingest_url: &str, token: Option<String>) -> Option<Self> {
        let host = section.syslog_host.as_deref()?.trim();
        if host.is_empty() {
            return None;
        }
        let token = token.filter(|value| !value.trim().is_empty())?;
        let (poll_url, ack_url) = siem_endpoints(ingest_url);
        let http = reqwest::Client::builder()
            .timeout(HTTP_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .ok()?;
        Some(Self {
            section: section.clone(),
            poll_url,
            ack_url,
            token,
            http,
        })
    }

    /// Una vuelta: poll, envío syslog por evento y ack de resultados.
    pub async fn run_once(&self) {
        let response = match self
            .http
            .get(&self.poll_url)
            .bearer_auth(&self.token)
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                tracing::warn!(event = "siem_poll_failed", %error, "SIEM: fallo de red en poll");
                return;
            }
        };
        if !response.status().is_success() {
            tracing::warn!(
                event = "siem_poll_failed",
                status = response.status().as_u16(),
                "SIEM: poll rechazado"
            );
            return;
        }
        let parsed: PollResponse = match response.json().await {
            Ok(parsed) => parsed,
            Err(_) => {
                tracing::warn!(
                    event = "siem_poll_invalid",
                    "SIEM: respuesta de poll inválida"
                );
                return;
            }
        };
        if parsed.events.is_empty() {
            return;
        }

        let host = self.section.syslog_host.as_deref().unwrap_or_default();
        let mut results = Vec::with_capacity(parsed.events.len());
        let mut sent = 0usize;
        let mut failed = 0usize;
        for event in &parsed.events {
            let line = format_syslog_line(&event.payload);
            match send_syslog_line(
                host,
                self.section.syslog_port,
                self.section.syslog_tls,
                self.section.allow_private,
                &line,
            )
            .await
            {
                Ok(()) => {
                    sent += 1;
                    results.push(AckResult {
                        id: event.id,
                        status: "sent",
                        error: None,
                    });
                }
                Err(error) => {
                    failed += 1;
                    results.push(AckResult {
                        id: event.id,
                        status: "failed",
                        error: Some(error),
                    });
                }
            }
        }

        tracing::info!(
            event = "siem_syslog_pass",
            sent,
            failed,
            "SIEM: eventos syslog procesados"
        );
        let ack = AckRequest { results };
        match self
            .http
            .post(&self.ack_url)
            .bearer_auth(&self.token)
            .json(&ack)
            .send()
            .await
        {
            Ok(response) if response.status().is_success() => {}
            Ok(response) => tracing::warn!(
                event = "siem_ack_failed",
                status = response.status().as_u16(),
                "SIEM: ack rechazado"
            ),
            Err(error) => {
                tracing::warn!(event = "siem_ack_failed", %error, "SIEM: fallo de red en ack");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn endpoints_se_derivan_del_ingest() {
        let (poll, ack) = siem_endpoints("https://example.test/api/ingest");
        assert_eq!(poll, "https://example.test/api/ingest/siem/poll");
        assert_eq!(ack, "https://example.test/api/ingest/siem/ack");
    }

    #[test]
    fn destinos_privados_y_loopback_bloqueados_por_defecto() {
        assert!(is_blocked_destination("127.0.0.1".parse().unwrap()));
        assert!(is_blocked_destination("10.0.0.5".parse().unwrap()));
        assert!(is_blocked_destination("192.168.1.2".parse().unwrap()));
        assert!(is_blocked_destination("169.254.1.1".parse().unwrap()));
        assert!(is_blocked_destination("::1".parse().unwrap()));
        assert!(is_blocked_destination("fe80::1".parse().unwrap()));
        assert!(is_blocked_destination("fd00::1".parse().unwrap()));
        assert!(!is_blocked_destination("198.51.100.10".parse().unwrap()));
    }

    #[test]
    fn linea_rfc5424_tiene_pri_host_app_y_msgid() {
        let payload = json!({
            "type": "alert.created",
            "severity": "critical",
            "event_type": "beaconing",
            "count": 1,
            "window_start": "2026-12-26T10:00:00.000Z",
        });
        let line = format_syslog_line(&payload);
        assert!(line.starts_with("<130>1 "));
        assert!(line.contains(" sc-sentinel - alert.created - "));
        assert!(line.ends_with(&serde_json::to_string(&payload).unwrap()));
    }

    #[test]
    fn sin_host_o_token_no_hay_runtime() {
        let section = SiemSection::default();
        assert!(SiemRuntime::new(
            &section,
            "https://example.test/api/ingest",
            Some("t".into())
        )
        .is_none());
        let with_host = SiemSection {
            syslog_host: Some("siem.example.test".into()),
            ..SiemSection::default()
        };
        assert!(SiemRuntime::new(&with_host, "https://example.test/api/ingest", None).is_none());
        assert!(SiemRuntime::new(
            &with_host,
            "https://example.test/api/ingest",
            Some("t".into())
        )
        .is_some());
    }

    #[tokio::test]
    async fn envia_linea_por_tcp_si_allow_private() {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 1024];
            let n = socket.read(&mut buf).await.unwrap();
            String::from_utf8_lossy(&buf[..n]).to_string()
        });
        let payload = json!({ "type": "trust.denied", "reason": "token_denied", "occurred_at": "2026-12-26T10:00:00.000Z" });
        let line = format_syslog_line(&payload);
        send_syslog_line("127.0.0.1", addr.port(), false, true, &line)
            .await
            .expect("envío TCP permitido");
        let received = server.await.unwrap();
        assert_eq!(received.trim(), line);
    }

    #[tokio::test]
    async fn bloquea_tcp_a_loopback_sin_allow_private() {
        let payload = json!({ "type": "trust.denied" });
        let line = format_syslog_line(&payload);
        let error = send_syslog_line("127.0.0.1", 9, false, false, &line)
            .await
            .expect_err("loopback bloqueado");
        assert!(error.starts_with("destination_blocked"));
    }
}
