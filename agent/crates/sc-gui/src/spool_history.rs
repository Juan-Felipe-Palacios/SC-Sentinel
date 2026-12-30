// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Historial de paquetes por ventana para la pestaña Stats (F4).
//!
//! Fuente preferida: el spool SQLite del agente en **solo lectura**. El servicio
//! corre como SYSTEM y el usuario normal puede no tener permiso sobre el
//! fichero, así que cualquier fallo degrada al ring-buffer de polls
//! (`PacketHistory`), que siempre está disponible en memoria.

use chrono::{DateTime, Utc};
use flate2::read::GzDecoder;
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};

/// Puntos que muestra la sparkline (60 ventanas de 30 s ≈ 30 min).
pub const MAX_POINTS: usize = 60;

/// Resumen de una ventana tal como quedó en el spool.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowSummary {
    /// `window.start` del sobre; `None` si falta o no es RFC 3339.
    pub start: Option<DateTime<Utc>>,
    pub packets_seen: u64,
    pub packets_dropped: u64,
    pub parse_errors: u64,
}

/// Ruta del spool: `SC_GUI_SPOOL_DB` o la del servicio instalado.
pub fn default_spool_path() -> PathBuf {
    match std::env::var_os("SC_GUI_SPOOL_DB") {
        Some(value) => PathBuf::from(value),
        None => PathBuf::from("C:/ProgramData/SC-Sentinel/spool/sc-spool.sqlite"),
    }
}

/// Huella barata del fichero para no reabrir SQLite si el agente no escribió.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpoolFingerprint {
    modified: Option<std::time::SystemTime>,
    len: u64,
}

/// Metadatos del spool; `Err` distingue ausencia o permiso denegado.
pub fn spool_fingerprint(path: &Path) -> std::io::Result<SpoolFingerprint> {
    let metadata = std::fs::metadata(path)?;
    Ok(SpoolFingerprint {
        modified: metadata.modified().ok(),
        len: metadata.len(),
    })
}

/// Resultado de una lectura del spool: datos, aviso de ACL y si la lectura
/// falló (para reintentar aunque la huella no cambie).
#[derive(Debug, Default)]
pub struct SpoolRead {
    pub windows: Vec<WindowSummary>,
    pub permission_denied: bool,
    pub failed: bool,
}

/// `true` si el spool existe pero no se puede leer por permisos (ACL).
///
/// Distingue el caso «no hay datos» (fichero ausente) del caso «hay datos pero
/// el usuario no puede leerlos», para que la GUI muestre un aviso en vez de
/// silencio (P1.2).
pub fn spool_permission_denied(path: &Path) -> bool {
    // El directorio padre puede ser ilegible: `exists()` devolvería false y
    // ocultaríamos el problema. Por eso se consulta `metadata` primero, que
    // distingue «no existe» (NotFound) de «sin permiso» (PermissionDenied).
    match std::fs::metadata(path) {
        Ok(_) => match std::fs::File::open(path) {
            Ok(_) => false,
            Err(error) => error.kind() == std::io::ErrorKind::PermissionDenied,
        },
        Err(error) => error.kind() == std::io::ErrorKind::PermissionDenied,
    }
}

/// Lectura con diagnóstico para la GUI: devuelve las últimas `limit` ventanas
/// en orden cronológico y evita abrir el fichero dos veces (la comprobación de
/// permisos solo se hace si SQLite no pudo abrir). Cualquier fallo deja
/// `windows` vacío para que el llamador caiga al ring-buffer.
pub fn read_spool(path: &Path, limit: usize) -> SpoolRead {
    let conn = match Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(conn) => conn,
        Err(_) => {
            return SpoolRead {
                windows: Vec::new(),
                permission_denied: spool_permission_denied(path),
                failed: true,
            };
        }
    };
    match read_summaries(&conn, limit) {
        Ok(windows) => SpoolRead {
            windows,
            permission_denied: false,
            failed: false,
        },
        Err(_) => SpoolRead {
            windows: Vec::new(),
            permission_denied: false,
            failed: true,
        },
    }
}

fn read_summaries(conn: &Connection, limit: usize) -> rusqlite::Result<Vec<WindowSummary>> {
    let mut statement = conn.prepare(
        "SELECT payload FROM batches WHERE dead_letter = 0 ORDER BY created_at DESC LIMIT ?1",
    )?;
    let rows = statement.query_map([limit as i64], |row| row.get::<_, Vec<u8>>(0))?;

    let mut summaries: Vec<WindowSummary> = rows
        .filter_map(Result::ok)
        .filter_map(|payload| summary(&payload))
        .collect();
    summaries.reverse(); // la consulta viene del más nuevo al más viejo
    Ok(summaries)
}

/// Resumen de un payload gzip+JSON del spool.
fn summary(payload: &[u8]) -> Option<WindowSummary> {
    let mut decoded = Vec::new();
    if GzDecoder::new(payload).read_to_end(&mut decoded).is_err() {
        return None;
    }
    let envelope: Value = serde_json::from_slice(&decoded).ok()?;
    let health = envelope.get("snapshot")?.get("health")?;
    let packets_seen = health.get("packets_seen")?.as_u64()?;
    let start = envelope
        .get("window")
        .and_then(|window| window.get("start"))
        .and_then(Value::as_str)
        .and_then(|raw| DateTime::parse_from_rfc3339(raw).ok())
        .map(|when| when.with_timezone(&Utc));
    Some(WindowSummary {
        start,
        packets_seen,
        packets_dropped: health
            .get("packets_dropped")
            .and_then(Value::as_u64)
            .unwrap_or(0),
        parse_errors: health
            .get("parse_errors")
            .and_then(Value::as_u64)
            .unwrap_or(0),
    })
}

/// Ring-buffer de respaldo: un punto por poll exitoso de `/status`.
#[derive(Debug, Default)]
pub struct PacketHistory {
    points: VecDeque<u64>,
}

impl PacketHistory {
    pub fn push(&mut self, packets_seen: u64) {
        // Con `--no-capture` el contador es 0 siempre: un solo punto basta.
        if self.points.back() == Some(&packets_seen) {
            return;
        }
        if self.points.len() == MAX_POINTS {
            self.points.pop_front();
        }
        self.points.push_back(packets_seen);
    }

    /// Acumulados tal cual se guardaron; solo lo usan los tests.
    #[cfg(test)]
    pub fn points(&self) -> Vec<u64> {
        self.points.iter().copied().collect()
    }

    /// Paquetes nuevos entre sondeos consecutivos.
    ///
    /// El ring-buffer guarda el acumulado de `/status`, que solo crece: pintarlo
    /// tal cual sale como una línea plana pegada al techo. Los deltas sí
    /// muestran el ritmo real entre sondeos, que es lo comparable con las
    /// ventanas del spool.
    pub fn deltas(&self) -> Vec<u64> {
        let mut deltas = Vec::with_capacity(self.points.len().saturating_sub(1));
        let mut previous: Option<u64> = None;
        for value in &self.points {
            if let Some(last) = previous {
                deltas.push(value.saturating_sub(last));
            }
            previous = Some(*value);
        }
        deltas
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use rusqlite::Connection;
    use std::io::Write;

    #[test]
    fn los_deltas_reflejan_el_ritmo_entre_sondeos() {
        let mut history = PacketHistory::default();
        for seen in [100, 140, 140, 260] {
            history.push(seen);
        }
        // 140 repetido no añade punto: dos deltas, no tres.
        assert_eq!(history.deltas(), vec![40, 120]);
    }

    #[test]
    fn un_contador_que_se_reinicia_no_resta() {
        let mut history = PacketHistory::default();
        for seen in [500, 900, 30] {
            history.push(seen);
        }
        assert_eq!(history.deltas(), vec![400, 0]);
    }

    fn gzip(json: &str) -> Vec<u8> {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(json.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    fn payload(packets: u64) -> Vec<u8> {
        let envelope = serde_json::json!({
            "snapshot": { "health": { "capture_status": "ok", "packets_seen": packets } }
        });
        gzip(&envelope.to_string())
    }

    fn spool_with(rows: &[(i64, Vec<u8>)]) -> (PathBuf, tempdir::Guard) {
        let dir = tempdir::guard();
        let path = dir.path().join("spool.sqlite");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE batches (id TEXT PRIMARY KEY, payload BLOB, created_at INTEGER, dead_letter INTEGER DEFAULT 0);",
        )
        .unwrap();
        for (created_at, body) in rows {
            conn.execute(
                "INSERT INTO batches (id, payload, created_at, dead_letter) VALUES (?1, ?2, ?3, 0)",
                rusqlite::params![format!("bat_{created_at}"), body, created_at],
            )
            .unwrap();
        }
        (path, dir)
    }

    fn packets(path: &Path, limit: usize) -> Vec<u64> {
        read_spool(path, limit)
            .windows
            .into_iter()
            .map(|summary| summary.packets_seen)
            .collect()
    }

    #[test]
    fn lee_paquetes_en_orden_cronologico() {
        let (path, _guard) = spool_with(&[(1, payload(10)), (2, payload(20)), (3, payload(30))]);
        assert_eq!(packets(&path, MAX_POINTS), vec![10, 20, 30]);
    }

    #[test]
    fn respeta_el_limite_quedandose_con_las_ultimas() {
        let (path, _guard) = spool_with(&[(1, payload(10)), (2, payload(20)), (3, payload(30))]);
        assert_eq!(packets(&path, 2), vec![20, 30]);
    }

    #[test]
    fn un_spool_inexistente_o_ilegible_devuelve_vacio() {
        assert!(packets(Path::new("C:/no/existe/spool.sqlite"), 10).is_empty());
    }

    #[test]
    fn ignora_payloads_que_no_son_json_gzip() {
        let (path, _guard) = spool_with(&[(1, b"basura".to_vec()), (2, payload(7))]);
        assert_eq!(packets(&path, MAX_POINTS), vec![7]);
    }

    fn full_payload(start: &str, seen: u64, dropped: u64, errors: u64) -> Vec<u8> {
        let envelope = serde_json::json!({
            "window": { "start": start },
            "snapshot": { "health": {
                "capture_status": "ok",
                "packets_seen": seen,
                "packets_dropped": dropped,
                "parse_errors": errors
            } }
        });
        gzip(&envelope.to_string())
    }

    #[test]
    fn lee_resumenes_con_hora_y_contadores() {
        let (path, _guard) = spool_with(&[
            (1, full_payload("2026-11-12T21:00:00Z", 100, 3, 1)),
            (2, full_payload("2026-11-12T21:00:30Z", 120, 4, 2)),
        ]);
        let summaries = read_spool(&path, MAX_POINTS).windows;
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].packets_seen, 100);
        assert_eq!(summaries[0].packets_dropped, 3);
        assert_eq!(summaries[0].parse_errors, 1);
        assert_eq!(
            summaries[0].start,
            Some(
                DateTime::parse_from_rfc3339("2026-11-12T21:00:00Z")
                    .unwrap()
                    .with_timezone(&Utc)
            )
        );
        assert_eq!(summaries[1].packets_seen, 120);
        assert_eq!(packets(&path, MAX_POINTS), vec![100, 120]);
    }

    #[test]
    fn un_resumen_sin_window_start_conserva_los_contadores() {
        let (path, _guard) = spool_with(&[(1, payload(10))]);
        let summaries = read_spool(&path, MAX_POINTS).windows;
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].start, None);
        assert_eq!(summaries[0].packets_seen, 10);
        assert_eq!(summaries[0].packets_dropped, 0);
        assert_eq!(summaries[0].parse_errors, 0);
    }

    #[test]
    fn la_huella_cambia_al_escribir_y_la_lectura_diagnostica_el_aviso() {
        let (path, _guard) = spool_with(&[(1, payload(10))]);
        let first = spool_fingerprint(&path).expect("huella inicial");
        let read = read_spool(&path, MAX_POINTS);
        assert!(!read.failed);
        assert!(!read.permission_denied);
        assert_eq!(read.windows.len(), 1);
        let conn = Connection::open(&path).unwrap();
        conn.execute(
            "INSERT INTO batches (id, payload, created_at, dead_letter) VALUES (?1, ?2, ?3, 0)",
            rusqlite::params!["bat_2", payload(20), 2],
        )
        .unwrap();
        let second = spool_fingerprint(&path).expect("huella tras escribir");
        assert_ne!(first, second);
    }

    #[test]
    fn un_spool_ausente_se_marca_como_fallido_sin_aviso_de_acl() {
        let read = read_spool(Path::new("C:/no/existe/spool.sqlite"), 10);
        assert!(read.failed);
        assert!(!read.permission_denied);
        assert!(read.windows.is_empty());
        assert!(spool_fingerprint(Path::new("C:/no/existe/spool.sqlite")).is_err());
    }

    #[test]
    fn el_ring_buffer_recorta_y_no_duplica() {
        let mut history = PacketHistory::default();
        for value in [1, 1, 2] {
            history.push(value);
        }
        assert_eq!(history.points(), vec![1, 2]);
        for value in 0..(MAX_POINTS as u64 + 5) {
            history.push(value + 100);
        }
        assert_eq!(history.points().len(), MAX_POINTS);
    }
}

/// Directorio temporal mínimo para los tests (sin dependencias extra).
#[cfg(test)]
mod tempdir {
    use std::path::{Path, PathBuf};

    pub struct Guard(PathBuf);

    impl Guard {
        pub fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    pub fn guard() -> Guard {
        let unique = format!(
            "sc-gui-spool-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );
        let path = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&path).unwrap();
        Guard(path)
    }
}
