// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Privacidad de clase C para el descubrimiento (tarea 2.4): `/status` nunca
//! lleva IP, MAC ni hostname; el inventario local conserva clase C en el nodo
//! y el saneamiento con `anonymize_hosts` la anula por campo (O-2).

use sc_agent::discovery::{
    build_device_block, device_key_from_mac, observe_frame, DeviceCache, DeviceRecord,
};
use sc_capture::DiscoveryFrame;
use sc_core::{AgentHealth, CaptureStatus, WindowSnapshot};
use sc_sync::{build_envelope, DeviceInfo};
use sc_telemetry::status::{StatusConfig, StatusShared};
use sc_telemetry::HealthRegistry;
use std::collections::HashMap;

const HOSTNAME: &str = "host-clase-c.local";
const MAC: &str = "02:1a:2b:3c:4d:5e";
const IP: &str = "192.0.2.10";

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

fn assert_sin_clase_c(superficie: &str, json: &str) {
    assert!(
        !contains_ipv4(json),
        "{superficie}: quedó una IPv4 en {json}"
    );
    assert!(!contains_mac(json), "{superficie}: quedó una MAC en {json}");
    assert!(
        !json.contains(HOSTNAME) && !json.contains(".local"),
        "{superficie}: quedó un nombre de host en {json}"
    );
}

fn arp_frame() -> DiscoveryFrame {
    let hex = include_str!("../../sc-discover/tests/fixtures/arp-reply.hex");
    let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes: Vec<u8> = (0..clean.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).expect("hex"))
        .collect();
    DiscoveryFrame {
        ts: 0,
        src_mac: [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e],
        ethertype: 0x0806,
        src_ip: None,
        ttl: None,
        tcp_window: None,
        udp_port: None,
        raw: bytes,
    }
}

#[test]
fn status_no_filtra_clase_c_de_descubrimiento() {
    assert!(contains_ipv4(IP));
    assert!(contains_mac(MAC));

    let status = StatusShared::new(
        HealthRegistry::new(),
        StatusConfig {
            agent_version: "0.1.19".to_string(),
            device_id: "dev_test".to_string(),
            mode: "service".to_string(),
            capture_enabled: true,
            collector_ports: Vec::new(),
            geo_loaded: false,
            geo_country_loaded: false,
            geo_asn_loaded: false,
            interface: None,
            ot_enabled: false,
            ot_configuration_error: None,
        },
    );
    status.set_discovery_mode(Some("passive"));
    status.set_discovery_listeners(vec![r"\Device\NPF_{GUID}".to_string()]);
    status.set_devices_seen(3);
    status.set_oui_loaded(true, Some("2027-01-02T00:00:00.000Z"));
    status.set_discovery_degraded(None);
    let json = serde_json::to_string(&status.report()).expect("/status serializa");
    assert_sin_clase_c("/status", &json);
    assert!(!json.contains("hostname"), "{json}");
    assert!(json.contains("\"devices_seen\":3"), "{json}");
    assert!(json.contains("\"oui_loaded\":true"), "{json}");
    assert!(json.contains("\"discovery_mode\":\"passive\""), "{json}");
}

#[test]
fn inventario_local_conserva_clase_c_y_se_sanea_por_campo() {
    let key = b"clave-discovery-clase-c";
    let mut cache = DeviceCache::new(8, 3600);
    let record =
        observe_frame(&mut cache, &arp_frame(), key, "dev_test", None, 100).expect("registro");
    assert_eq!(record.ip.as_deref(), Some(IP));
    assert_eq!(record.mac.as_deref(), Some(MAC));
    assert_eq!(
        record.device_key,
        device_key_from_mac(key, [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e])
    );

    // El registro local completo es clase C por diseño; no sale sin sanear.
    let crudo = serde_json::to_string(&record).expect("serializa");
    assert!(contains_ipv4(&crudo) && contains_mac(&crudo));

    let mut con_host = record.clone();
    con_host.hostname = Some(HOSTNAME.to_string());
    con_host.model = Some("Modelo X".to_string());
    let saneado = con_host.sanitized(true);
    let saneado_json = serde_json::to_string(&saneado).expect("serializa");
    assert_sin_clase_c("registro saneado", &saneado_json);
    assert!(saneado_json.contains("\"hostname\":null"), "{saneado_json}");
    assert!(saneado_json.contains("\"model\":null"), "{saneado_json}");
    let mut sin_modelo = saneado.clone();
    sin_modelo.hostname = None;
    let sin_modelo_json = serde_json::to_string(&sin_modelo).expect("serializa");
    assert!(!sin_modelo_json.contains("Modelo X"));
    assert_eq!(
        DeviceRecord::sanitized(&con_host, false),
        con_host.clone(),
        "sin anonymize_hosts el registro no se altera"
    );
}

fn empty_snapshot() -> WindowSnapshot {
    WindowSnapshot {
        top_hosts: Vec::new(),
        top_ports: Vec::new(),
        top_countries: Vec::new(),
        top_asns: Vec::new(),
        alerts: Vec::new(),
        health: AgentHealth {
            capture_status: CaptureStatus::Ok,
            packets_seen: 0,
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
            devices_seen: Some(1),
            discovery_mode: Some("passive".to_string()),
            discovery_capable: Some(true),
            inventory_schema_version: Some(1),
            last_error: None,
        },
        totals: None,
        ot: None,
        devices: None,
        anomaly_candidate: None,
    }
}

#[test]
fn bloque_devices_envelope_respeta_anonymize_y_contrato() {
    let mut record = DeviceRecord {
        device_key: "a".repeat(64),
        ip: Some(IP.to_string()),
        hostname: Some(HOSTNAME.to_string()),
        mac: Some(MAC.to_string()),
        manufacturer: Some("Example Networks".to_string()),
        model: Some("Modelo X".to_string()),
        device_type: "router".to_string(),
        os_family: Some("network".to_string()),
        confidence: "probable".to_string(),
        sources: vec!["arp".to_string()],
        first_seen: 1_800_000_000,
        last_seen: 1_800_000_030,
        seen_count: 1,
    };
    record.model = Some("Modelo X".to_string());
    let device = DeviceInfo {
        id: "dev_test".to_string(),
        agent_version: "0.2.0".to_string(),
        boot_id: "boot-1".to_string(),
    };

    // anonymize_hosts=true: el bloque no lleva IP, MAC, hostname ni modelo.
    let mut last = HashMap::new();
    let mut snapshot = empty_snapshot();
    snapshot.devices = build_device_block(&[record.clone()], &mut last, 2048, true);
    assert!(snapshot.devices.is_some());
    let envelope = build_envelope(&device, "win_dev_anon".to_string(), 1, 100, 130, &snapshot);
    let json = serde_json::to_string(&envelope).expect("serializa");
    assert_sin_clase_c("envelope devices anónimo", &json);
    assert!(json.contains("\"anonymized\""), "{json}");
    assert!(json.contains("Example Networks"), "{json}");

    // anonymize_hosts=false: MAC y modelo viajan según ADR-0043.
    let mut last = HashMap::new();
    let mut snapshot = empty_snapshot();
    snapshot.devices = build_device_block(&[record], &mut last, 2048, false);
    let envelope = build_envelope(&device, "win_dev_ok".to_string(), 2, 100, 130, &snapshot);
    let json = serde_json::to_string(&envelope).expect("serializa");
    assert!(json.contains(MAC), "la MAC debe viajar: {json}");
    assert!(json.contains("Modelo X"), "el modelo debe viajar: {json}");
    assert!(json.contains(IP), "la IP debe viajar: {json}");
}
