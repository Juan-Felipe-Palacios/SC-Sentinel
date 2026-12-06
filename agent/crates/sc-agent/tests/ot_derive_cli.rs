// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Prueba de la CLI `--derive-ot-host-key`: rechaza el puerto 0 con código 2
//! y stdout vacío.

#[test]
fn cli_rechaza_puerto_cero_con_codigo_2_y_stdout_vacio() {
    let bin = env!("CARGO_BIN_EXE_sc-sentinel-agent");
    // Directorio exclusivo creado por la prueba: `create_dir` falla si ya
    // existía, así que nunca se reutiliza ni se borra contenido ajeno.
    let base = std::env::temp_dir();
    let mut dir = None;
    for attempt in 0..100u32 {
        let candidate = base.join(format!(
            "sc-agent-cli-port0-{}-{}",
            std::process::id(),
            attempt
        ));
        if std::fs::create_dir(&candidate).is_ok() {
            dir = Some(candidate);
            break;
        }
    }
    let tmp = dir.expect("crear directorio temporal exclusivo");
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
