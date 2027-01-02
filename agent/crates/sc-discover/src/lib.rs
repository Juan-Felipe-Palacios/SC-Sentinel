//! Descubrimiento de dispositivos LAN — decoders pasivos puros (Fase 1).
//!
//! Cada decoder recibe bytes ya capturados (`&[u8]`) y devuelve una
//! observación normalizada. No abre sockets, no usa `unsafe` y no debe hacer
//! `panic`: todo PDU malformado devuelve `Ok(None)`.
//!
//! - [`arp`]: trama Ethernet con ARP IPv4 (EtherType `0x0806`).
//! - [`mdns`]: DNS-SD sobre payload UDP 5353.
//! - [`ssdp`]: cabeceras HTTP-over-UDP 1900 (NOTIFY y respuesta).
//! - [`wsdd`]: SOAP WS-Discovery Hello/Announce sobre UDP 3702.
//! - [`netbios`]: respuesta NetBIOS name status sobre UDP 137.
//! - [`fingerprint`]: TTL inicial + ventana/opciones TCP → familia de SO
//!   (siempre confianza `Probable`).
//! - [`classify`]: señales → [`DeviceType`] y SO con confianza
//!   `Confirmed`/`Probable`/`Reject`.
//!
//! El crate es stateless: la caché con TTL (`DeviceCache`) vive en `sc-agent`.
//! `[dependencies]` sigue vacío; `proptest` es solo dev-dependency.

#![forbid(unsafe_code)]

pub mod arp;
pub mod classify;
mod dns;
pub mod error;
pub mod fingerprint;
pub mod mdns;
pub mod netbios;
pub mod oui;
pub mod ssdp;
pub mod wsdd;

pub use classify::{
    classify_frame, classify_signals, Classification, Confidence, DeviceType, Signals, Source,
};
pub use error::{DecodeError, DecodeResult};
pub use fingerprint::{Fingerprint, OsFamily, TcpSignature};

/// Techo duro de dispositivos en la caché local y en el bloque enviado.
pub const MAX_DEVICES: usize = 2048;

#[cfg(test)]
mod testutil {
    /// Decodifica un fixture `.hex` (ignora espacios y saltos de línea).
    pub(crate) fn decode_hex(input: &str) -> Vec<u8> {
        let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
        assert!(clean.len() % 2 == 0, "hex impar");
        clean
            .chunks(2)
            .map(|pair| {
                let hi = hex_nibble(pair[0]);
                let lo = hex_nibble(pair[1]);
                (hi << 4) | lo
            })
            .collect()
    }

    fn hex_nibble(b: u8) -> u8 {
        match b {
            b'0'..=b'9' => b - b'0',
            b'a'..=b'f' => b - b'a' + 10,
            b'A'..=b'F' => b - b'A' + 10,
            _ => panic!("hex inválido"),
        }
    }

    /// Extrae el payload UDP de una trama Ethernet + IPv4 + UDP.
    pub(crate) fn udp_payload(frame: &[u8]) -> Option<&[u8]> {
        if frame.len() < 14 {
            return None;
        }
        if u16::from_be_bytes([frame[12], frame[13]]) != 0x0800 {
            return None;
        }
        let ip = &frame[14..];
        if ip.len() < 20 || ip[0] >> 4 != 4 {
            return None;
        }
        let ihl = (ip[0] & 0x0F) as usize * 4;
        if ihl < 20 || ip.len() < ihl || ip[9] != 17 {
            return None;
        }
        let udp = &ip[ihl..];
        if udp.len() < 8 {
            return None;
        }
        let udp_len = u16::from_be_bytes([udp[4], udp[5]]) as usize;
        if udp_len < 8 || udp.len() < udp_len {
            return None;
        }
        Some(&udp[8..udp_len])
    }
}
