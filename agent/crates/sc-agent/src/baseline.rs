// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Línea base local de anomalías en SQLite (Fase 10, ADR-0038).
//
// Por device y señal guarda un agregado horario. La línea base usa mediana y
// MAD de las últimas 168 horas; el puntaje es 0.6745*(x-mediana)/MAD, con
// MAD=0 se usa el desvío estándar y, si también es 0, no hay candidato.

use chrono::{DateTime, Datelike, Timelike, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use sc_core::{AnomalyBaseline, AnomalyCandidate, AnomalySignal};
use std::path::Path;
use thiserror::Error;

pub const BASELINE_HOURS: usize = 168;
pub const ANOMALY_THRESHOLD: f64 = 3.5;
pub const SIGNAL_FIELDS: [&str; 5] = [
    "bytes_in",
    "bytes_out",
    "packets",
    "hosts_observed",
    "alert_count",
];

#[derive(Debug, Error)]
pub enum BaselineError {
    #[error("SQLite de línea base: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("hora inválida: {0}")]
    InvalidHour(String),
}

pub fn hour_bucket(rfc3339: &str) -> String {
    match DateTime::parse_from_rfc3339(rfc3339) {
        Ok(dt) => {
            let utc = dt.with_timezone(&Utc);
            format!(
                "{:04}-{:02}-{:02}T{:02}:00:00Z",
                utc.year(),
                utc.month(),
                utc.day(),
                utc.hour()
            )
        }
        Err(_) => rfc3339.to_string(),
    }
}

pub struct BaselineStore {
    conn: Connection,
}

impl BaselineStore {
    pub fn open(path: &Path) -> Result<Self, BaselineError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|_| BaselineError::InvalidHour(path.display().to_string()))?;
            }
        }
        let conn = Connection::open(path)?;
        let store = Self { conn };
        store.init()?;
        Ok(store)
    }

    pub fn in_memory() -> Result<Self, BaselineError> {
        let conn = Connection::open_in_memory()?;
        let store = Self { conn };
        store.init()?;
        Ok(store)
    }

    fn init(&self) -> Result<(), BaselineError> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS baseline_state (
               device_id TEXT NOT NULL,
               field TEXT NOT NULL,
               hour_start TEXT NOT NULL,
               value REAL NOT NULL,
               PRIMARY KEY (device_id, field, hour_start)
             );
             CREATE TABLE IF NOT EXISTS baseline_meta (
               device_id TEXT PRIMARY KEY,
               mode TEXT NOT NULL DEFAULT 'report',
               frozen INTEGER NOT NULL DEFAULT 0,
               approved_at TEXT,
               reset_at TEXT
             );",
        )?;
        Ok(())
    }

    fn ensure_meta(&self, device_id: &str) -> Result<(), BaselineError> {
        self.conn.execute(
            "INSERT OR IGNORE INTO baseline_meta (device_id) VALUES (?1)",
            params![device_id],
        )?;
        Ok(())
    }

    pub fn mode(&self, device_id: &str) -> Result<(String, bool), BaselineError> {
        self.ensure_meta(device_id)?;
        let row: Option<(String, i64)> = self
            .conn
            .query_row(
                "SELECT mode, frozen FROM baseline_meta WHERE device_id = ?1",
                params![device_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(row
            .map(|(m, f)| (m, f != 0))
            .unwrap_or(("report".into(), false)))
    }

    pub fn freeze(&self, device_id: &str) -> Result<(), BaselineError> {
        self.ensure_meta(device_id)?;
        self.conn.execute(
            "UPDATE baseline_meta SET frozen = 1 WHERE device_id = ?1",
            params![device_id],
        )?;
        Ok(())
    }

    pub fn approve(&self, device_id: &str) -> Result<(), BaselineError> {
        self.ensure_meta(device_id)?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE baseline_meta SET mode = 'active', frozen = 0, approved_at = ?2 WHERE device_id = ?1",
            params![device_id, now],
        )?;
        Ok(())
    }

    pub fn reset(&self, device_id: &str) -> Result<(), BaselineError> {
        self.ensure_meta(device_id)?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "DELETE FROM baseline_state WHERE device_id = ?1",
            params![device_id],
        )?;
        self.conn.execute(
            "UPDATE baseline_meta SET frozen = 0, mode = 'report', approved_at = NULL, reset_at = ?2 WHERE device_id = ?1",
            params![device_id, now],
        )?;
        Ok(())
    }

    pub fn sample_count(&self, device_id: &str, field: &str) -> Result<usize, BaselineError> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM baseline_state WHERE device_id = ?1 AND field = ?2",
            params![device_id, field],
            |row| row.get(0),
        )?;
        Ok(count as usize)
    }

    fn record_hour(
        &self,
        device_id: &str,
        field: &str,
        hour_start: &str,
        value: f64,
    ) -> Result<(), BaselineError> {
        self.conn.execute(
            "INSERT INTO baseline_state (device_id, field, hour_start, value)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(device_id, field, hour_start) DO UPDATE SET value = excluded.value",
            params![device_id, field, hour_start, value],
        )?;
        Ok(())
    }

    /// Evalúa las señales de la hora `window_start` contra las 168 horas previas
    /// y guarda el agregado de la hora. Devuelve `None` si no hay candidato.
    pub fn evaluate(
        &self,
        device_id: &str,
        window_start: &str,
        values: &[(String, f64)],
    ) -> Result<Option<AnomalyCandidate>, BaselineError> {
        self.ensure_meta(device_id)?;
        let (_, frozen) = self.mode(device_id)?;
        let hour = hour_bucket(window_start);
        if frozen {
            return Ok(None);
        }

        let mut signals: Vec<AnomalySignal> = Vec::new();
        let mut min_samples: usize = usize::MAX;
        for (field, value) in values {
            let mut stmt = self.conn.prepare(
                "SELECT value FROM baseline_state
                 WHERE device_id = ?1 AND field = ?2 AND hour_start < ?3
                 ORDER BY hour_start DESC LIMIT ?4",
            )?;
            let rows = stmt.query_map(
                params![device_id, field, hour, BASELINE_HOURS as i64],
                |row| row.get::<_, f64>(0),
            )?;
            let samples: Vec<f64> = rows.filter_map(Result::ok).collect();
            if samples.len() < BASELINE_HOURS {
                continue;
            }
            let median = median_of(&samples);
            let mad = median_of(
                &samples
                    .iter()
                    .map(|v| (v - median).abs())
                    .collect::<Vec<_>>(),
            );
            let scale = if mad > 0.0 { mad } else { stddev_of(&samples) };
            if scale <= 0.0 || !scale.is_finite() {
                continue;
            }
            let score = 0.6745 * (*value - median) / scale;
            if score.is_finite() && score.abs() >= ANOMALY_THRESHOLD {
                signals.push(AnomalySignal {
                    field: field.clone(),
                    value: *value,
                    baseline: median,
                    score,
                });
                min_samples = min_samples.min(samples.len());
            }
        }

        for (field, value) in values {
            self.record_hour(device_id, field, &hour, *value)?;
        }

        if signals.is_empty() {
            return Ok(None);
        }
        let overall = signals
            .iter()
            .max_by(|a, b| {
                a.score
                    .abs()
                    .partial_cmp(&b.score.abs())
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|s| s.score)
            .unwrap_or(0.0);
        Ok(Some(AnomalyCandidate {
            device_id: device_id.to_string(),
            window_start: window_start.to_string(),
            score: overall,
            baseline: AnomalyBaseline {
                hours: BASELINE_HOURS as u32,
                samples: min_samples.min(BASELINE_HOURS) as u64,
            },
            signals,
        }))
    }

    /// Inserta una muestra histórica sin evaluar (útil para pruebas y semillas).
    pub fn seed_hour(
        &self,
        device_id: &str,
        field: &str,
        hour_start: &str,
        value: f64,
    ) -> Result<(), BaselineError> {
        self.ensure_meta(device_id)?;
        self.record_hour(device_id, field, hour_start, value)
    }
}

fn median_of(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 0 {
        (sorted[mid - 1] + sorted[mid]) / 2.0
    } else {
        sorted[mid]
    }
}

fn stddev_of(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    let variance = values
        .iter()
        .map(|v| {
            let d = v - mean;
            d * d
        })
        .sum::<f64>()
        / values.len() as f64;
    variance.sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed_baseline(store: &BaselineStore, device: &str, field: &str) {
        // 168 horas con mediana 105 y MAD 5 (dos valores alternos).
        for h in 0..168 {
            let hour = format!("2026-12-{:02}T{:02}:00:00Z", 1 + h / 24, h % 24);
            let value = if h % 2 == 0 { 100.0 } else { 110.0 };
            store.seed_hour(device, field, &hour, value).expect("seed");
        }
    }

    #[test]
    fn requiere_168_muestras_para_candidato() {
        let store = BaselineStore::in_memory().expect("memoria");
        for h in 0..167 {
            let hour = format!("2026-12-{:02}T{:02}:00:00Z", 1 + h / 24, h % 24);
            store
                .seed_hour("dev_1", "bytes_in", &hour, 100.0)
                .expect("seed");
        }
        let candidate = store
            .evaluate(
                "dev_1",
                "2026-12-20T10:00:00Z",
                &[("bytes_in".into(), 500.0)],
            )
            .expect("eval");
        assert!(candidate.is_none());
    }

    #[test]
    fn detecta_score_sobre_umbral_con_mediana_y_mad() {
        let store = BaselineStore::in_memory().expect("memoria");
        seed_baseline(&store, "dev_1", "bytes_in");
        let candidate = store
            .evaluate(
                "dev_1",
                "2026-12-20T10:00:00Z",
                &[("bytes_in".into(), 200.0)],
            )
            .expect("eval")
            .expect("candidato");
        assert_eq!(candidate.baseline.hours, 168);
        assert_eq!(candidate.baseline.samples, 168);
        assert_eq!(candidate.signals.len(), 1);
        let signal = &candidate.signals[0];
        assert_eq!(signal.field, "bytes_in");
        assert!((signal.baseline - 105.0).abs() < f64::EPSILON);
        assert!(signal.score > 3.5);
        assert!(candidate.score > 3.5);
    }

    #[test]
    fn mad_cero_usa_desvio_estandar_y_si_tambien_es_cero_no_hay_candidato() {
        let store = BaselineStore::in_memory().expect("memoria");
        // Todos iguales: MAD=0 y desvío=0 → sin candidato.
        for h in 0..168 {
            let hour = format!("2026-12-{:02}T{:02}:00:00Z", 1 + h / 24, h % 24);
            store
                .seed_hour("dev_1", "packets", &hour, 10.0)
                .expect("seed");
        }
        let none = store
            .evaluate("dev_1", "2026-12-20T10:00:00Z", &[("packets".into(), 99.0)])
            .expect("eval");
        assert!(none.is_none());

        // Mayoría igual con un valor extremo: MAD=0 pero desvío > 0.
        let store2 = BaselineStore::in_memory().expect("memoria");
        for h in 0..168 {
            let hour = format!("2026-12-{:02}T{:02}:00:00Z", 1 + h / 24, h % 24);
            let value = if h == 0 { 1000.0 } else { 10.0 };
            store2
                .seed_hour("dev_1", "packets", &hour, value)
                .expect("seed");
        }
        let cand = store2
            .evaluate(
                "dev_1",
                "2026-12-20T10:00:00Z",
                &[("packets".into(), 500.0)],
            )
            .expect("eval");
        assert!(cand.is_some());
    }

    #[test]
    fn congelado_no_emite_y_reset_limpia_linea_base() {
        let store = BaselineStore::in_memory().expect("memoria");
        seed_baseline(&store, "dev_1", "bytes_in");
        store.freeze("dev_1").expect("freeze");
        assert!(store
            .evaluate(
                "dev_1",
                "2026-12-20T10:00:00Z",
                &[("bytes_in".into(), 999.0)]
            )
            .expect("eval")
            .is_none());
        store.reset("dev_1").expect("reset");
        assert_eq!(store.sample_count("dev_1", "bytes_in").expect("count"), 0);
        let (mode, frozen) = store.mode("dev_1").expect("mode");
        assert_eq!(mode, "report");
        assert!(!frozen);
        store.approve("dev_1").expect("approve");
        let (mode, frozen) = store.mode("dev_1").expect("mode");
        assert_eq!(mode, "active");
        assert!(!frozen);
    }
}
