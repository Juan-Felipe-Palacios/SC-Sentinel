// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! `sc-bench` — banco sintético reproducible del motor de detección (ADR-0025).
//!
//! Lee escenarios JSON con verdad conocida, ejecuta `sc_detect::detect` sobre la
//! ventana declarada y emite un informe JSON y otro Markdown. No usa red, no
//! consulta el reloj para decidir el resultado y no sobrescribe informes previos.

mod fixture;
mod runner;

use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "\
sc-bench — banco sintético de detección (ADR-0025)

Uso:
  sc-bench [--scenario <archivo|directorio>] [--out <directorio>] [--json]

Opciones:
  --scenario <ruta>  Escenario JSON o directorio con escenarios (por defecto: fixtures/).
  --out <ruta>       Escribe <AAAA-MM-DD>-<rev>-<semilla>.json y .md en ese directorio.
  --json             Imprime el informe JSON en stdout en lugar de Markdown.
  --help             Muestra esta ayuda.

Variables:
  SC_BENCH_CODE_REV  Revisión de código que se registra en el informe. Si falta,
                     se escribe \"unknown\" y el informe queda como no comparable.

Código de salida: 0 si todos los escenarios son correctos, 1 si alguno es
incorrecto, 2 si hay un error de uso o de E/S. No es un umbral de eficacia.
";

#[derive(Debug)]
struct Options {
    scenario: PathBuf,
    out: Option<PathBuf>,
    json: bool,
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::from(2)
        }
    }
}

fn run() -> Result<ExitCode, String> {
    let Some(options) = parse_args(std::env::args().skip(1))? else {
        return Ok(ExitCode::SUCCESS);
    };

    let paths = fixture::scenario_paths(&options.scenario)?;
    if paths.is_empty() {
        return Err(format!(
            "no hay escenarios JSON en {}",
            options.scenario.display()
        ));
    }

    let mut scenarios = Vec::with_capacity(paths.len());
    for path in &paths {
        scenarios.push(fixture::Scenario::load(path)?);
    }

    let started = std::time::Instant::now();
    let mut runs = Vec::with_capacity(scenarios.len());
    for scenario in &scenarios {
        let config = scenario.detector_config()?;
        runs.push(runner::evaluate(scenario, &config));
    }
    let report = runner::Report::build(runs, started.elapsed());

    if let Some(dir) = &options.out {
        let (json_path, markdown_path) = report.write(dir)?;
        println!("informe JSON: {}", json_path.display());
        println!("informe Markdown: {}", markdown_path.display());
    } else if options.json {
        println!("{}", report.to_json()?);
    } else {
        print!("{}", report.markdown());
    }

    Ok(if report.has_failures() {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    })
}

fn parse_args(mut args: impl Iterator<Item = String>) -> Result<Option<Options>, String> {
    let mut scenario = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures");
    let mut out = None;
    let mut json = false;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--scenario" => scenario = PathBuf::from(next_value(&mut args, "--scenario")?),
            "--out" => out = Some(PathBuf::from(next_value(&mut args, "--out")?)),
            "--json" => json = true,
            "--help" | "-h" => {
                print!("{USAGE}");
                return Ok(None);
            }
            other => return Err(format!("argumento desconocido: {other}\n\n{USAGE}")),
        }
    }

    Ok(Some(Options {
        scenario,
        out,
        json,
    }))
}

fn next_value(args: &mut impl Iterator<Item = String>, flag: &str) -> Result<String, String> {
    args.next()
        .ok_or_else(|| format!("falta el valor de {flag}"))
}
