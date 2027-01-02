//! Control negativo de capa 4. No es código de producción.

use windows_sys::Win32::NetworkManagement::IpHelper::SendARP;
use windows_sys::Win32::Networking::WinSock::IPAddr;

/// Llama a `SendARP` a propósito: el grafo del gate debe rechazar el crate.
#[allow(dead_code)]
pub fn control_sendarp(ip: IPAddr) -> u32 {
    let mut mac = [0u8; 6];
    let mut len = mac.len() as u32;
    unsafe { SendARP(ip, 0, mac.as_mut_ptr() as *mut _, &mut len) }
}
