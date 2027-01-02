//! Control negativo de capa 2 y capa 3. No es código de producción.
#![forbid(unsafe_code)]

use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};

/// Envía un datagrama a propósito: clippy y el grep deben detectarlo.
pub fn control_send() -> std::io::Result<usize> {
    let sock = UdpSocket::bind("127.0.0.1:0")?;
    sock.send_to(&[0u8; 4], SocketAddrV4::new(Ipv4Addr::LOCALHOST, 9))
}
