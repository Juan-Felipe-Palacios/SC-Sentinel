// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Icono de bandeja: menú Mostrar/Enrolar/Salir, doble clic para restaurar y
//! overlay de color según el estado del agente.
//!
//! Los eventos de bandeja se atienden con handlers globales de `tray-icon` y
//! `muda`, no dentro de `update()`: con la ventana minimizada eframe deja de
//! llamar a `update()` y los eventos del menú quedaban sin drenar (por eso
//! «Salir» no terminaba el proceso). Los handlers corren en el hilo de UI que
//! creó el icono; «Salir» oculta el icono y sale directamente, y «Mostrar» /
//! «Enrolar…» restauran la ventana con Win32 y dejan la acción pendiente para
//! el siguiente frame.

use crate::actions::{is_double_click, menu_effect, MenuAction, MenuEffect, Overlay, MENU_ITEMS};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tray_icon::menu::{Menu, MenuEvent, MenuItem};
use tray_icon::{Icon, TrayIcon, TrayIconBuilder, TrayIconEvent};

/// `WM_USER_HIDE_TRAYICON` de `tray-icon 0.15` (ventana oculta de la bandeja).
#[cfg(windows)]
const WM_USER_HIDE_TRAYICON: u32 = 6006;

struct TrayBridge {
    ctx: egui::Context,
    main_hwnd: AtomicIsize,
    tray_hwnd: AtomicIsize,
    pending: Mutex<Option<MenuAction>>,
    last_click: Mutex<Option<Instant>>,
}

impl TrayBridge {
    /// Restaura la ventana y deja la acción para que el próximo `update()` la
    /// aplique (cambiar de pestaña, enfocar, etc.).
    fn restore(&self, action: MenuAction) {
        *self
            .pending
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(action);
        restore_window(self.main_hwnd.load(Ordering::Relaxed));
        self.ctx.request_repaint();
    }

    /// «Salir»: quita el icono y termina el proceso aunque `update()` esté
    /// detenido por la ventana minimizada.
    fn quit(&self) {
        hide_tray_icon(self.tray_hwnd.load(Ordering::Relaxed));
        std::process::exit(0);
    }
}

pub struct Tray {
    tray: TrayIcon,
    bridge: Arc<TrayBridge>,
}

impl Tray {
    pub fn new(
        tooltip: &str,
        ctx: &egui::Context,
        main_hwnd: Option<isize>,
    ) -> Result<Self, String> {
        let menu = Menu::new();
        let mut items = Vec::with_capacity(MENU_ITEMS.len());
        for (label, action) in MENU_ITEMS {
            let item = MenuItem::new(label, true, None);
            menu.append(&item).map_err(|error| error.to_string())?;
            items.push((item.id().clone(), action));
        }

        let (width, height) = (32, 32);
        let icon = Icon::from_rgba(icon_rgba(width, Overlay::None), width, height)
            .map_err(|error| error.to_string())?;
        let tray = TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            .with_tooltip(tooltip)
            .with_icon(icon)
            .build()
            .map_err(|error| error.to_string())?;

        let bridge = Arc::new(TrayBridge {
            ctx: ctx.clone(),
            main_hwnd: AtomicIsize::new(main_hwnd.unwrap_or(0)),
            tray_hwnd: AtomicIsize::new(find_tray_hwnd().unwrap_or(0)),
            pending: Mutex::new(None),
            last_click: Mutex::new(None),
        });

        // `set_event_handler` usa un OnceCell global: se registra una sola vez
        // con los ids reales que creó `Menu::new`.
        let menu_bridge = Arc::clone(&bridge);
        MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
            let Some((_, action)) = items.iter().find(|(id, _)| *id == event.id) else {
                return;
            };
            match menu_effect(*action) {
                MenuEffect::Show => menu_bridge.restore(MenuAction::Show),
                MenuEffect::ShowEnrollTab => menu_bridge.restore(MenuAction::Enroll),
                MenuEffect::Exit => menu_bridge.quit(),
            }
        }));

        let icon_bridge = Arc::clone(&bridge);
        TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
            if let TrayIconEvent::Click {
                button: tray_icon::MouseButton::Left,
                button_state: tray_icon::MouseButtonState::Up,
                ..
            } = event
            {
                let now = Instant::now();
                let mut last = icon_bridge
                    .last_click
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if is_double_click(*last, now) {
                    *last = None;
                    drop(last);
                    icon_bridge.restore(MenuAction::Show);
                } else {
                    *last = Some(now);
                }
            }
        }));

        Ok(Self { tray, bridge })
    }

    /// Acción de bandeja que quedó pendiente para aplicar en el próximo frame.
    pub fn take_pending(&self) -> Option<MenuAction> {
        self.bridge
            .pending
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take()
    }

    pub fn set_overlay(&self, overlay: Overlay) {
        let (width, height) = (32, 32);
        if let Ok(icon) = Icon::from_rgba(icon_rgba(width, overlay), width, height) {
            let _ = self.tray.set_icon(Some(icon));
        }
    }

    pub fn set_tooltip(&self, text: &str) {
        let _ = self.tray.set_tooltip(Some(text));
    }

    /// Quita el icono antes de terminar el proceso (hallazgo #10).
    ///
    /// `std::process::exit` no ejecuta destructores: sin este paso el icono
    /// puede quedar visible hasta que Explorer refresque la bandeja.
    pub fn shutdown(self) {
        let _ = self.tray.set_visible(false);
    }
}

/// Restaura y enfoca la ventana principal sin depender de `update()`.
fn restore_window(hwnd: isize) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetForegroundWindow, ShowWindow, SW_RESTORE,
        };
        if hwnd == 0 {
            return;
        }
        unsafe {
            let hwnd = hwnd as HWND;
            ShowWindow(hwnd, SW_RESTORE);
            SetForegroundWindow(hwnd);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
    }
}

/// Oculta el icono de bandeja con el mismo mensaje que usa `TrayIcon::set_visible(false)`.
fn hide_tray_icon(hwnd: isize) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::SendMessageW;
        if hwnd == 0 {
            return;
        }
        unsafe {
            SendMessageW(hwnd as HWND, WM_USER_HIDE_TRAYICON, 0, 0);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
    }
}

/// HWND de la ventana oculta que `tray-icon` crea para el icono (clase
/// `tray_icon_app`) en este proceso. Se enumera solo el PID propio para no
/// confundirse con otra instancia.
#[cfg(windows)]
fn find_tray_hwnd() -> Option<isize> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowThreadProcessId,
    };

    struct Search {
        pid: u32,
        found: HWND,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != search.pid {
            return 1;
        }
        let mut buffer = [0u16; 64];
        let len = GetClassNameW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32);
        if len > 0 {
            let class = String::from_utf16_lossy(&buffer[..len as usize]);
            if class == "tray_icon_app" {
                search.found = hwnd;
                return 0;
            }
        }
        1
    }

    let mut search = Search {
        pid: unsafe { GetCurrentProcessId() },
        found: std::ptr::null_mut(),
    };
    unsafe {
        EnumWindows(Some(enum_proc), &mut search as *mut Search as LPARAM);
    }
    if search.found.is_null() {
        None
    } else {
        Some(search.found as isize)
    }
}

#[cfg(not(windows))]
fn find_tray_hwnd() -> Option<isize> {
    None
}

/// Genera el icono RGBA (32×32): disco cian con un punto de estado.
///
/// Se dibuja en código para no versionar binarios ni depender de un asset: el
/// mismo generador produce los tres overlays del spec.
pub fn icon_rgba(size: u32, overlay: Overlay) -> Vec<u8> {
    let accent = match overlay {
        Overlay::None => (34u8, 211u8, 238u8),
        Overlay::Warn => (251, 146, 60),
        Overlay::Error => (248, 113, 113),
    };
    let center = (size as f32 - 1.0) / 2.0;
    let radius = center - 1.0;
    let mut data = Vec::with_capacity((size * size * 4) as usize);

    for y in 0..size {
        for x in 0..size {
            let dx = x as f32 - center;
            let dy = y as f32 - center;
            let distance = (dx * dx + dy * dy).sqrt();
            if distance <= radius {
                // Relleno oscuro con borde de acento.
                if distance >= radius - 3.0 {
                    data.extend_from_slice(&[accent.0, accent.1, accent.2, 255]);
                } else {
                    data.extend_from_slice(&[11, 18, 32, 255]);
                }
            } else {
                data.extend_from_slice(&[0, 0, 0, 0]);
            }
        }
    }
    data
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_icono_tiene_el_tamano_rgba_esperado() {
        let rgba = icon_rgba(32, Overlay::None);
        assert_eq!(rgba.len(), 32 * 32 * 4);
    }

    #[test]
    fn los_overlays_cambian_el_color_del_borde() {
        let normal = icon_rgba(8, Overlay::None);
        let error = icon_rgba(8, Overlay::Error);
        assert_ne!(normal, error);
        // El borde del overlay de error es rojo (248, 113, 113).
        assert!(error.chunks(4).any(|pixel| pixel == [248, 113, 113, 255]));
    }

    #[test]
    fn las_esquinas_quedan_transparentes() {
        let rgba = icon_rgba(32, Overlay::None);
        assert_eq!(&rgba[0..4], &[0, 0, 0, 0]);
    }
}
