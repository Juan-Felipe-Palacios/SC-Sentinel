// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Escenario sintético: datos, configuración y verdad de terreno (ADR-0025).
//!
//! El escenario es un dato versionado. La configuración del detector va completa
//! y explícita para que un cambio de defaults no altere un informe anterior sin
//! que el diff del fixture lo muestre.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use sc_core::{AgentHealth, DetectionInput, HostSignal, PortStat, Window};
use sc_detect::{Allowlist, Blacklist, DetectorConfig, OtConfig, OtObservation};
use sc_ot::Protocol;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ventana,
    Secuencia,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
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
    /// Configuración OT (allowlist y anti-storm). Obligatoria en escenarios
    /// `secuencia`; ausente en los de ventana.
    #[serde(default)]
    pub ot: Option<OtConfigFixture>,
}

/// Espejo local de `OtConfig` (allowlist como líneas de texto).
#[derive(Debug, Deserialize)]
pub struct OtConfigFixture {
    #[serde(default)]
    pub allowlist: Vec<String>,
    pub max_events: usize,
    pub cooldown_windows: u64,
}

/// Espejo local de `OtObservation`.
#[derive(Debug, Deserialize)]
pub struct OtObservationFixture {
    pub client: String,
    pub server: String,
    pub protocol: String,
    pub server_port: u16,
    #[serde(default)]
    pub fn_codes: Vec<u8>,
    #[serde(default = "default_confidence")]
    pub confidence: f64,
}

fn default_confidence() -> f64 {
    0.95
}

impl OtObservationFixture {
    pub fn to_observation(&self) -> Result<OtObservation, String> {
        let protocol = match self.protocol.as_str() {
            "modbus" => Protocol::Modbus,
            "s7comm" => Protocol::S7Comm,
            "s7comm_plus" => Protocol::S7CommPlus,
            "dnp3" => Protocol::Dnp3,
            "iec104" => Protocol::Iec104,
            other => {
                return Err(format!(
                    "protocolo OT desconocido en la observación: {other}"
                ))
            }
        };
        Ok(OtObservation {
            client: self.client.clone(),
            server: self.server.clone(),
            protocol,
            server_port: self.server_port,
            fn_codes: self.fn_codes.clone(),
            confidence: self.confidence,
        })
    }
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
    #[serde(default)]
    pub hosts: Vec<HostFixture>,
    #[serde(default)]
    pub ports: Vec<PortStat>,
    pub health: AgentHealth,
    #[serde(default)]
    pub observations: Vec<OtObservationFixture>,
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
        match self.kind {
            Kind::Ventana => {}
            Kind::Secuencia => {
                if self.rule_id != "ot_new_master" {
                    return Err(format!(
                        "{}: `secuencia` solo está implementado para `ot_new_master`",
                        self.scenario_id
                    ));
                }
                if self.config.ot.is_none() {
                    return Err(format!(
                        "{}: falta `config.ot` en un escenario `secuencia`",
                        self.scenario_id
                    ));
                }
                if self.input.observations.is_empty() {
                    return Err(format!(
                        "{}: un escenario `secuencia` necesita al menos una observación",
                        self.scenario_id
                    ));
                }
            }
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
            blacklist: Arc::new(blacklist),
            managed_blacklist: Arc::new(Blacklist::default()),
            allowlist: Blacklist::default(),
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

    pub fn ot_config(&self) -> Result<OtConfig, String> {
        let ot = self.config.ot.as_ref().ok_or_else(|| {
            format!(
                "{}: falta `config.ot` para un escenario secuencia",
                self.scenario_id
            )
        })?;
        let allowlist = Allowlist::from_lines(&ot.allowlist.join("\n"))
            .map_err(|error| format!("{}: allowlist inválida: {error}", self.scenario_id))?;
        Ok(OtConfig {
            allowlist,
            max_events: ot.max_events,
            cooldown_windows: ot.cooldown_windows,
        })
    }

    pub fn ot_observations(&self) -> Result<Vec<OtObservation>, String> {
        self.input
            .observations
            .iter()
            .map(OtObservationFixture::to_observation)
            .collect()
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
    use crate::runner::{evaluate, Outcome, Report};
    use std::time::Duration;

    fn fixtures() -> Vec<Scenario> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        let paths = scenario_paths(&dir).expect("directorio de fixtures legible");
        assert!(!paths.is_empty(), "el banco no tiene fixtures");
        paths
            .iter()
            .map(|path| Scenario::load(path).unwrap_or_else(|error| panic!("{error}")))
            .collect()
    }

    /// Gate del banco: cada fixture coincide con su verdad de terreno, no genera
    /// ruido de otra regla y su regla tiene el control negativo que la habilita.
    #[test]
    fn todos_los_fixtures_coinciden_con_su_verdad() {
        let scenarios = fixtures();
        let runs: Vec<_> = scenarios
            .iter()
            .map(|scenario| {
                let config = scenario
                    .detector_config()
                    .unwrap_or_else(|error| panic!("{error}"));
                evaluate(scenario, &config)
            })
            .collect();

        for run in &runs {
            assert_eq!(run.outcome, Outcome::Correcto, "{}", run.scenario_id);
            assert!(
                run.cross_rule_noise.is_empty(),
                "{} disparó reglas ajenas: {:?}",
                run.scenario_id,
                run.cross_rule_noise
            );
        }

        let report = Report::build(runs, Duration::ZERO);
        assert!(
            report.aggregates.rules_without_control.is_empty(),
            "reglas sin control negativo: {:?}",
            report.aggregates.rules_without_control
        );
        let measured: Vec<&str> = report
            .aggregates
            .rules_measured
            .iter()
            .map(String::as_str)
            .collect();
        assert_eq!(
            measured,
            [
                "blacklist_hit",
                "dns_tunneling",
                "inbound_port_scan",
                "ot_new_master",
                "port_scan",
                "volume_anomaly",
            ]
        );
        assert_eq!(report.aggregates.macro_precision, Some(1.0));
        assert_eq!(report.aggregates.macro_recall, Some(1.0));
        assert_eq!(
            report.aggregates.rules_not_implemented,
            ["ot_it_zone_crossing", "ot_write_outside_hours"]
        );
        assert!(
            report
                .scenarios
                .iter()
                .all(|run| run.latency_windows.is_none()),
            "una sola ventana no puede medir latencia"
        );
        assert!(!report.has_failures());
    }

    /// ADR-0025: cada positivo y su control comparten semilla, configuración y
    /// duración de ventana, y difieren en una sola hoja de `input`. Así el
    /// resultado es atribuible a la dimensión declarada en `rationale`.
    #[test]
    fn cada_par_difiere_en_una_sola_dimension() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        let raws: Vec<(String, serde_json::Value)> = scenario_paths(&dir)
            .expect("directorio de fixtures legible")
            .iter()
            .map(|path| {
                let text = std::fs::read_to_string(path)
                    .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
                let value = serde_json::from_str(&text)
                    .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
                (path.display().to_string(), value)
            })
            .collect();

        let mut pairs = 0;
        for (path, positivo) in &raws {
            if positivo["label"] != "positivo" {
                continue;
            }
            let rule = &positivo["rule_id"];
            let controles: Vec<&(String, serde_json::Value)> = raws
                .iter()
                .filter(|(_, other)| other["label"] == "negativo" && &other["rule_id"] == rule)
                .collect();
            assert_eq!(controles.len(), 1, "{path}: se espera un control de {rule}");
            let (control_path, control) = controles[0];

            assert_eq!(
                positivo["seed"], control["seed"],
                "{control_path}: semilla distinta de su positivo"
            );
            assert_eq!(
                positivo["window"]["duration_ms"], control["window"]["duration_ms"],
                "{control_path}: duración de ventana distinta de su positivo"
            );
            assert_eq!(
                positivo["config"], control["config"],
                "{control_path}: configuración distinta de su positivo"
            );

            let mut differences = Vec::new();
            diff_leaves(
                &positivo["input"],
                &control["input"],
                "input",
                &mut differences,
            );
            assert_eq!(
                differences.len(),
                1,
                "{control_path}: el control difiere en {differences:?}, se espera una sola dimensión"
            );
            pairs += 1;
        }
        assert_eq!(pairs, 6, "se esperan los cinco pares IT más el par OT");
    }

    /// Un control que dispara su propia regla debe bajar la precisión del par:
    /// el falso positivo entra en el denominador aunque esté en otra fila.
    #[test]
    fn el_falso_positivo_del_control_entra_en_la_precision() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        let positivo =
            Scenario::load(&dir.join("port-scan-positivo.json")).expect("positivo cargado");
        let mut control =
            Scenario::load(&dir.join("port-scan-negativo.json")).expect("control cargado");

        let config = positivo.detector_config().expect("configuración válida");
        let positive_run = evaluate(&positivo, &config);
        // Caso sintético, no un par de una dimensión: se reemplaza la entrada
        // completa del control por la del positivo para forzar un falso positivo
        // en su propia regla y comprobar que baja la precisión del par.
        control.input = positivo.input;
        let control_run = evaluate(&control, &config);

        let report = Report::build(vec![positive_run, control_run], Duration::ZERO);
        assert_eq!(report.scenarios[0].precision, Some(0.5));
        assert_eq!(report.aggregates.macro_precision, Some(0.5));
        assert_eq!(report.aggregates.macro_recall, Some(1.0));
        assert!(report.has_failures());
    }

    /// Un par medido aporta siempre recall, pero precisión solo si algo se
    /// alertó: con `TP = 0` y `FP = 0` el cociente es `0/0` y queda no medido.
    /// El reporte debe declarar en qué promedio entró cada regla.
    #[test]
    fn el_macro_declara_las_reglas_de_cada_promedio() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        let mut positivo =
            Scenario::load(&dir.join("port-scan-positivo.json")).expect("positivo cargado");
        let control =
            Scenario::load(&dir.join("port-scan-negativo.json")).expect("control cargado");

        // Un puerto menos que el umbral: el positivo no dispara y el control
        // tampoco, así que no hay verdaderos positivos ni falsos positivos.
        positivo.input.hosts[0].distinct_dst_ports = 19;

        let config = positivo.detector_config().expect("configuración válida");
        let positive_run = evaluate(&positivo, &config);
        assert_eq!(
            (positive_run.tp, positive_run.fn_count, positive_run.fp),
            (0, 1, 0)
        );

        let report = Report::build(
            vec![positive_run, evaluate(&control, &config)],
            Duration::ZERO,
        );
        assert_eq!(report.aggregates.macro_precision, None);
        assert_eq!(report.aggregates.macro_recall, Some(0.0));
        assert!(report.aggregates.macro_precision_rules.is_empty());
        assert_eq!(report.aggregates.macro_recall_rules, ["port_scan"]);

        let markdown = report.markdown();
        assert!(
            markdown.contains("Precisión macro: no medida (0/1 reglas)"),
            "{markdown}"
        );
        assert!(
            markdown.contains("Reglas sin precisión medida (TP=0 y FP=0): port_scan"),
            "{markdown}"
        );
    }

    fn diff_leaves(
        positive: &serde_json::Value,
        control: &serde_json::Value,
        path: &str,
        differences: &mut Vec<String>,
    ) {
        match (positive, control) {
            (serde_json::Value::Object(left), serde_json::Value::Object(right)) => {
                let keys: std::collections::BTreeSet<&String> =
                    left.keys().chain(right.keys()).collect();
                for key in keys {
                    let nested = format!("{path}.{key}");
                    match (left.get(key), right.get(key)) {
                        (Some(a), Some(b)) => diff_leaves(a, b, &nested, differences),
                        _ => differences.push(nested),
                    }
                }
            }
            (serde_json::Value::Array(left), serde_json::Value::Array(right))
                if left.len() == right.len() =>
            {
                for (index, (a, b)) in left.iter().zip(right).enumerate() {
                    diff_leaves(a, b, &format!("{path}[{index}]"), differences);
                }
            }
            _ if positive != control => differences.push(path.to_string()),
            _ => {}
        }
    }
}
