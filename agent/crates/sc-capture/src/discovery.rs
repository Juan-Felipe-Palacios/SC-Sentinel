// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
//!
//! Gancho de observación para el descubrimiento de dispositivos LAN (tarea
//! 2.1). Es una función pura sobre la trama capturada: extrae la MAC origen de
//! Ethernet, el TTL IPv4, la ventana TCP y el payload UDP de los puertos
//! 5353/1900/3702/137, además de la trama ARP cruda. No interpreta ARP ni los
//! protocolos: el único dueño del parseo es `sc-discover`.
//!
//! La función solo se invoca cuando el consumidor activa el canal. El envío
//! es `try_send` sobre un canal acotado; si se llena, se cuenta el descarte y
//! no se bloquea la ruta caliente.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::mpsc;
use tokio::sync::mpsc::error::TrySendError;

/// Capacidad del canal de descubrimiento.
pub const DISCOVERY_CHANNEL_CAPACITY: usize = 256;
/// Techo de bytes copiados por trama (cruda o payload UDP).
pub const DISCOVERY_MAX_PAYLOAD_BYTES: usize = 2048;
/// Puertos UDP de descubrimiento pasivo.
pub const DISCOVERY_UDP_PORTS: [u16; 4] = [5353, 1900, 3702, 137];

/// Trama observada para el descubrimiento pasivo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiscoveryFrame {
    /// Marca de tiempo de captura en nanosegundos.
    pub ts: i64,
    /// MAC origen de la trama Ethernet.
    pub src_mac: [u8; 6],
    /// EtherType de la trama (0x0806 ARP, 0x0800 IPv4).
    pub ethertype: u16,
    /// IP origen IPv4, si es IPv4.
    pub src_ip: Option<[u8; 4]>,
    /// TTL IPv4 (`packet[ip_start+8]`), si es IPv4.
    pub ttl: Option<u8>,
    /// Ventana TCP recibida, si es TCP.
    pub tcp_window: Option<u16>,
    /// Puerto UDP de descubrimiento que coincidió (origen o destino).
    pub udp_port: Option<u16>,
    /// Bytes crudos acotados: trama Ethernet para ARP o payload UDP para los
    /// puertos de descubrimiento. Vacío si la trama no coincide.
    pub raw: Vec<u8>,
}

/// Observa una trama Ethernet capturada y devuelve la información relevante
/// para el descubrimiento pasivo. Función pura: no hace `panic` ni abre I/O.
///
/// Devuelve `None` para tramas que no son Ethernet ARP ni IPv4 válido.
pub fn observe_discovery(packet: &[u8], ts: i64) -> Option<DiscoveryFrame> {
    const ETH_HEADER_LEN: usize = 14;
    const ETHERTYPE_IPV4: u16 = 0x0800;
    const ETHERTYPE_ARP: u16 = 0x0806;

    if packet.len() < ETH_HEADER_LEN {
        return None;
    }
    let mut src_mac = [0u8; 6];
    src_mac.copy_from_slice(&packet[6..12]);
    let ethertype = u16::from_be_bytes([packet[12], packet[13]]);

    match ethertype {
        ETHERTYPE_ARP => {
            let len = packet.len().min(DISCOVERY_MAX_PAYLOAD_BYTES);
            Some(DiscoveryFrame {
                ts,
                src_mac,
                ethertype,
                src_ip: None,
                ttl: None,
                tcp_window: None,
                udp_port: None,
                raw: packet[..len].to_vec(),
            })
        }
        ETHERTYPE_IPV4 => observe_ipv4(packet, ts, src_mac),
        _ => None,
    }
}

fn is_discovery_port(port: u16) -> bool {
    DISCOVERY_UDP_PORTS.contains(&port)
}

fn observe_ipv4(packet: &[u8], ts: i64, src_mac: [u8; 6]) -> Option<DiscoveryFrame> {
    const IP_START: usize = 14;
    const TCP_HEADER_MIN: usize = 20;
    const UDP_HEADER_MIN: usize = 8;

    let ip = packet.get(IP_START..)?;
    if ip.len() < 20 || ip[0] >> 4 != 4 {
        return None;
    }
    let ihl = (ip[0] & 0x0f) as usize * 4;
    if ihl < 20 || ip.len() < ihl {
        return None;
    }
    let total_length = u16::from_be_bytes([ip[2], ip[3]]) as usize;
    let datagram_end = total_length.max(ihl).min(ip.len());
    let ttl = ip[8];
    let protocol = ip[9];
    let src_ip = [ip[12], ip[13], ip[14], ip[15]];

    let mut frame = DiscoveryFrame {
        ts,
        src_mac,
        ethertype: 0x0800,
        src_ip: Some(src_ip),
        ttl: Some(ttl),
        tcp_window: None,
        udp_port: None,
        raw: Vec::new(),
    };

    let transport = &ip[ihl..datagram_end];
    match protocol {
        6 if transport.len() >= TCP_HEADER_MIN => {
            let data_offset = ((transport[12] >> 4) as usize) * 4;
            if data_offset >= TCP_HEADER_MIN && transport.len() >= data_offset {
                frame.tcp_window = Some(u16::from_be_bytes([transport[14], transport[15]]));
            }
        }
        17 if transport.len() >= UDP_HEADER_MIN => {
            let sport = u16::from_be_bytes([transport[0], transport[1]]);
            let dport = u16::from_be_bytes([transport[2], transport[3]]);
            let matched = if is_discovery_port(dport) {
                Some(dport)
            } else if is_discovery_port(sport) {
                Some(sport)
            } else {
                None
            };
            if let Some(port) = matched {
                let udp_len = u16::from_be_bytes([transport[4], transport[5]]) as usize;
                let end = udp_len.max(UDP_HEADER_MIN).min(transport.len());
                let payload = &transport[UDP_HEADER_MIN..end];
                let copy_len = payload.len().min(DISCOVERY_MAX_PAYLOAD_BYTES);
                frame.raw = payload[..copy_len].to_vec();
                frame.udp_port = Some(port);
            }
        }
        _ => {}
    }
    Some(frame)
}

/// Productor del canal de descubrimiento: envío no bloqueante con descarte
/// contado.
#[derive(Clone)]
pub struct DiscoveryProducer {
    tx: mpsc::Sender<DiscoveryFrame>,
    drops: Arc<AtomicU64>,
    sent: Arc<AtomicU64>,
}

impl DiscoveryProducer {
    /// Intenta entregar una trama al consumidor sin bloquear el hilo de
    /// captura. Si el canal está lleno, incrementa el contador de descartes.
    pub fn try_push(&self, frame: DiscoveryFrame) {
        match self.tx.try_send(frame) {
            Ok(()) => {
                self.sent.fetch_add(1, Ordering::Relaxed);
            }
            Err(TrySendError::Full(_)) => {
                self.drops.fetch_add(1, Ordering::Relaxed);
            }
            Err(TrySendError::Closed(_)) => {}
        }
    }
}

/// Extremo receptor del canal de descubrimiento.
pub struct DiscoveryChannel {
    pub rx: mpsc::Receiver<DiscoveryFrame>,
    pub drops: Arc<AtomicU64>,
    pub sent: Arc<AtomicU64>,
}

/// Par receptor/productor del canal de descubrimiento.
pub struct DiscoveryChannelPair {
    pub channel: DiscoveryChannel,
    pub producer: DiscoveryProducer,
}

impl DiscoveryChannelPair {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel::<DiscoveryFrame>(DISCOVERY_CHANNEL_CAPACITY);
        let drops = Arc::new(AtomicU64::new(0));
        let sent = Arc::new(AtomicU64::new(0));
        DiscoveryChannelPair {
            channel: DiscoveryChannel {
                rx,
                drops: drops.clone(),
                sent: sent.clone(),
            },
            producer: DiscoveryProducer { tx, drops, sent },
        }
    }
}

impl Default for DiscoveryChannelPair {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode_hex(input: &str) -> Vec<u8> {
        let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
        clean
            .chunks(2)
            .map(|pair| {
                let hex = |b: u8| match b {
                    b'0'..=b'9' => b - b'0',
                    b'a'..=b'f' => b - b'a' + 10,
                    b'A'..=b'F' => b - b'A' + 10,
                    _ => panic!("hex inválido"),
                };
                (hex(pair[0]) << 4) | hex(pair[1])
            })
            .collect()
    }

    const ARP_REPLY: &str = include_str!("../../sc-discover/tests/fixtures/arp-reply.hex");
    const IPV4_TTL64_LINUX: &str =
        include_str!("../../sc-discover/tests/fixtures/ipv4-ttl64-linux.hex");
    const MDNS_DEVICE_INFO: &str =
        include_str!("../../sc-discover/tests/fixtures/mdns-device-info.hex");

    #[test]
    fn arp_entrega_trama_cruda_y_mac_origen() {
        let frame = decode_hex(ARP_REPLY);
        let obs = observe_discovery(&frame, 42).expect("ARP observado");
        assert_eq!(obs.ts, 42);
        assert_eq!(obs.ethertype, 0x0806);
        assert_eq!(obs.src_mac, [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]);
        assert_eq!(obs.ttl, None);
        assert_eq!(obs.tcp_window, None);
        assert_eq!(obs.udp_port, None);
        assert_eq!(obs.raw, frame);
    }

    #[test]
    fn ipv4_extrae_ttl_y_ventana_tcp() {
        let frame = decode_hex(IPV4_TTL64_LINUX);
        let obs = observe_discovery(&frame, 7).expect("IPv4 observado");
        assert_eq!(obs.ethertype, 0x0800);
        assert_eq!(obs.ttl, Some(64));
        assert_eq!(obs.tcp_window, Some(64240));
        assert_eq!(obs.udp_port, None);
        assert!(obs.raw.is_empty(), "TCP no copia payload");
    }

    #[test]
    fn udp_de_descubrimiento_copia_payload_y_puerto() {
        let frame = decode_hex(MDNS_DEVICE_INFO);
        let obs = observe_discovery(&frame, 9).expect("mDNS observado");
        assert_eq!(obs.udp_port, Some(5353));
        assert!(!obs.raw.is_empty(), "mDNS copia payload");
        assert!(obs.raw.len() <= DISCOVERY_MAX_PAYLOAD_BYTES);
    }

    #[test]
    fn udp_ajeno_no_copia_payload() {
        let mut frame = decode_hex(MDNS_DEVICE_INFO);
        // Cambia ambos puertos UDP (14 + 20 = 34) de 5353 a 4444.
        frame[34] = 0x11;
        frame[35] = 0x5c;
        frame[36] = 0x11;
        frame[37] = 0x5c;
        let obs = observe_discovery(&frame, 9).expect("IPv4 observado");
        assert_eq!(obs.udp_port, None);
        assert!(obs.raw.is_empty());
        assert_eq!(obs.ttl, Some(64));
    }

    #[test]
    fn trama_corta_o_desconocida_es_none() {
        assert_eq!(observe_discovery(&[], 0), None);
        assert_eq!(observe_discovery(&[0u8; 13], 0), None);
        let mut ipv6 = vec![0u8; 14];
        ipv6[12] = 0x86;
        ipv6[13] = 0xdd;
        assert_eq!(observe_discovery(&ipv6, 0), None);
        let mut malformed = decode_hex(IPV4_TTL64_LINUX);
        malformed.truncate(20);
        assert_eq!(observe_discovery(&malformed, 0), None);
    }

    #[test]
    fn payload_acotado_al_techo() {
        let mut frame = decode_hex(MDNS_DEVICE_INFO);
        // Declara longitud UDP grande y rellena el payload por encima del techo.
        let udp_len = 8 + DISCOVERY_MAX_PAYLOAD_BYTES + 64;
        frame[38] = (udp_len >> 8) as u8;
        frame[39] = udp_len as u8;
        let ip_len = 20 + udp_len;
        frame[16] = (ip_len >> 8) as u8;
        frame[17] = ip_len as u8;
        frame.resize(14 + ip_len, 0xab);
        let obs = observe_discovery(&frame, 0).expect("observado");
        assert_eq!(obs.udp_port, Some(5353));
        assert_eq!(obs.raw.len(), DISCOVERY_MAX_PAYLOAD_BYTES);
    }

    #[test]
    fn canal_acotado_cuenta_descartes() {
        let pair = DiscoveryChannelPair::new();
        let frame = DiscoveryFrame {
            ts: 0,
            src_mac: [0; 6],
            ethertype: 0x0806,
            src_ip: None,
            ttl: None,
            tcp_window: None,
            udp_port: None,
            raw: Vec::new(),
        };
        for _ in 0..DISCOVERY_CHANNEL_CAPACITY {
            pair.producer.try_push(frame.clone());
        }
        assert_eq!(
            pair.channel.sent.load(Ordering::Relaxed),
            DISCOVERY_CHANNEL_CAPACITY as u64
        );
        pair.producer.try_push(frame);
        assert_eq!(pair.channel.drops.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn fixtures_publicos_se_observan() {
        let fixtures = [
            include_str!("../../sc-discover/tests/fixtures/arp-reply.hex"),
            include_str!("../../sc-discover/tests/fixtures/mdns-device-info.hex"),
            include_str!("../../sc-discover/tests/fixtures/ssdp-notify-igd.hex"),
            include_str!("../../sc-discover/tests/fixtures/wsdd-hello-camera.hex"),
            include_str!("../../sc-discover/tests/fixtures/netbios-name-status.hex"),
            include_str!("../../sc-discover/tests/fixtures/ipv4-ttl64-linux.hex"),
            include_str!("../../sc-discover/tests/fixtures/ipv4-ttl128-windows.hex"),
            include_str!("../../sc-discover/tests/fixtures/ipv4-ttl255-network.hex"),
        ];
        for hex in fixtures {
            let frame = decode_hex(hex);
            assert!(observe_discovery(&frame, 0).is_some(), "fixture observado");
        }
    }

    /// Medición manual: `cargo test -p sc-capture coste_por_paquete -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn coste_por_paquete() {
        use std::hint::black_box;
        use std::time::Instant;
        let frame = decode_hex(IPV4_TTL64_LINUX);
        let iterations = 200_000u32;
        let start = Instant::now();
        for _ in 0..iterations {
            black_box(observe_discovery(black_box(&frame), 0));
        }
        let elapsed = start.elapsed();
        println!(
            "observe_discovery: {} iteraciones, {:.1} ns/paquete",
            iterations,
            elapsed.as_nanos() as f64 / iterations as f64
        );
    }
}
