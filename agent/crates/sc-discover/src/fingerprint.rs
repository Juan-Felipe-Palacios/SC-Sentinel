//! Huella pasiva de sistema operativo a partir del TTL inicial y de la
//! ventana/opciones TCP (tarea 1.4).
//!
//! Todo es puro y determinista sobre bytes ya capturados: no abre sockets ni
//! tiene estado. La confianza es **siempre `Probable`**: un proxy, un túnel o
//! un equipo intermedio cambian TTL y ventana, así que esta huella nunca es
//! concluyente (plan §2, tabla de señales).
//!
//! Reglas:
//! - TTL 1–64 → Linux · 65–128 → Windows · 129–255 → equipo de red.
//! - Ventana/opciones TCP refinan la familia cuando el TTL cae en el grupo
//!   Linux: ventana 65535 o `WScale` sin timestamps apunta a Windows, y
//!   timestamps + SACK confirman el grupo Linux (sin elevar la confianza).

use crate::classify::Confidence;

/// TTL inicial típico de Linux, Android, macOS e iOS.
pub const TTL_UNIX: u8 = 64;
/// TTL inicial típico de Windows.
pub const TTL_WINDOWS: u8 = 128;
/// TTL inicial típico de equipos de red e IoT.
pub const TTL_NETWORK: u8 = 255;

/// Familia de sistema operativo inferida pasivamente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum OsFamily {
    /// Linux, Android base, equipos embebidos con kernel Linux.
    Linux,
    /// Windows.
    Windows,
    /// macOS.
    MacOs,
    /// iOS / iPadOS.
    Ios,
    /// Android.
    Android,
    /// Equipo de red (router, switch, impresora de red, IoT).
    Network,
    /// Firmware embebido (impresora, cámara, router, TV).
    Embedded,
}

impl OsFamily {
    /// Nombre canónico, igual al que viaja en el contrato (`os_family`).
    pub fn as_str(self) -> &'static str {
        match self {
            OsFamily::Linux => "linux",
            OsFamily::Windows => "windows",
            OsFamily::MacOs => "macos",
            OsFamily::Ios => "ios",
            OsFamily::Android => "android",
            OsFamily::Network => "network",
            OsFamily::Embedded => "embedded",
        }
    }
}

/// Evidencia que produjo la familia de SO.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FingerprintBasis {
    /// Solo TTL.
    Ttl,
    /// TTL y ventana/opciones TCP coherentes.
    TtlAndTcp,
    /// La ventana/opciones TCP prevalecieron sobre el TTL.
    Tcp,
}

/// Huella cruda extraída de un paquete IPv4 capturado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Fingerprint {
    /// TTL del encabezado IPv4 (segundo campo del byte 8).
    pub ttl: u8,
    /// Ventana y opciones de la cabecera TCP, si el paquete es TCP.
    pub tcp: Option<TcpSignature>,
}

/// Ventana y opciones de una cabecera TCP.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TcpSignature {
    /// Campo Window de la cabecera TCP.
    pub window: u16,
    /// Opción MSS (kind 2), si está presente.
    pub mss: Option<u16>,
    /// Opción Window Scale (kind 3), si está presente.
    pub window_scale: Option<u8>,
    /// Opción SACK Permitted (kind 4).
    pub sack_permitted: bool,
    /// Opción Timestamps (kind 8).
    pub timestamps: bool,
}

/// Resultado de la huella: familia y confianza (siempre `Probable`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OsGuess {
    /// Familia inferida.
    pub family: OsFamily,
    /// Confianza: siempre [`Confidence::Probable`].
    pub confidence: Confidence,
    /// Evidencia usada.
    pub basis: FingerprintBasis,
}

/// Extrae la huella de un encabezado IPv4 (y su TCP, si lo hay).
///
/// Devuelve `None` si los bytes no son un IPv4 mínimo válido. Es tolerante a
/// opciones TCP malformadas: en ese caso la cabecera TCP queda con los campos
/// conocidos y sin opciones.
pub fn from_ipv4_header(ip: &[u8]) -> Option<Fingerprint> {
    if ip.len() < 20 || ip[0] >> 4 != 4 {
        return None;
    }
    let ihl = (ip[0] & 0x0F) as usize * 4;
    if ihl < 20 || ip.len() < ihl {
        return None;
    }
    let ttl = ip[8];
    let tcp = if ip[9] == 6 && ip.len() >= ihl + 20 {
        Some(parse_tcp(&ip[ihl..]))
    } else {
        None
    };
    Some(Fingerprint { ttl, tcp })
}

/// Lee ventana y opciones de una cabecera TCP ya acotada.
fn parse_tcp(tcp: &[u8]) -> TcpSignature {
    let mut sig = TcpSignature {
        window: u16::from_be_bytes([tcp[14], tcp[15]]),
        mss: None,
        window_scale: None,
        sack_permitted: false,
        timestamps: false,
    };
    let data_offset = (tcp[12] >> 4) as usize * 4;
    if data_offset < 20 || data_offset > tcp.len() {
        return sig;
    }
    let mut pos = 20usize;
    while pos < data_offset {
        let kind = tcp[pos];
        match kind {
            0 => break,
            1 => {
                pos += 1;
                continue;
            }
            _ => {
                let Some(&len) = tcp.get(pos + 1) else {
                    break;
                };
                let len = len as usize;
                if len < 2 || pos + len > data_offset {
                    break;
                }
                match kind {
                    2 if len == 4 => {
                        sig.mss = Some(u16::from_be_bytes([tcp[pos + 2], tcp[pos + 3]]));
                    }
                    3 if len == 3 => sig.window_scale = Some(tcp[pos + 2]),
                    4 if len == 2 => sig.sack_permitted = true,
                    8 if len == 10 => sig.timestamps = true,
                    _ => {}
                }
                pos += len;
            }
        }
    }
    sig
}

/// Clasifica una huella en familia de SO. TTL 0 no da evidencia (`None`).
pub fn classify(fp: &Fingerprint) -> Option<OsGuess> {
    if fp.ttl == 0 {
        return None;
    }
    let ttl_family = if fp.ttl <= TTL_UNIX {
        OsFamily::Linux
    } else if fp.ttl <= TTL_WINDOWS {
        OsFamily::Windows
    } else {
        OsFamily::Network
    };
    let mut family = ttl_family;
    let mut basis = FingerprintBasis::Ttl;

    if let Some(tcp) = fp.tcp {
        let tcp_windows = tcp.window == 65535
            || (tcp.window_scale.is_some() && !tcp.timestamps && tcp.sack_permitted);
        let tcp_linux = tcp.timestamps && tcp.sack_permitted;
        match ttl_family {
            OsFamily::Linux => {
                if tcp_windows && !tcp_linux {
                    family = OsFamily::Windows;
                    basis = FingerprintBasis::Tcp;
                } else if tcp_linux {
                    basis = FingerprintBasis::TtlAndTcp;
                }
            }
            OsFamily::Windows if tcp_windows => {
                basis = FingerprintBasis::TtlAndTcp;
            }
            _ => {}
        }
    }

    Some(OsGuess {
        family,
        confidence: Confidence::Probable,
        basis,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::decode_hex;

    fn tcp_sig(window: u16) -> TcpSignature {
        TcpSignature {
            window,
            mss: Some(1460),
            window_scale: None,
            sack_permitted: false,
            timestamps: false,
        }
    }

    #[test]
    fn ttl_64_es_linux_probable() {
        let fp = Fingerprint { ttl: 64, tcp: None };
        let g = classify(&fp).expect("TTL 64");
        assert_eq!(g.family, OsFamily::Linux);
        assert_eq!(g.confidence, Confidence::Probable);
        assert_eq!(g.basis, FingerprintBasis::Ttl);
    }

    #[test]
    fn ttl_128_es_windows_y_255_es_red() {
        let g = classify(&Fingerprint {
            ttl: 128,
            tcp: None,
        })
        .unwrap();
        assert_eq!(g.family, OsFamily::Windows);
        let g = classify(&Fingerprint {
            ttl: 255,
            tcp: None,
        })
        .unwrap();
        assert_eq!(g.family, OsFamily::Network);
    }

    #[test]
    fn ttl_cero_no_da_evidencia() {
        assert_eq!(classify(&Fingerprint { ttl: 0, tcp: None }), None);
    }

    #[test]
    fn ventana_windows_refina_ttl_unix() {
        let fp = Fingerprint {
            ttl: 64,
            tcp: Some(tcp_sig(65535)),
        };
        let g = classify(&fp).unwrap();
        assert_eq!(g.family, OsFamily::Windows);
        assert_eq!(g.confidence, Confidence::Probable);
        assert_eq!(g.basis, FingerprintBasis::Tcp);
    }

    #[test]
    fn timestamps_y_sack_confirman_linux() {
        let fp = Fingerprint {
            ttl: 64,
            tcp: Some(TcpSignature {
                window: 64240,
                mss: Some(1460),
                window_scale: Some(7),
                sack_permitted: true,
                timestamps: true,
            }),
        };
        let g = classify(&fp).unwrap();
        assert_eq!(g.family, OsFamily::Linux);
        assert_eq!(g.basis, FingerprintBasis::TtlAndTcp);
    }

    #[test]
    fn wscale_sin_timestamps_apunta_a_windows() {
        let fp = Fingerprint {
            ttl: 64,
            tcp: Some(TcpSignature {
                window: 8192,
                mss: Some(1460),
                window_scale: Some(2),
                sack_permitted: true,
                timestamps: false,
            }),
        };
        assert_eq!(classify(&fp).unwrap().family, OsFamily::Windows);
    }

    #[test]
    fn fixtures_ipv4_ttl() {
        let linux = decode_hex(include_str!("../tests/fixtures/ipv4-ttl64-linux.hex"));
        let fp = from_ipv4_header(&linux[14..]).expect("IPv4");
        let g = classify(&fp).unwrap();
        assert_eq!(g.family, OsFamily::Linux);
        assert_eq!(g.basis, FingerprintBasis::TtlAndTcp);
        let tcp = fp.tcp.expect("TCP");
        assert_eq!(tcp.mss, Some(1460));
        assert!(tcp.timestamps);
        assert!(tcp.sack_permitted);

        let windows = decode_hex(include_str!("../tests/fixtures/ipv4-ttl128-windows.hex"));
        let fp = from_ipv4_header(&windows[14..]).expect("IPv4");
        let g = classify(&fp).unwrap();
        assert_eq!(g.family, OsFamily::Windows);
        assert_eq!(fp.tcp.expect("TCP").window, 65535);

        let network = decode_hex(include_str!("../tests/fixtures/ipv4-ttl255-network.hex"));
        let fp = from_ipv4_header(&network[14..]).expect("IPv4");
        let g = classify(&fp).unwrap();
        assert_eq!(g.family, OsFamily::Network);
        assert_eq!(g.basis, FingerprintBasis::Ttl);
    }

    #[test]
    fn ipv4_y_tcp_malformados_no_hacen_panico() {
        assert_eq!(from_ipv4_header(&[]), None);
        assert_eq!(from_ipv4_header(&[0x45; 19]), None);
        // IPv4 con protocolo TCP pero sin 20 bytes de TCP: sin huella TCP.
        let mut ip = vec![0u8; 20];
        ip[0] = 0x45;
        ip[8] = 64;
        ip[9] = 6;
        let fp = from_ipv4_header(&ip).expect("IPv4 mínimo");
        assert!(fp.tcp.is_none());
        // Opciones TCP truncadas: se conserva la ventana y se corta el parseo.
        let mut tcp = vec![0u8; 30];
        tcp[12] = 0x60; // data offset 24
        tcp[14] = 0x01;
        tcp[15] = 0x00;
        tcp[20] = 2; // opción MSS con longitud 5: excede el área de opciones
        tcp[21] = 5;
        let mut ip = vec![0u8; 20];
        ip[0] = 0x45;
        ip[8] = 64;
        ip[9] = 6;
        ip.extend_from_slice(&tcp);
        let fp = from_ipv4_header(&ip).expect("IPv4");
        let sig = fp.tcp.expect("TCP");
        assert_eq!(sig.window, 256);
        assert_eq!(sig.mss, None);
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            if let Some(fp) = from_ipv4_header(&data) {
                let _ = classify(&fp);
            }
        }
    }
}
