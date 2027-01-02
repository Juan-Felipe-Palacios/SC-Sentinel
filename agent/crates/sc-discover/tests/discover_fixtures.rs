//! Corpus sintético de la Fase 0 contra los cinco decoders y el clasificador
//! (tarea 1.5).
//!
//! Cada caso de `tests/cases.json` se pasa por su decoder y por
//! `classify_frame`, y se comparan los valores esperados. No hay capturas
//! reales: las tramas son `.hex` escritas a mano con IPs TEST-NET.

use std::fs;
use std::path::PathBuf;

use sc_discover::arp::{self, ArpObservation};
use sc_discover::fingerprint::{self, OsFamily};
use sc_discover::mdns::{self, MdnsObservation};
use sc_discover::netbios::{self, NetbiosObservation};
use sc_discover::ssdp::{self, SsdpObservation};
use sc_discover::wsdd::{self, WsddObservation};
use sc_discover::{classify_frame, classify_signals, Confidence, DeviceType, Signals, Source};

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests")
}

/// Extrae un campo string de una línea de `cases.json` (objetos de una línea).
fn field(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":");
    let start = line.find(&needle)? + needle.len();
    let rest = line[start..].trim_start();
    if let Some(inner) = rest.strip_prefix('"') {
        let end = inner.find('"')?;
        return Some(inner[..end].to_string());
    }
    if rest.starts_with("null") {
        return None;
    }
    let end = rest.find([',', '}']).unwrap_or(rest.len());
    Some(rest[..end].trim().to_string())
}

fn hex_decode(s: &str) -> Vec<u8> {
    let clean: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    assert!(clean.len() % 2 == 0, "hex impar");
    (0..clean.len() / 2)
        .map(|i| u8::from_str_radix(&clean[2 * i..2 * i + 2], 16).expect("hex válido"))
        .collect()
}

/// Payload UDP de una trama Ethernet + IPv4 + UDP.
fn udp_payload(frame: &[u8]) -> Option<&[u8]> {
    if frame.len() < 14 || u16::from_be_bytes([frame[12], frame[13]]) != 0x0800 {
        return None;
    }
    let ip = &frame[14..];
    if ip.len() < 20 || ip[0] >> 4 != 4 || ip[9] != 17 {
        return None;
    }
    let ihl = (ip[0] & 0x0F) as usize * 4;
    if ihl < 20 || ip.len() < ihl + 8 {
        return None;
    }
    let udp = &ip[ihl..];
    let len = u16::from_be_bytes([udp[4], udp[5]]) as usize;
    if len < 8 || len > udp.len() {
        return None;
    }
    Some(&udp[8..len])
}

/// IP origen de una trama Ethernet + IPv4.
fn ipv4_source(frame: &[u8]) -> Option<[u8; 4]> {
    if frame.len() < 34 || u16::from_be_bytes([frame[12], frame[13]]) != 0x0800 {
        return None;
    }
    let mut ip = [0u8; 4];
    ip.copy_from_slice(&frame[26..30]);
    Some(ip)
}

fn ip_to_string(ip: [u8; 4]) -> String {
    format!("{}.{}.{}.{}", ip[0], ip[1], ip[2], ip[3])
}

fn mac_to_string(mac: [u8; 6]) -> String {
    mac.iter()
        .map(|b| format!("{b:02x}"))
        .collect::<Vec<_>>()
        .join(":")
}

fn type_from_str(name: &str) -> Option<DeviceType> {
    let types = [
        DeviceType::Unknown,
        DeviceType::Laptop,
        DeviceType::Desktop,
        DeviceType::Printer,
        DeviceType::Router,
        DeviceType::Tv,
        DeviceType::Camera,
        DeviceType::Phone,
        DeviceType::Tablet,
        DeviceType::Server,
        DeviceType::Iot,
    ];
    types.into_iter().find(|t| t.as_str() == name)
}

/// Resultado del decoder elegido para un caso.
struct Decoded {
    ip: Option<String>,
    mac: Option<String>,
    hostname: Option<String>,
    model: Option<String>,
    signals: Signals,
}

fn run_decoder(decoder: &str, frame: &[u8]) -> Decoded {
    let mut signals = Signals::default();
    if decoder != "arp" && frame.len() > 14 {
        signals.fingerprint = fingerprint::from_ipv4_header(&frame[14..]);
    }
    let mut out = Decoded {
        ip: ipv4_source(frame).map(ip_to_string),
        mac: None,
        hostname: None,
        model: None,
        signals: Signals::default(),
    };
    match decoder {
        "arp" => {
            let obs: ArpObservation = arp::decode(frame)
                .expect("ARP no debe fallar")
                .expect("fixture ARP válido");
            out.ip = Some(ip_to_string(obs.sender_ip));
            out.mac = Some(mac_to_string(obs.sender_mac));
            signals.arp = Some(obs);
        }
        "mdns" => {
            let payload = udp_payload(frame).expect("UDP en fixture mDNS");
            let obs: MdnsObservation = mdns::decode(payload)
                .expect("mDNS no debe fallar")
                .expect("fixture mDNS válido");
            if let Some(ip) = obs.addresses.first() {
                out.ip = Some(ip_to_string(*ip));
            }
            out.hostname = obs.hostname.clone();
            out.model = obs.model.clone();
            signals.mdns = Some(obs);
        }
        "ssdp" => {
            let payload = udp_payload(frame).expect("UDP en fixture SSDP");
            let obs: SsdpObservation = ssdp::decode(payload)
                .expect("SSDP no debe fallar")
                .expect("fixture SSDP válido");
            assert!(!obs.device_types.is_empty() || obs.server.is_some());
            signals.ssdp = Some(obs);
        }
        "wsdd" => {
            let payload = udp_payload(frame).expect("UDP en fixture WS-D");
            let obs: WsddObservation = wsdd::decode(payload)
                .expect("WS-D no debe fallar")
                .expect("fixture WS-D válido");
            signals.wsdd = Some(obs);
        }
        "netbios" => {
            let payload = udp_payload(frame).expect("UDP en fixture NetBIOS");
            let obs: NetbiosObservation = netbios::decode(payload)
                .expect("NetBIOS no debe fallar")
                .expect("fixture NetBIOS válido");
            out.mac = obs.mac.map(mac_to_string);
            out.hostname = obs
                .names
                .iter()
                .find(|n| matches!(n.suffix, 0x00 | 0x20) && !n.group)
                .map(|n| n.name.clone());
            signals.netbios = Some(obs);
        }
        "ipv4" => {
            let ip = &frame[14..];
            let fp = fingerprint::from_ipv4_header(ip);
            assert!(fp.is_some(), "fixture IPv4 con huella TTL");
            signals.fingerprint = fp;
        }
        other => panic!("decoder desconocido en cases.json: {other}"),
    }
    out.signals = signals;
    out
}

fn cases() -> Vec<String> {
    let raw = fs::read_to_string(dir().join("cases.json")).expect("leer tests/cases.json");
    raw.lines()
        .filter(|l| l.trim_start().starts_with('{'))
        .map(|l| l.to_string())
        .collect()
}

#[test]
fn corpus_completo_contra_decoders_y_clasificador() {
    let lines = cases();
    assert_eq!(lines.len(), 11, "el corpus de 0.1 tiene 11 casos");

    for line in &lines {
        let file = field(line, "file").expect("file en cases.json");
        let decoder = field(line, "decoder").expect("decoder en cases.json");
        let hex = fs::read_to_string(dir().join("fixtures").join(&file))
            .unwrap_or_else(|e| panic!("leer {file}: {e}"));
        let frame = hex_decode(hex.trim());

        let dec = run_decoder(&decoder, &frame);

        // Campos del decoder frente a los esperados.
        let expected_ip = field(line, "expected_ip");
        assert_eq!(dec.ip, expected_ip, "{file}: IP");
        assert_eq!(dec.mac, field(line, "expected_mac"), "{file}: MAC");
        assert_eq!(
            dec.hostname,
            field(line, "expected_hostname"),
            "{file}: hostname"
        );
        assert_eq!(dec.model, field(line, "expected_model"), "{file}: model");

        // Clasificador: tipo, SO, confianza, fuentes y campos derivados.
        let expected_type = field(line, "expected_device_type").unwrap_or_else(|| "unknown".into());
        let expected_os = field(line, "expected_os_family");
        let expected_source = field(line, "sources").expect("sources en cases.json");

        let c = classify_frame(&frame);
        assert_eq!(
            type_from_str(&expected_type),
            Some(c.device_type),
            "{file}: device_type dio {}",
            c.device_type.as_str()
        );
        assert_eq!(
            expected_os.as_deref(),
            c.os_family.map(OsFamily::as_str),
            "{file}: os_family"
        );
        assert!(
            c.sources.iter().any(|s| s.as_str() == expected_source),
            "{file}: sources"
        );
        assert_eq!(c.hostname, dec.hostname, "{file}: hostname clasificado");
        assert_eq!(c.model, dec.model, "{file}: model clasificado");
        // La MAC esperada (si existe) coincide con la del clasificador.
        if let Some(expected_mac) = field(line, "expected_mac") {
            assert_eq!(
                c.mac.map(mac_to_string).as_deref(),
                Some(expected_mac.as_str()),
                "{file}: MAC clasificada"
            );
        } else {
            assert_eq!(c.mac, None, "{file}: MAC inesperada");
        }

        // Consistencia del idioma de confianza.
        if c.device_type == DeviceType::Unknown {
            assert_eq!(
                c.confidence,
                Confidence::Reject,
                "{file}: confianza de Unknown"
            );
        } else {
            assert!(
                matches!(c.confidence, Confidence::Confirmed | Confidence::Probable),
                "{file}: confianza de tipo conocido"
            );
        }
        assert_eq!(
            c.os_confidence.is_some(),
            c.os_family.is_some(),
            "{file}: os_confidence coherente"
        );

        // El clasificador y el decoder coinciden sobre la misma observación.
        let from_signals = classify_signals(&dec.signals);
        assert_eq!(
            from_signals, c,
            "{file}: classify_signals debe reproducir classify_frame"
        );
    }
}

#[test]
fn fixture_arp_reply_expone_ip_y_mac() {
    let frame = hex_decode(
        &fs::read_to_string(dir().join("fixtures").join("arp-reply.hex")).expect("leer fixture"),
    );
    let obs = arp::decode(&frame).unwrap().expect("ARP válido");
    assert_eq!(ip_to_string(obs.sender_ip), "192.0.2.10");
    assert_eq!(mac_to_string(obs.sender_mac), "02:1a:2b:3c:4d:5e");
    let c = classify_frame(&frame);
    assert_eq!(c.sources, vec![Source::Arp]);
    assert_eq!(c.device_type, DeviceType::Unknown);
}
