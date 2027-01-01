// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

use crate::sanitize::sanitize_envelope_for_send;
use flate2::write::GzEncoder;
use flate2::Compression;
use reqwest::header::{
    HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_ENCODING, CONTENT_TYPE, RETRY_AFTER,
};
use sc_core::IngestEnvelope;
use secrecy::{ExposeSecret, SecretString};
use std::io::Write;
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncDecision {
    Processed,
    Duplicate,
    NeedsEnrollment,
    Retriable { retry_after: Option<u64> },
    InvalidContract,
    TooLarge,
    Transport,
}

#[derive(Debug, Error)]
pub enum IngestError {
    #[error("config error")]
    Config,
    #[error("transport error: {0}")]
    Transport(String),
}

pub struct IngestClient {
    http: reqwest::Client,
    url: String,
    token: SecretString,
}

impl IngestClient {
    pub fn new(url: impl Into<String>, token_env: Option<String>) -> Result<Self, IngestError> {
        let token = token_env.unwrap_or_default();
        // L5: sin timeout un servidor colgado bloquea el sync indefinidamente;
        // sin política de redirecciones el token podría viajar a otro origen.
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| IngestError::Transport(e.to_string()))?;
        Ok(IngestClient {
            http,
            url: url.into(),
            token: SecretString::new(token),
        })
    }

    pub async fn post_envelope(&self, env: &IngestEnvelope) -> SyncDecision {
        // Última barrera en el límite del nodo: se aplica también a los
        // envelopes que ya estaban en el spool antes de este saneamiento.
        let outgoing = sanitize_envelope_for_send(env);
        let json = match serde_json::to_vec(&outgoing) {
            Ok(j) => j,
            Err(_) => return SyncDecision::InvalidContract,
        };
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        if encoder.write_all(&json).is_err() {
            return SyncDecision::Transport;
        }
        let compressed = match encoder.finish() {
            Ok(c) => c,
            Err(_) => return SyncDecision::Transport,
        };
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(CONTENT_ENCODING, HeaderValue::from_static("gzip"));
        if !self.token.expose_secret().is_empty() {
            if let Ok(h) = HeaderValue::from_str(&format!("Bearer {}", self.token.expose_secret()))
            {
                headers.insert(AUTHORIZATION, h);
            }
        }
        match self
            .http
            .post(&self.url)
            .headers(headers)
            .body(compressed)
            .send()
            .await
        {
            Ok(resp) => {
                let status = resp.status().as_u16();
                // `Retry-After` (segundos) cuando el server pide esperar explícitamente.
                let retry_after = resp
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.trim().parse::<u64>().ok());
                match status {
                    200 => {
                        // Try to parse response
                        if let Ok(body) = resp.text().await {
                            if body.contains("duplicate") {
                                return SyncDecision::Duplicate;
                            }
                        }
                        SyncDecision::Processed
                    }
                    401 | 403 => SyncDecision::NeedsEnrollment,
                    400 => SyncDecision::InvalidContract,
                    408 => SyncDecision::Retriable { retry_after },
                    413 => SyncDecision::TooLarge,
                    429 => SyncDecision::Retriable { retry_after },
                    500..=599 => SyncDecision::Retriable { retry_after },
                    _ => SyncDecision::Transport,
                }
            }
            Err(_) => SyncDecision::Transport,
        }
    }

    /// Envía N ventanas en una sola petición (`{"windows":[...]}`) y devuelve
    /// una decisión por ventana, en el mismo orden. Un fallo de transporte o de
    /// autenticación se replica a todas las ventanas.
    pub async fn post_envelopes(&self, envs: &[IngestEnvelope]) -> Vec<SyncDecision> {
        let count = envs.len();
        if count == 0 {
            return Vec::new();
        }

        let mut windows = Vec::with_capacity(count);
        for env in envs {
            let outgoing = sanitize_envelope_for_send(env);
            match serde_json::to_value(&outgoing) {
                Ok(value) => windows.push(value),
                Err(_) => return vec![SyncDecision::InvalidContract; count],
            }
        }
        let json = match serde_json::to_vec(&serde_json::json!({ "windows": windows })) {
            Ok(json) => json,
            Err(_) => return vec![SyncDecision::InvalidContract; count],
        };

        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        if encoder.write_all(&json).is_err() {
            return vec![SyncDecision::Transport; count];
        }
        let compressed = match encoder.finish() {
            Ok(compressed) => compressed,
            Err(_) => return vec![SyncDecision::Transport; count],
        };

        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(CONTENT_ENCODING, HeaderValue::from_static("gzip"));
        if !self.token.expose_secret().is_empty() {
            if let Ok(h) = HeaderValue::from_str(&format!("Bearer {}", self.token.expose_secret()))
            {
                headers.insert(AUTHORIZATION, h);
            }
        }

        match self
            .http
            .post(&self.url)
            .headers(headers)
            .body(compressed)
            .send()
            .await
        {
            Ok(resp) => {
                let status = resp.status().as_u16();
                let retry_after = resp
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.trim().parse::<u64>().ok());
                if status == 200 {
                    let body = resp.text().await.unwrap_or_default();
                    parse_batch_results(&body, count)
                } else {
                    vec![decision_from_status(status, retry_after); count]
                }
            }
            Err(_) => vec![SyncDecision::Transport; count],
        }
    }
}

/// Mapea un código HTTP no-200 a la decisión de sync, igual que `post_envelope`.
fn decision_from_status(status: u16, retry_after: Option<u64>) -> SyncDecision {
    match status {
        401 | 403 => SyncDecision::NeedsEnrollment,
        400 => SyncDecision::InvalidContract,
        408 => SyncDecision::Retriable { retry_after },
        413 => SyncDecision::TooLarge,
        429 => SyncDecision::Retriable { retry_after },
        500..=599 => SyncDecision::Retriable { retry_after },
        _ => SyncDecision::Transport,
    }
}

/// Convierte `{results:[{status}]}` en una decisión por ventana, en orden.
/// Si la respuesta no se puede leer o no trae una fila por ventana, se reintenta
/// todo el lote: nunca se descarta una ventana por una respuesta ambigua.
fn parse_batch_results(body: &str, count: usize) -> Vec<SyncDecision> {
    let value: serde_json::Value = match serde_json::from_str(body) {
        Ok(value) => value,
        Err(_) => return vec![SyncDecision::Transport; count],
    };
    let results = match value.get("results").and_then(|results| results.as_array()) {
        Some(results) if results.len() == count => results,
        _ => return vec![SyncDecision::Transport; count],
    };
    results
        .iter()
        .map(
            |item| match item.get("status").and_then(|status| status.as_str()) {
                Some("processed") => SyncDecision::Processed,
                Some("duplicate") => SyncDecision::Duplicate,
                // Una ventana rechazada por el servidor no se reintenta.
                Some("rejected") => SyncDecision::InvalidContract,
                _ => SyncDecision::InvalidContract,
            },
        )
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parsea_los_estados_del_lote_en_orden() {
        let body = r#"{"results":[
            {"window_id":"win_a","status":"processed"},
            {"window_id":"win_b","status":"duplicate"},
            {"window_id":"win_c","status":"rejected","reason":"v: invalid"}
        ]}"#;
        let decisions = parse_batch_results(body, 3);
        assert_eq!(
            decisions,
            vec![
                SyncDecision::Processed,
                SyncDecision::Duplicate,
                SyncDecision::InvalidContract,
            ]
        );
    }

    #[test]
    fn una_respuesta_ambigua_reintenta_todo_el_lote() {
        // Sin `results`, con menos filas de las esperadas o con JSON roto.
        for body in ["{}", r#"{"results":[]}"#, "no-json"] {
            assert_eq!(
                parse_batch_results(body, 2),
                vec![SyncDecision::Transport, SyncDecision::Transport]
            );
        }
    }

    #[test]
    fn los_codigos_http_se_replican_a_todas_las_ventanas() {
        assert_eq!(
            decision_from_status(401, None),
            SyncDecision::NeedsEnrollment
        );
        assert_eq!(
            decision_from_status(429, Some(12)),
            SyncDecision::Retriable {
                retry_after: Some(12)
            }
        );
        assert_eq!(decision_from_status(413, None), SyncDecision::TooLarge);
        assert_eq!(
            decision_from_status(503, None),
            SyncDecision::Retriable { retry_after: None }
        );
    }
}
