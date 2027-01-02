//! Decoder ARP sobre trama Ethernet (tarea 1.3).
//!
//! Único dueño del parseo ARP (plan §3.1). Acepta una trama Ethernet completa
//! con EtherType `0x0806` y devuelve el par emisor IP/MAC de una solicitud o
//! respuesta ARP IPv4. Malformado → `Ok(None)`.

use crate::error::DecodeResult;

/// Observación ARP normalizada.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArpObservation {
    /// IP del emisor ARP.
    pub sender_ip: [u8; 4],
    /// MAC del emisor ARP.
    pub sender_mac: [u8; 6],
    /// IP destino del ARP.
    pub target_ip: [u8; 4],
    /// 1 = solicitud, 2 = respuesta.
    pub operation: u16,
}

/// Decodifica una trama Ethernet con ARP IPv4.
pub fn decode(frame: &[u8]) -> DecodeResult<Option<ArpObservation>> {
    const ETHERTYPE_ARP: u16 = 0x0806;
    const ETH_HEADER_LEN: usize = 14;
    const ARP_MIN_LEN: usize = 28;

    if frame.len() < ETH_HEADER_LEN + ARP_MIN_LEN {
        return Ok(None);
    }
    let ethertype = u16::from_be_bytes([frame[12], frame[13]]);
    if ethertype != ETHERTYPE_ARP {
        return Ok(None);
    }
    let arp = &frame[ETH_HEADER_LEN..ETH_HEADER_LEN + ARP_MIN_LEN];
    let hardware = u16::from_be_bytes([arp[0], arp[1]]);
    let protocol = u16::from_be_bytes([arp[2], arp[3]]);
    let hlen = arp[4];
    let plen = arp[5];
    let operation = u16::from_be_bytes([arp[6], arp[7]]);
    if hardware != 1 || protocol != 0x0800 || hlen != 6 || plen != 4 {
        return Ok(None);
    }
    if operation != 1 && operation != 2 {
        return Ok(None);
    }
    let mut sender_mac = [0u8; 6];
    sender_mac.copy_from_slice(&arp[8..14]);
    let mut sender_ip = [0u8; 4];
    sender_ip.copy_from_slice(&arp[14..18]);
    let mut target_ip = [0u8; 4];
    target_ip.copy_from_slice(&arp[24..28]);
    Ok(Some(ArpObservation {
        sender_ip,
        sender_mac,
        target_ip,
        operation,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{decode_hex, udp_payload};

    #[test]
    fn decodifica_fixture_arp_reply() {
        let frame = decode_hex(include_str!("../tests/fixtures/arp-reply.hex"));
        let obs = decode(&frame).unwrap().expect("ARP reply válido");
        assert_eq!(obs.sender_ip, [192, 0, 2, 10]);
        assert_eq!(obs.sender_mac, [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]);
        assert_eq!(obs.target_ip, [192, 0, 2, 1]);
        assert_eq!(obs.operation, 2);
    }

    #[test]
    fn rechaza_no_arp_y_tramas_cortas() {
        let frame = decode_hex(include_str!("../tests/fixtures/ipv4-ttl64-linux.hex"));
        assert_eq!(decode(&frame).unwrap(), None);
        assert_eq!(decode(&[]).unwrap(), None);
        assert_eq!(decode(&[0u8; 13]).unwrap(), None);
        assert_eq!(decode(&[0u8; 14]).unwrap(), None);
    }

    #[test]
    fn rechaza_operacion_desconocida() {
        let mut frame = decode_hex(include_str!("../tests/fixtures/arp-reply.hex"));
        frame[20] = 0x00;
        frame[21] = 0x03;
        assert_eq!(decode(&frame).unwrap(), None);
    }

    #[test]
    fn ignora_trailer_ethernet() {
        let mut frame = decode_hex(include_str!("../tests/fixtures/arp-reply.hex"));
        frame.extend_from_slice(&[0xAA; 18]);
        assert!(decode(&frame).unwrap().is_some());
        assert!(udp_payload(&frame).is_none());
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            proptest::prop_assert!(decode(&data).is_ok());
        }
    }
}
