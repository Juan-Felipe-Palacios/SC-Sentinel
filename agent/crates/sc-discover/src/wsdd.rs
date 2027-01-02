//! Decoder WS-Discovery (SOAP 1.2) sobre payload UDP (puerto 3702), tarea 1.3.
//!
//! Reconoce mensajes `Hello` y `Announce` sin dependencias XML: búsqueda
//! acotada por texto con verificación del namespace de WS-Discovery. Malformado
//! → `Ok(None)`.

use crate::error::DecodeResult;

/// Techo del datagrama WS-Discovery.
const MAX_PACKET: usize = 8192;
/// Namespace obligatorio de WS-Discovery 1.1 (comprobación de ámbito).
const DISCOVERY_NS: &str = "schemas.xmlsoap.org/ws/2005/04/discovery";
/// Techos por campo.
const MAX_TYPES: usize = 8;
const MAX_FIELD_LEN: usize = 512;

/// Tipo de mensaje WS-Discovery reconocido.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WsddKind {
    /// `Hello`.
    Hello,
    /// `Announce`.
    Announce,
}

/// Observación WS-Discovery normalizada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WsddObservation {
    /// Clase de mensaje.
    pub kind: WsddKind,
    /// Valores de `Types`, separados en tokens (p. ej. `dn:NetworkVideoTransmitter`).
    pub types: Vec<String>,
    /// `Endpoint` (URN del dispositivo).
    pub endpoint: Option<String>,
    /// `Scopes` (texto tal cual, acotado).
    pub scopes: Option<String>,
}

/// Decodifica un datagrama WS-Discovery Hello/Announce.
pub fn decode(packet: &[u8]) -> DecodeResult<Option<WsddObservation>> {
    if packet.is_empty() || packet.len() > MAX_PACKET {
        return Ok(None);
    }
    let Ok(xml) = std::str::from_utf8(packet) else {
        return Ok(None);
    };
    if !xml.contains(DISCOVERY_NS) {
        return Ok(None);
    }

    let kind = if find_element(xml, "Hello").is_some() {
        WsddKind::Hello
    } else if find_element(xml, "Announce").is_some() {
        WsddKind::Announce
    } else {
        return Ok(None);
    };

    let mut types = Vec::new();
    if let Some(raw) = find_element(xml, "Types") {
        for token in raw.split_whitespace() {
            if types.len() >= MAX_TYPES {
                break;
            }
            let t = clean_field(token, 256);
            if !t.is_empty() && !types.iter().any(|existing| existing == &t) {
                types.push(t);
            }
        }
    }
    let endpoint = find_element(xml, "Endpoint").and_then(|v| clean_opt(v, MAX_FIELD_LEN));
    let scopes = find_element(xml, "Scopes").and_then(|v| clean_opt(v, MAX_FIELD_LEN));

    if types.is_empty() && endpoint.is_none() {
        Ok(None)
    } else {
        Ok(Some(WsddObservation {
            kind,
            types,
            endpoint,
            scopes,
        }))
    }
}

/// Busca el contenido de un elemento por nombre local (`Types`, `Hello`, …),
/// sin exigir prefijo concreto (`d:Types`, `wsd:Types` o `Types`).
fn find_element<'a>(xml: &'a str, local: &str) -> Option<&'a str> {
    let bytes = xml.as_bytes();
    let mut idx = 0usize;
    while let Some(rel) = xml[idx..].find('<') {
        let open = idx + rel;
        let name_start = open + 1;
        if bytes
            .get(name_start)
            .is_some_and(|b| *b == b'/' || *b == b'?' || *b == b'!')
        {
            idx = name_start;
            continue;
        }
        let name_end_rel =
            xml[name_start..].find(|c: char| c == '>' || c.is_whitespace() || c == '/')?;
        let name_end = name_start + name_end_rel;
        let tag = &xml[name_start..name_end];
        let local_matches = tag == local || tag.rsplit(':').next() == Some(local);
        let gt_rel = xml[name_end..].find('>')?;
        let gt = name_end + gt_rel;
        if !local_matches || bytes[gt - 1] == b'/' {
            idx = gt + 1;
            continue;
        }
        let inner_start = gt + 1;
        let rest = &xml[inner_start..];
        // Busca la etiqueta de cierre con el mismo nombre local.
        let mut cidx = 0usize;
        while let Some(crel) = rest[cidx..].find("</") {
            let close = cidx + crel + 2;
            let cend_rel = rest[close..].find('>')?;
            let cname = rest[close..close + cend_rel].trim();
            if cname == local || cname.rsplit(':').next() == Some(local) {
                return Some(&rest[..crel]);
            }
            cidx = close;
        }
        return None;
    }
    None
}

fn clean_field(text: &str, max: usize) -> String {
    let trimmed = text.trim();
    if trimmed.len() > max {
        return String::new();
    }
    if !trimmed
        .bytes()
        .all(|b| (0x20..=0x7E).contains(&b) || b == b'\t' || b == b'\n' || b == b'\r')
    {
        return String::new();
    }
    trimmed.to_string()
}

fn clean_opt(text: &str, max: usize) -> Option<String> {
    let cleaned = clean_field(text, max);
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{decode_hex, udp_payload};

    #[test]
    fn decodifica_fixture_hello_camara() {
        let frame = decode_hex(include_str!("../tests/fixtures/wsdd-hello-camera.hex"));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("WS-D válido");
        assert_eq!(obs.kind, WsddKind::Hello);
        assert_eq!(obs.types, vec!["dn:NetworkVideoTransmitter"]);
        assert_eq!(
            obs.endpoint.as_deref(),
            Some("urn:uuid:00000000-0000-0000-0000-000000000002")
        );
    }

    #[test]
    fn decodifica_fixture_announce() {
        let frame = decode_hex(include_str!("../tests/fixtures/wsdd-announce.hex"));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("WS-D válido");
        assert_eq!(obs.kind, WsddKind::Announce);
        assert_eq!(obs.types, vec!["dn:Computer"]);
        assert_eq!(obs.scopes.as_deref(), Some("ldap:///OU=Workstations"));
    }

    #[test]
    fn multiples_tipos_y_prefijo_distinto() {
        let xml = "<s:Envelope xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\"><d:Hello><d:Types>dn:Computer dn:Printer</d:Types><d:Endpoint>urn:uuid:x</d:Endpoint></d:Hello></s:Envelope>";
        let obs = decode(xml.as_bytes()).unwrap().expect("válido");
        assert_eq!(obs.types, vec!["dn:Computer", "dn:Printer"]);
        assert_eq!(obs.endpoint.as_deref(), Some("urn:uuid:x"));
    }

    #[test]
    fn rechaza_sin_namespace_o_sin_mensaje() {
        let sin_ns = b"<d:Hello><d:Types>dn:Computer</d:Types></d:Hello>";
        assert_eq!(decode(sin_ns).unwrap(), None);
        let probe = b"<d:Probe xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\"><d:Types>dn:Computer</d:Types></d:Probe>";
        assert_eq!(decode(probe).unwrap(), None);
        assert_eq!(decode(b"").unwrap(), None);
        assert_eq!(decode(&[0xff, 0xfe]).unwrap(), None);
        assert_eq!(decode(&vec![b' '; 8193]).unwrap(), None);
    }

    #[test]
    fn elemento_sin_cierre_no_cicla() {
        let xml = "<d:Hello xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\"><d:Types>dn:Computer";
        assert_eq!(decode(xml.as_bytes()).unwrap(), None);
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            proptest::prop_assert!(decode(&data).is_ok());
        }
    }
}
