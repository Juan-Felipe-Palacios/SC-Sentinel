// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Pruebas de integración de la línea base local (Fase 10, ADR-0038).

use sc_agent::anomaly::AnomalyTracker;
use sc_agent::baseline::{hour_bucket, BaselineStore, BASELINE_HOURS};
use sc_core::{AnomalyBaseline, AnomalyCandidate, AnomalySignal, CaptureStatus, WindowSnapshot};

fn snapshot() -> WindowSnapshot {
    WindowSnapshot {
        top_hosts: vec![],
        top_ports: vec![],
        top_countries: vec![],
        top_asns: vec![],
        alerts: vec![],
        health: sc_core::AgentHealth {
            capture_status: CaptureStatus::Ok,
            packets_seen: 1,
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
        totals: Some(sc_core::WindowTotals {
            bytes_in: 500,
            bytes_out: 10,
            packets: 2,
        }),
        ot: None,
        devices: None,
        anomaly_candidate: None,
    }
}

#[test]
fn bucket_horario_trunca_minutos_y_segundos() {
    assert_eq!(hour_bucket("2026-12-28T10:37:12Z"), "2026-12-28T10:00:00Z");
}

#[test]
fn candidato_con_168_horas_y_sin_clase_c() {
    let store = BaselineStore::in_memory().expect("memoria");
    for h in 0..BASELINE_HOURS as i64 {
        let hour = format!("2026-12-{:02}T{:02}:00:00Z", 1 + h / 24, h % 24);
        let value = if h % 2 == 0 { 100.0 } else { 110.0 };
        store
            .seed_hour("dev_1", "bytes_in", &hour, value)
            .expect("seed");
    }
    let candidate: AnomalyCandidate = store
        .evaluate(
            "dev_1",
            "2026-12-28T10:00:00Z",
            &[("bytes_in".into(), 900.0)],
        )
        .expect("eval")
        .expect("candidato");
    assert_eq!(
        candidate.baseline,
        AnomalyBaseline {
            hours: 168,
            samples: 168
        }
    );
    assert_eq!(candidate.device_id, "dev_1");
    assert_eq!(candidate.signals.len(), 1);
    assert!(candidate.signals[0].score >= 3.5);
    assert_eq!(
        candidate.signals[0],
        AnomalySignal {
            field: "bytes_in".into(),
            value: 900.0,
            baseline: 105.0,
            score: candidate.signals[0].score
        }
    );
}

#[test]
fn tracker_no_emite_hasta_cerrar_la_hora() {
    let store = BaselineStore::in_memory().expect("memoria");
    for h in 0..BASELINE_HOURS as i64 {
        let hour = format!("2026-12-{:02}T{:02}:00:00Z", 1 + h / 24, h % 24);
        let value = if h % 2 == 0 { 100.0 } else { 110.0 };
        store
            .seed_hour("dev_1", "bytes_in", &hour, value)
            .expect("seed");
        store
            .seed_hour("dev_1", "bytes_out", &hour, value)
            .expect("seed");
        store
            .seed_hour("dev_1", "packets", &hour, value)
            .expect("seed");
        store
            .seed_hour("dev_1", "hosts_observed", &hour, value)
            .expect("seed");
        store
            .seed_hour("dev_1", "alert_count", &hour, value)
            .expect("seed");
    }
    let mut tracker = AnomalyTracker::new();
    let snap = snapshot();
    assert!(tracker
        .observe(&store, "dev_1", "2026-12-28T10:00:00Z", &snap)
        .is_none());
    let candidate = tracker
        .observe(&store, "dev_1", "2026-12-28T11:00:00Z", &snap)
        .expect("candidato al cerrar la hora");
    assert_eq!(candidate.window_start, "2026-12-28T10:00:00Z");
    assert!(candidate.signals.iter().any(|s| s.field == "bytes_in"));
}
