// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Ventana principal. La [×] minimiza a la bandeja, el doble clic restaura y solo
//! "Salir" termina el proceso. Desde F3 el estado es real: se sondea `/status`
//! en un hilo y se consulta el SCM de Windows para saber si el servicio vive.

use crate::actions::{
    capture_level, close_action, health_level, menu_effect, overlay_from_level, substatuses,
    CloseAction, HealthLevel, LiveFacts, MenuAction, MenuEffect, Overlay, ServiceState,
    SettingsSection, Tab,
};
use crate::enroll::{self, EnrollRequest};
use crate::scm;
use crate::spool_history::{
    default_spool_path, read_spool, spool_fingerprint, PacketHistory, SpoolFingerprint,
    WindowSummary, MAX_POINTS,
};
use crate::status_client::{request_update, status_url, Poller, StatusSnapshot};
use crate::theme;
use crate::tray::Tray;
use crate::tray_balloon;
use chrono::Utc;
use egui::{RichText, ViewportCommand};
use std::time::{Duration, Instant};

/// Latido de respaldo con la ventana visible: el poller pide repintado cuando
/// cambia lo que se muestra; este latido solo refresca las edades relativas
/// («hace N s») y el uptime aunque no llegue un cambio de datos.
const REPAINT_INTERVAL: Duration = Duration::from_secs(5);

/// Reintento de lectura del spool cuando falló o no hay fichero.
const SPOOL_RETRY_INTERVAL: Duration = Duration::from_secs(5);

/// Filas visibles de «Últimos resúmenes»; el resto sigue en el spool.
const SUMMARY_ROWS: usize = 10;

pub struct GuiApp {
    tray: Option<Tray>,
    tab: Tab,
    settings_section: SettingsSection,
    quitting: bool,
    last_overlay: Option<Overlay>,
    poller: Poller,
    snapshot: Option<StatusSnapshot>,
    service: ServiceState,
    level: HealthLevel,
    /// `ToastEnabled` de Windows: `None` si la clave no existe (Windows 11).
    toast_enabled: Option<bool>,
    /// El spool existe pero no es legible por ACL (P1.2): se muestra aviso.
    spool_unreadable: bool,
    /// Respaldo en memoria cuando el spool no es legible.
    history: PacketHistory,
    /// Resúmenes por ventana leídos del spool (vacío = usar `history`).
    spool_windows: Vec<WindowSummary>,
    /// Huella del último spool leído con éxito: evita reabrir SQLite si no cambió.
    spool_fingerprint: Option<SpoolFingerprint>,
    /// La última lectura del spool falló (ausente/bloqueado): reintentar espaciado.
    spool_failed: bool,
    /// «Refrescar» pidió releer el spool aunque la huella no haya cambiado.
    spool_force: bool,
    last_spool_read: Option<Instant>,
    /// Caché de la pestaña Stats: se recalcula al cambiar los datos, no por frame.
    chart_points: Vec<u64>,
    chart_source: &'static str,
    chart_degraded: bool,
    summary_rows: Vec<(String, u64, u64, u64)>,
    // Wizard de enrolamiento (F4).
    enroll_device: String,
    enroll_token: String,
    enroll_token_saved: bool,
    /// Momento en que se pulsó «Aplicar»: el sync que cuenta debe ser posterior.
    enroll_applied: Option<chrono::DateTime<chrono::Utc>>,
    enroll_message: Option<String>,
    /// Prueba de globo pedida con `--balloon-test`: (título, cuerpo, cuándo).
    pending_balloon: Option<(String, String, Instant)>,
    /// Canal del hilo que envía `POST /update-now` al agente.
    update_rx: Option<std::sync::mpsc::Receiver<Result<(), String>>>,
    update_in_flight: bool,
    /// Mensaje local del botón «Buscar actualización».
    update_notice: Option<String>,
    /// Instante para cerrar la GUI cuando el agente programa la actualización:
    /// el helper necesita el proceso cerrado para reemplazar `sc-gui.exe`.
    update_exit_at: Option<Instant>,
}

/// Sonda del SCM que usa el hilo del poller (fuera del hilo de UI).
fn probe_service() -> ServiceState {
    scm::query_service_state(scm::SERVICE_NAME)
}

impl GuiApp {
    pub fn new(cc: &eframe::CreationContext<'_>, balloon_test: Option<(String, String)>) -> Self {
        theme::apply(&cc.egui_ctx);
        // Expone el árbol de accesibilidad (UIA) desde el primer frame, no solo
        // cuando un cliente lo solicita: necesario para que Inspect.exe/UIA vean
        // los controles (P2 #6).
        cc.egui_ctx.enable_accesskit();
        let tray = match Tray::new("SC-Sentinel", &cc.egui_ctx, main_window_hwnd(cc)) {
            Ok(tray) => Some(tray),
            Err(error) => {
                eprintln!("sc-gui: no se pudo crear el icono de bandeja: {error}");
                None
            }
        };
        let repaint_ctx = cc.egui_ctx.clone();
        Self {
            tray,
            tab: Tab::default(),
            settings_section: SettingsSection::default(),
            quitting: false,
            last_overlay: None,
            poller: Poller::spawn(status_url(), probe_service, move || {
                repaint_ctx.request_repaint();
            }),
            snapshot: None,
            service: ServiceState::Unknown,
            level: HealthLevel::Error,
            toast_enabled: tray_balloon::windows_notifications_enabled(),
            spool_unreadable: false,
            history: PacketHistory::default(),
            spool_windows: Vec::new(),
            spool_fingerprint: None,
            spool_failed: false,
            spool_force: false,
            last_spool_read: None,
            chart_points: Vec::new(),
            chart_source: "",
            chart_degraded: false,
            summary_rows: Vec::new(),
            enroll_device: String::new(),
            enroll_token: String::new(),
            enroll_token_saved: false,
            enroll_applied: None,
            enroll_message: None,
            pending_balloon: balloon_test
                .map(|(title, body)| (title, body, Instant::now() + Duration::from_secs(2))),
            update_rx: None,
            update_in_flight: false,
            update_notice: None,
            update_exit_at: None,
        }
    }

    /// Lanza en segundo plano el `POST /update-now`: el hilo de UI no se bloquea.
    fn start_update_request(&mut self) {
        if self.update_in_flight {
            return;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        self.update_rx = Some(rx);
        self.update_in_flight = true;
        self.update_notice = Some("Solicitando actualización al servicio…".to_string());
        std::thread::spawn(move || {
            let _ = tx.send(request_update());
        });
    }

    /// Recoge la respuesta del hilo del botón y refleja el estado del agente.
    fn poll_update_request(&mut self) {
        let outcome = match self.update_rx.as_ref().map(|rx| rx.try_recv()) {
            Some(Ok(result)) => Some(result),
            Some(Err(std::sync::mpsc::TryRecvError::Disconnected)) => {
                Some(Err("El hilo de solicitud terminó sin respuesta".to_string()))
            }
            Some(Err(std::sync::mpsc::TryRecvError::Empty)) | None => None,
        };
        if let Some(result) = outcome {
            self.update_rx = None;
            self.update_in_flight = false;
            self.update_notice = Some(match result {
                Ok(()) => "Solicitud enviada al servicio.".to_string(),
                Err(error) => error,
            });
        }
        if let Some(snapshot) = self.snapshot.as_ref() {
            if snapshot.update_state == "scheduled" && self.update_exit_at.is_none() {
                let version = snapshot
                    .update_version
                    .as_deref()
                    .unwrap_or("nueva")
                    .to_string();
                self.update_notice = Some(format!(
                    "Actualización {version} programada. La GUI se cerrará para reemplazar sc-gui.exe; volvé a abrirla al terminar."
                ));
                self.update_exit_at = Some(Instant::now() + Duration::from_secs(2));
            }
        }
    }

    /// Serie del gráfico y su procedencia: ventanas de `/status` → spool →
    /// ring-buffer. El último caso va marcado para avisar en pantalla.
    fn compute_chart_series(&self) -> (Vec<u64>, &'static str, bool) {
        if let Some(snapshot) = self.snapshot.as_ref() {
            if snapshot.windows.len() >= 2 {
                return (
                    snapshot
                        .windows
                        .iter()
                        .map(|window| window.packets_seen)
                        .collect(),
                    "Vistos por ventana · ventanas del agente",
                    false,
                );
            }
        }
        if self.spool_windows.len() >= 2 {
            return (
                self.spool_windows
                    .iter()
                    .map(|window| window.packets_seen)
                    .collect(),
                "Vistos por ventana · spool del agente",
                false,
            );
        }
        (
            // El acumulado de `/status` es monótono: se pinta el ritmo por sondeo.
            self.history.deltas(),
            "Vistos entre sondeos · memoria (sin ventanas del agente)",
            true,
        )
    }

    /// Filas de «Últimos resúmenes»: ventanas de `/status` o, si no hay, el spool.
    fn compute_summary_rows(&self) -> Vec<(String, u64, u64, u64)> {
        if let Some(snapshot) = self.snapshot.as_ref() {
            if !snapshot.windows.is_empty() {
                return snapshot
                    .windows
                    .iter()
                    .rev()
                    .take(SUMMARY_ROWS)
                    .map(|window| {
                        (
                            window_time_at(window.start_at.as_deref()),
                            window.packets_seen,
                            window.packets_dropped,
                            window.parse_errors,
                        )
                    })
                    .collect();
            }
        }
        self.spool_windows
            .iter()
            .rev()
            .take(SUMMARY_ROWS)
            .map(|summary| {
                (
                    window_time(summary),
                    summary.packets_seen,
                    summary.packets_dropped,
                    summary.parse_errors,
                )
            })
            .collect()
    }

    fn rebuild_stats_cache(&mut self) {
        let (points, source, degraded) = self.compute_chart_series();
        self.chart_points = points;
        self.chart_source = source;
        self.chart_degraded = degraded;
        self.summary_rows = self.compute_summary_rows();
    }

    /// Lee el spool solo si cambió su huella (tamaño/mtime) o si se fuerza.
    fn refresh_spool(&mut self, force: bool) {
        let path = default_spool_path();
        let fingerprint = spool_fingerprint(&path).ok();
        let unchanged = fingerprint.is_some()
            && fingerprint == self.spool_fingerprint
            && !self.spool_unreadable;
        if unchanged && !force {
            return;
        }
        if !force
            && self.spool_failed
            && self
                .last_spool_read
                .map(|at| at.elapsed() < SPOOL_RETRY_INTERVAL)
                .unwrap_or(false)
        {
            return;
        }
        let read = read_spool(&path, MAX_POINTS);
        self.spool_unreadable = read.permission_denied;
        self.spool_failed = read.failed;
        self.spool_fingerprint = if read.failed { None } else { fingerprint };
        self.spool_windows = read.windows;
        self.last_spool_read = Some(Instant::now());
    }

    /// Drena el poller (snapshot + SCM) y recalcula el semáforo.
    fn refresh(&mut self) {
        // `--balloon-test`: se espera a que la ventana y la bandeja existan.
        let balloon_due = self
            .pending_balloon
            .as_ref()
            .map(|(_, _, at)| Instant::now() >= *at)
            .unwrap_or(false);
        if balloon_due {
            if let Some((title, body, _)) = self.pending_balloon.take() {
                tray_balloon::info(&title, &body);
            }
        }

        if let Some(update) = self.poller.try_latest() {
            let previous = self.service;
            self.service = update.service;
            // Un poll fallido borra el snapshot: el panel deja de mostrar datos
            // viejos como si fueran actuales.
            self.snapshot = update.snapshot;
            // Globo de bandeja: el servicio dejó de correr.
            if previous == ServiceState::Running && self.service != ServiceState::Running {
                tray_balloon::warning(
                    "Servicio detenido",
                    "SC-Sentinel-Agent dejó de ejecutarse. Revisa la pestaña Estado.",
                );
            }
        }

        // Enrolamiento recién aplicado: solo vale un sync POSTERIOR a pulsar
        // «Aplicar». Un sync viejo ya confirmaba antes de empezar y daba la
        // falsa sensación de que el enrolamiento había funcionado.
        if self.enroll_token_saved {
            let synced_after_apply = self
                .snapshot
                .as_ref()
                .and_then(|snapshot| snapshot.sync_instant())
                .zip(self.enroll_applied)
                .map(|(synced_at, applied_at)| synced_at > applied_at)
                .unwrap_or(false);
            if synced_after_apply
                && self.service == ServiceState::Running
                && self.enroll_message.as_deref() != Some(ENROLL_DONE)
            {
                self.enroll_message = Some(ENROLL_DONE.to_string());
                tray_balloon::info(
                    "Enrolamiento completado",
                    "El servicio está en marcha y el primer sync se confirmó.",
                );
            }
        }

        if let Some(snapshot) = self.snapshot.as_ref() {
            self.history.push(snapshot.packets_seen);
        }
        // El spool solo se lee en la pestaña Stats (es donde se muestra), con
        // caché por huella del fichero y gate WP1: si `/status` ya publica >= 2
        // ventanas, el spool es redundante y ni se abre.
        let force = std::mem::take(&mut self.spool_force);
        let snapshot_windows = self.snapshot.as_ref().map(|s| s.windows.len());
        if spool_read_due(self.tab == Tab::Stats, snapshot_windows) {
            self.refresh_spool(force);
        }
        if self.tab == Tab::Stats {
            self.rebuild_stats_cache();
        }

        let sync_age = self
            .snapshot
            .as_ref()
            .and_then(|snapshot| snapshot.sync_age_secs(Utc::now()));
        self.level = health_level(
            LiveFacts {
                service: self.service,
                snapshot: self.snapshot.as_ref(),
                poll_age: self.poller.last_poll_ok().map(|at| at.elapsed()),
            },
            sync_age,
        );
    }

    fn show_window(&mut self, ctx: &egui::Context) {
        self.poller.set_visible(true);
        ctx.send_viewport_cmd(ViewportCommand::Visible(true));
        ctx.send_viewport_cmd(ViewportCommand::Minimized(false));
        ctx.send_viewport_cmd(ViewportCommand::Focus);
        ctx.request_repaint();
    }

    /// "Salir" termina el proceso de verdad (spec §19).
    ///
    /// `ViewportCommand::Close` no bastaba: verificado el 2026-11-18, tras el
    /// clic en "Salir" la ventana seguía viva, `update()` dejaba de emitir y el
    /// proceso giraba CPU hasta matarlo a mano (4 instancias wedged). El cierre
    /// explícito sale del proceso con `exit(0)`; la instrumentación de Stage 0
    /// se retiró el 2026-11-20, así que ya no hay hilo escritor que drenar.
    /// El icono se quita antes: `exit` no ejecuta destructores (hallazgo #10).
    fn exit_process(&mut self) {
        self.quitting = true;
        if let Some(tray) = self.tray.take() {
            tray.shutdown();
        }
        std::process::exit(0);
    }

    fn handle(&mut self, action: MenuAction, ctx: &egui::Context) {
        match menu_effect(action) {
            MenuEffect::Show => self.show_window(ctx),
            MenuEffect::ShowEnrollTab => {
                self.tab = Tab::Enroll;
                self.show_window(ctx);
            }
            MenuEffect::Exit => self.exit_process(),
        }
    }

    /// Solo toca el icono cuando cambia el estado: `set_icon` recrea el HICON.
    fn sync_tray(&mut self, overlay: Overlay) {
        if self.last_overlay == Some(overlay) {
            return;
        }
        if let Some(tray) = self.tray.as_ref() {
            tray.set_overlay(overlay);
            tray.set_tooltip(tooltip_for(overlay));
        }
        self.last_overlay = Some(overlay);
    }

    fn header(&mut self, ui: &mut egui::Ui) {
        ui.add_space(theme::GAP_SMALL);
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(
                    RichText::new("SC-Sentinel")
                        .color(theme::TEXT)
                        .size(theme::HEADER_TITLE_SIZE)
                        .strong(),
                );
                ui.label(
                    RichText::new(headline(self.level))
                        .color(theme::MUTED)
                        .size(theme::LABEL_SIZE),
                );
            });
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                theme::status_chip(
                    ui,
                    theme::level_label(self.level),
                    theme::level_color(self.level),
                );
                // Con derecha-a-izquierda el chip queda pegado al borde y el
                // uptime a su izquierda. Un agente antiguo no envía el campo:
                // no se dibuja nada, ni un guion.
                if let Some(uptime) = header_uptime_label(
                    self.snapshot
                        .as_ref()
                        .and_then(|snapshot| snapshot.uptime_seconds),
                ) {
                    ui.add_space(theme::GAP_SMALL);
                    ui.label(
                        RichText::new(uptime)
                            .color(theme::MUTED)
                            .size(theme::SMALL_SIZE),
                    )
                    .on_hover_text(
                        "Tiempo desde el arranque del proceso del agente, no del servicio",
                    );
                }
                ui.add_space(theme::GAP_SMALL);
                if ui.button("Refrescar").clicked() {
                    // No bloquea el hilo de UI: despierta al poller y pide
                    // releer el spool; el repintado llega con el resultado.
                    self.poller.request_refresh();
                    self.spool_force = true;
                }
            });
        });
        ui.add_space(theme::GAP_SMALL);
        ui.label(
            RichText::new(format!(
                "Servicio: {} · {} (SCM)",
                scm::SERVICE_NAME,
                service_label(self.service)
            ))
            .color(theme::MUTED)
            .size(theme::LABEL_SIZE),
        );
        let agent = match self.snapshot.as_ref() {
            Some(snapshot) => format!(
                "Agente {} · {} · {}",
                if snapshot.agent_version.is_empty() {
                    "—"
                } else {
                    snapshot.agent_version.as_str()
                },
                short_device(&snapshot.device_id),
                if snapshot.mode.is_empty() {
                    "modo —"
                } else {
                    snapshot.mode.as_str()
                }
            ),
            None => "Agente sin respuesta en /status".to_string(),
        };
        ui.label(
            RichText::new(agent)
                .color(theme::MUTED)
                .size(theme::LABEL_SIZE),
        );
        if let Some((title, body)) = self.balloon_fallback() {
            ui.add_space(theme::GAP_SMALL);
            theme::banner(ui, &title, &body, theme::ORANGE);
        }
        ui.add_space(theme::GAP_SMALL);
    }

    /// Banner de cabecera cuando el globo no es una vía fiable: Windows
    /// rechazó `NIM_ADD` o el usuario desactivó las notificaciones.
    fn balloon_fallback(&self) -> Option<(String, String)> {
        balloon_fallback_for(
            self.toast_enabled,
            tray_balloon::last_add_failed(),
            tray_balloon::last_message(),
        )
    }

    fn status_panel(&self, ui: &mut egui::Ui) {
        ui.add_space(theme::GAP);
        theme::page_title(ui, "Estado");

        let Some(snapshot) = self.snapshot.as_ref() else {
            theme::card(ui, "Sin datos del agente", |ui| {
                theme::status_chip(ui, "ERROR", theme::RED);
                ui.add_space(theme::GAP_SMALL);
                ui.label(
                    RichText::new("El agente no responde en /status.")
                        .color(theme::TEXT)
                        .size(theme::LABEL_SIZE),
                );
                ui.label(
                    RichText::new("Revisa el servicio o el spool; el panel se actualiza solo.")
                        .color(theme::MUTED)
                        .size(theme::SMALL_SIZE),
                );
            });
            return;
        };

        let sync_age = snapshot.sync_age_secs(Utc::now());
        let statuses = substatuses(
            LiveFacts {
                service: self.service,
                snapshot: Some(snapshot),
                poll_age: self.poller.last_poll_ok().map(|at| at.elapsed()),
            },
            sync_age,
        );

        ui.columns(3, |columns| {
            status_card(
                &mut columns[0],
                "Dispositivo",
                statuses.device,
                &device_hint(snapshot),
            );
            status_card(
                &mut columns[1],
                "Conexión",
                statuses.connection,
                &connection_hint(snapshot, sync_age, statuses.connection),
            );
            status_card(
                &mut columns[2],
                "Conservación",
                statuses.retention,
                &format!(
                    "Spool {} · {}",
                    human_bytes(snapshot.spool_bytes),
                    if statuses.retention == HealthLevel::Ok {
                        "bajo el umbral"
                    } else {
                        "sobre 100 MB"
                    }
                ),
            );
        });

        ui.add_space(theme::GAP);
        theme::card(ui, "Detalles del dispositivo", |ui| {
            egui::Grid::new("estado")
                .num_columns(2)
                .spacing([theme::GRID_SPACING_X, theme::GAP_SMALL])
                .show(ui, |ui| {
                    row(ui, "Device ID", device_label(snapshot));
                    row(ui, "Versión", snapshot.agent_version.clone());
                    row(ui, "Modo", snapshot.mode.clone());
                    row_colored(
                        ui,
                        "Captura",
                        capture_text(snapshot, Utc::now()),
                        capture_color(snapshot),
                    );
                    row(
                        ui,
                        "Última sync",
                        match snapshot.last_sync_at.as_deref() {
                            Some(at) => format!("{at}{}", sync_age_label(snapshot)),
                            None => "nunca desde este arranque".to_string(),
                        },
                    );
                    row(ui, "Spool", human_bytes(snapshot.spool_bytes));
                    // Etiquetado a propósito: con las failure actions del SCM un
                    // reinicio del proceso pone el uptime a cero.
                    row(
                        ui,
                        "Uptime",
                        match snapshot.uptime_seconds {
                            Some(secs) => {
                                format!("{} (desde el arranque del proceso)", human_uptime(secs))
                            }
                            None => "—".to_string(),
                        },
                    );
                    row(
                        ui,
                        "Interfaz monitoreada",
                        snapshot
                            .interface
                            .clone()
                            .filter(|name| !name.trim().is_empty())
                            .unwrap_or_else(|| "—".to_string()),
                    );
                });
        });

        ui.add_space(theme::GAP);
        theme::kpi_row(
            ui,
            &[
                theme::Kpi {
                    value: snapshot.packets_seen.to_string(),
                    label: "Vistos",
                    color: theme::CYAN,
                },
                theme::Kpi {
                    value: snapshot.packets_dropped.to_string(),
                    label: "Descartados",
                    color: if snapshot.packets_dropped > 0 {
                        theme::ORANGE
                    } else {
                        theme::GREEN
                    },
                },
                theme::Kpi {
                    value: snapshot.parse_errors.to_string(),
                    label: "Errores de parseo",
                    color: if snapshot.parse_errors > 0 {
                        theme::RED
                    } else {
                        theme::GREEN
                    },
                },
                theme::Kpi {
                    value: snapshot.queue_depth.to_string(),
                    label: "Cola de agregación",
                    color: if snapshot.queue_depth > 0 {
                        theme::ORANGE
                    } else {
                        theme::CYAN
                    },
                },
            ],
        );

        ui.add_space(theme::GAP);
        theme::card(ui, "Colector y diagnóstico", |ui| {
            egui::Grid::new("estado_diagnostico")
                .num_columns(2)
                .spacing([theme::GRID_SPACING_X, theme::GAP_SMALL])
                .show(ui, |ui| {
                    row(
                        ui,
                        "Puertos del colector",
                        if snapshot.collector_ports.is_empty() {
                            "sin puertos configurados".to_string()
                        } else {
                            snapshot
                                .collector_ports
                                .iter()
                                .map(|port| port.to_string())
                                .collect::<Vec<_>>()
                                .join(" · ")
                        },
                    );
                    row(
                        ui,
                        "GeoIP",
                        if snapshot.geo_loaded {
                            "cargado"
                        } else {
                            "no cargado"
                        },
                    );
                    row(ui, "Países observados", {
                        let countries = snapshot
                            .windows
                            .last()
                            .map(|w| w.top_countries.clone())
                            .unwrap_or_default();
                        if countries.is_empty() {
                            "—".to_string()
                        } else {
                            countries.join(", ")
                        }
                    });
                    row(
                        ui,
                        "Último error",
                        snapshot
                            .last_error
                            .clone()
                            .unwrap_or_else(|| "ninguno".to_string()),
                    );
                });
        });
    }

    fn stats_panel(&self, ui: &mut egui::Ui) {
        ui.add_space(theme::GAP);
        theme::page_title(ui, "Stats");
        if self.spool_unreadable {
            theme::banner(
                ui,
                "Historial no legible",
                "El spool del agente existe pero este usuario no tiene permiso de lectura: \
                 se usa el ring-buffer de /status. Concede lectura o expón el historial \
                 por la API (decisión del propietario).",
                theme::ORANGE,
            );
            ui.add_space(theme::GAP);
        }
        let Some(snapshot) = self.snapshot.as_ref() else {
            ui.label(RichText::new("Sin datos del agente.").color(theme::MUTED));
            return;
        };

        let discard_rate = if snapshot.packets_seen > 0 {
            Some(snapshot.packets_dropped as f64 * 100.0 / snapshot.packets_seen as f64)
        } else {
            None
        };
        theme::kpi_row(
            ui,
            &[
                theme::Kpi {
                    value: snapshot.packets_seen.to_string(),
                    label: "Paquetes totales",
                    color: theme::CYAN,
                },
                theme::Kpi {
                    value: match discard_rate {
                        Some(rate) => format!("{rate:.2}%"),
                        None => "—".to_string(),
                    },
                    label: "Tasa de descarte",
                    color: if snapshot.packets_dropped > 0 {
                        theme::ORANGE
                    } else {
                        theme::GREEN
                    },
                },
                theme::Kpi {
                    value: snapshot.parse_errors.to_string(),
                    label: "Errores totales",
                    color: if snapshot.parse_errors > 0 {
                        theme::RED
                    } else {
                        theme::GREEN
                    },
                },
            ],
        );

        ui.add_space(theme::GAP);
        theme::card(ui, "Paquetes por ventana", |ui| {
            ui.label(
                RichText::new(self.chart_source)
                    .color(theme::MUTED)
                    .size(theme::LABEL_SIZE),
            );
            sparkline(ui, &self.chart_points);
            if self.chart_degraded {
                ui.add_space(theme::GAP_SMALL);
                ui.label(
                    RichText::new(
                        "El agente no expone ventanas y el spool no es legible: la línea usa \
                         el ring-buffer de /status, que solo conoce paquetes vistos.",
                    )
                    .color(theme::ORANGE)
                    .size(theme::SMALL_SIZE),
                );
            }
        });

        ui.add_space(theme::GAP);
        theme::card(ui, "Últimos resúmenes", |ui| {
            let rows = &self.summary_rows;
            if rows.is_empty() {
                ui.label(
                    RichText::new(
                        "Sin resúmenes: el agente aún no publicó ventanas y el spool no es \
                         legible para este usuario.",
                    )
                    .color(theme::MUTED)
                    .size(theme::LABEL_SIZE),
                );
                return;
            }
            egui::Grid::new("ultimos_resumenes")
                .num_columns(4)
                .striped(true)
                .spacing([theme::GRID_SPACING_X, theme::GAP_SMALL])
                .show(ui, |ui| {
                    for header in ["Hora", "Vistos", "Descartados", "Errores"] {
                        ui.label(
                            RichText::new(header)
                                .color(theme::MUTED)
                                .size(theme::SMALL_SIZE)
                                .strong(),
                        );
                    }
                    ui.end_row();
                    for (time, seen, dropped, errors) in rows {
                        ui.label(
                            RichText::new(time.as_str())
                                .color(theme::TEXT)
                                .size(theme::LABEL_SIZE),
                        );
                        ui.label(
                            RichText::new(seen.to_string())
                                .color(theme::TEXT)
                                .size(theme::LABEL_SIZE),
                        );
                        ui.label(
                            RichText::new(dropped.to_string())
                                .color(if *dropped > 0 {
                                    theme::ORANGE
                                } else {
                                    theme::TEXT
                                })
                                .size(theme::LABEL_SIZE),
                        );
                        ui.label(
                            RichText::new(errors.to_string())
                                .color(if *errors > 0 { theme::RED } else { theme::TEXT })
                                .size(theme::LABEL_SIZE),
                        );
                        ui.end_row();
                    }
                });
        });
    }

    fn body(&mut self, ui: &mut egui::Ui) {
        match self.tab {
            Tab::Status => self.status_panel(ui),
            Tab::Stats => self.stats_panel(ui),
            Tab::Enroll => self.enroll_panel(ui),
            Tab::Settings => self.settings_panel(ui),
        }
    }

    fn settings_panel(&mut self, ui: &mut egui::Ui) {
        ui.add_space(theme::GAP);
        theme::page_title(ui, "Ajustes");
        ui.horizontal_top(|ui| {
            ui.allocate_ui_with_layout(
                egui::vec2(theme::SIDEBAR_WIDTH, ui.available_height()),
                egui::Layout::top_down(egui::Align::Min),
                |ui| {
                    theme::sidebar(ui, |ui| {
                        if let Some(section) =
                            theme::side_menu(ui, self.settings_section, &SettingsSection::ALL)
                        {
                            self.settings_section = section;
                        }
                    });
                },
            );
            ui.add_space(theme::GAP);
            ui.vertical(|ui| match self.settings_section {
                SettingsSection::Notifications => self.settings_notifications(ui),
                SettingsSection::Service => self.settings_service(ui),
                SettingsSection::About => self.settings_about(ui),
            });
        });
    }

    fn settings_notifications(&self, ui: &mut egui::Ui) {
        theme::card(ui, "Notificaciones de Windows", |ui| {
            let (label, color) = match self.toast_enabled {
                Some(true) => ("ACTIVAS", theme::GREEN),
                Some(false) => ("DESACTIVADAS", theme::ORANGE),
                None => ("NO DETERMINADO", theme::MUTED),
            };
            theme::status_chip(ui, label, color);
            ui.add_space(theme::GAP_SMALL);
            ui.label(
                RichText::new(
                    "La GUI no cambia este ajuste: lo controla Windows para cada usuario.",
                )
                .color(theme::MUTED)
                .size(theme::LABEL_SIZE),
            );
            ui.add_space(theme::GAP_SMALL);
            ui.label(
                RichText::new(
                    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications\\ToastEnabled",
                )
                .color(theme::MUTED)
                .size(theme::SMALL_SIZE),
            );
        });
        ui.add_space(theme::GAP);
        theme::banner(
            ui,
            "Respaldo en la ventana",
            "Si los globos están desactivados o Windows no los muestra, el aviso aparece \
             en la cabecera de la GUI.",
            theme::CYAN,
        );
    }

    fn settings_service(&mut self, ui: &mut egui::Ui) {
        let agent_version = self
            .snapshot
            .as_ref()
            .map(|snapshot| snapshot.agent_version.clone())
            .filter(|version| !version.is_empty())
            .unwrap_or_else(|| "—".to_string());
        let update_state = self
            .snapshot
            .as_ref()
            .map(|snapshot| snapshot.update_state.clone())
            .unwrap_or_default();
        let update_version = self
            .snapshot
            .as_ref()
            .and_then(|snapshot| snapshot.update_version.clone());
        let update_message = self
            .snapshot
            .as_ref()
            .and_then(|snapshot| snapshot.update_message.clone());
        let local_notice = self.update_notice.clone();
        let busy = self.update_in_flight
            || matches!(
                update_state.as_str(),
                "checking" | "downloading" | "scheduled"
            );
        let mut start_clicked = false;
        theme::card(ui, "Servicio del agente", |ui| {
            egui::Grid::new("ajustes_servicio")
                .num_columns(2)
                .spacing([theme::GRID_SPACING_X, theme::GAP_SMALL])
                .show(ui, |ui| {
                    row(ui, "Servicio", scm::SERVICE_NAME);
                    row(ui, "Estado (SCM)", service_label(self.service));
                    row(ui, "Endpoint", status_url());
                    row(ui, "Spool", default_spool_path().display().to_string());
                    row(ui, "Versión del agente", agent_version.clone());
                });
            ui.add_space(theme::GAP_SMALL);
            if ui
                .add_enabled(!busy, egui::Button::new("Buscar actualización"))
                .clicked()
            {
                start_clicked = true;
            }
            let state_line: Option<(String, egui::Color32)> = match update_state.as_str() {
                "checking" => Some((
                    "Revisando el manifiesto de la última versión…".to_string(),
                    theme::CYAN,
                )),
                "downloading" => Some((
                    format!(
                        "Descargando y verificando la versión {}…",
                        update_version.as_deref().unwrap_or("nueva")
                    ),
                    theme::CYAN,
                )),
                "scheduled" => Some((
                    format!(
                        "Actualización {} programada. La GUI se cerrará para reemplazar sc-gui.exe.",
                        update_version.as_deref().unwrap_or("nueva")
                    ),
                    theme::GREEN,
                )),
                "up_to_date" => Some((
                    update_message
                        .clone()
                        .unwrap_or_else(|| "Ya está instalada la última versión.".to_string()),
                    theme::GREEN,
                )),
                "updated" => Some((
                    "Actualización aplicada.".to_string(),
                    theme::GREEN,
                )),
                "failed" => Some((
                    update_message
                        .clone()
                        .unwrap_or_else(|| "La actualización falló.".to_string()),
                    theme::RED,
                )),
                _ => local_notice.clone().map(|text| (text, theme::MUTED)),
            };
            if let Some((text, color)) = state_line {
                ui.add_space(theme::GAP_SMALL);
                ui.label(RichText::new(text).color(color).size(theme::LABEL_SIZE));
            }
        });
        if start_clicked {
            self.start_update_request();
        }
        ui.add_space(theme::GAP);
        ui.label(
            RichText::new(
                "La GUI consulta el SCM y /status. «Buscar actualización» pide al \
                 servicio un ciclo de auto-update verificado; no modifica la configuración.",
            )
            .color(theme::MUTED)
            .size(theme::LABEL_SIZE),
        );
    }

    fn settings_about(&self, ui: &mut egui::Ui) {
        theme::card(ui, "SC-Sentinel", |ui| {
            ui.label(
                RichText::new(format!("GUI {}", env!("CARGO_PKG_VERSION")))
                    .color(theme::TEXT)
                    .size(theme::VALUE_SIZE),
            );
            ui.label(
                RichText::new("Copyright (c) 2026 Strategic Connex.")
                    .color(theme::MUTED)
                    .size(theme::LABEL_SIZE),
            );
            ui.add_space(theme::GAP_SMALL);
            ui.label(
                RichText::new(
                    "El agente y la GUI son binarios separados. El servicio se administra \
                     desde el SCM de Windows.",
                )
                .color(theme::MUTED)
                .size(theme::LABEL_SIZE),
            );
        });
    }

    fn tabs(&mut self, ui: &mut egui::Ui) {
        if let Some(tab) = theme::tab_bar(ui, self.tab) {
            if tab != self.tab {
                self.tab = tab;
                if tab == Tab::Stats {
                    let snapshot_windows = self.snapshot.as_ref().map(|s| s.windows.len());
                    if spool_read_due(true, snapshot_windows) {
                        self.refresh_spool(false);
                    }
                    self.rebuild_stats_cache();
                }
                ui.ctx().request_repaint();
            }
        }
    }
}

const ENROLL_DONE: &str = "Enrolamiento aplicado: servicio Running y sync confirmado.";

impl GuiApp {
    fn enroll_panel(&mut self, ui: &mut egui::Ui) {
        ui.add_space(2.0);
        theme::page_title(ui, "Enrolar");
        theme::banner(
            ui,
            "Enrolamiento del equipo",
            "El device id y el token se generan en el panel web (Dispositivos > Enrolar). \
             Se guardan en el servicio con un solo UAC.",
            theme::CYAN,
        );
        ui.add_space(2.0);

        let device_error = enroll::validate_device_id(&self.enroll_device).err();
        let token_error = enroll::validate_token(&self.enroll_token).err();
        let token_touched = !self.enroll_token.trim().is_empty();
        // El aviso del prefijo solo aparece cuando hay texto y no lo cumple.
        let prefix_missing = enroll::needs_token_prefix_hint(&self.enroll_token);
        let ready = device_error.is_none() && token_error.is_none() && !self.enroll_token_saved;

        theme::card(ui, "1 · Generar Id", |ui| {
            ui.label(
                RichText::new(
                    "En el panel web, abre Dispositivos > Enrolar y genera el device id \
                     y el token de ingest para este equipo.",
                )
                .color(theme::MUTED)
                .size(theme::LABEL_SIZE),
            );
        });

        ui.add_space(2.0);
        theme::card(ui, "2 · Ingresar Id y token", |ui| {
            ui.label(
                RichText::new("Device id")
                    .color(theme::MUTED)
                    .size(theme::LABEL_SIZE),
            );
            ui.add_enabled_ui(!self.enroll_token_saved, |ui| {
                ui.add(
                    egui::TextEdit::singleline(&mut self.enroll_device)
                        .hint_text("dev_…")
                        .desired_width(theme::FIELD_WIDTH_WIDE),
                );
            });
            if !self.enroll_device.trim().is_empty() {
                if let Some(error) = device_error.as_deref() {
                    ui.label(
                        RichText::new(error)
                            .color(theme::RED)
                            .size(theme::SMALL_SIZE),
                    );
                }
            }

            ui.add_space(2.0);
            ui.label(
                RichText::new("Token de ingest")
                    .color(theme::MUTED)
                    .size(theme::LABEL_SIZE),
            );
            if self.enroll_token_saved {
                // Una vez guardado solo se muestra enmascarado.
                ui.label(
                    RichText::new(enroll::mask_token(&self.enroll_token))
                        .color(theme::TEXT)
                        .size(theme::VALUE_SIZE),
                );
            } else {
                ui.horizontal(|ui| {
                    ui.add(
                        egui::TextEdit::singleline(&mut self.enroll_token)
                            .hint_text("sc_dev_…")
                            .password(true)
                            .desired_width(theme::FIELD_WIDTH),
                    );
                    if ui
                        .button("Pegar")
                        .on_hover_text("Pega el token completo desde el portapapeles")
                        .clicked()
                    {
                        match arboard::Clipboard::new()
                            .and_then(|mut clipboard| clipboard.get_text())
                        {
                            Ok(text) => {
                                // Solo se recorta el exterior; la validación no
                                // reescribe el campo.
                                self.enroll_token = enroll::normalize_pasted_token(&text);
                                self.enroll_message = None;
                            }
                            Err(error) => {
                                self.enroll_message =
                                    Some(format!("No se pudo leer el portapapeles: {error}"));
                            }
                        }
                    }
                });
                if prefix_missing {
                    ui.label(
                        RichText::new("El token debe empezar por `sc_dev_`.")
                            .color(theme::ORANGE)
                            .size(theme::SMALL_SIZE),
                    );
                } else if token_touched {
                    if let Some(error) = token_error.as_deref() {
                        ui.label(
                            RichText::new(error)
                                .color(theme::RED)
                                .size(theme::SMALL_SIZE),
                        );
                    }
                }
            }
        });

        ui.add_space(2.0);
        theme::card(ui, "3 · Aplicar", |ui| {
            ui.label(
                RichText::new(
                    "Se guarda en el servicio con un solo UAC y se espera el sync de \
                     confirmación antes de dar el enrolamiento por bueno.",
                )
                .color(theme::MUTED)
                .size(theme::LABEL_SIZE),
            );
            ui.add_space(2.0);
            if ui
                .add_enabled(ready, egui::Button::new("Aplicar (pide UAC)"))
                .clicked()
            {
                self.apply_enroll();
            }
            if !ready && !self.enroll_token_saved {
                ui.label(
                    RichText::new(
                        "Completa un device id y un token válidos para habilitar Aplicar.",
                    )
                    .color(theme::MUTED)
                    .size(theme::SMALL_SIZE),
                );
            }
            if let Some(message) = self.enroll_message.as_deref() {
                ui.add_space(2.0);
                ui.label(
                    RichText::new(message)
                        .color(if message == ENROLL_DONE {
                            theme::GREEN
                        } else {
                            theme::ORANGE
                        })
                        .size(theme::LABEL_SIZE),
                );
            }
        });
    }

    /// Escribe el payload (ACL restringida) y relanza el helper elevado.
    fn apply_enroll(&mut self) {
        let request = EnrollRequest {
            device_id: self.enroll_device.trim().to_string(),
            token: self.enroll_token.trim().to_string(),
        };
        match enroll::write_payload(&request).and_then(|payload| enroll::launch_elevated(&payload))
        {
            Ok(()) => {
                self.enroll_token_saved = true;
                self.enroll_applied = Some(chrono::Utc::now());
                self.enroll_message =
                    Some("Esperando a que el servicio vuelva a Running…".to_string());
                tray_balloon::info(
                    "Enrolamiento en curso",
                    "Acepta el UAC para guardar el token en el servicio.",
                );
            }
            Err(error) => self.enroll_message = Some(error),
        }
    }
}

/// Decide si la cabecera debe mostrar el banner de respaldo. Es una función
/// pura para poder probar los dos motivos sin tocar el registro ni la bandeja.
fn balloon_fallback_for(
    toast_enabled: Option<bool>,
    add_failed: bool,
    last: Option<(String, String)>,
) -> Option<(String, String)> {
    if toast_enabled != Some(false) && !add_failed {
        return None;
    }
    Some(last.unwrap_or_else(|| {
        (
            "Avisos de Windows no disponibles".to_string(),
            "Los avisos de la bandeja se muestran en esta cabecera.".to_string(),
        )
    }))
}

/// Sparkline sin dependencias extra: polilínea escalada al máximo del tramo.
fn sparkline(ui: &mut egui::Ui, values: &[u64]) {
    let (rect, _) = ui.allocate_exact_size(
        egui::vec2(
            ui.available_width().max(theme::SPARKLINE_MIN_WIDTH),
            theme::SPARKLINE_HEIGHT,
        ),
        egui::Sense::hover(),
    );
    let painter = ui.painter_at(rect);
    painter.rect_filled(rect, theme::SPARKLINE_RADIUS, theme::PANEL);

    if values.len() < 2 {
        painter.text(
            rect.center(),
            egui::Align2::CENTER_CENTER,
            "aún sin ventanas suficientes",
            egui::FontId::proportional(theme::SPARKLINE_LABEL_SIZE),
            theme::MUTED,
        );
        return;
    }

    let max = values.iter().copied().max().unwrap_or(0).max(1) as f32;
    let inner = rect.shrink(theme::SPARKLINE_PADDING);
    let step = inner.width() / (values.len() - 1) as f32;
    let points: Vec<egui::Pos2> = values
        .iter()
        .enumerate()
        .map(|(index, value)| {
            let ratio = (*value as f32 / max).clamp(0.0, 1.0);
            egui::pos2(
                inner.left() + step * index as f32,
                inner.bottom() - inner.height() * ratio,
            )
        })
        .collect();

    // Relleno bajo la línea, como en el diseño: da volumen sin ejes falsos.
    let mut area = points.clone();
    area.push(egui::pos2(inner.right(), inner.bottom()));
    area.push(egui::pos2(inner.left(), inner.bottom()));
    painter.add(egui::Shape::convex_polygon(
        area,
        theme::CYAN.gamma_multiply(theme::SPARKLINE_FILL_ALPHA),
        egui::Stroke::NONE,
    ));
    painter.add(egui::Shape::line(
        points,
        egui::Stroke::new(theme::SPARKLINE_LINE, theme::CYAN),
    ));
    painter.text(
        egui::pos2(inner.left(), inner.top()),
        egui::Align2::LEFT_TOP,
        format!("máx {max:.0}"),
        egui::FontId::proportional(theme::SPARKLINE_AXIS_SIZE),
        theme::MUTED,
    );
    painter.text(
        egui::pos2(inner.left(), inner.bottom() - 2.0),
        egui::Align2::LEFT_BOTTOM,
        "0".to_string(),
        egui::FontId::proportional(theme::SPARKLINE_AXIS_SIZE),
        theme::MUTED,
    );
}

fn row(ui: &mut egui::Ui, key: &str, value: impl Into<String>) {
    row_colored(ui, key, value, theme::TEXT);
}

fn row_colored(ui: &mut egui::Ui, key: &str, value: impl Into<String>, color: egui::Color32) {
    ui.label(
        RichText::new(key)
            .color(theme::MUTED)
            .size(theme::LABEL_SIZE),
    );
    ui.label(
        RichText::new(value.into())
            .color(color)
            .size(theme::VALUE_SIZE),
    );
    ui.end_row();
}

fn capture_color(snapshot: &StatusSnapshot) -> egui::Color32 {
    match capture_level(snapshot) {
        Some(level) => theme::level_color(level),
        None => theme::MUTED,
    }
}

fn capture_text(snapshot: &StatusSnapshot, now: chrono::DateTime<Utc>) -> String {
    match snapshot.capture_status.as_str() {
        "disabled" => "deshabilitada (modo colector)".to_string(),
        "degraded" => {
            let mut text = "degradada — sin IPv4 local utilizable (vacío/APIPA). El monitor reintenta cada 5 s."
                .to_string();
            if let Some(age) = local_ips_refresh_age(snapshot, now) {
                text.push_str(&format!(" Último refresco hace {age}."));
            }
            text
        }
        "ok" => {
            let mut text = "ok".to_string();
            if let Some(count) = snapshot.local_ips_ipv4 {
                text.push_str(&format!(" · IPv4 locales: {count}"));
            }
            if let Some(age) = local_ips_refresh_age(snapshot, now) {
                text.push_str(&format!(" · refresco hace {age}"));
            }
            text
        }
        "" => "—".to_string(),
        other => other.to_string(),
    }
}

fn local_ips_refresh_age(snapshot: &StatusSnapshot, now: chrono::DateTime<Utc>) -> Option<String> {
    let raw = snapshot.local_ips_last_refresh.as_deref()?;
    let at = chrono::DateTime::parse_from_rfc3339(raw)
        .ok()?
        .with_timezone(&Utc);
    Some(human_age((now - at).num_seconds().max(0)))
}

fn headline(level: HealthLevel) -> &'static str {
    match level {
        HealthLevel::Ok => "Agente operativo",
        HealthLevel::Warn => "Requiere atención",
        HealthLevel::Error => "Sin conexión con el agente",
    }
}

fn service_label(state: ServiceState) -> &'static str {
    match state {
        ServiceState::Running => "Running",
        ServiceState::Stopped => "Stopped",
        ServiceState::Pending => "Pending",
        ServiceState::Unknown => "desconocido",
    }
}

fn short_device(device_id: &str) -> &str {
    if device_id.is_empty() {
        "device —"
    } else {
        device_id
    }
}

fn device_label(snapshot: &StatusSnapshot) -> String {
    if snapshot.device_id.is_empty() {
        "—".to_string()
    } else {
        snapshot.device_id.clone()
    }
}

fn sync_age_label(snapshot: &StatusSnapshot) -> String {
    match snapshot.sync_age_secs(Utc::now()) {
        Some(secs) => format!(" (hace {})", human_age(secs)),
        None => String::new(),
    }
}

fn human_age(secs: i64) -> String {
    if secs < 90 {
        format!("{secs} s")
    } else if secs < 3600 {
        format!("{} min", secs / 60)
    } else {
        format!("{} h", secs / 3600)
    }
}

/// Tarjeta de subestado: chip grande y una línea de contexto real.
fn status_card(ui: &mut egui::Ui, title: &str, level: HealthLevel, hint: &str) {
    theme::card(ui, title, |ui| {
        theme::status_chip(ui, theme::level_label(level), theme::level_color(level));
        ui.add_space(theme::GAP_SMALL);
        ui.label(
            RichText::new(hint)
                .color(theme::MUTED)
                .size(theme::SMALL_SIZE),
        );
    });
}

fn device_hint(snapshot: &StatusSnapshot) -> String {
    if snapshot.device_id.is_empty() {
        return "Sin device id: el equipo no está enrolado.".to_string();
    }
    match snapshot.capture_status.as_str() {
        "ok" => "Enrolado · captura activa".to_string(),
        "degraded" => "Enrolado · captura degradada (sin IPv4 utilizable)".to_string(),
        "disabled" if snapshot.mode == "service" => "Enrolado · captura deshabilitada".to_string(),
        "" => "Enrolado · captura sin reportar".to_string(),
        other => format!("Enrolado · captura {other}"),
    }
}

fn connection_hint(snapshot: &StatusSnapshot, sync_age: Option<i64>, level: HealthLevel) -> String {
    if level == HealthLevel::Error {
        return "Sin poll reciente de /status.".to_string();
    }
    if snapshot.mode != "service" {
        return "Consola: sin sync programado.".to_string();
    }
    match sync_age {
        Some(secs) => format!("Último sync hace {}.", human_age(secs)),
        None => "Sin sync desde el arranque.".to_string(),
    }
}

fn window_time(summary: &WindowSummary) -> String {
    match summary.start {
        Some(at) => at
            .with_timezone(&chrono::Local)
            .format("%H:%M:%S")
            .to_string(),
        None => "—".to_string(),
    }
}

/// Duración legible para el uptime: «1 h 22 m», «12 min», «45 s».
/// Texto corto del uptime para la cabecera; `None` si el agente no lo envía.
fn header_uptime_label(seconds: Option<u64>) -> Option<String> {
    seconds.map(|secs| format!("uptime del agente {}", human_uptime(secs)))
}

/// Hora local de una ventana publicada por `/status` (RFC 3339).
fn window_time_at(raw: Option<&str>) -> String {
    raw.and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
        .map(|at| {
            at.with_timezone(&chrono::Local)
                .format("%H:%M:%S")
                .to_string()
        })
        .unwrap_or_else(|| "—".to_string())
}

fn human_uptime(secs: u64) -> String {
    if secs < 60 {
        format!("{secs} s")
    } else if secs < 3600 {
        format!("{} min", secs / 60)
    } else if secs < 86_400 {
        let hours = secs / 3600;
        let minutes = (secs % 3600) / 60;
        format!("{hours} h {minutes} m")
    } else {
        format!("{} d {} h", secs / 86_400, (secs % 86_400) / 3600)
    }
}

fn human_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    let value = bytes as f64;
    if value >= MB {
        format!("{:.1} MB", value / MB)
    } else if value >= KB {
        format!("{:.1} KB", value / KB)
    } else {
        format!("{bytes} B")
    }
}

/// Texto del tooltip del icono. Es la única vía de información cuando la
/// ventana está minimizada, así que dice qué hacer, no solo el estado.
fn tooltip_for(overlay: Overlay) -> &'static str {
    match overlay {
        Overlay::None => "SC-Sentinel · operativo — doble clic para abrir la ventana",
        Overlay::Warn => "SC-Sentinel · requiere atención — doble clic para abrir la ventana",
        Overlay::Error => {
            "SC-Sentinel · sin conexión con el agente — doble clic para abrir la ventana"
        }
    }
}

impl eframe::App for GuiApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.refresh();
        self.poll_update_request();

        // Los eventos de bandeja los atienden los handlers de `tray.rs` aunque
        // `update()` esté detenido (ventana minimizada); aquí solo se aplica la
        // acción que dejaron pendiente (mostrar o abrir Enrolar).
        let pending = self.tray.as_ref().and_then(|tray| tray.take_pending());
        if let Some(action) = pending {
            self.handle(action, ctx);
        }

        let overlay = overlay_from_level(self.level);
        self.sync_tray(overlay);

        // La [×] nunca cierra el proceso: oculta la ventana y deja el icono en
        // la bandeja. "Salir" termina en `handle` → `exit_process`; esta rama
        // es la red de seguridad si la petición de cierre llega con `quitting`
        // ya marcado por otro camino.
        let mut minimize_requested = false;
        if ctx.input(|input| input.viewport().close_requested()) {
            match close_action(self.quitting) {
                CloseAction::MinimizeToTray => {
                    minimize_requested = true;
                    ctx.send_viewport_cmd(ViewportCommand::CancelClose);
                    // Ocultar con `Visible(false)` hacía girar el loop de winit a
                    // ~1 núcleo (medido 2026-12-08). Minimizar mantiene el loop
                    // en espera (0,07 %).
                    ctx.send_viewport_cmd(ViewportCommand::Minimized(true));
                    // Globo la primera vez que se minimiza (P2 #9): avisa que la
                    // GUI sigue viva en la bandeja. Best-effort y persistente.
                    if should_show_minimize_hint(minimize_hint_already_shown()) {
                        mark_minimize_hint_shown();
                        tray_balloon::info(
                            "SC-Sentinel sigue en la bandeja",
                            "La ventana se ocultó; el icono sigue en la bandeja. \
                             Doble clic en el icono para volver a abrirla.",
                        );
                    }
                }
                CloseAction::Quit => self.exit_process(),
            }
        }

        egui::TopBottomPanel::top("cabecera")
            .frame(
                egui::Frame::none()
                    .fill(theme::PANEL)
                    .inner_margin(theme::HEADER_PADDING),
            )
            .show(ctx, |ui| self.header(ui));

        egui::TopBottomPanel::bottom("pestanas")
            .frame(
                egui::Frame::none()
                    .fill(theme::PANEL)
                    .inner_margin(theme::TAB_BAR_PADDING),
            )
            .show(ctx, |ui| self.tabs(ui));

        egui::CentralPanel::default()
            .frame(
                egui::Frame::none()
                    .fill(theme::BG)
                    .inner_margin(theme::PAGE_PADDING),
            )
            .show(ctx, |ui| {
                egui::ScrollArea::vertical()
                    .auto_shrink([false, false])
                    .show(ui, |ui| self.body(ui));
            });

        // El poller pide repintado cuando cambia lo que se muestra. Minimizada
        // no se programa latido ni se despierta la UI por cambios de datos:
        // eframe descarta el deadline y la bandeja restaura/sale por su cuenta.
        let minimized = minimize_requested
            || ctx
                .input(|input| input.viewport().minimized)
                .unwrap_or(false);
        self.poller.set_visible(!minimized);
        if let Some(exit_at) = self.update_exit_at {
            if Instant::now() >= exit_at {
                // El helper de auto-update espera a que sc-gui.exe se cierre
                // para reemplazarlo y después reiniciar el servicio.
                self.exit_process();
            }
            ctx.request_repaint_after(Duration::from_millis(200));
        } else if let Some(interval) = repaint_interval(minimized) {
            ctx.request_repaint_after(interval);
        }
    }
}

/// Próximo latido de repintado: `None` con la ventana minimizada para no
/// dejar deadlines pendientes que eframe descarta al minimizar.
fn repaint_interval(minimized: bool) -> Option<Duration> {
    if minimized {
        None
    } else {
        Some(REPAINT_INTERVAL)
    }
}

/// HWND de la ventana principal (raw-window-handle 0.6 de `CreationContext`),
/// usado por los handlers de bandeja para restaurarla por Win32.
fn main_window_hwnd(cc: &eframe::CreationContext<'_>) -> Option<isize> {
    #[cfg(windows)]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        let handle = cc.window_handle().ok()?;
        match handle.as_raw() {
            RawWindowHandle::Win32(win32) => Some(win32.hwnd.get()),
            _ => None,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = cc;
        None
    }
}

/// Decisión de relectura del spool (WP1): cadencia cumplida Y el snapshot de
/// `/status` no publica ya >= 2 ventanas (en ese caso el spool es redundante).
/// `None` (sin snapshot, agente caído o poll fallido) → sin gate → se lee:
/// es el fallback que alimenta la vista.
fn spool_read_due(spool_due: bool, snapshot_windows: Option<usize>) -> bool {
    spool_due && !matches!(snapshot_windows, Some(n) if n >= 2)
}

/// Ruta del marcador persistente «ya se avisó al minimizar» (P2 #9).
fn minimize_hint_marker_path() -> std::path::PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("APPDATA"))
        .map(std::path::PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("SC-Sentinel").join("minimize-hint-shown")
}

fn minimize_hint_already_shown() -> bool {
    minimize_hint_marker_path().exists()
}

fn mark_minimize_hint_shown() {
    let path = minimize_hint_marker_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, b"1");
}

/// Puro: decide si corresponde mostrar el globo la primera vez que se minimiza.
fn should_show_minimize_hint(already_shown: bool) -> bool {
    !already_shown
}

#[cfg(test)]
mod tests {
    use super::{
        balloon_fallback_for, capture_text, header_uptime_label, human_uptime, repaint_interval,
        should_show_minimize_hint, spool_read_due, tooltip_for, REPAINT_INTERVAL,
    };
    use crate::actions::Overlay;
    use crate::status_client::StatusSnapshot;
    use chrono::Utc;

    #[test]
    fn sin_repintado_periodico_con_la_ventana_minimizada() {
        assert_eq!(repaint_interval(true), None);
    }

    #[test]
    fn latido_de_repintado_visible_de_respaldo_cada_cinco_segundos() {
        assert_eq!(repaint_interval(false), Some(REPAINT_INTERVAL));
        assert_eq!(REPAINT_INTERVAL.as_secs(), 5);
    }

    #[test]
    fn gate_skips_with_two_or_more_windows() {
        assert!(!spool_read_due(true, Some(2)));
        assert!(!spool_read_due(true, Some(60)));
    }

    #[test]
    fn gate_reads_with_fewer_windows() {
        assert!(spool_read_due(true, Some(0)));
        assert!(spool_read_due(true, Some(1)));
    }

    #[test]
    fn gate_falls_back_when_no_snapshot() {
        assert!(spool_read_due(true, None));
    }

    #[test]
    fn cadence_still_required() {
        assert!(!spool_read_due(false, Some(0)));
        assert!(!spool_read_due(false, None));
    }

    fn message() -> (String, String) {
        ("Título".to_string(), "Cuerpo".to_string())
    }

    #[test]
    fn la_cabecera_solo_muestra_uptime_si_el_agente_lo_manda() {
        assert_eq!(header_uptime_label(None), None);
        assert_eq!(
            header_uptime_label(Some(4920)),
            Some("uptime del agente 1 h 22 m".to_string())
        );
        assert_eq!(
            header_uptime_label(Some(45)),
            Some("uptime del agente 45 s".to_string())
        );
    }

    #[test]
    fn el_tooltip_dice_que_hacer_y_cabe_en_la_bandeja() {
        for overlay in [Overlay::None, Overlay::Warn, Overlay::Error] {
            let text = tooltip_for(overlay);
            assert!(text.contains("doble clic"), "tooltip sin acción: {text}");
            assert!(
                text.chars().count() <= 128,
                "tooltip demasiado largo para la bandeja: {text}"
            );
        }
    }

    #[test]
    fn el_uptime_se_lee_en_unidades_humanas() {
        assert_eq!(human_uptime(45), "45 s");
        assert_eq!(human_uptime(600), "10 min");
        assert_eq!(human_uptime(4920), "1 h 22 m");
        assert_eq!(human_uptime(90_000), "1 d 1 h");
    }

    #[test]
    fn sin_fallo_ni_desactivacion_no_hay_banner() {
        assert_eq!(
            balloon_fallback_for(Some(true), false, Some(message())),
            None
        );
        assert_eq!(balloon_fallback_for(None, false, None), None);
    }

    #[test]
    fn banner_aparece_si_las_notificaciones_estan_desactivadas() {
        let fallback = balloon_fallback_for(Some(false), false, Some(message())).unwrap();
        assert_eq!(fallback, message());
    }

    #[test]
    fn banner_aparece_si_nim_add_fallo() {
        let fallback = balloon_fallback_for(Some(true), true, Some(message())).unwrap();
        assert_eq!(fallback, message());
    }

    #[test]
    fn banner_usa_el_mensaje_generico_sin_ultimo_aviso() {
        let (title, body) = balloon_fallback_for(Some(false), false, None).unwrap();
        assert!(title.contains("Avisos de Windows"));
        assert!(body.contains("cabecera"));
    }

    #[test]
    fn el_globo_de_minimizar_solo_se_muestra_la_primera_vez() {
        assert!(should_show_minimize_hint(false));
        assert!(!should_show_minimize_hint(true));
    }

    fn capture_snapshot(status: &str) -> StatusSnapshot {
        StatusSnapshot {
            capture_status: status.to_string(),
            local_ips_usable: Some(status != "degraded"),
            local_ips_ipv4: Some(1),
            local_ips_last_refresh: Some("2026-11-17T00:00:05.000Z".to_string()),
            ..Default::default()
        }
    }

    fn now() -> chrono::DateTime<Utc> {
        chrono::DateTime::parse_from_rfc3339("2026-11-17T00:00:10.000Z")
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn captura_ok_muestra_ipv4_y_antiguedad_del_refresco() {
        let text = capture_text(&capture_snapshot("ok"), now());
        assert_eq!(text, "ok · IPv4 locales: 1 · refresco hace 5 s");
    }

    #[test]
    fn captura_degradada_explica_el_motivo_y_el_ultimo_refresco() {
        let text = capture_text(&capture_snapshot("degraded"), now());
        assert!(text.contains("sin IPv4 local utilizable"));
        assert!(text.contains("Último refresco hace 5 s"));
    }

    #[test]
    fn captura_deshabilitada_y_agente_antiguo_no_inventan_datos() {
        assert_eq!(
            capture_text(&capture_snapshot("disabled"), now()),
            "deshabilitada (modo colector)"
        );
        let old = StatusSnapshot {
            capture_status: "ok".to_string(),
            ..Default::default()
        };
        assert_eq!(capture_text(&old, now()), "ok");
    }
}
