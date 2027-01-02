// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Privacidad de clase C (AGENTS.md §8): ninguna IP real, MAC ni nombre de host
//! puede aparecer en lo que el nodo serializa para el spool/sync (`snapshot` y
//! `envelope`) ni en `/status`.
//!
//! El caso arranca desde un paquete Modbus real del parser, así que los
//! `host_key` del bloque OT son los que produce la captura; el snapshot crudo
//! incluye además clase C en `ip_display`, en una alerta y en su evidencia para
//! comprobar que el saneamiento del límite del nodo la elimina.

use sc_capture::{parse_packet, LocalIpSet};
use sc_core::{AgentHealth, Alert, AlertSeverity, CaptureStatus, HostStats, WindowSnapshot};
use sc_detect::{build_ot_block, Allowlist, OtConfig, OtDetector};
use sc_sync::{build_envelope, DeviceInfo};
use sc_telemetry::status::{StatusConfig, StatusShared};
use sc_telemetry::HealthRegistry;
use std::collections::BTreeMap;

const KEY: &[u8] = b"ot-test-key";
/// MAC del emisor en la trama capturada.
const SRC_MAC: &str = "aa:bb:cc:dd:ee:ff";
/// MAC del receptor en la trama capturada.
const DST_MAC: &str = "00:11:22:33:44:55";
const MASTER_IP: &str = "10.0.0.1";
const SERVER_IP: &str = "10.0.0.2";
const HOSTNAME: &str = "plc01.planta.local";

/// `true` si el texto contiene algo con forma de IPv4 (cuatro grupos de 1–3
/// dígitos separados por puntos, cada uno ≤ 255).
fn contains_ipv4(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if !bytes[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let start = i;
        while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
            i += 1;
        }
        let token = &text[start..i];
        let parts: Vec<&str> = token.split('.').collect();
        if parts.len() == 4
            && parts.iter().all(|part| {
                (1..=3).contains(&part.len()) && part.chars().all(|c| c.is_ascii_digit())
            })
            && parts
                .iter()
                .all(|part| part.parse::<u16>().is_ok_and(|value| value <= 255))
        {
            return true;
        }
    }
    false
}

/// `true` si el texto contiene una MAC (seis pares hex separados por `:` o `-`).
fn contains_mac(text: &str) -> bool {
    for separator in [':', '-'] {
        let allowed = |c: char| c.is_ascii_hexdigit() || c == separator;
        for token in text.split(|c: char| !allowed(c)) {
            let parts: Vec<&str> = token.split(separator).collect();
            if parts.len() == 6
                && parts
                    .iter()
                    .all(|part| part.len() == 2 && part.chars().all(|c| c.is_ascii_hexdigit()))
            {
                return true;
            }
        }
    }
    false
}

/// Falla si la superficie serializada contiene IPv4, MAC o un nombre de host.
fn assert_sin_clase_c(superficie: &str, json: &str) {
    assert!(
        !contains_ipv4(json),
        "{superficie}: quedó una IPv4 en {json}"
    );
    assert!(!contains_mac(json), "{superficie}: quedó una MAC en {json}");
    assert!(
        !json.contains(HOSTNAME) && !json.contains(".local") && !json.contains("hostname"),
        "{superficie}: quedó un nombre de host en {json}"
    );
}

/// Ethernet + IPv4 + TCP con un request Modbus de 10.0.0.1:1234 a 10.0.0.2:502.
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

    let mut packet = Vec::new();
    packet.extend_from_slice(&[0x00, 0x11, 0x22, 0x33, 0x44, 0x55]);
    packet.extend_from_slice(&[0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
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

fn health() -> AgentHealth {
    AgentHealth {
        capture_status: CaptureStatus::Ok,
        packets_seen: 10,
        packets_dropped: 0,
        parse_errors: 0,
        queue_depth: Some(1),
        spool_bytes: Some(0),
        cpu_percent: None,
        memory_bytes: None,
        collector_packets_received: None,
        collector_packets_dropped: None,
        collector_parse_errors: None,
        collector_templates_cached: None,
        collector_flows_normalized: None,
        ot_assets_count: Some(2),
        ot_protocols: Some(vec!["modbus".to_string()]),
        ot_events_count: Some(1),
        blacklist_entries: None,
        devices_seen: None,
        discovery_mode: None,
        discovery_capable: None,
        inventory_schema_version: None,
        last_error: Some(format!("fallo al leer {MASTER_IP}")),
    }
}

/// Snapshot como lo construye el agente antes del saneamiento: incluye clase C
/// en `ip_display`, en la alerta y en su evidencia.
fn snapshot_con_clase_c() -> WindowSnapshot {
    let (_, ot) = parse_packet(
        &LocalIpSet::default(),
        &modbus_request_packet(),
        0,
        Some(KEY),
    )
    .expect("sin error");
    let observation = ot.expect("observación Modbus");
    let mut detector = OtDetector::new(OtConfig {
        allowlist: Allowlist::new("prueba-clase-c", Vec::new()).expect("allowlist vacía válida"),
        max_events: 8,
        cooldown_windows: 0,
    });
    let events = detector.observe(1, std::slice::from_ref(&observation));
    assert!(
        events.iter().any(|event| event.rule == "ot_new_master"),
        "el caso debe producir un evento OT real"
    );
    let ot_block = build_ot_block(
        events,
        std::slice::from_ref(&observation),
        "2026-12-06T00:00:00Z",
        "2026-12-06T00:00:30Z",
    );

    let mut evidence = BTreeMap::new();
    evidence.insert("peer".to_string(), MASTER_IP.to_string());
    evidence.insert("mac".to_string(), SRC_MAC.to_string());

    WindowSnapshot {
        top_hosts: vec![HostStats {
            host_key: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4".to_string(),
            ip_display: Some(MASTER_IP.to_string()),
            country: Some("AR".to_string()),
            bytes_in: 120,
            bytes_out: 64,
            packets: 2,
            risk_score: None,
        }],
        top_ports: Vec::new(),
        top_countries: Vec::new(),
        top_asns: Vec::new(),
        alerts: vec![Alert {
            rule_id: "ot_new_master".to_string(),
            severity: AlertSeverity::High,
            title: format!("Maestro OT nuevo desde {MASTER_IP}"),
            description: Some(format!("host {HOSTNAME} con MAC {DST_MAC}")),
            evidence: Some(evidence),
        }],
        health: health(),
        totals: None,
        ot: Some(ot_block),
        devices: None,
        anomaly_candidate: None,
    }
}

#[test]
fn snapshot_envelope_y_status_no_filtran_clase_c() {
    // Controles negativos: los detectores reconocen las canarias que se van a
    // usar; si no, el test pasaría en falso.
    assert!(contains_ipv4(MASTER_IP));
    assert!(contains_ipv4(SERVER_IP));
    assert!(!contains_ipv4("0.1.12"));
    assert!(contains_mac(SRC_MAC));
    assert!(contains_mac("AA-BB-CC-DD-EE-FF"));
    assert!(!contains_mac("10:30:00"));

    let crudo = snapshot_con_clase_c();
    let crudo_json = serde_json::to_string(&crudo).expect("snapshot serializa");
    assert!(
        contains_ipv4(&crudo_json) && contains_mac(&crudo_json) && crudo_json.contains(HOSTNAME),
        "el snapshot crudo debe contener clase C para que el test tenga sentido"
    );

    let device = DeviceInfo {
        id: "dev_test".to_string(),
        agent_version: "0.1.12".to_string(),
        boot_id: "boot-123".to_string(),
    };
    let envelope = build_envelope(
        &device,
        "win_test_clase_c".to_string(),
        1,
        1_800_000_000,
        1_800_000_030,
        &crudo,
    );

    // Snapshot saneado: es el que se spoola y sincroniza.
    let snapshot_json = serde_json::to_string(&envelope.snapshot).expect("snapshot serializa");
    assert_sin_clase_c("snapshot saneado", &snapshot_json);
    assert!(
        envelope.snapshot.ot.is_some(),
        "el bloque OT debe sobrevivir al saneamiento"
    );

    let envelope_json = serde_json::to_string(&envelope).expect("envelope serializa");
    assert_sin_clase_c("envelope", &envelope_json);
    assert!(
        !envelope_json.contains("\"hostname\""),
        "el envelope no debe llevar hostname: {envelope_json}"
    );

    let status = StatusShared::new(
        HealthRegistry::new(),
        StatusConfig {
            agent_version: "0.1.12".to_string(),
            device_id: "dev_test".to_string(),
            mode: "service".to_string(),
            capture_enabled: true,
            collector_ports: Vec::new(),
            geo_loaded: false,
            geo_country_loaded: false,
            geo_asn_loaded: false,
            interface: None,
            ot_enabled: true,
            ot_configuration_error: None,
        },
    );
    status.set_ot_events_last_window(1);
    let status_json = serde_json::to_string(&status.report()).expect("/status serializa");
    assert_sin_clase_c("/status", &status_json);
    assert!(
        !status_json.contains("\"hostname\""),
        "/status no debe llevar hostname: {status_json}"
    );
}
