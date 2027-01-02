//! Arnés de métricas del corpus sintético (Fase 0, tarea 0.2; detector
//! conectado en la tarea 1.5).
//!
//! Ignorado por defecto; se corre a mano:
//!
//! ```text
//! cd agent && cargo test -p sc-discover --test bench -- --ignored --nocapture
//! ```
//!
//! Lee `tests/cases.json` y `tests/fixtures/*.hex` (tramas sintéticas escritas a
//! mano, sin capturas reales) y pasa cada trama por `classify_frame`. El corpus
//! sintético propio **sobreestima** la precisión: el umbral definitivo se fija
//! con datos reales (AGENTS.md §9.6).

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use sc_discover::classify_frame;

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests")
}

/// Extrae un campo string de una línea de `cases.json` (objetos de una línea).
fn field(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":");
    let start = line.find(&needle)? + needle.len();
    let rest = line[start..].trim_start();
    if let Some(inner) = rest.strip_prefix('"') {
        let end = inner.find('"')?;
        return Some(inner[..end].to_string());
    }
    if rest.starts_with("null") {
        return None;
    }
    let end = rest.find([',', '}']).unwrap_or(rest.len());
    Some(rest[..end].trim().to_string())
}

/// Detector: `classify_frame` de `sc-discover`. Devuelve el tipo predicho y la
/// familia de SO; `None` significa «sin detección» (tipo `Unknown` o sin SO).
fn detect(frame: &[u8]) -> (Option<String>, Option<String>) {
    let c = classify_frame(frame);
    let ty = if c.device_type.as_str() == "unknown" {
        None
    } else {
        Some(c.device_type.as_str().to_string())
    };
    (ty, c.os_family.map(|os| os.as_str().to_string()))
}

fn percentile(values: &[usize], p: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let idx = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[idx] as f64
}

#[test]
#[ignore = "arnés manual; requiere -- --ignored --nocapture"]
fn corpus_precision() {
    let dir = fixtures_dir();
    let cases = fs::read_to_string(dir.join("cases.json")).expect("leer tests/cases.json");

    let mut total = 0usize;
    let mut predicted = 0usize;
    let mut true_pos = BTreeMap::<String, usize>::new();
    let mut false_pos = BTreeMap::<String, usize>::new();
    let mut false_neg = BTreeMap::<String, usize>::new();
    let mut os_hits = 0usize;
    let mut os_total = 0usize;
    let mut bytes_len = Vec::new();

    for line in cases.lines().filter(|l| l.trim_start().starts_with('{')) {
        let file = field(line, "file").expect("file en cases.json");
        let expected_type = field(line, "expected_device_type").unwrap_or_else(|| "unknown".into());
        let expected_os = field(line, "expected_os_family");
        let hex = fs::read_to_string(dir.join("fixtures").join(&file))
            .unwrap_or_else(|e| panic!("leer {file}: {e}"));
        let bytes = hex_decode(hex.trim());
        bytes_len.push(bytes.len());
        total += 1;

        let (pred_type, pred_os) = detect(&bytes);
        if let Some(t) = pred_type {
            predicted += 1;
            if t == expected_type {
                *true_pos.entry(expected_type.clone()).or_default() += 1;
            } else {
                *false_pos.entry(t).or_default() += 1;
            }
        } else {
            *false_neg.entry(expected_type.clone()).or_default() += 1;
        }

        if let Some(expected) = expected_os {
            os_total += 1;
            if pred_os.as_deref() == Some(expected.as_str()) {
                os_hits += 1;
            }
        }
    }

    println!("\n== Banco sc-discover (corpus sintético) ==");
    println!(
        "Casos: {total} · predicciones: {predicted} · bytes por caso: p50={} max={}",
        percentile(&bytes_len, 0.5),
        percentile(&bytes_len, 1.0)
    );
    let mut types: BTreeMap<String, (usize, usize, usize)> = BTreeMap::new();
    for (t, n) in &true_pos {
        types.entry(t.clone()).or_default().0 = *n;
    }
    for (t, n) in &false_neg {
        types.entry(t.clone()).or_default().2 = *n;
    }
    for (t, n) in &false_pos {
        types.entry(t.clone()).or_default().1 += *n;
    }
    println!(
        "\n{:<12} {:>4} {:>6} {:>6} {:>6}",
        "tipo", "TP", "FP", "FN", "prec"
    );
    for (t, (tp, fp, fn_)) in &types {
        let prec = if tp + fp == 0 {
            0.0
        } else {
            *tp as f64 / (*tp + *fp) as f64
        };
        println!("{t:<12} {tp:>4} {fp:>6} {fn_:>6} {prec:>6.2}");
    }
    let os_rate = if os_total == 0 {
        0.0
    } else {
        os_hits as f64 / os_total as f64
    };
    let fp_total: usize = false_pos.values().sum();
    let fp_rate = if total == 0 {
        0.0
    } else {
        fp_total as f64 / total as f64
    };
    println!("\nSO: aciertos {os_hits}/{os_total} ({os_rate:.2})");
    println!(
        "Falsos positivos de tipo: {fp_total}/{total} ({fp_rate:.2}) · FN: {}\n",
        false_neg.values().sum::<usize>()
    );
}

fn hex_decode(s: &str) -> Vec<u8> {
    let s: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    assert!(s.len() % 2 == 0, "hex impar");
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).expect("hex válido"))
        .collect()
}
