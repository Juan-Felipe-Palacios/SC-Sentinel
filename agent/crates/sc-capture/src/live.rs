// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

use crate::channel::CaptureChannel;
#[cfg(feature = "live")]
use crate::channel::CaptureChannelPair;
#[cfg(feature = "live")]
use crate::discovery::{observe_discovery, DiscoveryChannelPair, DiscoveryProducer};
use crate::flow::LocalIpSet;
use crate::CaptureError;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::Receiver;
use std::sync::Arc;

/// Captura en vivo con un conjunto de IPs locales fijo. Se conserva para
/// tests y llamadas existentes; el daemon usa `run_live_with_updates` para
/// recibir los refrescos del monitor.
#[cfg(feature = "live")]
pub fn run_live(iface: &str, local: LocalIpSet) -> Result<CaptureChannel, CaptureError> {
    let (_tx, updates) = std::sync::mpsc::channel();
    run_live_with_updates(
        iface,
        local,
        updates,
        Arc::new(AtomicBool::new(false)),
        None,
    )
}

/// Captura en vivo que consume actualizaciones de IPs locales sin bloquear.
///
/// La interfaz se abre en el hilo llamante para devolver el error de
/// configuración antes de arrancar el hilo de lectura. Ese hilo es el único
/// dueño de `local`; en cada paquete revisa si el monitor dejó un conjunto
/// nuevo. `try_recv` no espera y no hay lock en la ruta caliente.
#[cfg(feature = "live")]
pub fn run_live_with_updates(
    iface: &str,
    local: LocalIpSet,
    updates: Receiver<LocalIpSet>,
    updates_dirty: Arc<AtomicBool>,
    ot_hmac_key: Option<Vec<u8>>,
) -> Result<CaptureChannel, CaptureError> {
    run_live_with_discovery(iface, local, updates, updates_dirty, ot_hmac_key, false)
}

/// Igual que `run_live_with_updates`, con el gancho de descubrimiento
/// activable (tarea 2.1). Con descubrimiento activo el filtro del kernel
/// incluye ARP además de IPv4/IPv6.
#[cfg(feature = "live")]
pub fn run_live_with_discovery(
    iface: &str,
    mut local: LocalIpSet,
    updates: Receiver<LocalIpSet>,
    updates_dirty: Arc<AtomicBool>,
    ot_hmac_key: Option<Vec<u8>>,
    discovery_enabled: bool,
) -> Result<CaptureChannel, CaptureError> {
    use crate::parser::PacketParser;
    use std::sync::atomic::Ordering;
    use std::thread;
    use tokio::sync::mpsc::error::TrySendError;

    let pair = CaptureChannelPair::new();
    let mut discovery_channel = None;
    let discovery_producer: Option<DiscoveryProducer> = if discovery_enabled {
        let dpair = DiscoveryChannelPair::new();
        discovery_channel = Some(dpair.channel);
        Some(dpair.producer)
    } else {
        None
    };
    let rx = pair.channel.rx;
    let drops = pair.channel.drops.clone();
    let sent = pair.channel.sent.clone();
    let packets_seen = pair.channel.packets_seen.clone();
    let parse_errors = pair.channel.parse_errors.clone();
    let producer = pair.producer;

    // Copias para el hilo lector: el canal devuelto conserva las originales.
    let thread_packets_seen = packets_seen.clone();
    let thread_parse_errors = parse_errors.clone();
    let mut parser = PacketParser::new(ot_hmac_key);

    // Acepta nombre de dispositivo o su descripción ("Ethernet", "Wi-Fi"…).
    let device = pcap::Device::list()
        .map_err(|e| CaptureError::OpenFailure(e.to_string()))?
        .into_iter()
        .find(|d| d.name == iface || d.desc.as_deref() == Some(iface))
        .ok_or(CaptureError::InterfaceNotFound)?;

    let mut capture = pcap::Capture::from_device(device)
        .map_err(|e| CaptureError::OpenFailure(e.to_string()))?
        .promisc(true)
        .snaplen(65_535)
        .buffer_size(64 * 1024 * 1024)
        .immediate_mode(true)
        // Timeout del read: es lo que permite reaccionar al cierre del canal.
        .timeout(1_000)
        .open()
        .map_err(|e| CaptureError::OpenFailure(e.to_string()))?;

    // El parser solo entiende IPv4/IPv6; filtrar en el kernel ahorra ring y CPU.
    // Con descubrimiento activo se necesita también ARP (tarea 2.1).
    let bpf = if discovery_enabled {
        "arp or ip or ip6"
    } else {
        "ip or ip6"
    };
    capture
        .filter(bpf, true)
        .map_err(|e| CaptureError::OpenFailure(e.to_string()))?;

    thread::spawn(move || {
        loop {
            // El monitor solo activa la bandera cuando cambió el conjunto.
            // `swap` es una operación atómica barata; el canal no se toca en
            // el caso normal, ni siquiera con tráfico sostenido.
            if updates_dirty.swap(false, Ordering::Acquire) {
                while let Ok(updated) = updates.try_recv() {
                    local = updated;
                }
            }

            match capture.next_packet() {
                Ok(packet) => {
                    thread_packets_seen.fetch_add(1, Ordering::Relaxed);
                    let ts = timestamp_ns(
                        packet.header.ts.tv_sec as i64,
                        packet.header.ts.tv_usec as i64,
                    );
                    match parser.parse(&local, packet.data, ts) {
                        Ok((Some(update), _ot)) => {
                            match producer.try_push(update) {
                                Ok(()) => {}
                                // Contados como drop dentro del canal.
                                Err(TrySendError::Full(_)) => {}
                                Err(TrySendError::Closed(_)) => break,
                            }
                        }
                        Ok((None, _)) => {}
                        // Se publica vía health (§9): paquetes que el parser rechazó.
                        Err(_) => {
                            thread_parse_errors.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    if let Some(dp) = &discovery_producer {
                        if let Some(frame) = observe_discovery(packet.data, ts) {
                            dp.try_push(frame);
                        }
                    }
                }
                // Sin paquetes en la ventana del timeout: normal, seguimos.
                Err(pcap::Error::TimeoutExpired) => {}
                Err(error) => {
                    tracing::error!(%error, "captura live: error de lectura");
                    break;
                }
            }
        }
    });

    Ok(CaptureChannel {
        rx,
        drops,
        sent,
        packets_seen,
        parse_errors,
        discovery: discovery_channel,
    })
}

/// Sin la feature `live` el daemon sigue compilando, pero no captura.
#[cfg(not(feature = "live"))]
pub fn run_live(_iface: &str, _local: LocalIpSet) -> Result<CaptureChannel, CaptureError> {
    Err(CaptureError::Runtime(
        "captura live no compilada: recompilar con --features live".to_string(),
    ))
}

#[cfg(not(feature = "live"))]
pub fn run_live_with_updates(
    _iface: &str,
    _local: LocalIpSet,
    _updates: Receiver<LocalIpSet>,
    _updates_dirty: Arc<AtomicBool>,
    _ot_hmac_key: Option<Vec<u8>>,
) -> Result<CaptureChannel, CaptureError> {
    Err(CaptureError::Runtime(
        "captura live no compilada: recompilar con --features live".to_string(),
    ))
}

#[cfg(not(feature = "live"))]
pub fn run_live_with_discovery(
    _iface: &str,
    _local: LocalIpSet,
    _updates: Receiver<LocalIpSet>,
    _updates_dirty: Arc<AtomicBool>,
    _ot_hmac_key: Option<Vec<u8>>,
    _discovery_enabled: bool,
) -> Result<CaptureChannel, CaptureError> {
    Err(CaptureError::Runtime(
        "captura live no compilada: recompilar con --features live".to_string(),
    ))
}

/// Interfaces disponibles para `--interface` (nombre y descripción).
#[cfg(feature = "live")]
pub fn list_interfaces() -> Result<Vec<String>, CaptureError> {
    let devices = pcap::Device::list().map_err(|e| CaptureError::OpenFailure(e.to_string()))?;
    Ok(devices
        .into_iter()
        .map(|d| match d.desc {
            Some(desc) => format!("{} ({})", d.name, desc),
            None => d.name,
        })
        .collect())
}

#[cfg(not(feature = "live"))]
pub fn list_interfaces() -> Result<Vec<String>, CaptureError> {
    Err(CaptureError::Runtime(
        "captura live no compilada: recompilar con --features live".to_string(),
    ))
}

/// IPs locales de la interfaz (necesarias para que `parse_packet` acepte el tráfico).
#[cfg(feature = "live")]
pub fn local_ips_for_interface(iface: &str) -> Result<LocalIpSet, CaptureError> {
    let device = pcap::Device::list()
        .map_err(|e| CaptureError::OpenFailure(e.to_string()))?
        .into_iter()
        .find(|d| d.name == iface || d.desc.as_deref() == Some(iface))
        .ok_or(CaptureError::InterfaceNotFound)?;
    let ips: Vec<std::net::IpAddr> = device.addresses.iter().map(|a| a.addr).collect();
    Ok(LocalIpSet::from_config(&ips))
}

#[cfg(not(feature = "live"))]
pub fn local_ips_for_interface(_iface: &str) -> Result<LocalIpSet, CaptureError> {
    Err(CaptureError::Runtime(
        "captura live no compilada: recompilar con --features live".to_string(),
    ))
}

#[cfg(feature = "live")]
fn timestamp_ns(secs: i64, micros: i64) -> i64 {
    secs * 1_000_000_000 + micros * 1_000
}

#[cfg(all(test, feature = "live"))]
mod tests {
    use super::*;

    #[test]
    fn interfaz_inexistente_es_error_de_interfaz() {
        // No toca hardware: la búsqueda falla antes de abrir la captura.
        match run_live("interfaz-que-no-existe-12345", LocalIpSet::default()) {
            Ok(_) => panic!("no debería abrir una interfaz inexistente"),
            Err(error) => assert!(matches!(
                error,
                CaptureError::InterfaceNotFound | CaptureError::OpenFailure(_)
            )),
        }
    }

    #[test]
    fn timestamp_usa_nanosegundos() {
        assert_eq!(timestamp_ns(2, 500_000), 2_500_000_000);
    }
}
