// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Pruebas de la CLI `--derive-ot-host-key`: rechazo del puerto 0 y
//! resolución del archivo de clave con y sin `--config`.

/// Directorio exclusivo creado por la prueba: `create_dir` falla si ya
/// existía, así que nunca se reutiliza ni se borra contenido ajeno.
fn exclusive_temp_dir(prefix: &str) -> std::path::PathBuf {
    let base = std::env::temp_dir();
    for attempt in 0..100u32 {
        let candidate = base.join(format!("{prefix}-{}-{attempt}", std::process::id()));
        if std::fs::create_dir(&candidate).is_ok() {
            return candidate;
        }
    }
    panic!("crear directorio temporal exclusivo");
}

/// Quita las variables `SC_*` que `AgentConfig::from_env` podría heredar del
/// entorno de la prueba y cambiar la ruta o la validez de la configuración.
fn without_agent_env(command: &mut std::process::Command) {
    for name in [
        "SC_INGEST_URL",
        "SC_SPOOL_PATH",
        "SC_SPOOL_MAX_BYTES",
        "SC_LOG",
        "SC_ANONYMIZE_HOSTS",
        "SC_COLLECTOR_ENABLED",
        "SC_COLLECTOR_PORTS",
        "SC_OT_ENABLED",
        "SC_OT_ALLOWLIST_FILE",
        "SC_OT_HMAC_KEY",
    ] {
        command.env_remove(name);
    }
}

#[test]
fn cli_rechaza_puerto_cero_con_codigo_2_y_stdout_vacio() {
    let bin = env!("CARGO_BIN_EXE_sc-sentinel-agent");
    let tmp = exclusive_temp_dir("sc-agent-cli-port0");
    let output = std::process::Command::new(bin)
        .current_dir(&tmp)
        .args(["--derive-ot-host-key", "10.0.0.1", "--ot-port", "0"])
        .output()
        .expect("ejecutar CLI");
    let _ = std::fs::remove_dir_all(&tmp);
    assert_eq!(
        output.status.code(),
        Some(2),
        "exit code debe ser 2; stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        output.stdout.is_empty(),
        "stdout debe estar vacío: {}",
        String::from_utf8_lossy(&output.stdout)
    );
}

#[test]
fn cli_con_config_crea_la_clave_en_ot_del_directorio_del_config() {
    let bin = env!("CARGO_BIN_EXE_sc-sentinel-agent");
    let tmp = exclusive_temp_dir("sc-agent-cli-config");
    let config_path = tmp.join("config.toml");
    std::fs::write(&config_path, b"[ot]\n").expect("escribe config");

    let mut command = std::process::Command::new(bin);
    command.current_dir(&tmp).args([
        "--config",
        config_path.to_str().expect("ruta UTF-8"),
        "--derive-ot-host-key",
        "10.0.0.1",
    ]);
    without_agent_env(&mut command);
    let output = command.output().expect("ejecutar CLI");

    let key_path = tmp.join("ot").join(".host-key");
    let legacy_path = tmp.join("config").join("ot").join(".host-key");
    assert_eq!(
        output.status.code(),
        Some(0),
        "exit code debe ser 0; stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(key_path.is_file(), "la clave debe quedar en ot/ del config");
    assert!(!legacy_path.exists(), "no debe usar la ruta heredada");
    assert_eq!(std::fs::read(&key_path).expect("lee clave").len(), 32);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn cli_sin_config_crea_la_clave_en_el_directorio_actual() {
    let bin = env!("CARGO_BIN_EXE_sc-sentinel-agent");
    let tmp = exclusive_temp_dir("sc-agent-cli-cwd");

    let mut command = std::process::Command::new(bin);
    command
        .current_dir(&tmp)
        .args(["--derive-ot-host-key", "10.0.0.1"]);
    without_agent_env(&mut command);
    let output = command.output().expect("ejecutar CLI");

    let key_path = tmp.join("ot").join(".host-key");
    assert_eq!(
        output.status.code(),
        Some(0),
        "exit code debe ser 0; stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        key_path.is_file(),
        "sin --config la clave debe quedar bajo el CWD"
    );
    assert_eq!(std::fs::read(&key_path).expect("lee clave").len(), 32);
    let _ = std::fs::remove_dir_all(&tmp);
}
