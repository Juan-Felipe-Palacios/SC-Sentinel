// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Prueba end-to-end: pcap capturado -> FlowUpdate.ot -> WindowAggregator -> snapshot.ot.

use sc_aggregate::{AggregatedWindow, AggregatorConfig, Clock, WindowAggregator};
use sc_capture::{run_offline, LocalIpSet};
use sc_detect::{Allowlist, OtConfig, OtDetector};
use sc_geo::NoLookup;
use sc_telemetry::HealthRegistry;
use std::collections::HashSet;
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

struct StepClock(Arc<AtomicI64>);

impl Clock for StepClock {
    fn now_epoch_s(&self) -> i64 {
        self.0.load(Ordering::Relaxed)
    }
}

fn write_pcap(path: &PathBuf) {
    let mut file = File::create(path).expect("crear pcap");
    // Global header (little endian magic, ethernet).
    file.write_all(&0xa1b2c3d4u32.to_be_bytes()).unwrap();
    file.write_all(&2u16.to_be_bytes()).unwrap();
    file.write_all(&4u16.to_be_bytes()).unwrap();
    file.write_all(&0i32.to_be_bytes()).unwrap();
    file.write_all(&0u32.to_be_bytes()).unwrap();
    file.write_all(&65535u32.to_be_bytes()).unwrap();
    file.write_all(&1u32.to_be_bytes()).unwrap();

    let packet = build_tcp_packet(
        &[0x00, 0x11, 0x22, 0x33, 0x44, 0x55],
        &[0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb],
        &[10, 0, 0, 1],
        &[10, 0, 0, 2],
        1234,
        502,
        &[0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x01, 0x03],
        1,
    );

    let ts_sec: u32 = 1700000000;
    let ts_usec: u32 = 0;
    file.write_all(&ts_sec.to_be_bytes()).unwrap();
    file.write_all(&ts_usec.to_be_bytes()).unwrap();
    file.write_all(&(packet.len() as u32).to_be_bytes())
        .unwrap();
    file.write_all(&(packet.len() as u32).to_be_bytes())
        .unwrap();
    file.write_all(&packet).unwrap();
    file.flush().unwrap();
}

#[allow(clippy::too_many_arguments)]
fn build_tcp_packet(
    src_mac: &[u8; 6],
    dst_mac: &[u8; 6],
    src_ip: &[u8; 4],
    dst_ip: &[u8; 4],
    src_port: u16,
    dst_port: u16,
    payload: &[u8],
    seq: u32,
) -> Vec<u8> {
    let mut packet = Vec::new();
    packet.extend_from_slice(dst_mac);
    packet.extend_from_slice(src_mac);
    packet.extend_from_slice(&[0x08, 0x00]);

    packet.push(0x45);
    packet.push(0x00);
    let total_len = 20 + 20 + payload.len();
    packet.extend_from_slice(&(total_len as u16).to_be_bytes());
    packet.extend_from_slice(&[0x00, 0x01]);
    packet.extend_from_slice(&[0x40, 0x00]);
    packet.push(64);
    packet.push(6);
    packet.extend_from_slice(&[0x00, 0x00]);
    packet.extend_from_slice(src_ip);
    packet.extend_from_slice(dst_ip);
    let ip_checksum = checksum(&packet[14..34]);
    packet[24..26].copy_from_slice(&ip_checksum);

    let tcp_start = packet.len();
    packet.extend_from_slice(&src_port.to_be_bytes());
    packet.extend_from_slice(&dst_port.to_be_bytes());
    packet.extend_from_slice(&seq.to_be_bytes());
    packet.extend_from_slice(&[0x00, 0x00, 0x00, 0x01]);
    packet.push(0x50);
    packet.push(0x18);
    packet.extend_from_slice(&[0x05, 0xb4]);
    packet.extend_from_slice(&[0x00, 0x00]);
    packet.extend_from_slice(&[0x00, 0x00]);

    let mut tcp_pseudo = Vec::new();
    tcp_pseudo.extend_from_slice(src_ip);
    tcp_pseudo.extend_from_slice(dst_ip);
    tcp_pseudo.push(0x00);
    tcp_pseudo.push(6);
    let tcp_len = 20 + payload.len();
    tcp_pseudo.extend_from_slice(&(tcp_len as u16).to_be_bytes());
    tcp_pseudo.extend_from_slice(&packet[tcp_start..tcp_start + 20]);
    tcp_pseudo.extend_from_slice(payload);
    let tcp_checksum = checksum(&tcp_pseudo);
    packet[tcp_start + 16..tcp_start + 18].copy_from_slice(&tcp_checksum);

    packet.extend_from_slice(payload);
    packet
}

fn checksum(data: &[u8]) -> [u8; 2] {
    let mut sum: u32 = 0;
    let mut i = 0;
    while i < data.len() {
        if i + 1 < data.len() {
            sum += ((data[i] as u32) << 8) | (data[i + 1] as u32);
        } else {
            sum += (data[i] as u32) << 8;
        }
        i += 2;
    }
    while sum >> 16 != 0 {
        sum = (sum & 0xffff) + (sum >> 16);
    }
    let result = !(sum as u16);
    result.to_be_bytes()
}

#[tokio::test]
async fn pcap_modbus_llega_a_snapshot_ot() {
    let mut path = std::env::temp_dir();
    path.push("sc-sentinel-ot-e2e.pcap");
    write_pcap(&path);

    // Ambos extremos son remotos: caso SPAN/TAP sin IP local del sensor.
    let mut local_set = HashSet::new();
    local_set.insert(u32::from(std::net::Ipv4Addr::new(192, 168, 1, 99)) as u128);
    let local = LocalIpSet(local_set);

    let channel = run_offline(&path, local, Some(b"ot-test-key".to_vec())).expect("run_offline");

    let clock = Arc::new(AtomicI64::new(1));
    let (tx, rx) = mpsc::channel(128);
    let (snap_tx, mut snap_rx) = mpsc::channel(16);

    // Reenvía las actualizaciones de captura al aggregator.
    let mut capture_rx = channel.rx;
    let forward = tokio::spawn(async move {
        while let Some(update) = capture_rx.recv().await {
            if tx.send(update).await.is_err() {
                break;
            }
        }
    });

    let aggregator = WindowAggregator::new(
        AggregatorConfig {
            window_seconds: 1,
            anonymize_hosts: false,
            hmac_key: b"test-key".to_vec(),
            top_hosts: 50,
            top_ports: 50,
            top_countries: 30,
            top_asns: 30,
            max_alerts: 50,
        },
        Arc::new(NoLookup),
        Arc::new(NoLookup),
        HealthRegistry::new(),
    )
    .with_clock(Arc::new(StepClock(clock.clone())));

    let handle = tokio::spawn(aggregator.run(rx, snap_tx));
    tokio::task::yield_now().await;

    // Cierra la ventana.
    clock.store(2, Ordering::Relaxed);

    let mut frame: Option<AggregatedWindow> = None;
    for _ in 0..4 {
        match tokio::time::timeout(Duration::from_secs(2), snap_rx.recv()).await {
            Ok(Some(candidate)) => {
                if !candidate.ot_observations.is_empty() {
                    frame = Some(candidate);
                    break;
                }
            }
            _ => break,
        }
    }
    let _ = forward.await;
    drop(handle);

    let mut frame = frame.expect("ot_observations debe estar poblado");
    let mut ot_detector = OtDetector::new(OtConfig {
        allowlist: Allowlist::default(),
        max_events: 50,
        cooldown_windows: 0,
    });
    let events = ot_detector.observe(frame.window.sequence, &frame.ot_observations);
    assert!(
        events.iter().any(|e| e.rule == "ot_new_master"),
        "debe generarse una alerta OT real desde el tráfico capturado"
    );
    // Usa la misma función de integración que producción.
    frame.snapshot.ot = Some(sc_detect::build_ot_block(
        events,
        &frame.ot_observations,
        &frame.window.start.to_rfc3339(),
        &frame.window.end.to_rfc3339(),
    ));
    let ot = frame.snapshot.ot.unwrap();
    assert!(!ot.endpoints.is_empty(), "debe haber endpoints OT");
    assert!(!ot.protocols.is_empty(), "debe haber protocolos OT");
    let _ = std::fs::remove_file(&path);
}
