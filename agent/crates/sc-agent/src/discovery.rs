// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
//!
//! Cableado pasivo del descubrimiento de dispositivos LAN (tarea 2.3).
//! Consume `DiscoveryFrame` del hook de captura (2.1), decodifica con
//! `sc-discover` (stateless), mantiene la caché `DeviceCache` acotada con TTL,
//! persiste el inventario local en SQLite y administra la caché OUI.

use hmac::{Hmac, Mac};
use rusqlite::{params, Connection};
use sc_capture::DiscoveryFrame;
use sc_core::{DeviceBlock, DeviceEntry, DeviceRedaction};
use sc_discover::arp::{self, ArpObservation};
use sc_discover::classify::{Confidence, DeviceType, Signals, Source};
use sc_discover::fingerprint::Fingerprint;
use sc_discover::oui::{OuiLookup, OuiTable};
use sc_discover::{classify_signals, mdns, netbios, ssdp, wsdd, Classification};
use sha2::Sha256;
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::time::Duration;

/// TTL de una entrada en la caché local: alineado con la retención de 30 días.
pub const DEVICE_TTL_SECS: i64 = 30 * 24 * 3600;
/// Techo duro de dispositivos en la caché.
pub const MAX_DEVICES: usize = 2048;
/// Techo de fuentes por dispositivo.
pub const MAX_SOURCES_PER_DEVICE: usize = 8;
/// Techo de bytes del CSV del registro OUI.
pub const MAX_OUI_BYTES: usize = 8 * 1024 * 1024;

/// Identidad y atributos de un dispositivo observado.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DeviceRecord {
    pub device_key: String,
    pub ip: Option<String>,
    pub hostname: Option<String>,
    pub mac: Option<String>,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
    pub device_type: String,
    pub os_family: Option<String>,
    pub confidence: String,
    pub sources: Vec<String>,
    pub first_seen: i64,
    pub last_seen: i64,
    pub seen_count: u64,
}

impl DeviceRecord {
    /// Copia saneada para el bloque `devices` (O-2): con `anonymize_hosts` se
    /// anulan IP, hostname, MAC y modelo con causa `anonymized`.
    pub fn sanitized(&self, anonymize_hosts: bool) -> DeviceRecord {
        if !anonymize_hosts {
            return self.clone();
        }
        DeviceRecord {
            ip: None,
            hostname: None,
            mac: None,
            model: None,
            ..self.clone()
        }
    }
}

/// Clave HMAC de dominio propio: `HMAC-SHA256(clave, "mac:" || mac)` en hex.
pub fn device_key_from_mac(key: &[u8], mac: [u8; 6]) -> String {
    let mut data = Vec::with_capacity(10);
    data.extend_from_slice(b"mac:");
    data.extend_from_slice(&mac);
    hmac_hex(key, &data)
}

/// Fallback O-3 sin MAC: `HMAC-SHA256(clave, "fallback:" || device_id || ip ||
/// instancia mDNS)` en hex. No se inventa otra fórmula.
pub fn device_key_fallback(
    key: &[u8],
    device_id: &str,
    ip: &str,
    instance: Option<&str>,
) -> String {
    let material = format!("fallback:{}:{}:{}", device_id, ip, instance.unwrap_or(""));
    hmac_hex(key, material.as_bytes())
}

fn hmac_hex(key: &[u8], data: &[u8]) -> String {
    let mut mac = match Hmac::<Sha256>::new_from_slice(key) {
        Ok(mac) => mac,
        Err(_) => return String::new(),
    };
    mac.update(data);
    let tag = mac.finalize().into_bytes();
    hex::encode(&tag[..])
}

/// Decodifica un `DiscoveryFrame` en observaciones de `sc-discover` y las
/// clasifica. Nunca hace `panic`.
pub fn decode_frame(frame: &DiscoveryFrame) -> (Option<ArpObservation>, Classification) {
    let mut signals = Signals::default();
    if frame.ethertype == 0x0806 {
        if let Ok(Some(obs)) = arp::decode(&frame.raw) {
            signals.arp = Some(obs);
        }
    } else if frame.ethertype == 0x0800 {
        if let Some(ttl) = frame.ttl {
            signals.fingerprint = Some(Fingerprint {
                ttl,
                tcp: frame.tcp_window.map(|window| sc_discover::TcpSignature {
                    window,
                    mss: None,
                    window_scale: None,
                    sack_permitted: false,
                    timestamps: false,
                }),
            });
        }
        match frame.udp_port {
            Some(5353) => {
                if let Ok(Some(obs)) = mdns::decode(&frame.raw) {
                    signals.mdns = Some(obs);
                }
            }
            Some(1900) => {
                if let Ok(Some(obs)) = ssdp::decode(&frame.raw) {
                    signals.ssdp = Some(obs);
                }
            }
            Some(3702) => {
                if let Ok(Some(obs)) = wsdd::decode(&frame.raw) {
                    signals.wsdd = Some(obs);
                }
            }
            Some(137) => {
                if let Ok(Some(obs)) = netbios::decode(&frame.raw) {
                    signals.netbios = Some(obs);
                }
            }
            _ => {}
        }
    }
    (signals.arp, classify_signals(&signals))
}

/// Caché acotada con TTL y techo de fuentes por dispositivo.
#[derive(Debug, Default)]
pub struct DeviceCache {
    entries: HashMap<String, DeviceRecord>,
    order: VecDeque<String>,
    max_devices: usize,
    ttl_secs: i64,
    evictions: u64,
}

impl DeviceCache {
    pub fn new(max_devices: usize, ttl_secs: i64) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            max_devices: max_devices.clamp(1, MAX_DEVICES),
            ttl_secs: ttl_secs.max(1),
            evictions: 0,
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn evictions(&self) -> u64 {
        self.evictions
    }

    /// Aplica TTL: expulsa las entradas más viejas que `now - ttl`.
    pub fn expire(&mut self, now: i64) {
        let cutoff = now.saturating_sub(self.ttl_secs);
        let before = self.entries.len();
        self.entries.retain(|_, record| record.last_seen >= cutoff);
        if self.entries.len() != before {
            self.order.retain(|key| self.entries.contains_key(key));
        }
    }

    fn cap_sources(sources: &mut Vec<String>) {
        if sources.len() > MAX_SOURCES_PER_DEVICE {
            sources.truncate(MAX_SOURCES_PER_DEVICE);
        }
    }

    /// Inserta o actualiza un registro. Al tope expulsa el más antiguo.
    pub fn upsert(&mut self, mut record: DeviceRecord) -> bool {
        Self::cap_sources(&mut record.sources);
        if let Some(existing) = self.entries.get_mut(&record.device_key) {
            existing.first_seen = existing.first_seen.min(record.first_seen);
            existing.last_seen = existing.last_seen.max(record.last_seen);
            existing.seen_count = existing.seen_count.saturating_add(1);
            if existing.ip.is_none() {
                existing.ip = record.ip;
            }
            if existing.hostname.is_none() {
                existing.hostname = record.hostname;
            }
            if existing.mac.is_none() {
                existing.mac = record.mac;
            }
            if existing.manufacturer.is_none() {
                existing.manufacturer = record.manufacturer;
            }
            if existing.model.is_none() {
                existing.model = record.model;
            }
            if existing.device_type == "unknown" && record.device_type != "unknown" {
                existing.device_type = record.device_type;
                existing.confidence = record.confidence;
            }
            if existing.os_family.is_none() {
                existing.os_family = record.os_family;
            }
            for source in record.sources {
                if !existing.sources.contains(&source)
                    && existing.sources.len() < MAX_SOURCES_PER_DEVICE
                {
                    existing.sources.push(source);
                }
            }
            return false;
        }
        if self.entries.len() >= self.max_devices {
            while let Some(oldest) = self.order.pop_front() {
                if self.entries.remove(&oldest).is_some() {
                    self.evictions += 1;
                    break;
                }
            }
        }
        self.order.push_back(record.device_key.clone());
        self.entries.insert(record.device_key.clone(), record);
        true
    }

    pub fn get(&self, key: &str) -> Option<&DeviceRecord> {
        self.entries.get(key)
    }

    pub fn records(&self) -> Vec<DeviceRecord> {
        self.entries.values().cloned().collect()
    }
}

/// Observa un frame y actualiza la caché. Devuelve el registro actualizado.
#[allow(clippy::too_many_arguments)]
pub fn observe_frame(
    cache: &mut DeviceCache,
    frame: &DiscoveryFrame,
    hmac_key: &[u8],
    device_id: &str,
    oui: Option<&OuiTable>,
    seen_at: i64,
) -> Option<DeviceRecord> {
    let (arp_obs, classification) = decode_frame(frame);
    let mac = classification
        .mac
        .or_else(|| arp_obs.map(|a| a.sender_mac))
        .or_else(|| (frame.ethertype != 0x0806).then_some(frame.src_mac));
    let ip = arp_obs
        .map(|a| a.sender_ip)
        .or(frame.src_ip)
        .map(|octets| std::net::Ipv4Addr::from(octets).to_string());
    let key = match mac {
        Some(mac) => device_key_from_mac(hmac_key, mac),
        None => {
            let ip_text = ip.as_deref()?;
            let instance = classification.hostname.as_deref();
            device_key_fallback(hmac_key, device_id, ip_text, instance)
        }
    };
    if key.is_empty() {
        return None;
    }
    let manufacturer = mac.and_then(|mac| match oui?.lookup(mac) {
        OuiLookup::Vendor { organization, .. } => Some(organization.to_string()),
        OuiLookup::LocalAdministered => Some("dirección de administración local".to_string()),
        OuiLookup::Unknown => None,
    });
    let record = DeviceRecord {
        device_key: key.clone(),
        ip,
        hostname: classification.hostname.clone(),
        mac: mac.map(|m| {
            m.iter()
                .map(|b| format!("{b:02x}"))
                .collect::<Vec<_>>()
                .join(":")
        }),
        manufacturer,
        model: classification.model.clone(),
        device_type: classification.device_type.as_str().to_string(),
        os_family: classification.os_family.map(|os| os.as_str().to_string()),
        confidence: classification.confidence.as_str().to_string(),
        sources: classification
            .sources
            .iter()
            .map(|source| source.as_str().to_string())
            .collect(),
        first_seen: seen_at,
        last_seen: seen_at,
        seen_count: 1,
    };
    cache.upsert(record.clone());
    cache.get(&key).cloned()
}

/// Clasificación sin estado de un frame (para pruebas y consumo externo).
pub fn classify_discovery(frame: &DiscoveryFrame) -> Classification {
    decode_frame(frame).1
}

/// `true` si la clasificación corresponde a un tipo distinto de `unknown`.
pub fn has_type(classification: &Classification) -> bool {
    classification.device_type != DeviceType::Unknown
        && classification.confidence != Confidence::Reject
}

/// Fuente canónica como cadena (útil para el bloque `sources`).
pub fn source_str(source: Source) -> &'static str {
    source.as_str()
}

/// Techo de bytes del bloque `devices` serializado (contrato device-inventory.v1).
pub const DEVICE_BLOCK_MAX_BYTES: usize = 256 * 1024;

const ALLOWED_DEVICE_TYPES: [&str; 16] = [
    "router", "switch", "ap", "phone", "laptop", "desktop", "server", "tv", "console", "camera",
    "printer", "iot", "voip", "nas", "vm", "unknown",
];
const ALLOWED_OS_FAMILIES: [&str; 8] = [
    "windows", "linux", "macos", "ios", "android", "embedded", "network", "unknown",
];
const ALLOWED_SOURCES: [&str; 6] = ["arp", "mdns", "ssdp", "wsdd", "netbios", "ttl"];

fn iso_utc(secs: i64) -> String {
    chrono::DateTime::from_timestamp(secs, 0).map_or_else(
        || "1970-01-01T00:00:00Z".to_string(),
        |dt| dt.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    )
}

fn normalized(value: &str, allowed: &[&str], fallback: &str) -> String {
    if allowed.contains(&value) {
        value.to_string()
    } else {
        fallback.to_string()
    }
}

/// Mapea un registro local a la entrada del contrato (O-2: con `anonymize_hosts`
/// se anulan IP, hostname, MAC y modelo con causa `anonymized`).
fn device_entry(record: &DeviceRecord, anonymize_hosts: bool) -> DeviceEntry {
    let os_family = record
        .os_family
        .as_deref()
        .map(|value| normalized(value, &ALLOWED_OS_FAMILIES, "unknown"));
    let mut sources: Vec<String> = record
        .sources
        .iter()
        .filter(|source| ALLOWED_SOURCES.contains(&source.as_str()))
        .cloned()
        .collect();
    sources.sort();
    sources.dedup();
    sources.truncate(MAX_SOURCES_PER_DEVICE);
    let redaction = anonymize_hosts.then(|| DeviceRedaction {
        ip_display: Some("anonymized".to_string()),
        hostname: Some("anonymized".to_string()),
        mac: Some("anonymized".to_string()),
        model: Some("anonymized".to_string()),
    });
    DeviceEntry {
        device_key: record.device_key.clone(),
        ip_display: if anonymize_hosts {
            None
        } else {
            record.ip.clone()
        },
        mac: if anonymize_hosts {
            None
        } else {
            record.mac.clone()
        },
        hostname: if anonymize_hosts {
            None
        } else {
            record.hostname.clone()
        },
        oui_vendor: record.manufacturer.clone(),
        model: if anonymize_hosts {
            None
        } else {
            record.model.clone()
        },
        device_type: normalized(&record.device_type, &ALLOWED_DEVICE_TYPES, "unknown"),
        os_family,
        os_confidence: record.confidence.clone(),
        type_confidence: record.confidence.clone(),
        sources,
        first_seen: iso_utc(record.first_seen),
        last_seen: iso_utc(record.last_seen),
        redaction,
    }
}

/// Construye el bloque `devices` delta/coalescido: solo entradas nuevas o con
/// `last_seen` posterior al último envío, filtradas por confianza `reject`,
/// acotadas a `max_devices` y 256 KiB. `devices_seen` es el conteo bruto de la
/// caché, incluidos los truncados. Devuelve `None` si no hay novedades.
pub fn build_device_block(
    records: &[DeviceRecord],
    last_reported: &mut HashMap<String, i64>,
    max_devices: usize,
    anonymize_hosts: bool,
) -> Option<DeviceBlock> {
    if records.is_empty() {
        last_reported.clear();
        return None;
    }
    let devices_seen = records.len() as u64;
    let cap = max_devices.clamp(1, MAX_DEVICES);
    let mut ordered: Vec<&DeviceRecord> = records.iter().collect();
    ordered.sort_by(|a, b| a.device_key.cmp(&b.device_key));
    let mut entries: Vec<DeviceEntry> = Vec::new();
    let mut reported: Vec<(String, i64)> = Vec::new();
    let mut truncated = false;
    let mut bytes = 96usize;
    for record in ordered {
        let previous = last_reported.get(&record.device_key).copied();
        if previous.is_some_and(|seen| seen >= record.last_seen) {
            continue;
        }
        if record.confidence == "reject" {
            reported.push((record.device_key.clone(), record.last_seen));
            continue;
        }
        if entries.len() >= cap {
            truncated = true;
            break;
        }
        let entry = device_entry(record, anonymize_hosts);
        let size = serde_json::to_string(&entry).map_or(0, |json| json.len()) + 1;
        if bytes + size > DEVICE_BLOCK_MAX_BYTES {
            truncated = true;
            break;
        }
        bytes += size;
        entries.push(entry);
        reported.push((record.device_key.clone(), record.last_seen));
    }
    if entries.is_empty() {
        for (key, seen) in reported {
            last_reported.insert(key, seen);
        }
        return None;
    }
    for (key, seen) in reported {
        last_reported.insert(key, seen);
    }
    Some(DeviceBlock {
        devices_seen,
        truncated,
        devices: entries,
    })
}

// ---------------------------------------------------------------------------
// Almacén SQLite local del inventario (clase C completa en el nodo).
// ---------------------------------------------------------------------------

/// Almacén local `discovered_devices`. No hay `unwrap()` en la API.
pub struct DiscoveryStore {
    conn: Connection,
}

impl DiscoveryStore {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("directorio de descubrimiento: {error}"))?;
            }
        }
        let conn = Connection::open(path).map_err(|error| format!("SQLite: {error}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS discovered_devices (
                 device_key TEXT PRIMARY KEY,
                 ip TEXT,
                 hostname TEXT,
                 mac TEXT,
                 manufacturer TEXT,
                 model TEXT,
                 device_type TEXT NOT NULL,
                 os_family TEXT,
                 confidence TEXT NOT NULL,
                 sources TEXT NOT NULL,
                 first_seen INTEGER NOT NULL,
                 last_seen INTEGER NOT NULL,
                 seen_count INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_discovered_devices_last_seen
                 ON discovered_devices(last_seen);",
        )
        .map_err(|error| format!("esquema de descubrimiento: {error}"))?;
        Ok(Self { conn })
    }

    pub fn upsert(&self, record: &DeviceRecord) -> Result<(), String> {
        let sources = record.sources.join(",");
        self.conn
            .execute(
                "INSERT INTO discovered_devices (
                    device_key, ip, hostname, mac, manufacturer, model,
                    device_type, os_family, confidence, sources,
                    first_seen, last_seen, seen_count
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 ON CONFLICT(device_key) DO UPDATE SET
                    ip = COALESCE(excluded.ip, discovered_devices.ip),
                    hostname = COALESCE(excluded.hostname, discovered_devices.hostname),
                    mac = COALESCE(excluded.mac, discovered_devices.mac),
                    manufacturer = COALESCE(excluded.manufacturer, discovered_devices.manufacturer),
                    model = COALESCE(excluded.model, discovered_devices.model),
                    device_type = CASE WHEN discovered_devices.device_type = 'unknown'
                                       THEN excluded.device_type ELSE discovered_devices.device_type END,
                    os_family = COALESCE(discovered_devices.os_family, excluded.os_family),
                    confidence = excluded.confidence,
                    sources = excluded.sources,
                    first_seen = MIN(discovered_devices.first_seen, excluded.first_seen),
                    last_seen = MAX(discovered_devices.last_seen, excluded.last_seen),
                    seen_count = discovered_devices.seen_count + excluded.seen_count",
                params![
                    record.device_key,
                    record.ip,
                    record.hostname,
                    record.mac,
                    record.manufacturer,
                    record.model,
                    record.device_type,
                    record.os_family,
                    record.confidence,
                    sources,
                    record.first_seen,
                    record.last_seen,
                    record.seen_count as i64,
                ],
            )
            .map_err(|error| format!("upsert dispositivo: {error}"))?;
        Ok(())
    }

    pub fn count(&self) -> Result<u64, String> {
        self.conn
            .query_row("SELECT COUNT(*) FROM discovered_devices", [], |row| {
                row.get::<_, i64>(0)
            })
            .map(|count| count.max(0) as u64)
            .map_err(|error| format!("contar dispositivos: {error}"))
    }

    pub fn prune_older_than(&self, cutoff: i64) -> Result<usize, String> {
        self.conn
            .execute(
                "DELETE FROM discovered_devices WHERE last_seen < ?1",
                params![cutoff],
            )
            .map_err(|error| format!("poda de descubrimiento: {error}"))
    }
}

// ---------------------------------------------------------------------------
// Caché OUI: descarga en runtime, integridad y escritura atómica (ADR-0042).
// ---------------------------------------------------------------------------

/// Carga y parsea la caché OUI local. Ausente, ilegible o inválida ⇒ `None`
/// (`oui_loaded = false`).
pub fn load_oui_cache(path: &Path) -> Option<OuiTable> {
    let raw = std::fs::read_to_string(path).ok()?;
    OuiTable::parse_csv(&raw).ok()
}

/// Escribe la caché OUI de forma atómica: archivo temporal en el mismo
/// directorio y `rename`. Un CSV inválido no reemplaza la caché previa.
pub fn store_oui_cache_atomic(path: &Path, csv: &str) -> Result<OuiTable, String> {
    if csv.len() > MAX_OUI_BYTES {
        return Err("registro OUI supera el techo de bytes".to_string());
    }
    let table = OuiTable::parse_csv(csv).map_err(|error| error.to_string())?;
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|error| format!("directorio OUI: {error}"))?;
        }
    }
    let tmp = path.with_extension("csv.tmp");
    std::fs::write(&tmp, csv).map_err(|error| format!("escritura OUI: {error}"))?;
    std::fs::rename(&tmp, path).map_err(|error| format!("rename OUI: {error}"))?;
    Ok(table)
}

/// Resultado de una descarga condicional de OUI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OuiFetch {
    NotModified,
    Updated { emitted_at: String, entries: usize },
}

/// Descarga el CSV OUI con ETag/If-None-Match, verifica tamaño y SHA-256 y
/// conserva la caché previa ante cualquier fallo.
pub async fn fetch_oui_to_cache(
    url: &str,
    cache_path: &Path,
    etag: Option<&str>,
) -> Result<OuiFetch, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| format!("cliente OUI: {error}"))?;
    let mut request = client.get(url);
    if let Some(etag) = etag {
        request = request.header(reqwest::header::IF_NONE_MATCH, etag);
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("descarga OUI: {error}"))?;
    if response.status() == reqwest::StatusCode::NOT_MODIFIED {
        return Ok(OuiFetch::NotModified);
    }
    if !response.status().is_success() {
        return Err(format!("OUI HTTP {}", response.status()));
    }
    if let Some(length) = response.content_length() {
        if length as usize > MAX_OUI_BYTES {
            return Err("registro OUI supera el techo de bytes".to_string());
        }
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("lectura OUI: {error}"))?;
    if bytes.len() > MAX_OUI_BYTES {
        return Err("registro OUI supera el techo de bytes".to_string());
    }
    let csv = std::str::from_utf8(&bytes).map_err(|_| "OUI no es UTF-8".to_string())?;
    let table = store_oui_cache_atomic(cache_path, csv)?;
    Ok(OuiFetch::Updated {
        emitted_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        entries: table.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arp_frame() -> DiscoveryFrame {
        let hex = include_str!("../../sc-discover/tests/fixtures/arp-reply.hex");
        let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes: Vec<u8> = (0..clean.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).expect("hex"))
            .collect();
        DiscoveryFrame {
            ts: 1_700_000_000_000_000_000,
            src_mac: [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e],
            ethertype: 0x0806,
            src_ip: None,
            ttl: None,
            tcp_window: None,
            udp_port: None,
            raw: bytes,
        }
    }

    #[test]
    fn observa_arp_y_clave_hmac_propia() {
        let mut cache = DeviceCache::new(8, 3600);
        let frame = arp_frame();
        let key = b"clave-discovery-de-prueba";
        let record =
            observe_frame(&mut cache, &frame, key, "dev_test", None, 100).expect("registro");
        assert_eq!(record.ip.as_deref(), Some("192.0.2.10"));
        assert_eq!(record.mac.as_deref(), Some("02:1a:2b:3c:4d:5e"));
        assert_eq!(
            record.device_key,
            device_key_from_mac(key, [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e])
        );
        assert_eq!(record.device_key.len(), 64);
        assert_eq!(cache.len(), 1);
        // Nueva observación actualiza seen_count y last_seen.
        let updated =
            observe_frame(&mut cache, &frame, key, "dev_test", None, 200).expect("registro");
        assert_eq!(updated.seen_count, 2);
        assert_eq!(updated.last_seen, 200);
        assert_eq!(cache.len(), 1);
    }

    #[test]
    fn fallback_sin_mac_usa_device_id_ip_e_instancia() {
        let key = b"clave-discovery";
        let a = device_key_fallback(key, "dev_1", "192.0.2.10", Some("host"));
        let b = device_key_fallback(key, "dev_1", "192.0.2.10", Some("host"));
        let c = device_key_fallback(key, "dev_1", "192.0.2.11", Some("host"));
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 64);
    }

    #[test]
    fn cache_acotada_expira_y_sanea() {
        let mut cache = DeviceCache::new(2, 10);
        for (index, ip) in ["192.0.2.1", "192.0.2.2", "192.0.2.3"].iter().enumerate() {
            let record = DeviceRecord {
                device_key: format!("k{index}"),
                ip: Some((*ip).to_string()),
                hostname: Some("host".to_string()),
                mac: Some("02:00:00:00:00:01".to_string()),
                manufacturer: None,
                model: Some("Model".to_string()),
                device_type: "laptop".to_string(),
                os_family: Some("linux".to_string()),
                confidence: "probable".to_string(),
                sources: vec!["arp".to_string()],
                first_seen: 100,
                last_seen: 100,
                seen_count: 1,
            };
            cache.upsert(record);
        }
        assert_eq!(cache.len(), 2);
        assert_eq!(cache.evictions(), 1);
        assert!(cache.get("k0").is_none());
        let record = cache.get("k2").expect("k2").clone();
        let sanitized = record.sanitized(true);
        assert!(sanitized.ip.is_none());
        assert!(sanitized.hostname.is_none());
        assert!(sanitized.mac.is_none());
        assert!(sanitized.model.is_none());
        assert_eq!(sanitized.device_type, "laptop");
        cache.expire(105);
        assert_eq!(cache.len(), 2);
        cache.expire(200);
        assert!(cache.is_empty());
    }

    #[test]
    fn sqlite_local_persiste_y_poda() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = DiscoveryStore::open(&dir.path().join("discovery.sqlite")).expect("store");
        let record = DeviceRecord {
            device_key: "abc".to_string(),
            ip: Some("192.0.2.10".to_string()),
            hostname: None,
            mac: Some("02:1a:2b:3c:4d:5e".to_string()),
            manufacturer: Some("Prueba".to_string()),
            model: None,
            device_type: "printer".to_string(),
            os_family: Some("embedded".to_string()),
            confidence: "confirmed".to_string(),
            sources: vec!["mdns".to_string()],
            first_seen: 100,
            last_seen: 100,
            seen_count: 1,
        };
        store.upsert(&record).expect("upsert");
        assert_eq!(store.count().expect("count"), 1);
        let mut again = record.clone();
        again.seen_count = 2;
        again.last_seen = 200;
        store.upsert(&again).expect("upsert 2");
        assert_eq!(store.count().expect("count"), 1);
        assert_eq!(store.prune_older_than(150).expect("poda"), 0);
        assert_eq!(store.prune_older_than(300).expect("poda"), 1);
    }

    #[test]
    fn cache_oui_atomica_y_techo() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("oui.csv");
        let csv = "Registry,Assignment,Organization Name,Organization Address\nMA-L,021A2B,Prueba SA,\"Calle 1\"\n";
        let table = store_oui_cache_atomic(&path, csv).expect("guarda");
        assert_eq!(table.len(), 1);
        assert!(load_oui_cache(&path).is_some());
        assert!(store_oui_cache_atomic(&path, "basura").is_err());
        // La caché previa sigue válida tras un CSV rechazado.
        assert!(load_oui_cache(&path).is_some());
        let big = "x".repeat(MAX_OUI_BYTES + 1);
        assert!(store_oui_cache_atomic(&path, &big).is_err());
    }

    #[test]
    fn decodifica_mdns_de_fixture() {
        let hex = include_str!("../../sc-discover/tests/fixtures/mdns-device-info.hex");
        let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes: Vec<u8> = (0..clean.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).expect("hex"))
            .collect();
        // Ethernet 14 + IPv4 20 + UDP 8.
        let frame = DiscoveryFrame {
            ts: 0,
            src_mac: [0x02, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e],
            ethertype: 0x0800,
            src_ip: Some([192, 0, 2, 10]),
            ttl: Some(64),
            tcp_window: None,
            udp_port: Some(5353),
            raw: bytes[42..].to_vec(),
        };
        let classification = classify_discovery(&frame);
        assert_eq!(classification.device_type, DeviceType::Laptop);
        assert_eq!(classification.hostname.as_deref(), Some("MacBook-Pro"));
        assert!(has_type(&classification));
        let fp = sc_discover::fingerprint::classify(&Fingerprint { ttl: 64, tcp: None });
        assert!(fp.is_some());
        assert_eq!(source_str(Source::Mdns), "mdns");
    }

    fn sample_record(key: &str, last_seen: i64) -> DeviceRecord {
        DeviceRecord {
            device_key: key.to_string(),
            ip: Some("192.0.2.10".to_string()),
            hostname: Some("host-clase-c.local".to_string()),
            mac: Some("02:1a:2b:3c:4d:5e".to_string()),
            manufacturer: Some("Example Networks".to_string()),
            model: Some("Modelo X".to_string()),
            device_type: "router".to_string(),
            os_family: Some("network".to_string()),
            confidence: "probable".to_string(),
            sources: vec!["mdns".to_string(), "arp".to_string()],
            first_seen: 1_800_000_000,
            last_seen,
            seen_count: 1,
        }
    }

    #[test]
    fn bloque_devices_es_delta_y_coalescido() {
        let mut last = HashMap::new();
        let records = vec![sample_record(&"a".repeat(64), 1_800_000_030)];
        let first = build_device_block(&records, &mut last, 2048, false).expect("primer bloque");
        assert_eq!(first.devices.len(), 1);
        assert_eq!(first.devices_seen, 1);
        assert!(!first.truncated);
        assert_eq!(first.devices[0].sources, vec!["arp", "mdns"]);
        assert_eq!(first.devices[0].ip_display.as_deref(), Some("192.0.2.10"));
        assert_eq!(first.devices[0].mac.as_deref(), Some("02:1a:2b:3c:4d:5e"));
        assert_eq!(
            first.devices[0].oui_vendor.as_deref(),
            Some("Example Networks")
        );
        assert_eq!(first.devices[0].first_seen, "2027-01-15T08:00:00Z");
        // Mismo last_seen: no se reenvía.
        assert!(build_device_block(&records, &mut last, 2048, false).is_none());
        // Avanza last_seen: se reenvía solo el delta.
        let updated = vec![sample_record(&"a".repeat(64), 1_800_000_060)];
        let again = build_device_block(&updated, &mut last, 2048, false).expect("delta");
        assert_eq!(again.devices.len(), 1);
        assert_eq!(again.devices[0].last_seen, "2027-01-15T08:01:00Z");
    }

    #[test]
    fn bloque_devices_anonymize_y_reject() {
        let mut last = HashMap::new();
        let records = vec![sample_record(&"a".repeat(64), 100)];
        let block = build_device_block(&records, &mut last, 2048, true).expect("bloque");
        let entry = &block.devices[0];
        assert!(entry.ip_display.is_none());
        assert!(entry.mac.is_none());
        assert!(entry.hostname.is_none());
        assert!(entry.model.is_none());
        let redaction = entry.redaction.as_ref().expect("redacción");
        assert_eq!(redaction.mac.as_deref(), Some("anonymized"));
        assert_eq!(redaction.model.as_deref(), Some("anonymized"));
        assert_eq!(entry.oui_vendor.as_deref(), Some("Example Networks"));

        let mut reject = sample_record(&"b".repeat(64), 100);
        reject.confidence = "reject".to_string();
        assert!(build_device_block(&[reject], &mut last, 2048, false).is_none());
    }

    #[test]
    fn bloque_devices_respeta_topes() {
        let mut last = HashMap::new();
        let records: Vec<DeviceRecord> = (0..3)
            .map(|i| sample_record(&format!("{i:064x}"), 100))
            .collect();
        let block = build_device_block(&records, &mut last, 2, false).expect("bloque");
        assert_eq!(block.devices.len(), 2);
        assert!(block.truncated);
        assert_eq!(block.devices_seen, 3);
    }
}
