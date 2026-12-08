// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Instancia única de la GUI (MVP, hallazgo #2).
//!
//! Un mutex nombrado por sesión de Windows. El primer proceso lo crea y lo
//! mantiene vivo; un segundo lanzamiento detecta el nombre y avisa antes de
//! salir. Activar la ventana existente queda como follow-up: requiere un canal
//! entre procesos y respeta UIPI.

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, HANDLE,
};
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONINFORMATION, MB_OK};

/// Nombre del mutex. `Local\` lo aísla por sesión: dos usuarios con sesión
/// propia pueden tener su GUI sin bloquearse.
pub fn instance_lock_name() -> &'static str {
    "Local\\SC-Sentinel-Gui"
}

pub enum Instance {
    /// Este proceso creó el mutex; el guard debe vivir hasta salir.
    Acquired(InstanceGuard),
    /// Ya hay una GUI viva en esta sesión.
    AlreadyRunning,
    /// No se pudo crear el mutex (error de Win32 distinto de ACCESS_DENIED).
    Failed(u32),
}

pub struct InstanceGuard {
    handle: HANDLE,
}

impl Drop for InstanceGuard {
    fn drop(&mut self) {
        // SAFETY: el handle lo devolvió CreateMutexW y se cierra una sola vez.
        unsafe {
            let _ = CloseHandle(self.handle);
        }
    }
}

pub fn acquire() -> Instance {
    acquire_named(instance_lock_name())
}

fn acquire_named(name: &str) -> Instance {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: `wide` termina en NUL y vive hasta que CreateMutexW retorna; sin
    // atributos de seguridad se usa la DACL por defecto del proceso.
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, wide.as_ptr()) };
    if handle.is_null() {
        // SAFETY: GetLastError no tiene precondiciones.
        let code = unsafe { GetLastError() };
        return if code == ERROR_ACCESS_DENIED {
            // El mutex existe pero la DACL no permite abrirlo (instancia
            // elevada). Hay otra instancia viva: no se crea una segunda.
            Instance::AlreadyRunning
        } else {
            Instance::Failed(code)
        };
    }
    // SAFETY: GetLastError no tiene precondiciones.
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        // SAFETY: se cierra el handle que ya no se va a usar.
        unsafe {
            let _ = CloseHandle(handle);
        }
        return Instance::AlreadyRunning;
    }
    Instance::Acquired(InstanceGuard { handle })
}

pub fn report_already_running() {
    message(
        "SC-Sentinel ya está en ejecución.\n\nAbrila desde el icono de la bandeja del sistema.",
        "SC-Sentinel",
    );
}

pub fn report_startup_failure(code: u32) {
    message(
        &format!("No se pudo iniciar SC-Sentinel (error de Windows {code})."),
        "SC-Sentinel",
    );
}

fn message(text: &str, caption: &str) {
    let text: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let caption: Vec<u16> = caption.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: ambas cadenas terminan en NUL y son válidas durante la llamada.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONINFORMATION,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_nombre_queda_en_la_sesion_local() {
        assert!(instance_lock_name().starts_with("Local\\"));
        assert!(instance_lock_name().contains("SC-Sentinel-Gui"));
    }

    #[test]
    fn una_segunda_instancia_se_detecta() {
        let name = format!("Local\\SC-Sentinel-Gui-test-{}", std::process::id());
        let guard = match acquire_named(&name) {
            Instance::Acquired(guard) => guard,
            _ => panic!("la primera instancia no se adquirió"),
        };
        assert!(matches!(acquire_named(&name), Instance::AlreadyRunning));
        drop(guard);
    }
}
