// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
//! Resiliencia del sync (spec §9.2): solo un 2xx borra del spool.
//! Mock server real por TCP para ejercitar el `IngestClient` completo.

use sc_core::{AgentHealth, Alert, AlertSeverity, CaptureStatus, IngestEnvelope, WindowSnapshot};
use sc_sync::{
    build_envelope, Applied, DeviceInfo, IngestClient, Spool, SpoolConfig, SyncDecision, Syncer,
    BASE_BACKOFF,
};
use std::collections::BTreeMap;
use std::io::Read;
use std::time::Duration;

type Capture = tokio::sync::mpsc::UnboundedSender<Vec<u8>>;

/// Levanta un server HTTP de un solo propósito y devuelve la URL de ingest.
/// Con `capture`, entrega el cuerpo de la petición (tal como llegó) por canal.
async fn spawn_server(
    status_line: &'static str,
    headers: &'static str,
    body: &'static str,
    capture: Option<Capture>,
) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let capture = capture.clone();
            tokio::spawn(async move {
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let header_end = loop {
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    received.extend_from_slice(&buf[..n]);
                    if let Some(pos) = received.windows(4).position(|w| w == b"\r\n\r\n") {
                        break pos + 4;
                    }
                };
                if let Some(tx) = capture {
                    let text = String::from_utf8_lossy(&received[..header_end]).to_lowercase();
                    let content_length: usize = text
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:"))
                        .and_then(|value| value.trim().parse().ok())
                        .unwrap_or(0);
                    while received.len() < header_end + content_length {
                        let n = socket.read(&mut buf).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        received.extend_from_slice(&buf[..n]);
                    }
                    let end = (header_end + content_length).min(received.len());
                    let _ = tx.send(received[header_end..end].to_vec());
                }
                let response = format!(
                    "HTTP/1.1 {status_line}\r\ncontent-type: application/json\r\n{headers}content-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    format!("http://{addr}/api/ingest")
}

async fn mock_server(
    status_line: &'static str,
    headers: &'static str,
    body: &'static str,
) -> String {
    spawn_server(status_line, headers, body, None).await
}

fn sample_envelope() -> IngestEnvelope {
    let snapshot = WindowSnapshot {
        top_hosts: vec![],
        top_ports: vec![],
        top_countries: vec![],
        top_asns: vec![],
        alerts: vec![],
        health: AgentHealth {
            capture_status: CaptureStatus::Ok,
            packets_seen: 10,
            packets_dropped: 0,
            parse_errors: 0,
            queue_depth: None,
            spool_bytes: None,
            cpu_percent: None,
            memory_bytes: None,
            collector_packets_received: None,
            collector_packets_dropped: None,
            collector_parse_errors: None,
            collector_templates_cached: None,
            collector_flows_normalized: None,
            ot_assets_count: None,
            ot_protocols: None,
            ot_events_count: None,
            blacklist_entries: None,
            devices_seen: None,
            discovery_mode: None,
            discovery_capable: None,
            inventory_schema_version: None,
            last_error: None,
        },
        totals: None,
        ot: None,
        devices: None,
        anomaly_candidate: None,
    };
    build_envelope(
        &DeviceInfo {
            id: "dev-test".to_string(),
            agent_version: "0.1.0".to_string(),
            boot_id: "boot-test".to_string(),
        },
        "win_test_0001".to_string(),
        1,
        1_700_000_000,
        1_700_000_030,
        &snapshot,
    )
}

fn spool_with_batch(dir: &tempfile::TempDir, envelope: &IngestEnvelope) -> (Spool, i64) {
    let mut spool = Spool::open(SpoolConfig {
        path: dir.path().join("spool.sqlite"),
        ..SpoolConfig::default()
    })
    .expect("spool");
    let json = serde_json::to_vec(envelope).expect("json");
    spool
        .push_uncompressed(&envelope.window.id, &json, 1_700_000_000)
        .expect("push");
    let rows = spool.next_batch(10).expect("next_batch");
    assert_eq!(rows.len(), 1, "el spool debe tener el batch sembrado");
    (spool, rows[0].row_id)
}

/// Cuenta filas y dead-letters directamente en SQLite (independiente del Spool).
fn sqlite_counts(dir: &tempfile::TempDir) -> (i64, i64) {
    let conn = rusqlite::Connection::open(dir.path().join("spool.sqlite")).expect("open sqlite");
    conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(dead_letter), 0) FROM batches",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .expect("count")
}

#[tokio::test]
async fn un_500_conserva_la_fila_y_aumenta_el_backoff() {
    let url = mock_server("500 Internal Server Error", "", "{\"error\":\"boom\"}").await;
    let client = IngestClient::new(url, None).expect("client");
    let dir = tempfile::tempdir().unwrap();
    let envelope = sample_envelope();
    let (mut spool, row_id) = spool_with_batch(&dir, &envelope);

    let decision = client.post_envelope(&envelope).await;
    assert!(
        matches!(decision, SyncDecision::Retriable { .. }),
        "un 500 debe ser reintentable, fue {decision:?}"
    );

    let mut syncer = Syncer::new();
    let applied = syncer.apply(&mut spool, row_id, &decision).expect("apply");

    assert_eq!(applied, Applied::Retained);
    assert_eq!(
        sqlite_counts(&dir),
        (1, 0),
        "la fila debe persistir sin dead-letter"
    );
    assert_eq!(spool.next_batch(10).unwrap().len(), 1);
    assert!(
        syncer.delay() > BASE_BACKOFF,
        "el backoff debe crecer tras un 5xx (fue {:?})",
        syncer.delay()
    );
}

#[tokio::test]
async fn un_401_exige_enrolamiento_y_no_borra() {
    let url = mock_server("401 Unauthorized", "", "{\"error\":\"unauthorized\"}").await;
    let client = IngestClient::new(url, None).expect("client");
    let dir = tempfile::tempdir().unwrap();
    let envelope = sample_envelope();
    let (mut spool, row_id) = spool_with_batch(&dir, &envelope);

    let decision = client.post_envelope(&envelope).await;
    assert_eq!(decision, SyncDecision::NeedsEnrollment);

    let mut syncer = Syncer::new();
    assert_eq!(
        syncer.apply(&mut spool, row_id, &decision).expect("apply"),
        Applied::EnrollmentRequired
    );
    assert!(syncer.enrollment_required());
    assert_eq!(
        sqlite_counts(&dir),
        (1, 0),
        "la fila no se borra ni se descarta"
    );
}

#[tokio::test]
async fn un_400_mueve_a_dead_letter_sin_perder_la_fila() {
    let url = mock_server("400 Bad Request", "", "{\"error\":\"validation_failed\"}").await;
    let client = IngestClient::new(url, None).expect("client");
    let dir = tempfile::tempdir().unwrap();
    let envelope = sample_envelope();
    let (mut spool, row_id) = spool_with_batch(&dir, &envelope);

    let decision = client.post_envelope(&envelope).await;
    assert_eq!(decision, SyncDecision::InvalidContract);

    let mut syncer = Syncer::new();
    assert_eq!(
        syncer.apply(&mut spool, row_id, &decision).expect("apply"),
        Applied::DeadLettered
    );
    assert_eq!(
        sqlite_counts(&dir),
        (1, 1),
        "la fila queda marcada como dead-letter"
    );
    assert!(
        spool.next_batch(10).unwrap().is_empty(),
        "desmarcada del próximo batch para no reintentarla"
    );
}

#[tokio::test]
async fn un_200_confirma_y_borra_del_spool() {
    let url = mock_server("200 OK", "", "{\"status\":\"processed\"}").await;
    let client = IngestClient::new(url, None).expect("client");
    let dir = tempfile::tempdir().unwrap();
    let envelope = sample_envelope();
    let (mut spool, row_id) = spool_with_batch(&dir, &envelope);

    let decision = client.post_envelope(&envelope).await;
    assert_eq!(decision, SyncDecision::Processed);

    let mut syncer = Syncer::new();
    assert_eq!(
        syncer.apply(&mut spool, row_id, &decision).expect("apply"),
        Applied::Confirmed
    );
    assert_eq!(sqlite_counts(&dir), (0, 0), "un 2xx sí borra la fila");
    assert_eq!(
        syncer.delay(),
        Duration::from_secs(2),
        "el backoff se resetea"
    );
}

#[tokio::test]
async fn el_drenaje_sanea_clase_c_de_batches_previos() {
    let (tx, mut captured) = tokio::sync::mpsc::unbounded_channel();
    let url = spawn_server("200 OK", "", "{\"status\":\"processed\"}", Some(tx)).await;
    let client = IngestClient::new(url, None).expect("client");
    let dir = tempfile::tempdir().unwrap();

    // Envelope "legacy": serializado antes del cambio, con hostname y clase C
    // dentro, como el que puede quedar en el spool de un agente ya instalado.
    let mut legacy = sample_envelope();
    legacy.device.hostname = Some("pc-legacy".to_string());
    let mut evidence = BTreeMap::new();
    evidence.insert("peer".to_string(), "10.0.0.5".to_string());
    legacy.snapshot.alerts.push(Alert {
        rule_id: "ip_enrichment".to_string(),
        severity: AlertSeverity::High,
        title: "Conexión desde 203.0.113.7".to_string(),
        description: Some("host plc01.planta.local".to_string()),
        evidence: Some(evidence),
    });
    // El payload del spool se serializa tal cual, con hostname y clase C.
    let (mut spool, _) = spool_with_batch(&dir, &legacy);

    // Drenaje: se lee la fila del spool y se envía como hace el agente.
    let batch = spool.next_batch(10).expect("next_batch").remove(0);
    let parsed: IngestEnvelope = serde_json::from_slice(&batch.payload).expect("payload");
    assert_eq!(client.post_envelope(&parsed).await, SyncDecision::Processed);

    let compressed = captured.recv().await.expect("cuerpo capturado");
    let mut plain = String::new();
    flate2::read::GzDecoder::new(&compressed[..])
        .read_to_string(&mut plain)
        .expect("gzip válido");

    for leaked in ["pc-legacy", "203.0.113", "plc01.planta.local", "10.0.0.5"] {
        assert!(!plain.contains(leaked), "clase C en el body: {leaked}");
    }
    let value: serde_json::Value = serde_json::from_str(&plain).expect("json");
    assert!(
        !value["device"]
            .as_object()
            .expect("device objeto")
            .contains_key("hostname"),
        "el body no debe llevar device.hostname"
    );
    // La ventana (señal clase B) se conserva intacta.
    assert_eq!(value["window"]["id"], legacy.window.id);
}

#[tokio::test]
async fn un_429_respeta_el_retry_after_del_server() {
    let url = mock_server("429 Too Many Requests", "retry-after: 30\r\n", "{}").await;
    let client = IngestClient::new(url, None).expect("client");
    let dir = tempfile::tempdir().unwrap();
    let envelope = sample_envelope();
    let (mut spool, row_id) = spool_with_batch(&dir, &envelope);

    let decision = client.post_envelope(&envelope).await;
    assert_eq!(
        decision,
        SyncDecision::Retriable {
            retry_after: Some(30)
        }
    );

    let mut syncer = Syncer::new();
    assert_eq!(
        syncer.apply(&mut spool, row_id, &decision).expect("apply"),
        Applied::Retained
    );
    assert_eq!(syncer.delay(), Duration::from_secs(30));
    assert_eq!(sqlite_counts(&dir), (1, 0));
}
