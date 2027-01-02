//! Clasificación de señales de descubrimiento en `DeviceType` y familia de SO
//! (tarea 1.4).
//!
//! Usa el mismo idioma de confianza que `sc-ot` (`Confirmed` / `Probable` /
//! `Reject`): `Confirmed` cuando el protocolo declara el tipo de forma
//! explícita (IGD, MediaRenderer, cámara ONVIF, impresora DNS-SD), `Probable`
//! cuando se infiere (modelo, NetBIOS, TTL) y `Reject` cuando no hay evidencia.
//!
//! Reglas fijas:
//! - El tipo se toma de la primera señal con evidencia, en orden: WS-D,
//!   SSDP, mDNS, NetBIOS y, por último, TTL 255 (equipo de red).
//! - El SO base viene de [`crate::fingerprint`] y es siempre `Probable`; las
//!   señales de protocolo pueden refinarlo (servidor SSDP, modelo mDNS) y los
//!   dispositivos embebidos identificados por protocolo (router IGD, cámara,
//!   impresora) fijan `Embedded`.
//! - `sources` informa las señales de protocolo presentes; TTL/TCP solo se
//!   informan cuando no hay ninguna señal de protocolo.

use crate::arp::ArpObservation;
use crate::fingerprint::{self, Fingerprint, OsFamily};
use crate::mdns::MdnsObservation;
use crate::netbios::NetbiosObservation;
use crate::ssdp::SsdpObservation;
use crate::wsdd::WsddObservation;

/// Confianza de una afirmación del clasificador (idioma de `sc-ot`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Confidence {
    /// El protocolo declara el dato de forma explícita.
    Confirmed,
    /// Inferencia a partir de una o más señales; nunca concluyente.
    Probable,
    /// Sin evidencia suficiente.
    Reject,
}

impl Confidence {
    /// Nombre canónico en minúsculas.
    pub fn as_str(self) -> &'static str {
        match self {
            Confidence::Confirmed => "confirmed",
            Confidence::Probable => "probable",
            Confidence::Reject => "reject",
        }
    }
}

/// Tipo de dispositivo normalizado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DeviceType {
    /// Sin evidencia suficiente.
    Unknown,
    /// Portátil.
    Laptop,
    /// Equipo de escritorio.
    Desktop,
    /// Impresora.
    Printer,
    /// Router o pasarela de red.
    Router,
    /// Televisor o reproductor multimedia.
    Tv,
    /// Cámara IP / videocámara en red.
    Camera,
    /// Teléfono.
    Phone,
    /// Tableta.
    Tablet,
    /// Servidor.
    Server,
    /// Otro dispositivo IoT.
    Iot,
}

impl DeviceType {
    /// Nombre canónico, igual al que viaja en el contrato (`device_type`).
    pub fn as_str(self) -> &'static str {
        match self {
            DeviceType::Unknown => "unknown",
            DeviceType::Laptop => "laptop",
            DeviceType::Desktop => "desktop",
            DeviceType::Printer => "printer",
            DeviceType::Router => "router",
            DeviceType::Tv => "tv",
            DeviceType::Camera => "camera",
            DeviceType::Phone => "phone",
            DeviceType::Tablet => "tablet",
            DeviceType::Server => "server",
            DeviceType::Iot => "iot",
        }
    }
}

/// Fuente de una señal observada.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Source {
    /// Trama ARP.
    Arp,
    /// mDNS / DNS-SD.
    Mdns,
    /// SSDP / UPnP.
    Ssdp,
    /// WS-Discovery.
    Wsdd,
    /// NetBIOS name status.
    Netbios,
    /// TTL IPv4.
    Ttl,
    /// Ventana/opciones TCP.
    Tcp,
}

impl Source {
    /// Nombre canónico en minúsculas.
    pub fn as_str(self) -> &'static str {
        match self {
            Source::Arp => "arp",
            Source::Mdns => "mdns",
            Source::Ssdp => "ssdp",
            Source::Wsdd => "wsdd",
            Source::Netbios => "netbios",
            Source::Ttl => "ttl",
            Source::Tcp => "tcp",
        }
    }
}

/// Señales observadas para un mismo dispositivo (un paquete o una entrada de
/// caché armada por `sc-agent`). El crate sigue siendo stateless: esto es solo
/// una entrada.
#[derive(Debug, Clone, Default)]
pub struct Signals {
    /// Observación ARP.
    pub arp: Option<ArpObservation>,
    /// Observación mDNS.
    pub mdns: Option<MdnsObservation>,
    /// Observación SSDP.
    pub ssdp: Option<SsdpObservation>,
    /// Observación WS-Discovery.
    pub wsdd: Option<WsddObservation>,
    /// Observación NetBIOS.
    pub netbios: Option<NetbiosObservation>,
    /// Huella TTL/ventana TCP.
    pub fingerprint: Option<Fingerprint>,
}

/// Resultado de clasificar una entrada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Classification {
    /// Tipo de dispositivo.
    pub device_type: DeviceType,
    /// Confianza del tipo (`Reject` si es `Unknown`).
    pub confidence: Confidence,
    /// Familia de SO inferida.
    pub os_family: Option<OsFamily>,
    /// Confianza del SO (siempre `Probable` cuando hay familia).
    pub os_confidence: Option<Confidence>,
    /// Señales que respaldan la clasificación, sin duplicados.
    pub sources: Vec<Source>,
    /// Nombre de host anunciado (mDNS o NetBIOS).
    pub hostname: Option<String>,
    /// Modelo anunciado por mDNS (`model=`/`mdl=`).
    pub model: Option<String>,
    /// MAC del dispositivo (NetBIOS o ARP).
    pub mac: Option<[u8; 6]>,
}

impl Default for Classification {
    fn default() -> Self {
        Classification {
            device_type: DeviceType::Unknown,
            confidence: Confidence::Reject,
            os_family: None,
            os_confidence: None,
            sources: Vec::new(),
            hostname: None,
            model: None,
            mac: None,
        }
    }
}

/// Clasifica las señales observadas. Nunca hace `panic`.
pub fn classify_signals(signals: &Signals) -> Classification {
    let mut sources = Vec::new();
    if signals.arp.is_some() {
        push_source(&mut sources, Source::Arp);
    }
    if signals.mdns.is_some() {
        push_source(&mut sources, Source::Mdns);
    }
    if signals.ssdp.is_some() {
        push_source(&mut sources, Source::Ssdp);
    }
    if signals.wsdd.is_some() {
        push_source(&mut sources, Source::Wsdd);
    }
    if signals.netbios.is_some() {
        push_source(&mut sources, Source::Netbios);
    }

    let mut device_type = DeviceType::Unknown;
    let mut confidence = Confidence::Reject;
    let mut protocol_embedded = false;

    // 1. WS-Discovery: tipos explícitos `Types`.
    if let Some(wsdd) = &signals.wsdd {
        for raw in &wsdd.types {
            let lower = raw.to_ascii_lowercase();
            let local = lower.rsplit(':').next().unwrap_or(lower.as_str());
            let (ty, embedded) = match local {
                "networkvideotransmitter" | "videotransmitter" | "camera" => {
                    (DeviceType::Camera, true)
                }
                "computer" => (DeviceType::Desktop, false),
                "printer" | "printdevice" => (DeviceType::Printer, true),
                "mediarenderer" | "mediaserver" | "tv" => (DeviceType::Tv, false),
                "router" | "gateway" => (DeviceType::Router, true),
                _ => continue,
            };
            if device_type == DeviceType::Unknown {
                device_type = ty;
                confidence = Confidence::Confirmed;
                protocol_embedded = embedded;
                break;
            }
        }
    }

    // 2. SSDP: tipo declarado en NT/ST.
    if device_type == DeviceType::Unknown {
        if let Some(ssdp) = &signals.ssdp {
            for raw in &ssdp.device_types {
                let lower = raw.to_ascii_lowercase();
                let (ty, embedded) =
                    if lower.contains("internetgatewaydevice") || lower.contains(":wandevice") {
                        (DeviceType::Router, true)
                    } else if lower.contains("mediarenderer") || lower.contains("mediaserver") {
                        (DeviceType::Tv, false)
                    } else if lower.contains("printdevice") || lower.contains("printer") {
                        (DeviceType::Printer, true)
                    } else {
                        continue;
                    };
                device_type = ty;
                confidence = Confidence::Confirmed;
                protocol_embedded = embedded;
                break;
            }
        }
    }

    // 3. mDNS: servicios DNS-SD y modelo TXT.
    if device_type == DeviceType::Unknown {
        if let Some(mdns) = &signals.mdns {
            let printer_service = mdns.services.iter().any(|svc| {
                let s = svc.as_str();
                s.starts_with("_ipp")
                    || s.starts_with("_pdl-datastream")
                    || s.starts_with("_printer")
            });
            if printer_service {
                device_type = DeviceType::Printer;
                confidence = Confidence::Confirmed;
                protocol_embedded = true;
            } else if let Some(model) = &mdns.model {
                if let Some(ty) = type_from_model(model) {
                    device_type = ty;
                    confidence = Confidence::Confirmed;
                }
            }
            if device_type == DeviceType::Unknown
                && mdns.services.iter().any(|svc| {
                    svc.starts_with("_googlecast")
                        || svc.starts_with("_airplay")
                        || svc.starts_with("_raop")
                        || svc.starts_with("_smarttv")
                })
            {
                device_type = DeviceType::Tv;
                confidence = Confidence::Probable;
            }
        }
    }

    // 4. NetBIOS: estación de trabajo `<00>` o servidor de archivos `<20>`.
    if device_type == DeviceType::Unknown {
        if let Some(nb) = &signals.netbios {
            if nb
                .names
                .iter()
                .any(|n| matches!(n.suffix, 0x00 | 0x20) && !n.group)
            {
                device_type = DeviceType::Desktop;
                confidence = Confidence::Probable;
            }
        }
    }

    // Huella pasiva de SO (siempre `Probable`).
    let fp_guess = signals.fingerprint.as_ref().and_then(fingerprint::classify);
    let mut os_family = fp_guess.as_ref().map(|g| g.family);

    // 5. Sin protocolo: TTL 255 indica equipo de red.
    if device_type == DeviceType::Unknown {
        if let Some(guess) = &fp_guess {
            if guess.family == OsFamily::Network {
                device_type = DeviceType::Router;
                confidence = Confidence::Probable;
            }
        }
    }

    // Refinamiento del SO por señales de protocolo.
    if let Some(ssdp) = &signals.ssdp {
        if let Some(server) = &ssdp.server {
            let lower = server.to_ascii_lowercase();
            if lower.starts_with("linux") {
                os_family = Some(OsFamily::Linux);
            } else if lower.starts_with("windows") {
                os_family = Some(OsFamily::Windows);
            } else if lower.starts_with("darwin") || lower.starts_with("mac os") {
                os_family = Some(OsFamily::MacOs);
            }
        }
    }
    if let Some(mdns) = &signals.mdns {
        let model_os = mdns.model.as_deref().and_then(os_from_model);
        if let Some(os) = model_os {
            os_family = Some(os);
        } else if mdns
            .services
            .iter()
            .any(|svc| svc.starts_with("_device-info"))
        {
            os_family = Some(OsFamily::MacOs);
        }
    }
    if protocol_embedded {
        os_family = Some(OsFamily::Embedded);
    }

    // Sin señales de protocolo, TTL/TCP son la fuente visible.
    if sources.is_empty() {
        if let Some(guess) = &fp_guess {
            match guess.basis {
                fingerprint::FingerprintBasis::Ttl | fingerprint::FingerprintBasis::TtlAndTcp => {
                    push_source(&mut sources, Source::Ttl)
                }
                fingerprint::FingerprintBasis::Tcp => push_source(&mut sources, Source::Tcp),
            }
        }
    }

    let hostname = signals
        .mdns
        .as_ref()
        .and_then(|m| m.hostname.clone())
        .or_else(|| {
            signals.netbios.as_ref().and_then(|nb| {
                nb.names
                    .iter()
                    .find(|n| matches!(n.suffix, 0x00 | 0x20) && !n.group)
                    .map(|n| n.name.clone())
            })
        });
    let model = signals.mdns.as_ref().and_then(|m| m.model.clone());
    let mac = signals
        .netbios
        .as_ref()
        .and_then(|nb| nb.mac)
        .or_else(|| signals.arp.as_ref().map(|a| a.sender_mac));

    Classification {
        device_type,
        confidence,
        os_family,
        os_confidence: os_family.map(|_| Confidence::Probable),
        sources,
        hostname,
        model,
        mac,
    }
}

/// Extrae las señales de una trama Ethernet capturada y la clasifica.
///
/// Despacha por EtherType (`0x0806` ARP, `0x0800` IPv4) y, para UDP, por
/// puerto de origen o destino (5353 mDNS, 1900 SSDP, 3702 WS-D, 137 NetBIOS).
/// Tramas desconocidas o malformadas devuelven la clasificación vacía.
pub fn classify_frame(frame: &[u8]) -> Classification {
    if frame.len() < 14 {
        return Classification::default();
    }
    let ethertype = u16::from_be_bytes([frame[12], frame[13]]);
    let mut signals = Signals::default();

    if ethertype == 0x0806 {
        if let Ok(Some(obs)) = crate::arp::decode(frame) {
            signals.arp = Some(obs);
        }
        return classify_signals(&signals);
    }
    if ethertype != 0x0800 {
        return Classification::default();
    }

    let ip = &frame[14..];
    signals.fingerprint = fingerprint::from_ipv4_header(ip);
    if ip.len() >= 20 && ip[0] >> 4 == 4 && ip[9] == 17 {
        let ihl = (ip[0] & 0x0F) as usize * 4;
        if ihl >= 20 && ip.len() >= ihl + 8 {
            let udp = &ip[ihl..];
            let sport = u16::from_be_bytes([udp[0], udp[1]]);
            let dport = u16::from_be_bytes([udp[2], udp[3]]);
            let udp_len = u16::from_be_bytes([udp[4], udp[5]]) as usize;
            if udp_len >= 8 && udp_len <= udp.len() {
                let payload = &udp[8..udp_len];
                let matches = |port: u16| sport == port || dport == port;
                if matches(5353) {
                    if let Ok(Some(obs)) = crate::mdns::decode(payload) {
                        signals.mdns = Some(obs);
                    }
                } else if matches(1900) {
                    if let Ok(Some(obs)) = crate::ssdp::decode(payload) {
                        signals.ssdp = Some(obs);
                    }
                } else if matches(3702) {
                    if let Ok(Some(obs)) = crate::wsdd::decode(payload) {
                        signals.wsdd = Some(obs);
                    }
                } else if matches(137) {
                    if let Ok(Some(obs)) = crate::netbios::decode(payload) {
                        signals.netbios = Some(obs);
                    }
                }
            }
        }
    }
    classify_signals(&signals)
}

fn push_source(sources: &mut Vec<Source>, source: Source) {
    if !sources.contains(&source) {
        sources.push(source);
    }
}

fn type_from_model(model: &str) -> Option<DeviceType> {
    let lower = model.to_ascii_lowercase();
    if lower.starts_with("macbook") {
        Some(DeviceType::Laptop)
    } else if lower.starts_with("imac")
        || lower.starts_with("macmini")
        || lower.starts_with("macpro")
        || lower.starts_with("macstudio")
    {
        Some(DeviceType::Desktop)
    } else if lower.starts_with("iphone") {
        Some(DeviceType::Phone)
    } else if lower.starts_with("ipad") {
        Some(DeviceType::Tablet)
    } else if lower.starts_with("appletv") || lower.starts_with("apple tv") {
        Some(DeviceType::Tv)
    } else {
        None
    }
}

fn os_from_model(model: &str) -> Option<OsFamily> {
    let lower = model.to_ascii_lowercase();
    if lower.starts_with("macbook")
        || lower.starts_with("imac")
        || lower.starts_with("macmini")
        || lower.starts_with("macpro")
        || lower.starts_with("macstudio")
    {
        Some(OsFamily::MacOs)
    } else if lower.starts_with("iphone")
        || lower.starts_with("ipad")
        || lower.starts_with("ipod")
        || lower.starts_with("appletv")
        || lower.starts_with("apple tv")
    {
        Some(OsFamily::Ios)
    } else if lower.contains("android") {
        Some(OsFamily::Android)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::decode_hex;

    macro_rules! fixture_class {
        ($file:literal) => {{
            let frame = decode_hex(include_str!(concat!("../tests/fixtures/", $file)));
            classify_frame(&frame)
        }};
    }

    #[test]
    fn fixtures_tipo_y_so() {
        let c = fixture_class!("arp-reply.hex");
        assert_eq!(c.device_type, DeviceType::Unknown);
        assert_eq!(c.confidence, Confidence::Reject);
        assert_eq!(c.os_family, None);
        assert_eq!(c.sources, vec![Source::Arp]);
        assert_eq!(c.mac, Some([0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]));

        let c = fixture_class!("mdns-device-info.hex");
        assert_eq!(c.device_type, DeviceType::Laptop);
        assert_eq!(c.confidence, Confidence::Confirmed);
        assert_eq!(c.os_family, Some(OsFamily::MacOs));
        assert_eq!(c.sources, vec![Source::Mdns]);
        assert_eq!(c.hostname.as_deref(), Some("MacBook-Pro"));
        assert_eq!(c.model.as_deref(), Some("MacBookPro15,1"));

        let c = fixture_class!("mdns-printer.hex");
        assert_eq!(c.device_type, DeviceType::Printer);
        assert_eq!(c.confidence, Confidence::Confirmed);
        assert_eq!(c.os_family, Some(OsFamily::Embedded));
        assert_eq!(c.hostname.as_deref(), Some("HP-LaserJet-1020"));
        assert_eq!(c.model.as_deref(), Some("HP LaserJet 1020"));

        let c = fixture_class!("ssdp-notify-igd.hex");
        assert_eq!(c.device_type, DeviceType::Router);
        assert_eq!(c.confidence, Confidence::Confirmed);
        assert_eq!(c.os_family, Some(OsFamily::Embedded));
        assert_eq!(c.sources, vec![Source::Ssdp]);

        let c = fixture_class!("ssdp-response-mediarenderer.hex");
        assert_eq!(c.device_type, DeviceType::Tv);
        assert_eq!(c.confidence, Confidence::Confirmed);
        assert_eq!(c.os_family, Some(OsFamily::Linux));

        let c = fixture_class!("wsdd-hello-camera.hex");
        assert_eq!(c.device_type, DeviceType::Camera);
        assert_eq!(c.confidence, Confidence::Confirmed);
        assert_eq!(c.os_family, Some(OsFamily::Embedded));
        assert_eq!(c.sources, vec![Source::Wsdd]);

        let c = fixture_class!("wsdd-announce.hex");
        assert_eq!(c.device_type, DeviceType::Desktop);
        assert_eq!(c.confidence, Confidence::Confirmed);
        assert_eq!(c.os_family, Some(OsFamily::Windows));

        let c = fixture_class!("netbios-name-status.hex");
        assert_eq!(c.device_type, DeviceType::Desktop);
        assert_eq!(c.confidence, Confidence::Probable);
        assert_eq!(c.os_family, Some(OsFamily::Windows));
        assert_eq!(c.sources, vec![Source::Netbios]);
        assert_eq!(c.hostname.as_deref(), Some("WORKSTATION"));
        assert_eq!(c.mac, Some([0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]));

        let c = fixture_class!("ipv4-ttl64-linux.hex");
        assert_eq!(c.device_type, DeviceType::Unknown);
        assert_eq!(c.os_family, Some(OsFamily::Linux));
        assert_eq!(c.os_confidence, Some(Confidence::Probable));
        assert_eq!(c.sources, vec![Source::Ttl]);

        let c = fixture_class!("ipv4-ttl128-windows.hex");
        assert_eq!(c.device_type, DeviceType::Unknown);
        assert_eq!(c.os_family, Some(OsFamily::Windows));
        assert_eq!(c.sources, vec![Source::Ttl]);

        let c = fixture_class!("ipv4-ttl255-network.hex");
        assert_eq!(c.device_type, DeviceType::Router);
        assert_eq!(c.confidence, Confidence::Probable);
        assert_eq!(c.os_family, Some(OsFamily::Network));
        assert_eq!(c.sources, vec![Source::Ttl]);
    }

    #[test]
    fn sin_senales_es_desconocido() {
        let c = classify_signals(&Signals::default());
        assert_eq!(c.device_type, DeviceType::Unknown);
        assert_eq!(c.confidence, Confidence::Reject);
        assert_eq!(c.os_family, None);
        assert!(c.sources.is_empty());
        assert_eq!(c, Classification::default());
    }

    #[test]
    fn tramas_cortas_o_raras_no_hacen_panico() {
        assert_eq!(classify_frame(&[]), Classification::default());
        assert_eq!(classify_frame(&[0u8; 13]), Classification::default());
        let mut eth = vec![0u8; 14];
        eth[12] = 0x86;
        eth[13] = 0xdd;
        assert_eq!(classify_frame(&eth), Classification::default());
    }

    #[test]
    fn nombres_canonicos() {
        assert_eq!(DeviceType::Laptop.as_str(), "laptop");
        assert_eq!(DeviceType::Unknown.as_str(), "unknown");
        assert_eq!(Confidence::Confirmed.as_str(), "confirmed");
        assert_eq!(Confidence::Reject.as_str(), "reject");
        assert_eq!(Source::Wsdd.as_str(), "wsdd");
        assert_eq!(OsFamily::MacOs.as_str(), "macos");
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(256))]
        #[test]
        fn arbitrario_sin_panico(data in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..=2048)) {
            let c = classify_frame(&data);
            proptest::prop_assert!(!c.device_type.as_str().is_empty());
        }
    }
}
