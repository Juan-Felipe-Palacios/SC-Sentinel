// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Pruebas de integración del auto-update (Fase 7, ADR-0035): esquema y
//! validación del manifiesto, comparación de versiones, verificación del
//! artefacto y opt-in. Sin red ni servicios del sistema.

use sc_agent::update::{
    is_newer, parse_manifest, sha256_file, verify_artifact, Manifest, UpdateError, UpdatePaths,
    UpdateRuntime,
};
use sc_config::AutoUpdateSection;
use serde_json::json;
use std::fs;

fn manifest_json() -> serde_json::Value {
    json!({
        "version": "0.1.18",
        "url": "https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/download/v0.1.18/sc-sentinel-agent-v0.1.18-windows-x64.zip",
        "sha256": "a".repeat(64),
        "size": 1234,
        "published_at": "2026-12-28T04:00:00Z"
    })
}

fn parse_value(value: &serde_json::Value) -> Result<Manifest, UpdateError> {
    parse_manifest(&serde_json::to_vec(value).expect("serializar json"))
}

#[test]
fn manifiesto_valido_se_parsea_y_valida() {
    let value = manifest_json();
    let manifest = parse_value(&value).expect("manifiesto válido");
    assert_eq!(manifest.version, "0.1.18");
    assert_eq!(manifest.size, 1234);
    assert_eq!(manifest.sha256, "a".repeat(64));
}

#[test]
fn manifiesto_ausente_o_malformado_se_rechaza() {
    assert!(matches!(
        parse_manifest(b""),
        Err(UpdateError::InvalidManifest(_))
    ));
    assert!(matches!(
        parse_manifest(b"{"),
        Err(UpdateError::InvalidManifest(_))
    ));
    assert!(matches!(
        parse_manifest(b"null"),
        Err(UpdateError::InvalidManifest(_))
    ));
}

#[test]
fn manifiesto_con_campos_invalidos_o_desconocidos_se_rechaza() {
    let mut value = manifest_json();
    value["extra"] = json!(true);
    assert!(parse_value(&value).is_err());

    let mut value = manifest_json();
    value
        .as_object_mut()
        .expect("objeto")
        .remove("published_at");
    assert!(parse_value(&value).is_err());

    for (field, invalid) in [
        ("version", json!("v0.1.18")),
        ("version", json!("1.2")),
        ("url", json!("http://github.com/a.zip")),
        ("url", json!("https://127.0.0.1/a.zip")),
        ("url", json!("https://10.0.0.8/a.zip")),
        ("url", json!("https://user@example.test/a.zip")),
        ("sha256", json!("A".repeat(64))),
        ("sha256", json!("a".repeat(63))),
        ("size", json!(0)),
        ("size", json!(-1)),
        ("published_at", json!("ayer")),
    ] {
        let mut candidate = manifest_json();
        candidate[field] = invalid;
        assert!(
            parse_value(&candidate).is_err(),
            "debería rechazar {field} inválido"
        );
    }
}

#[test]
fn version_igual_o_menor_no_actualiza() {
    assert!(is_newer("0.1.17", "0.1.18").expect("semver"));
    assert!(!is_newer("0.1.18", "0.1.18").expect("semver"));
    assert!(!is_newer("0.1.18", "0.1.17").expect("semver"));
    assert!(!is_newer("1.0.0", "1.0.0-rc.1").expect("semver"));
    assert!(is_newer("1.0.0-rc.1", "1.0.0").expect("semver"));
    assert!(is_newer("1.0.0-beta.2", "1.0.0-beta.10").expect("semver"));
    assert!(is_newer("0.1.17", "version-invalida").is_err());
}

#[test]
fn verificacion_del_artefacto_detecta_sha_y_tamano() {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("agent.zip");
    let content = b"zip-de-prueba-auto-update";
    fs::write(&path, content).expect("escribe");

    let (sha, size) = sha256_file(&path).expect("hash");
    assert_eq!(size, content.len() as u64);
    verify_artifact(&path, &sha, size).expect("artefacto válido");

    let error = verify_artifact(&path, &"b".repeat(64), size).expect_err("sha inválido");
    assert!(matches!(error, UpdateError::Sha256Mismatch { .. }));

    let error = verify_artifact(&path, &sha, size + 1).expect_err("tamaño inválido");
    assert!(matches!(error, UpdateError::SizeMismatch { .. }));

    let missing = dir.path().join("no-existe.zip");
    assert!(verify_artifact(&missing, &sha, size).is_err());
}

#[test]
fn opt_in_desactivado_no_crea_runtime() {
    let disabled = AutoUpdateSection::default();
    assert!(UpdateRuntime::new(&disabled).is_none());

    let enabled = AutoUpdateSection {
        enabled: true,
        ..AutoUpdateSection::default()
    };
    assert!(UpdateRuntime::new(&enabled).is_some());

    let dir = tempfile::tempdir().expect("tempdir");
    let paths = UpdatePaths {
        data_dir: dir.path().join("data"),
        install_dir: dir.path().join("install"),
        status_addr: "127.0.0.1:8387".to_string(),
    };
    let _ = UpdateRuntime::with_paths(&enabled, paths);
}

#[test]
fn manual_crea_runtime_aunque_el_opt_in_este_apagado() {
    let disabled = AutoUpdateSection::default();
    let _runtime = UpdateRuntime::manual(&disabled);
}

#[test]
fn rutas_por_defecto_se_derivan_del_proceso_y_programdata() {
    let paths = UpdatePaths::default();
    let exe = std::env::current_exe().expect("exe actual");
    assert_eq!(
        paths.install_dir,
        exe.parent().expect("carpeta del exe").to_path_buf()
    );
    let root = std::env::var("ProgramData")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| r"C:\ProgramData".to_string());
    assert_eq!(
        paths.data_dir,
        std::path::PathBuf::from(root).join("SC-Sentinel")
    );
}
