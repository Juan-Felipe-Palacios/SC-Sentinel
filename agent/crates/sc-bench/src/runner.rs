// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Evaluación de escenarios e informe (ADR-0025).
//!
//! El resultado es `correcto`/`incorrecto` para el escenario, no un veredicto de
//! eficacia: los umbrales de aceptación los decide el propietario.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use sc_detect::DetectorConfig;
use serde::Serialize;

use crate::fixture::{Kind, Label, Scenario};
use sc_detect::OtDetector;

const BENCHMARK: &str = "sc-detect-synthetic";
const DISCLAIMER: &str = "Evidencia sintética; no mide eficacia en tráfico real.";

/// Reglas del contrato OT que `sc-detect` todavía no implementa (F1.5/F2). El
/// banco las declara para que el informe no las confunda con cobertura completa.
const RULES_NOT_IMPLEMENTED: [&str; 2] = ["ot_it_zone_crossing", "ot_write_outside_hours"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Correcto,
    Incorrecto,
    NoMedido,
    NoImplementado,
}

#[derive(Debug, Serialize)]
pub struct ScenarioRun {
    pub scenario_id: String,
    pub rule_id: String,
    pub kind: Kind,
    pub label: Label,
    pub seed: u64,
    pub window_seconds: u64,
    pub outcome: Outcome,
    pub tp: u32,
    pub fp: u32,
    #[serde(rename = "fn")]
    pub fn_count: u32,
    pub tn: u32,
    pub precision: Option<f64>,
    pub recall: Option<f64>,
    pub false_positives_per_day: Option<f64>,
    pub latency_windows: Option<u32>,
    pub has_control: bool,
    pub cross_rule_noise: Vec<String>,
    pub rationale: String,
}

#[derive(Debug, Serialize)]
pub struct Metadata {
    pub generated_at: String,
    pub duration_ms: u64,
    pub code_rev: String,
    pub crate_version: String,
    pub comparable: bool,
    pub env: Env,
}

#[derive(Debug, Serialize)]
pub struct Env {
    pub os: &'static str,
    pub arch: &'static str,
}

#[derive(Debug, Serialize)]
pub struct Aggregates {
    pub rules_measured: Vec<String>,
    pub rules_without_control: Vec<String>,
    /// Reglas ausentes del motor, declaradas por el banco; no se infieren de
    /// los escenarios.
    pub rules_not_implemented: Vec<String>,
    /// Reglas que entraron en cada promedio macro. La precisión puede cubrir
    /// menos reglas que el recall (ADR-0025, Decisión 4).
    pub macro_precision_rules: Vec<String>,
    pub macro_recall_rules: Vec<String>,
    pub macro_precision: Option<f64>,
    pub macro_recall: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct Report {
    pub version: u32,
    pub benchmark: &'static str,
    pub metadata: Metadata,
    pub scenarios: Vec<ScenarioRun>,
    pub aggregates: Aggregates,
    pub disclaimers: Vec<&'static str>,
}

/// Evalúa una ventana contra el detector y cuenta la verdad de terreno declarada.
pub fn evaluate(scenario: &Scenario, config: &DetectorConfig) -> ScenarioRun {
    if RULES_NOT_IMPLEMENTED.contains(&scenario.rule_id.as_str()) {
        return ScenarioRun {
            scenario_id: scenario.scenario_id.clone(),
            rule_id: scenario.rule_id.clone(),
            kind: scenario.kind,
            label: scenario.label,
            seed: scenario.seed,
            window_seconds: scenario.window.duration_ms / 1000,
            outcome: Outcome::NoImplementado,
            tp: 0,
            fp: 0,
            fn_count: 0,
            tn: 0,
            precision: None,
            recall: None,
            false_positives_per_day: None,
            latency_windows: None,
            has_control: false,
            cross_rule_noise: Vec::new(),
            rationale: scenario.rationale.clone(),
        };
    }
    if scenario.kind == Kind::Secuencia {
        return evaluate_secuencia(scenario);
    }
    let input = scenario.input.to_detection_input();
    let alerts = sc_detect::detect(&scenario.window, &input, config).alerts;
    let observed: BTreeSet<&str> = alerts.iter().map(|alert| alert.rule_id.as_str()).collect();

    let mut tp = 0;
    let mut fn_count = 0;
    for rule in &scenario.expected.alerts_required {
        if observed.contains(rule.as_str()) {
            tp += 1;
        } else {
            fn_count += 1;
        }
    }

    let mut fp = 0;
    let mut tn = 0;
    for rule in &scenario.expected.alerts_forbidden {
        if observed.contains(rule.as_str()) {
            fp += 1;
        } else {
            tn += 1;
        }
    }

    let outcome = if tp + fn_count + fp + tn == 0 {
        Outcome::NoMedido
    } else if fn_count > 0 || fp > 0 {
        Outcome::Incorrecto
    } else {
        Outcome::Correcto
    };

    let window_seconds = scenario.window.duration_ms / 1000;
    let negative_windows = if scenario.label == Label::Negativo {
        1_u64
    } else {
        0
    };
    let exposure_days = negative_windows as f64 * window_seconds as f64 / 86_400.0;
    let false_positives_per_day = if exposure_days > 0.0 {
        Some(f64::from(fp) / exposure_days)
    } else {
        None
    };

    let cross_rule_noise = observed
        .iter()
        .filter(|rule| {
            !scenario
                .expected
                .alerts_required
                .iter()
                .any(|item| item == *rule)
                && !scenario
                    .expected
                    .alerts_forbidden
                    .iter()
                    .any(|item| item == *rule)
        })
        .map(|rule| (*rule).to_string())
        .collect();

    ScenarioRun {
        scenario_id: scenario.scenario_id.clone(),
        rule_id: scenario.rule_id.clone(),
        kind: scenario.kind,
        label: scenario.label,
        seed: scenario.seed,
        window_seconds,
        outcome,
        tp,
        fp,
        fn_count,
        tn,
        // Las métricas del par las completa `Report::build` con los conteos del
        // positivo y de su control; una fila suelta no mide precisión.
        precision: None,
        recall: None,
        false_positives_per_day,
        // Una sola ventana no tiene índice de inyección: la latencia se mide
        // recién con escenarios `secuencia`.
        latency_windows: None,
        // Lo completa `Report::build`: un positivo tiene control si el mismo
        // conjunto incluye un negativo de la misma regla.
        has_control: false,
        cross_rule_noise,
        rationale: scenario.rationale.clone(),
    }
}

/// Evalúa un escenario `secuencia` con `OtDetector` y cuenta la verdad de
/// terreno declarada. La latencia real (varias ventanas) se mide en una etapa
/// posterior; con una sola ventana queda `no_medida`.
fn evaluate_secuencia(scenario: &Scenario) -> ScenarioRun {
    let ot_config = scenario
        .ot_config()
        .unwrap_or_else(|error| panic!("{error}"));
    let observations = scenario
        .ot_observations()
        .unwrap_or_else(|error| panic!("{error}"));
    let mut detector = OtDetector::new(ot_config);
    let events = detector.observe(scenario.window.sequence, &observations);
    let observed: BTreeSet<&str> = events.iter().map(|event| event.rule.as_str()).collect();

    let mut tp = 0;
    let mut fn_count = 0;
    for rule in &scenario.expected.alerts_required {
        if observed.contains(rule.as_str()) {
            tp += 1;
        } else {
            fn_count += 1;
        }
    }

    let mut fp = 0;
    let mut tn = 0;
    for rule in &scenario.expected.alerts_forbidden {
        if observed.contains(rule.as_str()) {
            fp += 1;
        } else {
            tn += 1;
        }
    }

    let outcome = if tp + fn_count + fp + tn == 0 {
        Outcome::NoMedido
    } else if fn_count > 0 || fp > 0 {
        Outcome::Incorrecto
    } else {
        Outcome::Correcto
    };

    let window_seconds = scenario.window.duration_ms / 1000;
    let negative_windows = if scenario.label == Label::Negativo {
        1_u64
    } else {
        0
    };
    let exposure_days = negative_windows as f64 * window_seconds as f64 / 86_400.0;
    let false_positives_per_day = if exposure_days > 0.0 {
        Some(f64::from(fp) / exposure_days)
    } else {
        None
    };

    let cross_rule_noise = observed
        .iter()
        .filter(|rule| {
            !scenario
                .expected
                .alerts_required
                .iter()
                .any(|item| item == *rule)
                && !scenario
                    .expected
                    .alerts_forbidden
                    .iter()
                    .any(|item| item == *rule)
        })
        .map(|rule| (*rule).to_string())
        .collect();

    ScenarioRun {
        scenario_id: scenario.scenario_id.clone(),
        rule_id: scenario.rule_id.clone(),
        kind: scenario.kind,
        label: scenario.label,
        seed: scenario.seed,
        window_seconds,
        outcome,
        tp,
        fp,
        fn_count,
        tn,
        precision: None,
        recall: None,
        false_positives_per_day,
        latency_windows: None,
        has_control: false,
        cross_rule_noise,
        rationale: scenario.rationale.clone(),
    }
}

fn ratio(numerator: u32, denominator: u32) -> Option<f64> {
    (denominator > 0).then(|| f64::from(numerator) / f64::from(denominator))
}

fn mean(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        None
    } else {
        Some(values.iter().sum::<f64>() / values.len() as f64)
    }
}

impl Report {
    pub fn build(mut runs: Vec<ScenarioRun>, elapsed: Duration) -> Self {
        // Un par es un positivo y su control negativo de la misma regla. Las
        // métricas salen de los conteos de ambos: TP/FN del positivo y FP/TN del
        // control, para que un falso positivo del control no quede fuera del
        // promedio por estar en otra fila.
        let rules: BTreeSet<String> = runs.iter().map(|run| run.rule_id.clone()).collect();
        let mut rules_measured = BTreeSet::new();
        let mut rules_without_control = BTreeSet::new();
        let mut precisions = Vec::new();
        let mut recalls = Vec::new();
        let mut precision_rules = Vec::new();
        let mut recall_rules = Vec::new();

        for rule in rules {
            let positives: Vec<usize> = (0..runs.len())
                .filter(|&index| {
                    runs[index].rule_id == rule && runs[index].label == Label::Positivo
                })
                .collect();
            if positives.is_empty() {
                continue;
            }
            let controls: Vec<usize> = (0..runs.len())
                .filter(|&index| {
                    runs[index].rule_id == rule && runs[index].label == Label::Negativo
                })
                .collect();
            if controls.is_empty() {
                rules_without_control.insert(rule);
                continue;
            }

            rules_measured.insert(rule.clone());
            for &index in &positives {
                runs[index].has_control = true;
            }

            let tp: u32 = positives.iter().map(|&index| runs[index].tp).sum();
            let fn_count: u32 = positives.iter().map(|&index| runs[index].fn_count).sum();
            let fp: u32 = controls.iter().map(|&index| runs[index].fp).sum();
            let precision = ratio(tp, tp + fp);
            let recall = ratio(tp, tp + fn_count);

            // Con un solo positivo por regla la fila muestra las métricas del
            // par; con varios, quedan solo en los agregados para no duplicarlas.
            if let [only] = positives[..] {
                runs[only].precision = precision;
                runs[only].recall = recall;
            }
            // La precisión puede no medirse (`TP + FP = 0`); el recall de un par
            // medido siempre existe. Cada promedio registra sus propias reglas.
            if let Some(value) = precision {
                precisions.push(value);
                precision_rules.push(rule.clone());
            }
            if let Some(value) = recall {
                recalls.push(value);
                recall_rules.push(rule);
            }
        }

        let code_rev = std::env::var("SC_BENCH_CODE_REV").unwrap_or_else(|_| "unknown".to_string());
        let aggregates = Aggregates {
            rules_measured: rules_measured.into_iter().collect(),
            rules_without_control: rules_without_control.into_iter().collect(),
            rules_not_implemented: RULES_NOT_IMPLEMENTED
                .iter()
                .map(|rule| (*rule).to_string())
                .collect(),
            macro_precision_rules: precision_rules,
            macro_recall_rules: recall_rules,
            macro_precision: mean(&precisions),
            macro_recall: mean(&recalls),
        };

        Self {
            version: 1,
            benchmark: BENCHMARK,
            metadata: Metadata {
                generated_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
                duration_ms: elapsed.as_millis() as u64,
                comparable: code_rev != "unknown",
                code_rev,
                crate_version: env!("CARGO_PKG_VERSION").to_string(),
                env: Env {
                    os: std::env::consts::OS,
                    arch: std::env::consts::ARCH,
                },
            },
            scenarios: runs,
            aggregates,
            disclaimers: vec![DISCLAIMER],
        }
    }

    pub fn has_failures(&self) -> bool {
        self.scenarios
            .iter()
            .any(|run| run.outcome == Outcome::Incorrecto)
    }

    pub fn to_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(self)
            .map_err(|error| format!("no se pudo serializar el informe: {error}"))
    }

    /// Nombre estable y sin identificadores de dispositivo. Con un solo escenario
    /// usa su semilla; con varios, el conteo (las semillas van por escenario).
    fn file_stem(&self) -> String {
        let date = chrono::Utc::now().format("%Y-%m-%d");
        let rev: String = self.metadata.code_rev.chars().take(7).collect();
        if let [only] = self.scenarios.as_slice() {
            format!("{date}-{rev}-{}", only.seed)
        } else {
            format!("{date}-{rev}-{}esc", self.scenarios.len())
        }
    }

    pub fn write(&self, dir: &Path) -> Result<(PathBuf, PathBuf), String> {
        std::fs::create_dir_all(dir)
            .map_err(|error| format!("no se pudo crear {}: {error}", dir.display()))?;
        let stem = self.file_stem();
        let json_path = dir.join(format!("{stem}.json"));
        let markdown_path = dir.join(format!("{stem}.md"));
        if json_path.exists() || markdown_path.exists() {
            return Err(format!(
                "el informe {stem} ya existe; no se sobrescribe (cambiá la semilla o el nombre)"
            ));
        }

        std::fs::write(&json_path, self.to_json()?)
            .map_err(|error| format!("no se pudo escribir {}: {error}", json_path.display()))?;
        std::fs::write(&markdown_path, self.markdown())
            .map_err(|error| format!("no se pudo escribir {}: {error}", markdown_path.display()))?;
        Ok((json_path, markdown_path))
    }

    pub fn markdown(&self) -> String {
        let mut out = String::new();
        out.push_str("# Banco sintético de detección\n\n");
        out.push_str(&format!("**{DISCLAIMER}**\n\n"));
        out.push_str(&format!(
            "- Código: `{}` (comparable: {})\n",
            self.metadata.code_rev, self.metadata.comparable
        ));
        out.push_str(&format!("- Generado: {}\n", self.metadata.generated_at));
        out.push_str(&format!(
            "- Plataforma: {}/{}\n",
            self.metadata.env.os, self.metadata.env.arch
        ));
        out.push_str(&format!("- Escenarios: {}\n\n", self.scenarios.len()));

        out.push_str("| Escenario | Regla | Etiqueta | Resultado | TP | FP | FN | TN | Precisión | Recall | FP/día | Latencia |\n");
        out.push_str("|---|---|---|---|---|---|---|---|---|---|---|---|\n");
        for run in &self.scenarios {
            out.push_str(&format!(
                "| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |\n",
                run.scenario_id,
                run.rule_id,
                run.label.as_str(),
                outcome_label(run.outcome),
                run.tp,
                run.fp,
                run.fn_count,
                run.tn,
                metric(run.precision),
                metric(run.recall),
                metric(run.false_positives_per_day),
                run.latency_windows
                    .map_or_else(|| "no medida".to_string(), |value| value.to_string()),
            ));
        }

        out.push_str("\n## Agregados\n\n");
        out.push_str(&format!(
            "- Reglas medidas (con control negativo): {}\n",
            list(&self.aggregates.rules_measured)
        ));
        out.push_str(&format!(
            "- Reglas sin control negativo (fuera de agregados): {}\n",
            list(&self.aggregates.rules_without_control)
        ));
        out.push_str(&format!(
            "- Reglas no implementadas (no medidas): {}\n",
            list(&self.aggregates.rules_not_implemented)
        ));
        let measured = self.aggregates.rules_measured.len();
        let precision_coverage = format!(
            "{}/{}",
            self.aggregates.macro_precision_rules.len(),
            measured
        );
        let recall_coverage = format!("{}/{}", self.aggregates.macro_recall_rules.len(), measured);
        out.push_str(&format!(
            "- Precisión macro: {} ({precision_coverage} reglas) · Recall macro: {} ({recall_coverage} reglas)\n",
            metric(self.aggregates.macro_precision),
            metric(self.aggregates.macro_recall)
        ));
        let without_precision: Vec<&str> = self
            .aggregates
            .rules_measured
            .iter()
            .filter(|rule| !self.aggregates.macro_precision_rules.contains(*rule))
            .map(String::as_str)
            .collect();
        if !without_precision.is_empty() {
            out.push_str(&format!(
                "- Reglas sin precisión medida (TP=0 y FP=0): {}\n",
                without_precision.join(", ")
            ));
        }
        out
    }
}

fn outcome_label(outcome: Outcome) -> &'static str {
    match outcome {
        Outcome::Correcto => "correcto",
        Outcome::Incorrecto => "incorrecto",
        Outcome::NoMedido => "no medido",
        Outcome::NoImplementado => "no implementado",
    }
}

fn metric(value: Option<f64>) -> String {
    value.map_or_else(|| "no medida".to_string(), |value| format!("{value:.2}"))
}

fn list(items: &[String]) -> String {
    if items.is_empty() {
        "ninguna".to_string()
    } else {
        items.join(", ")
    }
}
