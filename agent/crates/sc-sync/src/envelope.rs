// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

use crate::sanitize::sanitize_snapshot_class_c;
use chrono::Utc;
use sc_core::{DeviceIdentity, IngestEnvelope, Window, WindowSnapshot};
use sha2::{Digest, Sha256};

/// Identidad del agente para el envelope de sync.
///
/// No incluye `hostname`: es clase C (AGENTS.md §8) y nunca sale del nodo.
#[derive(Clone, Debug)]
pub struct DeviceInfo {
    pub id: String,
    pub agent_version: String,
    pub boot_id: String,
}

pub fn window_id_for(boot_id: &str, window_start_s: i64) -> String {
    let mut hasher = Sha256::new();
    hasher.update(boot_id.as_bytes());
    hasher.update(window_start_s.to_be_bytes());
    let result = hasher.finalize();
    // Create deterministic ULID-like id
    format!(
        "win_{:x}",
        &result[0..16]
            .iter()
            .fold(0u64, |acc, &b| (acc << 8) | b as u64)
    )
}

/// Reasigna el `device.id` de un envelope ya persistido en el spool.
///
/// El envelope se construye al agregar la ventana, con el device id de ese
/// momento. Tras un re-enrolamiento el token pertenece a otro device y el
/// backend responde 403 cuando `device.id` no es el dueño del token; como la
/// cola es FIFO, ese batch retenido bloquearía el drenaje para siempre.
/// Devuelve `true` si cambió algo.
pub fn rebase_device_id(envelope: &mut IngestEnvelope, device_id: &str) -> bool {
    if envelope.device.id == device_id {
        return false;
    }
    envelope.device.id = device_id.to_string();
    true
}

pub struct IngestWindow {
    pub id: String,
    pub start: String,
    pub end: String,
    pub duration_ms: u64,
    pub sequence: u64,
}

pub fn build_envelope(
    device: &DeviceInfo,
    window_id: String,
    sequence: u64,
    start_s: i64,
    end_s: i64,
    snap: &WindowSnapshot,
) -> IngestEnvelope {
    use chrono::{Duration, TimeZone};
    let epoch = Utc.with_ymd_and_hms(1970, 1, 1, 0, 0, 0).unwrap();
    let start = epoch + Duration::seconds(start_s);
    let end = epoch + Duration::seconds(end_s);
    IngestEnvelope {
        v: 1,
        device: DeviceIdentity {
            id: device.id.clone(),
            agent_version: device.agent_version.clone(),
            // Clase C (AGENTS.md §8): el hostname no sale del nodo.
            hostname: None,
            boot_id: device.boot_id.clone(),
        },
        window: Window {
            id: window_id,
            start,
            end,
            duration_ms: ((end_s - start_s) as u64) * 1000,
            sequence,
        },
        // Clase C saneada en el límite del nodo antes de serializar y spoolar.
        snapshot: sanitize_snapshot_class_c(snap),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sc_core::{
        AgentHealth, Alert, AlertSeverity, CaptureStatus, HostStats, OtBlock, OtEvent,
        WindowSnapshot,
    };
    use std::collections::BTreeMap;

    fn bare_health() -> AgentHealth {
        AgentHealth {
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
        }
    }

    fn bare_snapshot() -> WindowSnapshot {
        WindowSnapshot {
            top_hosts: vec![],
            top_ports: vec![],
            top_countries: vec![],
            top_asns: vec![],
            alerts: vec![],
            health: bare_health(),
            totals: None,
            ot: None,
            devices: None,
            anomaly_candidate: None,
        }
    }

    fn host(ip_display: Option<&str>) -> HostStats {
        HostStats {
            host_key: "hmac-9f86d081884c7d65".to_string(),
            ip_display: ip_display.map(str::to_string),
            country: Some("AR".to_string()),
            bytes_in: 1,
            bytes_out: 1,
            packets: 1,
            risk_score: None,
        }
    }

    fn device(id: &str) -> DeviceInfo {
        DeviceInfo {
            id: id.to_string(),
            agent_version: "0.1.4".to_string(),
            boot_id: "boot".to_string(),
        }
    }

    fn build(snap: &WindowSnapshot) -> IngestEnvelope {
        build_envelope(
            &device("dev_m5svc"),
            "win_000000006af60b8b".to_string(),
            1,
            1_700_000_000,
            1_700_000_030,
            snap,
        )
    }

    #[test]
    fn rebase_rewrites_owner_and_keeps_window() {
        let mut envelope = build(&bare_snapshot());
        assert!(rebase_device_id(&mut envelope, "dev_fe4b1eb6"));
        assert_eq!(envelope.device.id, "dev_fe4b1eb6");
        // El resto del envelope no se toca: la ventana sigue siendo la medida.
        assert_eq!(envelope.window.id, "win_000000006af60b8b");
        assert_eq!(envelope.window.sequence, 1);
        assert!(envelope.device.hostname.is_none());
    }

    #[test]
    fn rebase_is_a_noop_for_the_same_device() {
        let mut envelope = build(&bare_snapshot());
        assert!(!rebase_device_id(&mut envelope, "dev_m5svc"));
        assert_eq!(envelope.device.id, "dev_m5svc");
    }

    #[test]
    fn rebase_handles_empty_existing_id() {
        let mut envelope = build(&bare_snapshot());
        envelope.device.id = String::new();
        assert!(rebase_device_id(&mut envelope, "dev_fe4b1eb6"));
        assert_eq!(envelope.device.id, "dev_fe4b1eb6");
    }

    #[test]
    fn envelope_omite_hostname_del_device() {
        let json = serde_json::to_value(build(&bare_snapshot())).expect("el envelope serializa");
        let device = json["device"].as_object().expect("device es objeto");
        assert!(
            !device.contains_key("hostname"),
            "el envelope no debe llevar device.hostname (clase C)"
        );
        assert!(device.contains_key("boot_id"));
    }

    #[test]
    fn envelope_sanea_clase_c_antes_de_serializar() {
        let mut snap = bare_snapshot();
        snap.top_hosts.push(host(Some("10.0.0.5")));
        let mut evidence = BTreeMap::new();
        evidence.insert("peer".to_string(), "203.0.113.9".to_string());
        snap.alerts.push(Alert {
            rule_id: "ip_enrichment".to_string(),
            severity: AlertSeverity::Medium,
            title: "Conexión desde 203.0.113.7".to_string(),
            description: Some("host plc01.planta.local".to_string()),
            evidence: Some(evidence),
        });
        snap.health.last_error = Some("fallo al abrir 192.168.1.20".to_string());
        let mut ot_evidence = BTreeMap::new();
        ot_evidence.insert("client".to_string(), "fe80::1".to_string());
        snap.ot = Some(OtBlock {
            engine: "sc-ot".to_string(),
            capture_mode: "live".to_string(),
            truncated: false,
            events: vec![OtEvent {
                rule: "ot_new_master".to_string(),
                host_key: "hmac-client".to_string(),
                protocol: "modbus".to_string(),
                confidence: 0.9,
                evidence: ot_evidence,
                client: "hmac-client".to_string(),
                server: "hmac-server".to_string(),
            }],
            protocols: vec![],
            endpoints: vec![],
        });

        let json = serde_json::to_string(&build(&snap)).expect("el envelope serializa");
        for leaked in [
            "203.0.113",
            "plc01.planta.local",
            "10.0.0.5",
            "192.168.1.20",
            "fe80::1",
        ] {
            assert!(
                !json.contains(leaked),
                "clase C en el envelope serializado: {leaked}"
            );
        }

        // El snapshot original no se muta: el saneamiento es sobre una copia.
        assert_eq!(snap.alerts[0].title, "Conexión desde 203.0.113.7");
        assert_eq!(snap.top_hosts[0].ip_display.as_deref(), Some("10.0.0.5"));
    }

    #[test]
    fn envelope_conserva_senales_clase_b() {
        let mut snap = bare_snapshot();
        snap.top_hosts.push(host(None));
        snap.alerts.push(Alert {
            rule_id: "volume_anomaly".to_string(),
            severity: AlertSeverity::Low,
            title: "Volumen anómalo".to_string(),
            description: None,
            evidence: None,
        });

        let json = serde_json::to_string(&build(&snap)).expect("el envelope serializa");
        assert!(json.contains("hmac-9f86d081884c7d65"));
        assert!(json.contains("Volumen anómalo"));
    }
}
