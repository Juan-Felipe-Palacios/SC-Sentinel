// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
//! Saneamiento de clase C en el límite del nodo (AGENTS.md §8).
//!
//! Espejo de `sanitizeClassCValue`/`containsClassC` del web
//! (`web/lib/schemas/ingest.ts`). El agente sanea el snapshot antes de
//! serializar y de nuevo en cada envío, así la clase C (IP real, nombres de
//! host, MAC, valores y direcciones de registros, payload) no sale del nodo. El
//! saneamiento del endpoint de ingest queda como defensa adicional.

use regex::Regex;
use sc_core::{IngestEnvelope, WindowSnapshot};
use std::collections::BTreeMap;
use std::sync::OnceLock;

const CLASS_C_REDACTED: &str = "[dato omitido]";

fn ipv4_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        // Sin `\b`: una IP pegada a texto (`host203.0.113.7`) también es clase C.
        Regex::new(
            r"(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)){3}",
        )
        .expect("regex IPv4 válida")
    })
}

fn ipv6_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{0,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:[0-9a-fA-F]{0,4}|::[0-9a-fA-F:]+",
        )
        .expect("regex IPv6 válida")
    })
}

fn hostname_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:[A-Za-z0-9_-]+\.)+[A-Za-z]{2,}").expect("regex de hostname válida")
    })
}

/// MAC de seis pares hex separados por `:` o `-`, o formato Cisco con puntos
/// (`0011.2233.4455`).
///
/// Necesita patrón propio: [`should_redact_ipv6`] exige letras hex para no
/// confundir una hora (`10:30:00`), así que una MAC compuesta solo por dígitos
/// (`00:11:22:33:44:55`) se le escapaba. Seis pares no son una marca de tiempo.
fn mac_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}|(?:[0-9A-Fa-f]{2}-){5}[0-9A-Fa-f]{2}|[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}",
        )
        .expect("regex de MAC válida")
    })
}

/// Identificador de una sola etiqueta (p. ej. `PLC01`) que mezcla mayúsculas y
/// dígitos. El filtro de mayúscula evita confundir protocolos en minúsculas
/// (`s7comm`, `iec104`) ni hashes hex. Rust no soporta lookahead, así que el
/// filtrado se hace en el closure de reemplazo.
fn single_label_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b[A-Z]{2,}[0-9]+\b").expect("regex de etiqueta válida"))
}

/// IPv6 y MAC comparten forma. Solo se redactan si el match tiene letras
/// hexadecimales o `::`, para no confundir marcas de tiempo (`10:30:00`) con
/// direcciones — el mismo filtro que el saneador del web.
fn should_redact_ipv6(candidate: &str) -> bool {
    candidate
        .bytes()
        .any(|b| matches!(b, b'a'..=b'f' | b'A'..=b'F'))
        || candidate.contains("::")
}

/// Redacta IPv4, IPv6/MAC y nombres de host embebidos en texto libre.
fn sanitize_class_c_value(value: &str) -> String {
    let mac_clean = mac_re().replace_all(value, CLASS_C_REDACTED);
    let ipv4_clean = ipv4_re().replace_all(&mac_clean, CLASS_C_REDACTED);
    let ipv6_clean = ipv6_re().replace_all(&ipv4_clean, |caps: &regex::Captures<'_>| {
        let candidate = &caps[0];
        if should_redact_ipv6(candidate) {
            CLASS_C_REDACTED.to_string()
        } else {
            candidate.to_string()
        }
    });
    let hostname_clean = hostname_re().replace_all(&ipv6_clean, CLASS_C_REDACTED);
    single_label_re()
        .replace_all(&hostname_clean, CLASS_C_REDACTED)
        .into_owned()
}

/// `true` si el texto contiene una IP, una MAC o un nombre de host.
fn contains_class_c(value: &str) -> bool {
    if ipv4_re().is_match(value)
        || mac_re().is_match(value)
        || hostname_re().is_match(value)
        || single_label_re().is_match(value)
    {
        return true;
    }
    ipv6_re()
        .find_iter(value)
        .any(|m| should_redact_ipv6(m.as_str()))
}

fn sanitize_evidence(evidence: &BTreeMap<String, String>) -> BTreeMap<String, String> {
    evidence
        .iter()
        .map(|(key, value)| (sanitize_class_c_value(key), sanitize_class_c_value(value)))
        .collect()
}

/// Copia del envelope lista para el wire: sin `device.hostname` y con el
/// snapshot saneado.
///
/// Se aplica en cada envío (no solo al construir el envelope) para que los
/// batches que ya estaban en el spool antes del cambio tampoco transmitan
/// clase C al drenarse.
pub(crate) fn sanitize_envelope_for_send(envelope: &IngestEnvelope) -> IngestEnvelope {
    let mut outgoing = envelope.clone();
    outgoing.device.hostname = None;
    outgoing.snapshot = sanitize_snapshot_class_c(&outgoing.snapshot);
    outgoing
}

/// Copia saneada del snapshot para el envelope de sync.
///
/// El agente puede incluir clase C en `alerts`, `health.last_error`, `ip_display`
/// y la evidencia del bloque `ot`; el resto son agregados o hashes HMAC
/// (clase B). El snapshot original no se modifica.
pub(crate) fn sanitize_snapshot_class_c(snapshot: &WindowSnapshot) -> WindowSnapshot {
    let mut clean = snapshot.clone();

    for host in &mut clean.top_hosts {
        if host.ip_display.as_deref().is_some_and(contains_class_c) {
            host.ip_display = None;
        }
    }

    for alert in &mut clean.alerts {
        alert.title = sanitize_class_c_value(&alert.title);
        if let Some(description) = &alert.description {
            alert.description = Some(sanitize_class_c_value(description));
        }
        if let Some(evidence) = &alert.evidence {
            alert.evidence = Some(sanitize_evidence(evidence));
        }
    }

    if let Some(error) = &clean.health.last_error {
        clean.health.last_error = Some(sanitize_class_c_value(error));
    }

    if let Some(ot) = &mut clean.ot {
        for event in &mut ot.events {
            event.evidence = sanitize_evidence(&event.evidence);
        }
    }

    // Bloque `devices` (ADR-0043, tarea 2.6): IP, hostname, MAC y modelo son
    // inventario permitido y viajan según la política del contrato; el agente
    // los anula antes con causa `anonymized` cuando `anonymize_hosts=true`.
    // Acá se respeta la causa: si un campo trae causa de redacción, se fuerza
    // a null (defensa en profundidad), pero no se redacta MAC/modelo válidos.
    if let Some(devices) = &mut clean.devices {
        for entry in &mut devices.devices {
            if let Some(redaction) = &entry.redaction {
                if redaction.ip_display.is_some() {
                    entry.ip_display = None;
                }
                if redaction.hostname.is_some() {
                    entry.hostname = None;
                }
                if redaction.mac.is_some() {
                    entry.mac = None;
                }
                if redaction.model.is_some() {
                    entry.model = None;
                }
            }
        }
    }

    // El candidato de anomalía solo lleva agregados y su device_id interno;
    // no contiene clase C, pero se sanea por defensa en profundidad.
    if let Some(candidate) = &mut clean.anomaly_candidate {
        candidate.device_id = sanitize_class_c_value(&candidate.device_id);
    }

    clean
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacta_ipv4_ipv6_hostname_y_mac() {
        for value in [
            "203.0.113.7",
            "host203.0.113.7",
            "2001:db8::1",
            "fe80::",
            "plc01.planta.local",
            "AA:BB:CC:DD:EE:FF",
        ] {
            let clean = sanitize_class_c_value(value);
            for leaked in ["203.0.113", "2001:db8", "fe80", "planta.local", "AA:BB"] {
                assert!(
                    !clean.contains(leaked),
                    "quedó clase C en {value:?}: {clean:?}"
                );
            }
        }
    }

    #[test]
    fn redacta_mac_sin_letras_hex() {
        assert!(!sanitize_class_c_value("mac 00:11:22:33:44:55").contains("11:22:33"));
        assert!(!sanitize_class_c_value("mac 00-11-22-33-44-55").contains("11-22-33"));
    }

    #[test]
    fn redacta_mac_cisco_y_etiqueta_mayuscula() {
        assert!(!sanitize_class_c_value("cisco 0011.2233.4455").contains("2233.4455"));
        assert!(!sanitize_class_c_value("equipo PLC01 en red").contains("PLC01"));
        assert!(contains_class_c("0011.2233.4455"));
        assert!(contains_class_c("PLC01"));
    }

    #[test]
    fn no_redacta_protocolos_ni_hashes_por_etiqueta() {
        // Protocolos en minúsculas con dígitos no se confunden con equipos.
        assert_eq!(sanitize_class_c_value("s7comm iec104"), "s7comm iec104");
        // Hashes hex en minúsculas no se redactan.
        assert_eq!(
            sanitize_class_c_value("hmac-9f86d081884c7d65"),
            "hmac-9f86d081884c7d65"
        );
    }

    #[test]
    fn no_redacta_marcas_de_tiempo_ni_versiones() {
        assert_eq!(
            sanitize_class_c_value("ventana 10:30:00"),
            "ventana 10:30:00"
        );
        assert_eq!(sanitize_class_c_value("v0.1.12"), "v0.1.12");
    }

    #[test]
    fn contains_detecta_clase_c() {
        assert!(contains_class_c("203.0.113.7"));
        assert!(contains_class_c("plc01.planta.local"));
        assert!(contains_class_c("fe80::1"));
        assert!(!contains_class_c("ventana 10:30:00"));
        assert!(!contains_class_c("hmac-9f86d081884c7d65"));
    }
}
