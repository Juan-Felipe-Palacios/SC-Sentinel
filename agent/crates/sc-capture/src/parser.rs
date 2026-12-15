// Derived from Sniffnet v1.5.1 (src/networking/parse_packets.rs),
// Copyright (c) 2022 Giuliano Bellini and contributors, dual-licensed MIT OR Apache-2.0.
// Modifications Copyright (c) 2026 Strategic Connex. All rights reserved.
// See THIRD_PARTY_NOTICES.md (Anexo A) for the full license texts.
//!
//! Parser de tramas Ethernet → IPv4 → TCP/UDP hacia `FlowUpdate`.
//!
//! Implementación propia y minimalista: solo interpreta lo que el modelo de
//! flujos de SC-Sentinel necesita (IPv4, TCP y UDP no fragmentados con al
//! menos un extremo local). Todo lo demás (ARP, ICMP, ESP, GRE, IPv6,
//! fragmentos) se descarta en silencio como `Ok(None)`, sin contar error.
//!
//! Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

use crate::flow::{Direction, FlowUpdate, LocalIpSet};
use hmac::{Hmac, Mac};
use sc_core::{FlowKey, Protocol};
use sc_ot::OtObservation;
use sha2::Sha256;
use std::collections::HashMap;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ParseError {
    #[error("link layer unsupported")]
    LinkUnsupported,
    #[error("ip malformed")]
    IpMalformed,
    #[error("transport malformed")]
    TransportMalformed,
}

/// Encabezado IPv4 ya validado.
struct Ipv4Header {
    src: u128,
    dst: u128,
    /// Código de protocolo IP (6 = TCP, 17 = UDP).
    protocol: u8,
    /// Desplazamiento del transporte desde el inicio de la trama.
    transport_start: usize,
    /// Fin del datagrama IPv4 (`total_length`) acotado a la trama capturada.
    /// El relleno Ethernet o los bytes posteriores no son carga del datagrama.
    datagram_end: usize,
    /// `true` para datagramas fragmentados: sin estado no se pueden
    /// reensamblar, así que se ignoran.
    fragment: bool,
}

/// Convierte una dirección IPv4 codificada como `u128` (32 bits bajos).
fn ip_to_u128_v4(ip: [u8; 4]) -> u128 {
    u32::from_be_bytes(ip) as u128
}

/// Punto de entrada sin estado: interpreta una trama Ethernet y devuelve el
/// flujo que representa, `None` si el paquete es válido pero no modelable, o
/// un error si está malformado.
///
/// No conserva estado entre paquetes: no orienta flujos no canónicos por un
/// SYN previo ni deduplica retransmisiones. La captura real usa
/// [`PacketParser`], que sí mantiene ese estado acotado.
pub fn parse_packet(
    local: &LocalIpSet,
    packet: &[u8],
    ts: i64,
    ot_hmac_key: Option<&[u8]>,
) -> Result<(Option<FlowUpdate>, Option<OtObservation>), ParseError> {
    parse_packet_impl(local, packet, ts, ot_hmac_key, None)
}

/// Implementación compartida por el camino sin estado y por [`PacketParser`].
fn parse_packet_impl(
    local: &LocalIpSet,
    packet: &[u8],
    ts: i64,
    ot_hmac_key: Option<&[u8]>,
    state: Option<&mut ParserState>,
) -> Result<(Option<FlowUpdate>, Option<OtObservation>), ParseError> {
    let header = match read_ipv4(packet)? {
        Some(header) => header,
        None => return Ok((None, None)),
    };

    if header.fragment {
        return Ok((None, None));
    }

    match header.protocol {
        6 => flow_tcp(local, header, packet, ts, ot_hmac_key, state),
        17 => flow_udp(local, header, packet, ts, ot_hmac_key, state),
        // ICMP, ESP, GRE…: válidos pero fuera del modelo de flujos.
        _ => Ok((None, None)),
    }
}

/// Lee y valida el encabezado Ethernet + IPv4. Devuelve `None` para tramas
/// válidas que no son IPv4 (ARP, IPv6, …).
fn read_ipv4(packet: &[u8]) -> Result<Option<Ipv4Header>, ParseError> {
    const ETHERTYPE_IPV4: u16 = 0x0800;

    if packet.len() < 14 {
        return Err(ParseError::LinkUnsupported);
    }
    if u16::from_be_bytes([packet[12], packet[13]]) != ETHERTYPE_IPV4 {
        return Ok(None);
    }
    if packet.len() < 34 {
        return Err(ParseError::IpMalformed);
    }

    let ip_start = 14;
    let version_ihl = packet[ip_start];
    if (version_ihl >> 4) != 4 {
        return Err(ParseError::IpMalformed);
    }
    let ihl = ((version_ihl & 0x0f) as usize) * 4;
    if ihl < 20 || packet.len() < ip_start + ihl {
        return Err(ParseError::IpMalformed);
    }

    let flags_frag = u16::from_be_bytes([packet[ip_start + 6], packet[ip_start + 7]]);
    let fragment = (flags_frag & 0x2000) != 0 || (flags_frag & 0x1fff) != 0;

    // `total_length` incluye el encabezado IP. Si la captura viene truncada
    // (`snaplen`), se acota a lo realmente capturado.
    let total_length = u16::from_be_bytes([packet[ip_start + 2], packet[ip_start + 3]]) as usize;
    if total_length < ihl {
        return Err(ParseError::IpMalformed);
    }
    let datagram_end = (ip_start + total_length).min(packet.len());

    Ok(Some(Ipv4Header {
        src: ip_to_u128_v4([
            packet[ip_start + 12],
            packet[ip_start + 13],
            packet[ip_start + 14],
            packet[ip_start + 15],
        ]),
        dst: ip_to_u128_v4([
            packet[ip_start + 16],
            packet[ip_start + 17],
            packet[ip_start + 18],
            packet[ip_start + 19],
        ]),
        protocol: packet[ip_start + 9],
        transport_start: ip_start + ihl,
        datagram_end,
        fragment,
    }))
}

/// Dirección del flujo: hacia fuera solo cuando el emisor es local y el
/// receptor no lo es; el resto se contabiliza como entrada.
fn direction_of(local: &LocalIpSet, header: &Ipv4Header) -> Direction {
    if local.contains(header.src) && !local.contains(header.dst) {
        Direction::Out
    } else {
        Direction::In
    }
}

/// Tráfico observado por SPAN/TAP sin extremo local: solo se transporta la
/// observación OT, sin agregar flujos de hosts remotos.
fn span_traffic(
    mut flow: FlowUpdate,
    ot: Option<OtObservation>,
) -> (Option<FlowUpdate>, Option<OtObservation>) {
    if ot.is_none() {
        return (None, None);
    }
    flow.bytes = 0;
    flow.packets = 0;
    (Some(flow), ot)
}

/// Tope de flujos TCP con estado en memoria. Acota la captura en redes con
/// mucho tráfico: al alcanzarlo, los flujos nuevos no aprenden orientación ni
/// deduplican hasta que el siguiente barrido libere entradas expiradas.
pub const MAX_FLOW_ENTRIES: usize = 4096;
/// TTL del estado por flujo (2 minutos). Un flujo inactivo se olvida.
const FLOW_TTL_NS: i64 = 120 * 1_000_000_000;
/// Intervalo mínimo entre barridos de expiración.
const PRUNE_INTERVAL_NS: i64 = 10 * 1_000_000_000;
/// Secuencias recientes por flujo para detectar retransmisiones.
const DEDUP_WINDOW: usize = 8;

/// Extremo de un flujo TCP (IP + puerto).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct Endpoint {
    ip: u128,
    port: u16,
}

impl Endpoint {
    fn new(ip: u128, port: u16) -> Self {
        Self { ip, port }
    }
}

/// Clave de flujo TCP sin dirección: los dos extremos ordenados.
type FlowId = (Endpoint, Endpoint);

fn flow_id(a: Endpoint, b: Endpoint) -> FlowId {
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

/// Estado acotado de un flujo TCP: orientación aprendida del handshake y
/// ventana de secuencias recientes.
#[derive(Debug)]
struct FlowEntry {
    /// Extremo que inició la conexión (cliente/maestro), si se observó SYN o
    /// SYN-ACK.
    client: Option<Endpoint>,
    /// Ventana circular de (emisor, secuencia) vistos.
    recent: [(Endpoint, u32); DEDUP_WINDOW],
    recent_len: usize,
    next_slot: usize,
    last_seen_ns: i64,
}

impl FlowEntry {
    fn new() -> Self {
        Self {
            client: None,
            recent: [(Endpoint::new(0, 0), 0); DEDUP_WINDOW],
            recent_len: 0,
            next_slot: 0,
            last_seen_ns: 0,
        }
    }

    /// Registra la secuencia del emisor. Devuelve `false` si ya estaba en la
    /// ventana: es una retransmisión y no debe generar otra observación OT.
    fn record_seq(&mut self, src: Endpoint, seq: u32) -> bool {
        if self.recent[..self.recent_len].contains(&(src, seq)) {
            return false;
        }
        self.recent[self.next_slot] = (src, seq);
        self.next_slot = (self.next_slot + 1) % DEDUP_WINDOW;
        if self.recent_len < DEDUP_WINDOW {
            self.recent_len += 1;
        }
        true
    }
}

/// Capacidad de la caché de `host_key` (una entrada por IP observada).
const MAX_HOST_KEY_ENTRIES: usize = 1024;
/// TTL de la caché de `host_key`. La clave HMAC no cambia mientras el agente
/// corre, así que el TTL acota memoria, no invalida valores.
const HOST_KEY_TTL_NS: i64 = 600 * 1_000_000_000;

/// `host_key` = HMAC-SHA256(clave OT, IP) truncado a 16 bytes, en hex.
///
/// Es la representación canónica de la identidad OT (32 hex en minúsculas) y
/// la que emite `sc-sentinel-agent --derive-ot-host-key` para armar la
/// allowlist: ambos caminos comparten esta función, y un test de `sc-agent`
/// verifica que la línea emitida coincida con el `client` de una observación
/// real del parser.
pub fn ot_host_key_hex(key: &[u8], ip: u128) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC key");
    mac.update(&ip.to_be_bytes());
    let tag = mac.finalize().into_bytes();
    let bytes: [u8; 16] = tag[..16].try_into().expect("tag");
    format!("{:032x}", u128::from_be_bytes(bytes))
}

/// Caché acotada de `host_key` por IP. El HMAC domina el costo de una
/// observación y las IPs se repiten, así que se paga una vez por IP y TTL.
#[derive(Debug, Default)]
struct HostKeyCache {
    entries: HashMap<u128, (String, i64)>,
}

impl HostKeyCache {
    /// `host_key` de la IP, servido desde la caché cuando ya se calculó.
    /// Devuelve una copia porque `OtObservation` es dueño del valor; clonar
    /// 32 bytes hex es mucho más barato que recalcular el HMAC. Al tope se
    /// calcula sin guardar, igual que los flujos sin capacidad.
    fn host_key(&mut self, key: &[u8], ip: u128, ts: i64) -> String {
        if let Some((cached, last_seen)) = self.entries.get_mut(&ip) {
            *last_seen = ts;
            return cached.clone();
        }
        let computed = ot_host_key_hex(key, ip);
        if self.entries.len() < MAX_HOST_KEY_ENTRIES {
            self.entries.insert(ip, (computed.clone(), ts));
        }
        computed
    }

    fn retain_recent(&mut self, ts: i64) {
        let cutoff = ts.saturating_sub(HOST_KEY_TTL_NS);
        self.entries
            .retain(|_, (_, last_seen)| *last_seen >= cutoff);
    }
}

/// Estado acotado del parser: flujos TCP, caché de `host_key` y última pasada
/// de limpieza. Vive solo en el hilo de captura y nunca se persiste.
#[derive(Debug, Default)]
struct ParserState {
    flows: HashMap<FlowId, FlowEntry>,
    host_keys: HostKeyCache,
    last_sweep_ns: i64,
}

impl ParserState {
    /// Barrido único de ambos mapas, como máximo una vez por intervalo. No se
    /// dispara por estar lleno: con la tabla saturada, barrer en cada paquete
    /// repetiría el recorrido completo en la ruta caliente.
    fn sweep_if_due(&mut self, ts: i64) {
        if ts.saturating_sub(self.last_sweep_ns) < PRUNE_INTERVAL_NS {
            return;
        }
        let cutoff = ts.saturating_sub(FLOW_TTL_NS);
        self.flows.retain(|_, entry| entry.last_seen_ns >= cutoff);
        self.host_keys.retain_recent(ts);
        self.last_sweep_ns = ts;
    }

    /// Estado del flujo, creándolo si hay capacidad. Al tope devuelve `None`:
    /// el paquete se procesa igual, sin orientación aprendida ni dedup.
    fn flow_mut(&mut self, id: FlowId, ts: i64) -> Option<&mut FlowEntry> {
        if !self.flows.contains_key(&id) && self.flows.len() >= MAX_FLOW_ENTRIES {
            return None;
        }
        let entry = self.flows.entry(id).or_insert_with(FlowEntry::new);
        entry.last_seen_ns = ts;
        Some(entry)
    }
}

/// Parser con estado acotado: flujos TCP y caché de `host_key`.
///
/// Conserva solo lo necesario para el alcance acotado de V0.1.13: la
/// orientación aprendida de SYN/SYN-ACK (para puertos OT no canónicos), una
/// ventana de secuencias recientes por flujo (para deduplicar
/// retransmisiones) y el `host_key` por IP (para no repetir el HMAC). No
/// reensambla TCP, no persiste el estado y lo acota por número de entradas y
/// TTL. Sin clave OT el estado no se toca.
#[derive(Debug)]
pub struct PacketParser {
    ot_hmac_key: Option<Vec<u8>>,
    state: ParserState,
}

impl PacketParser {
    pub fn new(ot_hmac_key: Option<Vec<u8>>) -> Self {
        Self {
            ot_hmac_key,
            state: ParserState::default(),
        }
    }

    /// Interpreta un paquete actualizando el estado acotado.
    pub fn parse(
        &mut self,
        local: &LocalIpSet,
        packet: &[u8],
        ts: i64,
    ) -> Result<(Option<FlowUpdate>, Option<OtObservation>), ParseError> {
        let key = self.ot_hmac_key.as_deref();
        let state = if key.is_some() {
            self.state.sweep_if_due(ts);
            Some(&mut self.state)
        } else {
            None
        };
        parse_packet_impl(local, packet, ts, key, state)
    }
}

fn flow_tcp(
    local: &LocalIpSet,
    header: Ipv4Header,
    packet: &[u8],
    ts: i64,
    ot_hmac_key: Option<&[u8]>,
    mut state: Option<&mut ParserState>,
) -> Result<(Option<FlowUpdate>, Option<OtObservation>), ParseError> {
    const TCP_HEADER_MIN: usize = 20;

    let start = header.transport_start;
    if packet.len() < start + TCP_HEADER_MIN {
        return Err(ParseError::TransportMalformed);
    }

    let data_offset = ((packet[start + 12] >> 4) as usize) * 4;
    if data_offset < TCP_HEADER_MIN {
        return Err(ParseError::TransportMalformed);
    }

    // La carga termina en el fin del datagrama IP: el relleno Ethernet y los
    // bytes posteriores no cuentan. Si la captura truncó el datagrama, se usa
    // lo capturado; si no hay carga visible, es 0 y no es un error.
    let payload_start = start + data_offset;
    let payload_end = header.datagram_end.min(packet.len());
    let payload = if payload_end > payload_start {
        &packet[payload_start..payload_end]
    } else {
        &[]
    };
    let payload_len = payload.len();

    let src_port = u16::from_be_bytes([packet[start], packet[start + 1]]);
    let dst_port = u16::from_be_bytes([packet[start + 2], packet[start + 3]]);

    let tcp_flags = packet[start + 13];
    let seq = u32::from_be_bytes([
        packet[start + 4],
        packet[start + 5],
        packet[start + 6],
        packet[start + 7],
    ]);

    let src_endpoint = Endpoint::new(header.src, src_port);
    let dst_endpoint = Endpoint::new(header.dst, dst_port);
    let mut learned_client = None;
    let mut duplicate = false;
    // `state` solo existe con OT habilitado; sin clave no se toca el mapa.
    if let Some(state) = state.as_deref_mut() {
        let id = flow_id(src_endpoint, dst_endpoint);
        if tcp_flags & 0x04 != 0 {
            // RST cierra la conexión: libera su estado.
            state.flows.remove(&id);
        } else if let Some(entry) = state.flow_mut(id, ts) {
            if tcp_flags & 0x02 != 0 {
                // SYN sin ACK: inicia el emisor. SYN-ACK: inicia el receptor.
                entry.client = Some(if tcp_flags & 0x10 != 0 {
                    dst_endpoint
                } else {
                    src_endpoint
                });
            }
            learned_client = entry.client;
            if !payload.is_empty() && !entry.record_seq(src_endpoint, seq) {
                duplicate = true;
            }
        }
    }

    let ot = ot_observation_from_payload(
        ot_hmac_key,
        payload,
        src_endpoint,
        dst_endpoint,
        Some(tcp_flags),
        OtFlowContext {
            learned_client,
            duplicate,
            ts,
            host_keys: state.map(|state| &mut state.host_keys),
        },
    );

    let local_traffic = local.contains(header.src) || local.contains(header.dst);
    let flow = FlowUpdate {
        ts,
        flow: FlowKey {
            src_ip: header.src,
            dst_ip: header.dst,
            src_port,
            dst_port,
            protocol: Protocol::Tcp,
        },
        bytes: payload_len as u64,
        packets: 1,
        direction: direction_of(local, &header),
        ot: ot.clone(),
    };

    if !local_traffic {
        return Ok(span_traffic(flow, ot));
    }

    Ok((Some(flow), ot))
}

fn flow_udp(
    local: &LocalIpSet,
    header: Ipv4Header,
    packet: &[u8],
    ts: i64,
    ot_hmac_key: Option<&[u8]>,
    state: Option<&mut ParserState>,
) -> Result<(Option<FlowUpdate>, Option<OtObservation>), ParseError> {
    const UDP_HEADER_LEN: usize = 8;

    let start = header.transport_start;
    if packet.len() < start + UDP_HEADER_LEN {
        return Err(ParseError::TransportMalformed);
    }

    let src_port = u16::from_be_bytes([packet[start], packet[start + 1]]);
    let dst_port = u16::from_be_bytes([packet[start + 2], packet[start + 3]]);
    let datagram_len = u16::from_be_bytes([packet[start + 4], packet[start + 5]]);
    // La longitud del datagrama incluye los 8 bytes del encabezado UDP.
    let udp_payload_len = (datagram_len as usize).saturating_sub(UDP_HEADER_LEN);
    let payload_start = start + UDP_HEADER_LEN;
    let payload_end = header
        .datagram_end
        .min(payload_start.saturating_add(udp_payload_len));
    let payload = if payload_end > payload_start {
        &packet[payload_start..payload_end]
    } else {
        &[]
    };
    let payload_len = payload.len();

    let ot = ot_observation_from_payload(
        ot_hmac_key,
        payload,
        Endpoint::new(header.src, src_port),
        Endpoint::new(header.dst, dst_port),
        None,
        OtFlowContext {
            learned_client: None,
            duplicate: false,
            ts,
            host_keys: state.map(|state| &mut state.host_keys),
        },
    );

    let local_traffic = local.contains(header.src) || local.contains(header.dst);
    let flow = FlowUpdate {
        ts,
        flow: FlowKey {
            src_ip: header.src,
            dst_ip: header.dst,
            src_port,
            dst_port,
            protocol: Protocol::Udp,
        },
        bytes: payload_len as u64,
        packets: 1,
        direction: direction_of(local, &header),
        ot: ot.clone(),
    };

    if !local_traffic {
        return Ok(span_traffic(flow, ot));
    }

    Ok((Some(flow), ot))
}

/// Contexto de orientación, deduplicación y caché que aporta el estado.
struct OtFlowContext<'a> {
    /// Cliente/maestro aprendido de un SYN o SYN-ACK previo del mismo flujo.
    learned_client: Option<Endpoint>,
    /// El segmento repite una secuencia ya vista en el flujo (retransmisión).
    duplicate: bool,
    /// Marca de tiempo del paquete, para el TTL de la caché de `host_key`.
    ts: i64,
    /// Caché de `host_key`; `None` en el camino sin estado.
    host_keys: Option<&'a mut HostKeyCache>,
}

/// Diseca el payload OT en la ruta caliente y devuelve una observación
/// normalizada (sin payload ni datos de clase C) si clasifica.
fn ot_observation_from_payload(
    ot_hmac_key: Option<&[u8]>,
    payload: &[u8],
    src: Endpoint,
    dst: Endpoint,
    tcp_flags: Option<u8>,
    ctx: OtFlowContext<'_>,
) -> Option<OtObservation> {
    let key = ot_hmac_key?;
    if payload.is_empty() || ctx.duplicate {
        return None;
    }
    // El disector solo necesita cabeceras y PDU cortas: se acota la ventana
    // para que una trama GSO o jumbo no encarezca la ruta caliente.
    const MAX_INSPECT: usize = 512;
    let segment = if payload.len() > MAX_INSPECT {
        &payload[..MAX_INSPECT]
    } else {
        payload
    };
    let (_offset, verdict) = sc_ot::classify_aligned(segment);
    let parsed = verdict.parsed()?;
    let protocol = parsed.protocol;
    let canonical = protocol.canonical_port();
    // Rol de la conversación. Prioridad:
    // 1. Puerto canónico OT en un solo extremo (petición o respuesta).
    // 2. Orientación aprendida de un SYN/SYN-ACK del mismo flujo, conservada
    //    de forma acotada en memoria por `PacketParser`.
    // 3. Bandera SYN del propio segmento: quien envía SYN es el maestro.
    // Si no hay evidencia suficiente, se descarta la observación para no
    // atribuir mal el rol en flujos de orientación incierta. Un flujo no
    // canónico capturado a mitad de conversación sin SYN queda fuera del
    // alcance acotado de V0.1.13: no se reensambla ni se adivina.
    let (server_port, src_is_server) = if dst.port == canonical && src.port != canonical {
        (dst.port, false)
    } else if src.port == canonical && dst.port != canonical {
        (src.port, true)
    } else if let Some(client) = ctx.learned_client {
        if client == src {
            (dst.port, false)
        } else if client == dst {
            (src.port, true)
        } else {
            return None;
        }
    } else {
        match tcp_flags {
            Some(flags) if (flags & 0x02 != 0) && (flags & 0x10 == 0) => {
                // Inicio de conexión: src es cliente, dst es servidor.
                (dst.port, false)
            }
            _ => return None,
        }
    };
    let (client_ip, server_ip) = if src_is_server {
        (dst.ip, src.ip)
    } else {
        (src.ip, dst.ip)
    };
    // La misma IP se repite en casi todas las observaciones OT: el HMAC se
    // paga una vez por IP y TTL. Sin estado (o con la caché llena) se calcula
    // al vuelo, que es el camino que usan los tests y el uso sin captura.
    let ts = ctx.ts;
    let mut cache = ctx.host_keys;
    let mut host_key = |ip: u128| match cache.as_deref_mut() {
        Some(cache) => cache.host_key(key, ip, ts),
        None => ot_host_key_hex(key, ip),
    };
    let client = host_key(client_ip);
    let server = host_key(server_ip);
    let fn_codes = parsed.fn_code.map(|c| vec![c]).unwrap_or_default();
    let confidence = if verdict.is_confirmed() { 1.0 } else { 0.5 };
    Some(OtObservation {
        client,
        server,
        protocol,
        server_port,
        fn_codes,
        confidence,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::net::Ipv4Addr;

    fn local(ip: [u8; 4]) -> LocalIpSet {
        let mut set = HashSet::new();
        set.insert(u32::from(Ipv4Addr::from(ip)) as u128);
        LocalIpSet(set)
    }

    /// Ethernet + IPv4 con el transporte indicado.
    fn ipv4(
        src: [u8; 4],
        dst: [u8; 4],
        protocol: u8,
        flags_frag: u16,
        transport: &[u8],
    ) -> Vec<u8> {
        let mut packet = vec![0u8; 14];
        packet[12] = 0x08;
        packet[13] = 0x00;
        let total = 20 + transport.len();
        packet.push(0x45);
        packet.push(0);
        packet.extend_from_slice(&(total as u16).to_be_bytes());
        packet.extend_from_slice(&[0, 1]);
        packet.extend_from_slice(&flags_frag.to_be_bytes());
        packet.push(64);
        packet.push(protocol);
        packet.extend_from_slice(&[0, 0]);
        packet.extend_from_slice(&src);
        packet.extend_from_slice(&dst);
        packet.extend_from_slice(transport);
        packet
    }

    fn udp(payload: &[u8]) -> Vec<u8> {
        let len = 8 + payload.len();
        let mut transport = Vec::new();
        transport.extend_from_slice(&12345u16.to_be_bytes());
        transport.extend_from_slice(&53u16.to_be_bytes());
        transport.extend_from_slice(&(len as u16).to_be_bytes());
        transport.extend_from_slice(&[0, 0]);
        transport.extend_from_slice(payload);
        transport
    }

    const LOCAL: [u8; 4] = [192, 168, 1, 41];
    const REMOTE: [u8; 4] = [8, 8, 8, 8];

    #[test]
    fn fragmento_valido_se_ignora_sin_contar_error() {
        let packet = ipv4(LOCAL, REMOTE, 17, 0x2000, &udp(b"frag"));
        assert!(matches!(
            parse_packet(&local(LOCAL), &packet, 0, None),
            Ok((None, None))
        ));
    }

    #[test]
    fn icmp_valido_se_ignora_sin_contar_error() {
        let packet = ipv4(LOCAL, REMOTE, 1, 0x4000, &[]);
        assert!(matches!(
            parse_packet(&local(LOCAL), &packet, 0, None),
            Ok((None, None))
        ));
    }

    #[test]
    fn trafico_de_otro_host_se_ignora_sin_contar_error() {
        let packet = ipv4([10, 0, 0, 1], REMOTE, 17, 0x4000, &udp(b"x"));
        assert!(matches!(
            parse_packet(&local(LOCAL), &packet, 0, None),
            Ok((None, None))
        ));
    }

    #[test]
    fn udp_minimo_local_si_se_agrega() {
        let packet = ipv4(LOCAL, REMOTE, 17, 0x4000, &udp(b""));
        let (update, _ot) = parse_packet(&local(LOCAL), &packet, 0, None).expect("sin error");
        let update = update.expect("flujo");
        assert_eq!(update.bytes, 0);
        assert_eq!(update.flow.protocol, Protocol::Udp);
        assert!(matches!(update.direction, Direction::Out));
    }

    #[test]
    fn udp_truncado_sigue_siendo_error() {
        let packet = ipv4(LOCAL, REMOTE, 17, 0x4000, &[0u8; 6]);
        assert!(matches!(
            parse_packet(&local(LOCAL), &packet, 0, None),
            Err(ParseError::TransportMalformed)
        ));
    }

    /// Encabezado TCP mínimo (20 bytes) + payload, con banderas y secuencia.
    fn tcp_seq(src_port: u16, dst_port: u16, flags: u8, seq: u32, payload: &[u8]) -> Vec<u8> {
        let mut transport = Vec::new();
        transport.extend_from_slice(&src_port.to_be_bytes());
        transport.extend_from_slice(&dst_port.to_be_bytes());
        transport.extend_from_slice(&seq.to_be_bytes());
        transport.extend_from_slice(&[0, 0, 0, 0]); // ack
        transport.push(0x50); // data offset 5 (20 bytes)
        transport.push(flags);
        transport.extend_from_slice(&[0x05, 0xb4]); // window
        transport.extend_from_slice(&[0, 0]); // checksum
        transport.extend_from_slice(&[0, 0]); // urgent
        transport.extend_from_slice(payload);
        transport
    }

    fn tcp(src_port: u16, dst_port: u16, flags: u8, payload: &[u8]) -> Vec<u8> {
        tcp_seq(src_port, dst_port, flags, 1, payload)
    }

    fn host_key(ip: u128, key: &[u8]) -> String {
        ot_host_key_hex(key, ip)
    }

    const MODBUS_PAYLOAD: [u8; 8] = [0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x01, 0x03];

    #[test]
    fn modbus_request_canonical_port_classifies_client_as_initiator() {
        let key = b"ot-test-key";
        let transport = tcp(49152, 502, 0x18, &MODBUS_PAYLOAD);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &transport);
        let (update, ot) = parse_packet(&local(LOCAL), &packet, 0, Some(key)).expect("sin error");
        let ot = ot.expect("observacion OT en la peticion");
        assert_eq!(ot.protocol, sc_ot::Protocol::Modbus);
        assert_eq!(ot.server_port, 502);
        let local_ip = u32::from(std::net::Ipv4Addr::from(LOCAL)) as u128;
        let remote_ip = u32::from(std::net::Ipv4Addr::from(REMOTE)) as u128;
        assert_eq!(ot.client, host_key(local_ip, key));
        assert_eq!(ot.server, host_key(remote_ip, key));
        assert!(update.is_some(), "trafico local debe producir FlowUpdate");
    }

    #[test]
    fn modbus_response_canonical_port_keeps_initiator_as_client() {
        let key = b"ot-test-key";
        let transport = tcp(502, 49152, 0x18, &MODBUS_PAYLOAD);
        let packet = ipv4(REMOTE, LOCAL, 6, 0x4000, &transport);
        let (_update, ot) = parse_packet(&local(LOCAL), &packet, 0, Some(key)).expect("sin error");
        let ot = ot.expect("observacion OT en la respuesta");
        assert_eq!(ot.protocol, sc_ot::Protocol::Modbus);
        assert_eq!(ot.server_port, 502);
        let local_ip = u32::from(std::net::Ipv4Addr::from(LOCAL)) as u128;
        let remote_ip = u32::from(std::net::Ipv4Addr::from(REMOTE)) as u128;
        assert_eq!(ot.client, host_key(local_ip, key));
        assert_eq!(ot.server, host_key(remote_ip, key));
    }

    #[test]
    fn modbus_bidirectional_request_and_response_keep_consistent_roles() {
        let key = b"ot-test-key";
        let t_req = tcp(49152, 502, 0x18, &MODBUS_PAYLOAD);
        let p_req = ipv4(LOCAL, REMOTE, 6, 0x4000, &t_req);
        let (_, ot_req) = parse_packet(&local(LOCAL), &p_req, 0, Some(key)).unwrap();
        let ot_req = ot_req.expect("peticion");
        let t_resp = tcp(502, 49152, 0x18, &MODBUS_PAYLOAD);
        let p_resp = ipv4(REMOTE, LOCAL, 6, 0x4000, &t_resp);
        let (_, ot_resp) = parse_packet(&local(LOCAL), &p_resp, 0, Some(key)).unwrap();
        let ot_resp = ot_resp.expect("respuesta");
        assert_eq!(ot_req.client, ot_resp.client);
        assert_eq!(ot_req.server, ot_resp.server);
        assert_eq!(ot_req.server_port, ot_resp.server_port);
    }

    #[test]
    fn modbus_noncanonical_port_with_syn_classifies() {
        let key = b"ot-test-key";
        let transport = tcp(49152, 8502, 0x02, &MODBUS_PAYLOAD);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &transport);
        let (_, ot) = parse_packet(&local(LOCAL), &packet, 0, Some(key)).expect("sin error");
        assert!(
            ot.is_some(),
            "SYN en el paquete aporta orientacion suficiente"
        );
    }

    #[test]
    fn modbus_noncanonical_port_without_evidence_is_discarded() {
        let key = b"ot-test-key";
        let transport = tcp(49152, 8502, 0x18, &MODBUS_PAYLOAD);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &transport);
        let (_, ot) = parse_packet(&local(LOCAL), &packet, 0, Some(key)).expect("sin error");
        assert!(
            ot.is_none(),
            "sin puerto canonico ni SYN se descarta por orientacion incierta"
        );
    }

    #[test]
    fn modbus_span_traffic_produces_observation_without_flow_aggregation() {
        let key = b"ot-test-key";
        let transport = tcp(49152, 502, 0x18, &MODBUS_PAYLOAD);
        let packet = ipv4([10, 0, 0, 1], [10, 0, 0, 2], 6, 0x4000, &transport);
        let (update, ot) = parse_packet(&local(LOCAL), &packet, 0, Some(key)).expect("sin error");
        let ot = ot.expect("observacion OT en SPAN");
        assert_eq!(ot.protocol, sc_ot::Protocol::Modbus);
        let update = update.expect("FlowUpdate transportado");
        assert_eq!(update.bytes, 0);
        assert_eq!(update.packets, 0);
    }

    #[test]
    fn syn_previo_orienta_datos_en_puerto_no_canonico() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        // El SYN sin payload no produce observación, pero deja la orientación.
        let syn = tcp_seq(49152, 8502, 0x02, 100, &[]);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &syn);
        let (_, ot) = parser.parse(&local_set, &packet, 0).expect("sin error");
        assert!(ot.is_none(), "el SYN sin payload no produce observacion");

        let data = tcp_seq(49152, 8502, 0x18, 101, &MODBUS_PAYLOAD);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &data);
        let (_, ot) = parser.parse(&local_set, &packet, 1).expect("sin error");
        let ot = ot.expect("el SYN previo debe orientar el paquete de datos");
        assert_eq!(ot.protocol, sc_ot::Protocol::Modbus);
        assert_eq!(ot.server_port, 8502);
        let local_ip = u32::from(std::net::Ipv4Addr::from(LOCAL)) as u128;
        let remote_ip = u32::from(std::net::Ipv4Addr::from(REMOTE)) as u128;
        assert_eq!(ot.client, host_key(local_ip, key));
        assert_eq!(ot.server, host_key(remote_ip, key));
    }

    #[test]
    fn syn_previo_orienta_tambien_la_respuesta() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        let syn = tcp_seq(49152, 8502, 0x02, 500, &[]);
        parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &syn), 0)
            .expect("sin error");

        let response = tcp_seq(8502, 49152, 0x18, 900, &MODBUS_PAYLOAD);
        let (_, ot) = parser
            .parse(&local_set, &ipv4(REMOTE, LOCAL, 6, 0x4000, &response), 1)
            .expect("sin error");
        let ot = ot.expect("la respuesta se orienta por el SYN del cliente");
        assert_eq!(ot.server_port, 8502);
        let local_ip = u32::from(std::net::Ipv4Addr::from(LOCAL)) as u128;
        let remote_ip = u32::from(std::net::Ipv4Addr::from(REMOTE)) as u128;
        assert_eq!(ot.client, host_key(local_ip, key));
        assert_eq!(ot.server, host_key(remote_ip, key));
    }

    #[test]
    fn syn_ack_previo_orienta_flujo_capturado_a_mitad() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        // Captura iniciada después del SYN: SYN-ACK del servidor al cliente.
        let synack = tcp_seq(8502, 49152, 0x12, 700, &[]);
        parser
            .parse(&local_set, &ipv4(REMOTE, LOCAL, 6, 0x4000, &synack), 0)
            .expect("sin error");

        let data = tcp_seq(8502, 49152, 0x18, 701, &MODBUS_PAYLOAD);
        let (_, ot) = parser
            .parse(&local_set, &ipv4(REMOTE, LOCAL, 6, 0x4000, &data), 1)
            .expect("sin error");
        let ot = ot.expect("el SYN-ACK previo orienta el flujo");
        let local_ip = u32::from(std::net::Ipv4Addr::from(LOCAL)) as u128;
        let remote_ip = u32::from(std::net::Ipv4Addr::from(REMOTE)) as u128;
        assert_eq!(ot.client, host_key(local_ip, key));
        assert_eq!(ot.server, host_key(remote_ip, key));
    }

    #[test]
    fn retransmision_misma_secuencia_no_duplica_observacion() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);
        let transport = tcp_seq(49152, 502, 0x18, 7, &MODBUS_PAYLOAD);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &transport);

        let (first_update, first_ot) = parser.parse(&local_set, &packet, 0).expect("sin error");
        let (second_update, second_ot) = parser.parse(&local_set, &packet, 1).expect("sin error");
        assert!(
            first_update.is_some() && second_update.is_some(),
            "el byte sigue contando en el agregado"
        );
        assert!(first_ot.is_some(), "la primera transmision observa");
        assert!(
            second_ot.is_none(),
            "la retransmision no duplica la observacion OT"
        );
    }

    #[test]
    fn secuencia_nueva_si_genera_observacion() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        let first = tcp_seq(49152, 502, 0x18, 10, &MODBUS_PAYLOAD);
        let second = tcp_seq(49152, 502, 0x18, 11, &MODBUS_PAYLOAD);
        let (_, ot_first) = parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &first), 0)
            .expect("sin error");
        let (_, ot_second) = parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &second), 1)
            .expect("sin error");
        assert!(ot_first.is_some());
        assert!(
            ot_second.is_some(),
            "una secuencia nueva no es retransmision"
        );
    }

    #[test]
    fn pdu_truncado_o_dividido_se_descarta_sin_panic() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        // PDU partido en dos segmentos: sin reensamblado, ninguno clasifica.
        let first = tcp_seq(49152, 502, 0x18, 1, &MODBUS_PAYLOAD[..4]);
        let second = tcp_seq(49152, 502, 0x18, 5, &MODBUS_PAYLOAD[4..]);
        for (ts, transport) in [(0, first), (1, second)] {
            let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &transport);
            let (update, ot) = parser
                .parse(&local_set, &packet, ts)
                .expect("sin panic ni error");
            assert!(update.is_some());
            assert!(
                ot.is_none(),
                "un PDU incompleto no se reensambla ni clasifica"
            );
        }
    }

    #[test]
    fn cabecera_mbap_completa_con_payload_incompleto_es_probable() {
        let key = b"ot-test-key";
        // MBAP completo (declara 6 bytes) y el segmento solo trae unit id y
        // código de función: firma parcial de un único segmento, sin reassembly.
        let truncated: [u8; 8] = [0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x01, 0x03];
        let transport = tcp(49152, 502, 0x18, &truncated);
        let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &transport);
        let (update, ot) = parse_packet(&local(LOCAL), &packet, 0, Some(key)).expect("sin error");
        assert!(update.is_some());
        let ot = ot.expect("la cabecera MBAP basta para una observacion probable");
        assert_eq!(ot.protocol, sc_ot::Protocol::Modbus);
        assert_eq!(ot.confidence, 0.5);
        assert!(
            ot.fn_codes.is_empty(),
            "sin payload completo no hay codigo de funcion"
        );
    }

    #[test]
    fn tabla_llena_no_barre_por_paquete_y_aprende_tras_el_barrido() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        for i in 0..MAX_FLOW_ENTRIES as u16 {
            let syn = tcp_seq(20000 + i, 8502, 0x02, 1, &[]);
            parser
                .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &syn), 0)
                .expect("sin error");
        }
        assert_eq!(parser.state.flows.len(), MAX_FLOW_ENTRIES);

        // Dentro del intervalo no hay barrido: el flujo nuevo queda sin estado
        // y un paquete de datos no canónico no puede orientarse.
        let new_syn = tcp_seq(1010, 8600, 0x02, 1, &[]);
        parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &new_syn), 1)
            .expect("sin error");
        assert_eq!(parser.state.flows.len(), MAX_FLOW_ENTRIES);
        let data = tcp_seq(1010, 8600, 0x18, 2, &MODBUS_PAYLOAD);
        let (_, ot) = parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &data), 2)
            .expect("sin error");
        assert!(ot.is_none(), "sin estado no se aprende orientacion");

        // Pasados el TTL y el intervalo, el barrido libera la tabla y el flujo
        // nuevo vuelve a aprender orientación.
        let after = FLOW_TTL_NS + PRUNE_INTERVAL_NS;
        parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &new_syn), after)
            .expect("sin error");
        assert_eq!(parser.state.flows.len(), 1);
        let (_, ot) = parser
            .parse(
                &local_set,
                &ipv4(LOCAL, REMOTE, 6, 0x4000, &data),
                after + 1,
            )
            .expect("sin error");
        assert!(ot.is_some(), "tras el barrido el flujo nuevo se orienta");
    }

    #[test]
    fn estado_por_flujo_esta_acotado() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        for i in 0..(MAX_FLOW_ENTRIES as u16 + 100) {
            let syn = tcp_seq(20000 + i, 8502, 0x02, 1, &[]);
            let packet = ipv4(LOCAL, REMOTE, 6, 0x4000, &syn);
            parser.parse(&local_set, &packet, 0).expect("sin error");
        }
        assert!(
            parser.state.flows.len() <= MAX_FLOW_ENTRIES,
            "el estado por flujo debe quedar acotado"
        );
    }

    #[test]
    fn packet_parser_alimenta_y_reutiliza_la_cache_de_host_key() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        let request = tcp_seq(49152, 502, 0x18, 1, &MODBUS_PAYLOAD);
        let (_, first) = parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &request), 0)
            .expect("sin error");
        let first = first.expect("observacion");
        assert_eq!(
            parser.state.host_keys.entries.len(),
            2,
            "maestro y servidor quedan cacheados"
        );

        // Otro flujo con las mismas IPs: reutiliza la caché, no agrega entradas.
        let other_flow = tcp_seq(49153, 502, 0x18, 9, &MODBUS_PAYLOAD);
        let (_, second) = parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &other_flow), 1)
            .expect("sin error");
        let second = second.expect("observacion");
        assert_eq!(second.client, first.client);
        assert_eq!(second.server, first.server);
        assert_eq!(
            parser.state.host_keys.entries.len(),
            2,
            "una IP ya cacheada no agrega entrada"
        );

        // Una IP nueva sí agrega la suya: la caché la usa el parser entre
        // paquetes, no solo el tipo `HostKeyCache` en aislamiento.
        let new_source = tcp_seq(49154, 502, 0x18, 1, &MODBUS_PAYLOAD);
        let new_source_ip = [192, 168, 1, 42];
        parser
            .parse(
                &local_set,
                &ipv4(new_source_ip, REMOTE, 6, 0x4000, &new_source),
                2,
            )
            .expect("sin error");
        assert_eq!(parser.state.host_keys.entries.len(), 3);
    }

    #[test]
    fn el_barrido_del_parser_expira_la_cache_de_host_key() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        let request = tcp_seq(49152, 502, 0x18, 1, &MODBUS_PAYLOAD);
        parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &request), 0)
            .expect("sin error");
        assert_eq!(parser.state.host_keys.entries.len(), 2);

        // Pasado el TTL, un paquete sin firma OT dispara el barrido y no
        // repuebla la caché.
        let foreign = tcp_seq(49152, 443, 0x18, 2, b"GET / HTTP/1.1\r\n\r\n");
        parser
            .parse(
                &local_set,
                &ipv4(LOCAL, REMOTE, 6, 0x4000, &foreign),
                HOST_KEY_TTL_NS * 2,
            )
            .expect("sin error");
        assert!(
            parser.state.host_keys.entries.is_empty(),
            "el barrido periodico del parser expira la cache"
        );
    }

    #[test]
    fn cache_de_host_key_reutiliza_y_expira() {
        let key = b"ot-test-key";
        let mut cache = HostKeyCache::default();
        let ip = 0x0a00_0001u128;

        let first = cache.host_key(key, ip, 0);
        assert_eq!(first, ot_host_key_hex(key, ip));
        assert_eq!(
            cache.host_key(key, ip, 1),
            first,
            "la IP cacheada no cambia"
        );
        assert_eq!(cache.entries.len(), 1, "una entrada por IP");

        cache.retain_recent(HOST_KEY_TTL_NS * 2);
        assert!(cache.entries.is_empty(), "el TTL libera la entrada");
    }

    #[test]
    fn cache_de_host_key_esta_acotada() {
        let key = b"ot-test-key";
        let mut cache = HostKeyCache::default();
        for ip in 0..(MAX_HOST_KEY_ENTRIES as u128 + 10) {
            cache.host_key(key, ip, 0);
        }
        assert_eq!(cache.entries.len(), MAX_HOST_KEY_ENTRIES);
    }

    #[test]
    fn flujo_expirado_pierde_la_orientacion() {
        let key = b"ot-test-key";
        let mut parser = PacketParser::new(Some(key.to_vec()));
        let local_set = local(LOCAL);

        let syn = tcp_seq(49152, 8502, 0x02, 100, &[]);
        parser
            .parse(&local_set, &ipv4(LOCAL, REMOTE, 6, 0x4000, &syn), 0)
            .expect("sin error");

        let expired_ts = FLOW_TTL_NS + PRUNE_INTERVAL_NS;
        let data = tcp_seq(49152, 8502, 0x18, 101, &MODBUS_PAYLOAD);
        let (_, ot) = parser
            .parse(
                &local_set,
                &ipv4(LOCAL, REMOTE, 6, 0x4000, &data),
                expired_ts,
            )
            .expect("sin error");
        assert!(ot.is_none(), "un flujo expirado no conserva orientacion");
    }

    #[test]
    fn el_relleno_ethernet_no_cuenta_como_carga() {
        let syn = tcp_seq(49152, 502, 0x02, 1, &[]);
        let data = tcp_seq(49152, 502, 0x18, 2, b"hola");
        let mut frame = ipv4(LOCAL, REMOTE, 6, 0x4000, &data);
        // Relleno Ethernet hasta la trama mínima: queda fuera del datagrama IP.
        frame.extend_from_slice(&[0u8; 20]);
        let mut parser = PacketParser::new(None);
        parser
            .parse(&local(LOCAL), &ipv4(LOCAL, REMOTE, 6, 0x4000, &syn), 0)
            .expect("sin error");
        let (flow, _) = parser.parse(&local(LOCAL), &frame, 1).expect("sin error");
        let flow = flow.expect("flujo local");
        assert_eq!(flow.bytes, 4, "solo la carga TCP, no el relleno");
    }

    proptest::proptest! {
        #![proptest_config(proptest::prelude::ProptestConfig::with_cases(512))]

        /// Una trama arbitraria nunca debe provocar un pánico: el parser
        /// devuelve error, `None` o un flujo (auditoría 0.1.16, H-15).
        #[test]
        fn ninguna_trama_arbitraria_provoca_panico(
            bytes in proptest::collection::vec(proptest::prelude::any::<u8>(), 0..1600)
        ) {
            let local = LocalIpSet(HashSet::new());
            let _ = parse_packet(&local, &bytes, 0, Some(b"clave-de-prueba"));
        }
    }
}
