//! Decoder de respuestas NetBIOS name status (UDP 137) sobre payload recibido
//! (tarea 1.3). Extrae los nombres (sufijo `<00>`/`<20>`, grupo) y la MAC de las
//! estadísticas del registro NBSTAT. Malformado → `Ok(None)`.

use crate::dns::read_name;
use crate::error::DecodeResult;

/// Techo del datagrama NetBIOS.
const MAX_PACKET: usize = 2048;
/// Techos de registros y nombres.
const MAX_RECORDS: usize = 64;
const MAX_NAMES: usize = 32;

/// Nombre NetBIOS individual.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NetbiosName {
    /// Nombre sin relleno, en ASCII imprimible.
    pub name: String,
    /// Sufijo de servicio: `0x00` estación, `0x20` servidor de archivos, etc.
    pub suffix: u8,
    /// Bit de grupo del registro de nombre.
    pub group: bool,
}

/// Observación NetBIOS normalizada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NetbiosObservation {
    /// Nombres declarados por el host.
    pub names: Vec<NetbiosName>,
    /// MAC tomada de las estadísticas del NBSTAT (6 bytes finales).
    pub mac: Option<[u8; 6]>,
}

/// Decodifica una respuesta NetBIOS name status (NBNS, sufijo NBSTAT 0x0021).
pub fn decode(packet: &[u8]) -> DecodeResult<Option<NetbiosObservation>> {
    if packet.len() < 12 || packet.len() > MAX_PACKET {
        return Ok(None);
    }
    let flags = u16::from_be_bytes([packet[2], packet[3]]);
    // Debe ser respuesta (bit 15) con opcode 0 (consulta estándar).
    if flags & 0x8000 == 0 || (flags >> 11) & 0x0F != 0 {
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
        let Some((_, next)) = read_name(packet, pos) else {
            return Ok(None);
        };
        let header_end = match next.checked_add(10) {
            Some(p) if p <= packet.len() => p,
            _ => return Ok(None),
        };
        let rtype = u16::from_be_bytes([packet[next], packet[next + 1]]);
        let rdlen = u16::from_be_bytes([packet[next + 8], packet[next + 9]]) as usize;
        let rend = match header_end.checked_add(rdlen) {
            Some(p) if p <= packet.len() => p,
            _ => return Ok(None),
        };
        if rtype == 0x0021 {
            if let Some(obs) = parse_nbstat(&packet[header_end..rend]) {
                return Ok(Some(obs));
            }
        }
        pos = rend;
    }
    Ok(None)
}

/// Parsea el RDATA de un NBSTAT: cantidad(1) + nombres(18 c/u) + MAC(6).
fn parse_nbstat(rdata: &[u8]) -> Option<NetbiosObservation> {
    let count = *rdata.first()? as usize;
    if count == 0 || count > MAX_NAMES {
        return None;
    }
    let mut names = Vec::with_capacity(count.min(MAX_NAMES));
    let mut pos = 1usize;
    for _ in 0..count {
        let entry = rdata.get(pos..pos.checked_add(18)?)?;
        pos += 18;
        let raw_name = &entry[..15];
        let suffix = entry[15];
        let flags = u16::from_be_bytes([entry[16], entry[17]]);
        if !raw_name
            .iter()
            .all(|b| (0x20..=0x7E).contains(b) || *b == 0)
        {
            return None;
        }
        let without_nul = match raw_name.iter().position(|b| *b == 0) {
            Some(end) => &raw_name[..end],
            None => raw_name,
        };
        let end = without_nul
            .iter()
            .rposition(|b| *b != b' ')
            .map(|i| i + 1)
            .unwrap_or(0);
        let trimmed = &without_nul[..end];
        let name = std::str::from_utf8(trimmed).ok()?.to_string();
        if name.is_empty() {
            continue;
        }
        names.push(NetbiosName {
            name,
            suffix,
            group: flags & 0x8000 != 0,
        });
    }
    if names.is_empty() {
        return None;
    }
    let mac = rdata.get(pos..pos + 6).map(|bytes| {
        let mut out = [0u8; 6];
        out.copy_from_slice(bytes);
        out
    });
    Some(NetbiosObservation { names, mac })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{decode_hex, udp_payload};

    #[test]
    fn decodifica_fixture_name_status() {
        let frame = decode_hex(include_str!("../tests/fixtures/netbios-name-status.hex"));
        let payload = udp_payload(&frame).expect("UDP en fixture");
        let obs = decode(payload).unwrap().expect("NetBIOS válido");
        assert_eq!(obs.names.len(), 1);
        assert_eq!(obs.names[0].name, "WORKSTATION");
        assert_eq!(obs.names[0].suffix, 0x20);
        assert!(!obs.names[0].group);
        assert_eq!(obs.mac, Some([0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]));
    }

    #[test]
    fn rechaza_consulta_y_tramas_cortas() {
        let mut frame = decode_hex(include_str!("../tests/fixtures/netbios-name-status.hex"));
        let payload = udp_payload(&frame).expect("UDP");
        let mut query = payload.to_vec();
        query[2] &= 0x7F; // quita bit de respuesta
        assert_eq!(decode(&query).unwrap(), None);
        assert_eq!(decode(&[]).unwrap(), None);
        assert_eq!(decode(&[0u8; 11]).unwrap(), None);
        assert_eq!(decode(&vec![0u8; 2049]).unwrap(), None);
        // RDATA truncado.
        frame.truncate(20);
        assert!(udp_payload(&frame).is_none());
    }

    #[test]
    fn parsea_nbstat_directamente() {
        let mut rdata = vec![1u8];
        let mut entry = vec![b'S'; 15];
        entry.push(0x00);
        entry.extend_from_slice(&[0x80, 0x00]);
        rdata.extend_from_slice(&entry);
        rdata.extend_from_slice(&[0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]);
        let obs = parse_nbstat(&rdata).expect("NBSTAT válido");
        assert_eq!(obs.names[0].name, "SSSSSSSSSSSSSSS");
        assert_eq!(obs.names[0].suffix, 0x00);
        assert!(obs.names[0].group);
        assert_eq!(obs.mac, Some([0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]));
        assert_eq!(parse_nbstat(&[]), None);
        assert_eq!(parse_nbstat(&[0]), None);
        assert_eq!(parse_nbstat(&[1, 0]), None);
    }

    #[test]
    fn rdlen_fuera_de_rango_es_none() {
        // Respuesta con 1 answer y rdlen enorme.
        let mut pkt = vec![0u8; 12];
        pkt[2] = 0x85;
        pkt[7] = 1;
        pkt.extend_from_slice(&[0x20]);
        pkt.extend_from_slice(&[b'A'; 32]);
        pkt.push(0);
        pkt.extend_from_slice(&[0x00, 0x21, 0x00, 0x01, 0, 0, 0, 0, 0xFF, 0xFF]);
        assert_eq!(decode(&pkt).unwrap(), None);
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            proptest::prop_assert!(decode(&data).is_ok());
        }
    }
}
