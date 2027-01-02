//! Property tests de `sc-discover` (tarea 1.5), patrón de
//! `sc-ot/tests/properties.rs`.
//!
//! Cubren los criterios del plan: ningún decoder paniquea con bytes
//! arbitrarios de 0 a 2048 B, todo PDU malformado devuelve `Ok`, y
//! `classify_frame` mantiene su idioma de confianza. El `cargo fuzz` real
//! queda como deuda medida: la toolchain es `stable`.

use proptest::prelude::*;
use sc_discover::{arp, classify_frame, mdns, netbios, ssdp, wsdd, Confidence, DeviceType};

fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 256,
        ..ProptestConfig::default()
    }
}

proptest! {
    #![proptest_config(config())]

    /// Bytes arbitrarios de 0 a 2048 B: los cinco decoders devuelven `Ok` sin
    /// panic.
    #[test]
    fn bytes_arbitrarios_nunca_paniquean(
        data in proptest::collection::vec(any::<u8>(), 0..=2048usize),
    ) {
        prop_assert!(arp::decode(&data).is_ok());
        prop_assert!(mdns::decode(&data).is_ok());
        prop_assert!(ssdp::decode(&data).is_ok());
        prop_assert!(wsdd::decode(&data).is_ok());
        prop_assert!(netbios::decode(&data).is_ok());
    }

    /// `classify_frame` no paniquea y su clasificación es coherente.
    #[test]
    fn clasificar_bytes_arbitrarios_es_coherente(
        data in proptest::collection::vec(any::<u8>(), 0..=2048usize),
    ) {
        let c = classify_frame(&data);
        prop_assert!(!c.device_type.as_str().is_empty());
        if c.device_type == DeviceType::Unknown {
            prop_assert_eq!(c.confidence, Confidence::Reject);
        } else {
            prop_assert!(matches!(
                c.confidence,
                Confidence::Confirmed | Confidence::Probable
            ));
        }
        prop_assert_eq!(c.os_confidence.is_some(), c.os_family.is_some());
        // Sin duplicados en las fuentes.
        let mut seen = c.sources.clone();
        seen.sort();
        seen.dedup();
        prop_assert_eq!(seen.len(), c.sources.len());
    }
}
