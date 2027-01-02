//! Descubrimiento de dispositivos LAN — esqueleto de la Fase 0.
//!
//! Este crate nace vacío a propósito: el banco de escenarios (Fase 0) existe
//! antes que el detector (AGENTS.md §9.4). Las tareas 1.2 a 1.4 agregan los
//! decoders puros sobre `&[u8]`: mDNS, SSDP, WS-Discovery, NetBIOS, ARP,
//! huella de SO y clasificación.
//!
//! Reglas estructurales desde el primer commit:
//!
//! - `[dependencies]` vacío: ningún decoder puede abrir un socket.
//! - `#![forbid(unsafe_code)]`: el `unsafe` del modo activo vive en
//!   `sc-discover-active` (ADR-0041).
//! - Todo PDU malformado devuelve `Ok(None)` (tarea 1.3), sin `panic`.

#![forbid(unsafe_code)]

pub mod oui;

/// Techo duro de dispositivos en la caché local y en el bloque enviado.
pub const MAX_DEVICES: usize = 2048;
