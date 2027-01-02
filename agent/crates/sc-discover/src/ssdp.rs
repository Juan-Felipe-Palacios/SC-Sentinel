//! Decoder SSDP/UPnP sobre payload UDP (puerto 1900), solo cabeceras
//! (tarea 1.3). Acepta `NOTIFY * HTTP/1.1` y respuestas `HTTP/1.1 200`.
//! No interpreta cuerpo ni hace peticiones HTTP. Malformado → `Ok(None)`.

use crate::error::DecodeResult;

/// Techo de tamaño del datagrama SSDP.
const MAX_PACKET: usize = 8192;
/// Techos de cabeceras.
const MAX_HEADERS: usize = 64;
const MAX_NAME_LEN: usize = 64;
const MAX_VALUE_LEN: usize = 512;
const MAX_TYPES: usize = 8;

/// Tipo de mensaje SSDP.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SsdpKind {
    /// `NOTIFY * HTTP/1.1`.
    Notify,
    /// Respuesta a M-SEARCH (`HTTP/1.1 200 ...`).
    Response,
}

/// Observación SSDP normalizada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SsdpObservation {
    /// Clase de mensaje.
    pub kind: SsdpKind,
    /// Tipos de dispositivo (`NT` en NOTIFY, `ST` en respuesta).
    pub device_types: Vec<String>,
    /// Cabecera `NTS` (p. ej. `ssdp:alive`).
    pub nts: Option<String>,
    /// Cabecera `USN`.
    pub usn: Option<String>,
    /// Cabecera `SERVER` (cadena de versión del dispositivo).
    pub server: Option<String>,
}

/// Decodifica un datagrama SSDP.
pub fn decode(packet: &[u8]) -> DecodeResult<Option<SsdpObservation>> {
    if packet.is_empty() || packet.len() > MAX_PACKET {
        return Ok(None);
    }
    if !packet
        .iter()
        .all(|b| (0x20..=0x7E).contains(b) || matches!(b, b'\r' | b'\n' | b'\t'))
    {
        return Ok(None);
    }
    let Ok(text) = std::str::from_utf8(packet) else {
        return Ok(None);
    };
    let mut lines = text.split('\n').map(|l| l.trim_end_matches('\r'));
    let Some(first) = lines.next() else {
        return Ok(None);
    };
    let kind = if first == "NOTIFY * HTTP/1.1" {
        SsdpKind::Notify
    } else if first.starts_with("HTTP/1.1 200") {
        SsdpKind::Response
    } else {
        return Ok(None);
    };

    let mut obs = SsdpObservation {
        kind,
        device_types: Vec::new(),
        nts: None,
        usn: None,
        server: None,
    };
    let mut header_count = 0usize;
    for line in lines {
        if line.is_empty() {
            break;
        }
        header_count += 1;
        if header_count > MAX_HEADERS {
            return Ok(None);
        }
        let Some((name, value)) = line.split_once(':') else {
            return Ok(None);
        };
        let name = name.trim();
        let value = value.trim();
        if name.is_empty() || name.len() > MAX_NAME_LEN || value.len() > MAX_VALUE_LEN {
            return Ok(None);
        }
        if !value.bytes().all(|b| (0x20..=0x7E).contains(&b)) {
            return Ok(None);
        }
        match name.to_ascii_uppercase().as_str() {
            "NT" | "ST" => push_type(&mut obs.device_types, value),
            "NTS" => {
                if obs.nts.is_none() {
                    obs.nts = Some(value.to_string());
                }
            }
            "USN" => {
                if obs.usn.is_none() {
                    obs.usn = Some(value.to_string());
                }
            }
            "SERVER" if obs.server.is_none() => {
                obs.server = Some(value.to_string());
            }
            _ => {}
        }
    }

    if obs.device_types.is_empty() && obs.server.is_none() {
        Ok(None)
    } else {
        Ok(Some(obs))
    }
}

fn push_type(types: &mut Vec<String>, value: &str) {
    if value.is_empty() || types.len() >= MAX_TYPES || types.iter().any(|t| t == value) {
        return;
    }
    types.push(value.to_string());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{decode_hex, udp_payload};

    #[test]
    fn decodifica_fixture_notify_igd() {
        let frame = decode_hex(include_str!("../tests/fixtures/ssdp-notify-igd.hex"));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("SSDP válido");
        assert_eq!(obs.kind, SsdpKind::Notify);
        assert_eq!(
            obs.device_types,
            vec!["urn:schemas-upnp-org:device:InternetGatewayDevice:1"]
        );
        assert_eq!(obs.nts.as_deref(), Some("ssdp:alive"));
        assert!(obs.usn.is_some());
        assert_eq!(obs.server, None);
    }

    #[test]
    fn decodifica_fixture_respuesta_mediarenderer() {
        let frame = decode_hex(include_str!(
            "../tests/fixtures/ssdp-response-mediarenderer.hex"
        ));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("SSDP válido");
        assert_eq!(obs.kind, SsdpKind::Response);
        assert!(obs
            .device_types
            .iter()
            .any(|t| t == "urn:schemas-upnp-org:device:MediaRenderer:1"));
        assert!(obs
            .server
            .as_deref()
            .is_some_and(|s| s.starts_with("Linux/5.4")));
    }

    #[test]
    fn rechaza_lineas_y_tamanos_invalidos() {
        assert_eq!(decode(b"").unwrap(), None);
        assert_eq!(decode(b"M-SEARCH * HTTP/1.1\r\n\r\n").unwrap(), None);
        assert_eq!(decode(&vec![b'A'; 8193]).unwrap(), None);
        assert_eq!(
            decode(b"NOTIFY * HTTP/1.1\r\nsin-dos-puntos\r\n\r\n").unwrap(),
            None
        );
        assert_eq!(
            decode(b"NOTIFY * HTTP/1.1\r\nX: \x01\r\n\r\n").unwrap(),
            None
        );
    }

    #[test]
    fn cabecera_larga_fuera_de_techo() {
        let mut pkt = b"NOTIFY * HTTP/1.1\r\nST: ".to_vec();
        pkt.extend(std::iter::repeat(b'A').take(600));
        pkt.extend_from_slice(b"\r\n\r\n");
        assert_eq!(decode(&pkt).unwrap(), None);
    }

    #[test]
    fn sin_tipo_ni_server_devuelve_none() {
        let pkt = b"NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\n\r\n";
        assert_eq!(decode(pkt).unwrap(), None);
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            proptest::prop_assert!(decode(&data).is_ok());
        }
    }
}
