//! Mide el costo por paquete de `run_live_with_updates()` y de `PacketParser`.
//!
//! Ejecutar desde `agent/`:
//! `cargo run --release -p sc-capture --example lock_bench`
//!
//! El escritor simula el monitor de IPs cada 5 ms (1000× más frecuente que el
//! tick real de 5 s) para medir el peor caso del `RwLock` histórico. La ruta
//! final no usa lock: el hilo de captura solo consulta una bandera atómica y
//! drena el canal cuando el monitor avisa un cambio.
//!
//! La segunda mitad mide el parser con estado por flujo y OT habilitado
//! (orientación, deduplicación, disecado y HMAC), el fallo de la caché de
//! `host_key`, la ruta de tabla llena y el costo del barrido de expiración.
//!
//! Correr 3–5 veces y usar la mediana: el ratio depende de la frecuencia de CPU.

use sc_capture::{parse_packet, LocalIpSet, PacketParser, MAX_FLOW_ENTRIES};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant};

const OPS: usize = 10_000_000;
/// Menos iteraciones para la ruta OT: cada paquete cuesta órdenes de magnitud
/// más que el parseo sin estado.
const OT_OPS: usize = 1_000_000;
const WRITER_TICK: Duration = Duration::from_millis(5);
/// Igual a `PRUNE_INTERVAL_NS` en `sc-capture::parser`.
const PRUNE_INTERVAL_NS: i64 = 10_000_000_000;
/// PDU Modbus mínima confirmada: MBAP (6) + unit id + código de función 0x03.
const MODBUS_PDU: [u8; 8] = [0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x01, 0x03];
/// Offset de `seq` en la trama: Ethernet (14) + IPv4 (20) + TCP (4).
const SEQ_OFFSET: usize = 38;
/// Offsets de las IP de origen y destino: Ethernet (14) + IPv4 (12 y 16).
const SRC_IP_OFFSET: usize = 26;
const DST_IP_OFFSET: usize = 30;

fn ns_per_op(elapsed: Duration) -> f64 {
    ns_per_op_n(elapsed, OPS)
}

fn ns_per_op_n(elapsed: Duration, ops: usize) -> f64 {
    elapsed.as_nanos() as f64 / ops as f64
}

fn v4(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
    IpAddr::V4(Ipv4Addr::new(a, b, c, d))
}

/// Ethernet + IPv4 + TCP mínimo y válido para medir el parseo real.
fn tcp_packet_to(dst_port: u16, payload: &[u8]) -> Vec<u8> {
    let mut packet = vec![0u8; 14];
    packet[12] = 0x08;
    packet[13] = 0x00;

    let total = 20 + 20 + payload.len();
    packet.extend_from_slice(&[0x45, 0]);
    packet.extend_from_slice(&(total as u16).to_be_bytes());
    packet.extend_from_slice(&[0, 1]);
    packet.extend_from_slice(&0x4000u16.to_be_bytes());
    packet.extend_from_slice(&[64, 6, 0, 0]);
    packet.extend_from_slice(&[192, 168, 1, 40]);
    packet.extend_from_slice(&[8, 8, 8, 8]);

    packet.extend_from_slice(&49152u16.to_be_bytes());
    packet.extend_from_slice(&dst_port.to_be_bytes());
    packet.extend_from_slice(&1u32.to_be_bytes()); // seq
    packet.extend_from_slice(&[0; 4]); // ack
    packet.extend_from_slice(&[0x50, 0x18]); // data offset 5, PSH|ACK
    packet.extend_from_slice(&[0; 6]); // window, checksum, urgent
    packet.extend_from_slice(payload);
    packet
}

fn tcp_packet() -> Vec<u8> {
    tcp_packet_to(443, &[])
}

fn set_seq(packet: &mut [u8], seq: u32) {
    packet[SEQ_OFFSET..SEQ_OFFSET + 4].copy_from_slice(&seq.to_be_bytes());
}

fn set_ips(packet: &mut [u8], src: [u8; 4], dst: [u8; 4]) {
    packet[SRC_IP_OFFSET..SRC_IP_OFFSET + 4].copy_from_slice(&src);
    packet[DST_IP_OFFSET..DST_IP_OFFSET + 4].copy_from_slice(&dst);
}

fn main() {
    let ips = LocalIpSet::from_config(&[
        v4(192, 168, 1, 40),
        v4(192, 168, 1, 1),
        v4(10, 0, 0, 5),
        IpAddr::V6(Ipv6Addr::new(0xfe80, 0, 0, 0, 1, 2, 3, 4)),
    ]);
    let target = u32::from(Ipv4Addr::new(192, 168, 1, 40)) as u128;
    let shared = Arc::new(RwLock::new(ips));

    // Baseline: HashSet local, sin lock.
    let local = shared.read().unwrap().clone();
    let started = Instant::now();
    let mut hits = 0usize;
    for _ in 0..OPS {
        if local.contains(target) {
            hits += 1;
        }
    }
    let baseline = ns_per_op(started.elapsed());

    // Costo real de Eth+IPv4+TCP con el parser, sin lock. Es la referencia
    // para el criterio "< 10 % del parseo".
    let packet = tcp_packet();
    let started = Instant::now();
    for _ in 0..OPS {
        if let Ok((Some(_), _)) = parse_packet(&local, &packet, 0, None) {
            hits += 1;
        }
    }
    let parse = ns_per_op(started.elapsed());

    // Parser con estado por flujo y OT habilitado: ruta caliente real. Cada
    // iteración cambia la secuencia para no medir solo el camino de
    // retransmisión (que la ventana de dedup suprime antes de disecar).
    let ot_key = b"lock-bench-ot-key".to_vec();
    let mut ot_packet = tcp_packet_to(502, &MODBUS_PDU);
    let mut ot_parser = PacketParser::new(Some(ot_key.clone()));
    let started = Instant::now();
    for i in 0..OT_OPS {
        set_seq(&mut ot_packet, i as u32);
        if let Ok((Some(_), Some(_))) = ot_parser.parse(&local, &ot_packet, 0) {
            hits += 1;
        }
    }
    let ot_enabled = ns_per_op_n(started.elapsed(), OT_OPS);

    // Fallo de caché en un parser ya activo: IP de origen y destino nuevas en
    // cada paquete, con el parser y su clave preparados fuera del cronómetro.
    // Pasadas las primeras 512 iteraciones la caché está llena y solo recalcula.
    let mut miss_parser = PacketParser::new(Some(ot_key.clone()));
    let mut miss_packet = tcp_packet_to(502, &MODBUS_PDU);
    let started = Instant::now();
    for i in 0..OT_OPS {
        let hi = (i >> 8) as u8;
        let lo = i as u8;
        set_ips(&mut miss_packet, [172, 16, hi, lo], [10, 200, hi, lo]);
        if let Ok((Some(_), Some(_))) = miss_parser.parse(&local, &miss_packet, 0) {
            hits += 1;
        }
    }
    let ot_miss = ns_per_op_n(started.elapsed(), OT_OPS);

    // Mismo parser sin clave: solo parseo y chequeo de estado deshabilitado.
    let mut plain_parser = PacketParser::new(None);
    let started = Instant::now();
    for _ in 0..OT_OPS {
        if let Ok((Some(_), _)) = plain_parser.parse(&local, &ot_packet, 0) {
            hits += 1;
        }
    }
    let ot_disabled = ns_per_op_n(started.elapsed(), OT_OPS);

    // OT habilitado con un payload que no clasifica: aísla parseo + estado +
    // clasificación del costo de la observación (HMAC y formato del `host_key`).
    let mut foreign_packet = tcp_packet_to(443, b"GET / HTTP/1.1\r\n\r\n");
    let mut foreign_parser = PacketParser::new(Some(ot_key.clone()));
    let started = Instant::now();
    for i in 0..OT_OPS {
        set_seq(&mut foreign_packet, i as u32);
        if let Ok((Some(_), None)) = foreign_parser.parse(&local, &foreign_packet, 0) {
            hits += 1;
        }
    }
    let ot_state_only = ns_per_op_n(started.elapsed(), OT_OPS);

    // Tabla llena: el flujo nuevo no aprende orientación ni deduplica, pero el
    // paquete se procesa igual. Mismo `ts` para que no haya barrido.
    let mut saturated = PacketParser::new(Some(ot_key));
    for i in 0..MAX_FLOW_ENTRIES {
        let fill = tcp_packet_to(20000 + i as u16, &[]);
        if saturated.parse(&local, &fill, 0).is_err() {
            panic!("paquete de relleno invalido");
        }
    }
    let probe = tcp_packet_to(8600, &MODBUS_PDU);
    let started = Instant::now();
    for _ in 0..OT_OPS {
        if let Ok((Some(_), _)) = saturated.parse(&local, &probe, 1) {
            hits += 1;
        }
    }
    let saturated_ns = ns_per_op_n(started.elapsed(), OT_OPS);

    // Barrido de expiración sobre la tabla llena: ocurre como máximo una vez
    // cada `PRUNE_INTERVAL_NS`, nunca por paquete.
    let started = Instant::now();
    let _ = saturated.parse(&local, &probe, PRUNE_INTERVAL_NS);
    let sweep_us = started.elapsed().as_nanos() as f64 / 1_000.0;

    // RwLock read sin escritor (diseño anterior).
    let started = Instant::now();
    for _ in 0..OPS {
        let guard = shared.read().unwrap();
        if guard.contains(target) {
            hits += 1;
        }
    }
    let uncontended = ns_per_op(started.elapsed());

    // RwLock read con un escritor cada 5 ms. `stop` evita esperar al terminar.
    let stop = Arc::new(AtomicBool::new(false));
    let writer_shared = Arc::clone(&shared);
    let writer_stop = Arc::clone(&stop);
    let writer = thread::spawn(move || {
        while !writer_stop.load(Ordering::Relaxed) {
            thread::sleep(WRITER_TICK);
            let mut guard = writer_shared.write().unwrap();
            *guard = guard.clone();
        }
    });

    thread::sleep(WRITER_TICK + Duration::from_millis(1));
    let started = Instant::now();
    for _ in 0..OPS {
        let guard = shared.read().unwrap();
        if guard.contains(target) {
            hits += 1;
        }
    }
    let contended = ns_per_op(started.elapsed());

    stop.store(true, Ordering::Relaxed);
    writer.join().expect("escritor del benchmark");

    // Ruta final: el hilo de captura es dueño del conjunto y solo toca el
    // canal cuando el monitor activa la bandera. El caso normal es un swap.
    let (ip_tx, updates) = mpsc::channel::<LocalIpSet>();
    let dirty = Arc::new(AtomicBool::new(false));
    let mut channel_local = local.clone();
    let started = Instant::now();
    for _ in 0..OPS {
        if dirty.swap(false, Ordering::Acquire) {
            while let Ok(updated) = updates.try_recv() {
                channel_local = updated;
            }
        }
        if channel_local.contains(target) {
            hits += 1;
        }
    }
    let channel = ns_per_op(started.elapsed());
    drop(ip_tx);

    println!("baseline sin lock:     {baseline:>10.2} ns/op");
    println!("RwLock uncontended:    {uncontended:>10.2} ns/op");
    println!("RwLock contended(5ms): {contended:>10.2} ns/op");
    println!("canal try_recv:        {channel:>10.2} ns/op");
    println!(
        "overhead RwLock:       {:>10.2} ns/op",
        uncontended - baseline
    );
    println!(
        "overhead contended:    {:>10.2} ns/op",
        contended - baseline
    );
    println!("overhead canal:        {:>10.2} ns/op", channel - baseline);
    println!("parse Eth+IPv4+TCP:    {parse:>10.2} ns/op");
    println!("PacketParser OT off:   {ot_disabled:>10.2} ns/op");
    println!(
        "PacketParser OT sin firma: {ot_state_only:>10.2} ns/op  (payload no OT: parseo + estado)"
    );
    println!(
        "PacketParser OT on:    {ot_enabled:>10.2} ns/op  (flujo e IP cacheados, PDU Modbus confirmada)"
    );
    println!(
        "PacketParser IP nueva: {ot_miss:>10.2} ns/op  (dos IP nuevas por paquete, parser activo)"
    );
    println!(
        "PacketParser tabla llena: {:>10.2} ns/op  (flujo nuevo, sin aprendizaje ni barrido)",
        saturated_ns
    );
    println!("barrido 4096 flujos:   {sweep_us:>10.2} us  (como máximo uno cada 10 s)");
    println!(
        "overhead/parse RwLock: {:>10.2} %",
        (uncontended - baseline) / parse * 100.0
    );
    println!(
        "overhead/parse canal:  {:>10.2} %",
        (channel - baseline) / parse * 100.0
    );
    println!("hits={hits} (evita optimización)");
}
