use sc_capture::{generate_loopback_trace, run_offline, run_offline_with_discovery, LocalIpSet};

#[test]
fn offline_con_descubrimiento_entrega_tramas_arp_y_tcp() {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("loopback.pcap");
    generate_loopback_trace(&path).expect("fixture");

    let mut channel =
        run_offline_with_discovery(&path, LocalIpSet::default(), None, true).expect("canal");
    let discovery = channel.discovery.as_mut().expect("canal de descubrimiento");

    // Drena ambos canales para que el hilo lector no se bloquee.
    while channel.rx.try_recv().is_ok() {}
    let mut frames = Vec::new();
    for _ in 0..100 {
        if let Ok(frame) = discovery.rx.try_recv() {
            frames.push(frame);
        } else if frames.len() >= 7 {
            break;
        } else {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
    assert!(
        frames.iter().any(|f| f.ethertype == 0x0806),
        "debe observar la trama ARP"
    );
    assert!(
        frames
            .iter()
            .all(|f| f.tcp_window.is_some() || f.ethertype == 0x0806),
        "las tramas TCP llevan ventana y el ARP no"
    );
    assert!(
        frames.iter().any(|f| f.ttl == Some(64)),
        "TTL IPv4 presente"
    );
}

#[test]
fn offline_sin_descubrimiento_no_crea_canal() {
    let channel = run_offline(
        std::path::Path::new("no-existe-esta-captura.pcap"),
        LocalIpSet::default(),
        None,
    )
    .expect("canal");
    assert!(channel.discovery.is_none());
}
