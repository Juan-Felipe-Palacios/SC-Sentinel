// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Escenario sintético: datos, configuración y verdad de terreno (ADR-0025).
//!
//! El escenario es un dato versionado. La configuración del detector va completa
//! y explícita para que un cambio de defaults no altere un informe anterior sin
//! que el diff del fixture lo muestre.

use std::path::{Path, PathBuf};

use sc_core::{AgentHealth, DetectionInput, HostSignal, PortStat, Window};
use sc_detect::{Blacklist, DetectorConfig};
use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ventana,
    Secuencia,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Label {
    Positivo,
    Negativo,
    Calibracion,
}

impl Label {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Positivo => "positivo",
            Self::Negativo => "negativo",
            Self::Calibracion => "calibracion",
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct Scenario {
    pub scenario_id: String,
    pub rule_id: String,
    pub kind: Kind,
    pub seed: u64,
    pub window: Window,
    pub config: Config,
    pub input: Input,
    pub expected: Expected,
    pub label: Label,
    pub rationale: String,
}

#[derive(Debug, Deserialize)]
pub struct Config {
    /// Lista de IPs exactas, una por entrada; se cargan con `Blacklist::from_lines`.
    #[serde(default)]
    pub blacklist: Vec<String>,
    pub detector: Detector,
}

/// Espejo explícito de `DetectorConfig` (sin `Blacklist`, que va aparte).
#[derive(Debug, Deserialize)]
pub struct Detector {
    pub enabled: bool,
    pub max_alerts: usize,
    pub port_scan_min_ports: u32,
    pub port_scan_min_connections: u64,
    pub port_scan_max_connections_per_port: u64,
    pub inbound_scan_enabled: bool,
    pub inbound_scan_min_ports: u32,
    pub inbound_scan_min_connections: u64,
    pub inbound_scan_max_connections_per_port: u64,
    pub dns_min_queries: u64,
    pub dns_min_bytes: u64,
    pub dns_min_avg_bytes: u64,
    pub volume_min_bytes: u64,
    pub drop_ratio_percent: f64,
    pub min_drops: u64,
    pub min_parse_errors: u64,
}

/// Espejo local de `HostSignal`. El tipo de `sc-core` es interno y no se
/// serializa a propósito; el banco no lo amplía, solo lo construye.
#[derive(Debug, Deserialize)]
pub struct HostFixture {
    pub host_key: String,
    pub ip_display: Option<String>,
    pub country: Option<String>,
    pub is_local: bool,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub packets: u64,
    pub outbound_connections: u64,
    pub distinct_dst_ports: u32,
    pub distinct_dst_ips: u32,
    pub inbound_connections: u64,
    pub distinct_inbound_ports: u32,
    pub destinations: Vec<u128>,
    pub dns_queries: u64,
    pub dns_bytes: u64,
}

impl HostFixture {
    fn to_host(&self) -> HostSignal {
        HostSignal {
            host_key: self.host_key.clone(),
            ip_display: self.ip_display.clone(),
            country: self.country.clone(),
            is_local: self.is_local,
            bytes_in: self.bytes_in,
            bytes_out: self.bytes_out,
            packets: self.packets,
            outbound_connections: self.outbound_connections,
            distinct_dst_ports: self.distinct_dst_ports,
            distinct_dst_ips: self.distinct_dst_ips,
            inbound_connections: self.inbound_connections,
            distinct_inbound_ports: self.distinct_inbound_ports,
            destinations: self.destinations.clone(),
            dns_queries: self.dns_queries,
            dns_bytes: self.dns_bytes,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct Input {
    pub hosts: Vec<HostFixture>,
    #[serde(default)]
    pub ports: Vec<PortStat>,
    pub health: AgentHealth,
}

#[derive(Debug, Deserialize)]
pub struct Expected {
    pub alerts_required: Vec<String>,
    pub alerts_forbidden: Vec<String>,
}

impl Scenario {
    pub fn load(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|error| format!("no se pudo leer {}: {error}", path.display()))?;
        let scenario: Self = serde_json::from_str(&raw)
            .map_err(|error| format!("escenario inválido {}: {error}", path.display()))?;
        scenario.validate()?;
        Ok(scenario)
    }

    fn validate(&self) -> Result<(), String> {
        if self.kind != Kind::Ventana {
            return Err(format!(
                "{}: A2 solo implementa escenarios `ventana`; `secuencia` llega con el primer escenario OT",
                self.scenario_id
            ));
        }

        let listed = match self.label {
            Label::Positivo => &self.expected.alerts_required,
            Label::Negativo => &self.expected.alerts_forbidden,
            Label::Calibracion => return Ok(()),
        };
        if !listed.iter().any(|rule| rule == &self.rule_id) {
            return Err(format!(
                "{}: `rule_id` no aparece en la lista de `expected` que corresponde a la etiqueta",
                self.scenario_id
            ));
        }
        Ok(())
    }

    pub fn detector_config(&self) -> Result<DetectorConfig, String> {
        let blacklist = Blacklist::from_lines(&self.config.blacklist.join("\n"))
            .map_err(|error| format!("{}: blacklist inválida: {error}", self.scenario_id))?;
        let detector = &self.config.detector;

        Ok(DetectorConfig {
            enabled: detector.enabled,
            max_alerts: detector.max_alerts,
            blacklist,
            port_scan_min_ports: detector.port_scan_min_ports,
            port_scan_min_connections: detector.port_scan_min_connections,
            port_scan_max_connections_per_port: detector.port_scan_max_connections_per_port,
            inbound_scan_enabled: detector.inbound_scan_enabled,
            inbound_scan_min_ports: detector.inbound_scan_min_ports,
            inbound_scan_min_connections: detector.inbound_scan_min_connections,
            inbound_scan_max_connections_per_port: detector.inbound_scan_max_connections_per_port,
            dns_min_queries: detector.dns_min_queries,
            dns_min_bytes: detector.dns_min_bytes,
            dns_min_avg_bytes: detector.dns_min_avg_bytes,
            volume_min_bytes: detector.volume_min_bytes,
            drop_ratio_percent: detector.drop_ratio_percent,
            min_drops: detector.min_drops,
            min_parse_errors: detector.min_parse_errors,
        })
    }
}

impl Input {
    pub fn to_detection_input(&self) -> DetectionInput {
        DetectionInput {
            hosts: self.hosts.iter().map(HostFixture::to_host).collect(),
            ports: self.ports.clone(),
            health: self.health.clone(),
        }
    }
}

/// Rutas de escenarios: el archivo indicado o todos los `.json` del directorio.
pub fn scenario_paths(path: &Path) -> Result<Vec<PathBuf>, String> {
    if !path.is_dir() {
        return Ok(vec![path.to_path_buf()]);
    }

    let entries = std::fs::read_dir(path)
        .map_err(|error| format!("no se pudo listar {}: {error}", path.display()))?;
    let mut paths = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| format!("no se pudo leer una entrada: {error}"))?;
        let candidate = entry.path();
        if candidate.extension().and_then(|ext| ext.to_str()) == Some("json") {
            paths.push(candidate);
        }
    }
    paths.sort();
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Scenario {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("fixtures")
            .join("port-scan-positivo.json");
        Scenario::load(&path).expect("el fixture del esqueleto debe cargar")
    }

    #[test]
    fn el_fixture_port_scan_produce_su_alerta() {
        let scenario = fixture();
        let config = scenario.detector_config().expect("configuración válida");
        let run = crate::runner::evaluate(&scenario, &config);

        assert_eq!(run.outcome, crate::runner::Outcome::Correcto);
        assert_eq!(run.tp, 1);
        assert_eq!(run.fp, 0);
        assert!(run.cross_rule_noise.is_empty());
        assert!(!run.has_control);
    }
}
