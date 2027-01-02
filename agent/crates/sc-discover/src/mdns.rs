//! Decoder mDNS / DNS-SD sobre payload UDP ya recibido (tarea 1.3).
//!
//! Extrae tipos de servicio (PTR), instancia, host (SRV), modelo (`model=` o
//! `mdl=` en TXT) y direcciones A. Usa descompresión de punteros con guarda de
//! bucles en [`crate::dns`]. Paquete malformado → `Ok(None)`.

use crate::dns::read_name;
use crate::error::DecodeResult;

/// Techo de tamaño de un paquete mDNS aceptado.
const MAX_PACKET: usize = 9000;
/// Techo de registros totales por paquete.
const MAX_RECORDS: usize = 128;
/// Techos por campo.
const MAX_SERVICES: usize = 8;
const MAX_ADDRESSES: usize = 8;
const MAX_MODEL_LEN: usize = 128;

/// Observación mDNS normalizada.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MdnsObservation {
    /// Tipos de servicio de registros PTR, en minúsculas (p. ej. `_ipp._tcp.local`).
    pub services: Vec<String>,
    /// Nombre de instancia (primera etiqueta del destino PTR o del propietario TXT).
    pub instance: Option<String>,
    /// Host: primera etiqueta del destino SRV, o la instancia si no hay SRV.
    pub hostname: Option<String>,
    /// Modelo anunciado en TXT (`model=` o `mdl=`).
    pub model: Option<String>,
    /// Direcciones IPv4 de registros A.
    pub addresses: Vec<[u8; 4]>,
}

/// Decodifica el payload UDP de mDNS (puerto 5353).
pub fn decode(packet: &[u8]) -> DecodeResult<Option<MdnsObservation>> {
    if packet.len() < 12 || packet.len() > MAX_PACKET {
        return Ok(None);
    }
    let qd = u16::from_be_bytes([packet[4], packet[5]]) as usize;
    let an = u16::from_be_bytes([packet[6], packet[7]]) as usize;
    let ns = u16::from_be_bytes([packet[8], packet[9]]) as usize;
    let ar = u16::from_be_bytes([packet[10], packet[11]]) as usize;
    let total = match qd
        .checked_add(an)
        .and_then(|v| v.checked_add(ns))
        .and_then(|v| v.checked_add(ar))
    {
        Some(v) if v <= MAX_RECORDS => v,
        _ => return Ok(None),
    };

    let records = total - qd;
    let mut pos = 12usize;
    let mut obs = MdnsObservation::default();
    let mut srv_host: Option<String> = None;

    for _ in 0..qd {
        let Some((_, next)) = read_name(packet, pos) else {
            return Ok(None);
        };
        pos = match next.checked_add(4) {
            Some(p) if p <= packet.len() => p,
            _ => return Ok(None),
        };
    }

    for _ in 0..records {
        let Some((owner, next)) = read_name(packet, pos) else {
            return Ok(None);
        };
        let rstart = match next.checked_add(10) {
            Some(p) if p <= packet.len() => p,
            _ => return Ok(None),
        };
        let rtype = u16::from_be_bytes([packet[next], packet[next + 1]]);
        let rdlen = u16::from_be_bytes([packet[next + 8], packet[next + 9]]) as usize;
        let rend = match rstart.checked_add(rdlen) {
            Some(p) if p <= packet.len() => p,
            _ => return Ok(None),
        };
        let rdata = &packet[rstart..rend];

        match rtype {
            12 => {
                // PTR: propietario = tipo de servicio; destino = instancia.
                let service = normalize_service(&owner);
                if let Some(svc) = service {
                    if !obs.services.contains(&svc) && obs.services.len() < MAX_SERVICES {
                        obs.services.push(svc);
                    }
                }
                if let Some((target, after)) = read_name(packet, rstart) {
                    if after <= rend && obs.instance.is_none() {
                        obs.instance = first_label(&target);
                    }
                }
            }
            33 => {
                // SRV: prioridad(2) peso(2) puerto(2) + nombre destino.
                if rdata.len() >= 7 {
                    if let Some((target, _)) = read_name(packet, rstart + 6) {
                        if srv_host.is_none() {
                            srv_host = first_label(&target);
                        }
                    }
                }
            }
            16 => {
                // TXT: cadenas con prefijo de longitud; model= o mdl=.
                if obs.model.is_none() {
                    obs.model = parse_txt_model(rdata);
                }
            }
            1 if rdlen == 4 && obs.addresses.len() < MAX_ADDRESSES => {
                let mut ip = [0u8; 4];
                ip.copy_from_slice(rdata);
                if !obs.addresses.contains(&ip) {
                    obs.addresses.push(ip);
                }
            }
            _ => {}
        }
        pos = rend;
    }

    // Una instancia también puede aparecer solo como propietario del TXT.
    if obs.instance.is_none() {
        if let Some(model_owner) = find_txt_owner_instance(packet) {
            obs.instance = Some(model_owner);
        }
    }
    obs.hostname = srv_host.or_else(|| obs.instance.clone());

    let has_signal = !obs.services.is_empty()
        || obs.instance.is_some()
        || obs.model.is_some()
        || !obs.addresses.is_empty();
    if has_signal {
        Ok(Some(obs))
    } else {
        Ok(None)
    }
}

/// Normaliza un tipo de servicio DNS-SD: minúsculas, sin punto final, solo si
/// empieza por `_` y tiene más de una etiqueta.
fn normalize_service(owner: &str) -> Option<String> {
    let trimmed = owner.trim_end_matches('.');
    if !trimmed.starts_with('_') || !trimmed.contains('.') || trimmed.len() > 200 {
        return None;
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return None;
    }
    Some(trimmed.to_ascii_lowercase())
}

/// Primera etiqueta de un nombre DNS, si es ASCII imprimible y no vacía.
fn first_label(name: &str) -> Option<String> {
    let label = name.split('.').next()?.trim();
    if label.is_empty() || label.len() > 128 {
        return None;
    }
    Some(label.to_string())
}

/// Extrae el valor de `model=` o `mdl=` de un RDATA TXT.
fn parse_txt_model(rdata: &[u8]) -> Option<String> {
    let mut pos = 0usize;
    let mut found: Option<String> = None;
    while pos < rdata.len() {
        let len = rdata[pos] as usize;
        pos += 1;
        let end = match pos.checked_add(len) {
            Some(e) if e <= rdata.len() => e,
            _ => break,
        };
        let item = &rdata[pos..end];
        pos = end;
        if let Some(eq) = item.iter().position(|&b| b == b'=') {
            let key = &item[..eq];
            let value = &item[eq + 1..];
            let is_model = key.eq_ignore_ascii_case(b"model") || key.eq_ignore_ascii_case(b"mdl");
            if is_model && found.is_none() {
                if let Some(text) = clean_value(value) {
                    found = Some(text);
                }
            }
        }
    }
    found
}

/// Busca el propietario de un TXT con `model=`/`mdl=` cuando no hubo PTR.
/// Recorre de nuevo el paquete de forma acotada; es un respaldo simple.
fn find_txt_owner_instance(packet: &[u8]) -> Option<String> {
    let qd = u16::from_be_bytes([packet[4], packet[5]]) as usize;
    let an = u16::from_be_bytes([packet[6], packet[7]]) as usize;
    let ns = u16::from_be_bytes([packet[8], packet[9]]) as usize;
    let ar = u16::from_be_bytes([packet[10], packet[11]]) as usize;
    let records = an.checked_add(ns)?.checked_add(ar)?;
    let mut pos = 12usize;
    for _ in 0..qd {
        let (_, next) = read_name(packet, pos)?;
        pos = next.checked_add(4)?;
    }
    for _ in 0..records {
        let (owner, next) = read_name(packet, pos)?;
        let rtype = u16::from_be_bytes([*packet.get(next)?, *packet.get(next + 1)?]);
        let rstart = next.checked_add(10)?;
        let rdlen = u16::from_be_bytes([*packet.get(next + 8)?, *packet.get(next + 9)?]) as usize;
        let rend = rstart.checked_add(rdlen)?;
        if rtype == 16 && parse_txt_model(packet.get(rstart..rend)?).is_some() {
            return first_label(&owner);
        }
        pos = rend;
    }
    None
}

/// Limpia un valor TXT: ASCII imprimible, sin espacios extremos, hasta 128.
fn clean_value(bytes: &[u8]) -> Option<String> {
    let trimmed = bytes
        .iter()
        .copied()
        .skip_while(|b| *b == b' ' || *b == 0)
        .collect::<Vec<u8>>();
    let text = std::str::from_utf8(&trimmed).ok()?.trim();
    if text.is_empty() || text.len() > MAX_MODEL_LEN {
        return None;
    }
    if !text.bytes().all(|b| (0x20..=0x7E).contains(&b)) {
        return None;
    }
    Some(text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{decode_hex, udp_payload};

    #[test]
    fn decodifica_fixture_device_info() {
        let frame = decode_hex(include_str!("../tests/fixtures/mdns-device-info.hex"));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("mDNS válido");
        assert!(obs.services.iter().any(|s| s == "_device-info._tcp.local"));
        assert_eq!(obs.instance.as_deref(), Some("MacBook-Pro"));
        assert_eq!(obs.hostname.as_deref(), Some("MacBook-Pro"));
        assert_eq!(obs.model.as_deref(), Some("MacBookPro15,1"));
    }

    #[test]
    fn decodifica_fixture_impresora() {
        let frame = decode_hex(include_str!("../tests/fixtures/mdns-printer.hex"));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("mDNS válido");
        assert!(obs.services.iter().any(|s| s == "_ipp._tcp.local"));
        assert_eq!(obs.instance.as_deref(), Some("HP-LaserJet-1020"));
        assert_eq!(obs.model.as_deref(), Some("HP LaserJet 1020"));
    }

    #[test]
    fn modelo_solo_mdl_y_txt_multiple() {
        let txt = b"\x07model=X\x05mdl=Y";
        assert_eq!(parse_txt_model(txt).as_deref(), Some("X"));
        let txt2 = b"\x09vendor=ab\x06mdl=Z1";
        assert_eq!(parse_txt_model(txt2).as_deref(), Some("Z1"));
        assert_eq!(parse_txt_model(b"\x03foo"), None);
        assert_eq!(parse_txt_model(b"\x20trunc"), None);
    }

    #[test]
    fn rechaza_puntero_circular() {
        // Cabecera con 1 respuesta; propietario con puntero a sí mismo (offset 12).
        let mut pkt = vec![0u8; 12];
        pkt[7] = 1;
        pkt.extend_from_slice(&[0xC0, 0x0C]);
        pkt.extend_from_slice(&[0u8; 16]);
        assert_eq!(decode(&pkt).unwrap(), None);
    }

    #[test]
    fn rechaza_cortos_y_gigantes() {
        assert_eq!(decode(&[]).unwrap(), None);
        assert_eq!(decode(&[0u8; 11]).unwrap(), None);
        assert_eq!(decode(&vec![0u8; 9001]).unwrap(), None);
        assert_eq!(decode(&[0u8; 12]).unwrap(), None);
    }

    #[test]
    fn acepta_registro_a() {
        // Respuesta con un A para host.test y sin PTR.
        let mut pkt = vec![0u8; 12];
        pkt[7] = 1;
        pkt.extend_from_slice(&[4, b'h', b'o', b's', b't', 0]);
        pkt.extend_from_slice(&[0x00, 0x01, 0x00, 0x01, 0, 0, 0, 60, 0, 4]);
        pkt.extend_from_slice(&[192, 0, 2, 5]);
        let obs = decode(&pkt).unwrap().expect("A válido");
        assert_eq!(obs.addresses, vec![[192, 0, 2, 5]]);
        assert_eq!(obs.hostname, None);
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            proptest::prop_assert!(decode(&data).is_ok());
        }
    }
}
