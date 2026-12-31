// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Auto-update del agente (Fase 7, ADR-0035).
//
// El agente consulta un manifiesto HTTPS estable, descarga el ZIP del release
// a `C:\ProgramData\SC-Sentinel\updates\<version>\agent.zip`, verifica tamaño
// y SHA256, ejecuta `verify-agent.ps1` y delega el reemplazo de
// `sc-sentinel-agent.exe` y `sc-gui.exe` (con respaldo y rollback) en
// `apply-agent-update.ps1` mediante una tarea programada one-shot. Sin
// `[auto_update] enabled = true` no se consulta el manifiesto en el ciclo
// periódico; el botón de Ajustes de la GUI puede pedir un ciclo manual.

use chrono::{DateTime, SecondsFormat, Utc};
use reqwest::redirect::Policy;
use sc_config::AutoUpdateSection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use thiserror::Error;

pub const CHECK_INTERVAL_SECS: u64 = 24 * 60 * 60;
pub const TASK_PREFIX: &str = "SC-Sentinel-Agent-Update-";
const MAX_MANIFEST_BYTES: usize = 64 * 1024;
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);
const RESULT_TIMEOUT: Duration = Duration::from_secs(300);
const RESULT_POLL: Duration = Duration::from_secs(2);
const DEFAULT_STATUS_ADDR: &str = "127.0.0.1:8387";

#[derive(Debug, Error)]
pub enum UpdateError {
    #[error("manifiesto inválido: {0}")]
    InvalidManifest(String),
    #[error("no se pudo descargar el manifiesto: {0}")]
    ManifestFetch(String),
    #[error("no se pudo descargar el ZIP: {0}")]
    Download(String),
    #[error("tamaño no coincide: esperado {expected}, recibido {actual}")]
    SizeMismatch { expected: u64, actual: u64 },
    #[error("sha256 no coincide: esperado {expected}, recibido {actual}")]
    Sha256Mismatch { expected: String, actual: String },
    #[error("verificación del paquete falló: {0}")]
    Verification(String),
    #[error("fallo de preparación del update: {0}")]
    Prepare(String),
    #[error("no se pudo programar la actualización: {0}")]
    Schedule(String),
}

/// Esquema exacto de `auto-update.json` (plan de release v0.1.18, Fase 7).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub version: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
    pub published_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdateRequest {
    pub version: String,
    pub zip_path: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdateResult {
    pub version: String,
    pub exit_code: i32,
    pub rolled_back: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdatePaths {
    pub data_dir: PathBuf,
    pub install_dir: PathBuf,
    pub status_addr: String,
}

/// Directorio de datos por defecto, con `%ProgramData%` real del equipo.
pub(crate) fn default_data_dir() -> PathBuf {
    let root = std::env::var("ProgramData")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| r"C:\ProgramData".to_string());
    PathBuf::from(root).join("SC-Sentinel")
}

impl Default for UpdatePaths {
    /// Deriva las rutas del proceso real: el binario vive en la carpeta de
    /// instalación, los datos en `%ProgramData%\SC-Sentinel` y el endpoint en
    /// `SC_STATUS_ADDR` (el mismo que usa el servidor de estado). Así una
    /// instalación en una carpeta distinta de `C:\Program Files\SC-Sentinel`
    /// actualiza los binarios correctos.
    fn default() -> Self {
        let install_dir = std::env::current_exe()
            .ok()
            .and_then(|path| path.parent().map(Path::to_path_buf))
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files\SC-Sentinel"));
        let status_addr = std::env::var("SC_STATUS_ADDR")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_STATUS_ADDR.to_string());
        Self {
            data_dir: default_data_dir(),
            install_dir,
            status_addr,
        }
    }
}

impl UpdatePaths {
    fn updates_dir(&self) -> PathBuf {
        self.data_dir.join("updates")
    }
    fn request_path(&self) -> PathBuf {
        self.data_dir.join("update-request.json")
    }
    fn result_path(&self) -> PathBuf {
        self.data_dir.join("logs").join("update-result.json")
    }
    fn verify_script(&self) -> PathBuf {
        self.install_dir.join("tools").join("verify-agent.ps1")
    }
    fn apply_script(&self) -> PathBuf {
        self.install_dir
            .join("tools")
            .join("apply-agent-update.ps1")
    }
}

/// Semver mínimo con precedencia estándar (núcleo numérico y prerelease).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Vec<Identifier>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Identifier {
    Numeric(u64),
    Alpha(String),
}

impl SemVer {
    pub fn parse(raw: &str) -> Result<Self, UpdateError> {
        let invalid = || UpdateError::InvalidManifest(format!("versión semver inválida: {raw:?}"));
        if raw.is_empty() || raw.starts_with('v') || raw.starts_with('V') {
            return Err(invalid());
        }
        let (without_build, build) = match raw.split_once('+') {
            Some((left, build)) => (left, Some(build)),
            None => (raw, None),
        };
        if let Some(build) = build {
            if build.is_empty()
                || build.split('.').any(|part| {
                    part.is_empty() || !part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                })
            {
                return Err(invalid());
            }
        }
        let (core, prerelease_raw) = match without_build.split_once('-') {
            Some((core, pre)) => (core, Some(pre)),
            None => (without_build, None),
        };
        let core_parts: Vec<&str> = core.split('.').collect();
        if core_parts.len() != 3 {
            return Err(invalid());
        }
        let parse_core = |part: &str| -> Result<u64, UpdateError> {
            if part.is_empty()
                || !part.chars().all(|c| c.is_ascii_digit())
                || (part.len() > 1 && part.starts_with('0'))
            {
                return Err(invalid());
            }
            part.parse::<u64>().map_err(|_| invalid())
        };
        let major = parse_core(core_parts[0])?;
        let minor = parse_core(core_parts[1])?;
        let patch = parse_core(core_parts[2])?;
        let mut prerelease = Vec::new();
        if let Some(pre) = prerelease_raw {
            if pre.is_empty() {
                return Err(invalid());
            }
            for ident in pre.split('.') {
                if ident.is_empty() || !ident.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                {
                    return Err(invalid());
                }
                let numeric = ident.chars().all(|c| c.is_ascii_digit());
                if numeric {
                    if ident.len() > 1 && ident.starts_with('0') {
                        return Err(invalid());
                    }
                    prerelease.push(Identifier::Numeric(
                        ident.parse::<u64>().map_err(|_| invalid())?,
                    ));
                } else {
                    prerelease.push(Identifier::Alpha(ident.to_string()));
                }
            }
        }
        Ok(Self {
            major,
            minor,
            patch,
            prerelease,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        self.major
            .cmp(&other.major)
            .then(self.minor.cmp(&other.minor))
            .then(self.patch.cmp(&other.patch))
            .then_with(
                || match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                    (true, true) => Ordering::Equal,
                    (true, false) => Ordering::Greater,
                    (false, true) => Ordering::Less,
                    (false, false) => {
                        for (left, right) in self.prerelease.iter().zip(other.prerelease.iter()) {
                            let ordering = match (left, right) {
                                (Identifier::Numeric(a), Identifier::Numeric(b)) => a.cmp(b),
                                (Identifier::Numeric(_), Identifier::Alpha(_)) => Ordering::Less,
                                (Identifier::Alpha(_), Identifier::Numeric(_)) => Ordering::Greater,
                                (Identifier::Alpha(a), Identifier::Alpha(b)) => a.cmp(b),
                            };
                            if ordering != Ordering::Equal {
                                return ordering;
                            }
                        }
                        self.prerelease.len().cmp(&other.prerelease.len())
                    }
                },
            )
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn validate_public_https_url(url: &str) -> Result<(), UpdateError> {
    let invalid = |reason: &str| UpdateError::InvalidManifest(reason.to_string());
    if !url.starts_with("https://") {
        return Err(invalid("url debe ser https://"));
    }
    let authority = url
        .strip_prefix("https://")
        .unwrap_or(url)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains(char::is_whitespace) {
        return Err(invalid("url https sin host válido ni userinfo"));
    }
    let host = if let Some(bracketed) = authority.strip_prefix('[') {
        bracketed.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return Err(invalid("url https sin host"));
    }
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") {
        return Err(invalid("url no puede apuntar a loopback"));
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        if is_non_public_ip(ip) {
            return Err(invalid("url no puede apuntar a una dirección no pública"));
        }
    }
    Ok(())
}

fn is_non_public_ip(ip: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || octets[0] == 0
                || (octets[0] == 100 && (octets[1] & 0b1100_0000) == 64)
                || octets[0] >= 240
        }
        IpAddr::V6(v6) => {
            let segments = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (segments[0] & 0xfe00) == 0xfc00
                || (segments[0] & 0xffc0) == 0xfe80
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| is_non_public_ip(IpAddr::V4(v4)))
        }
    }
}

impl Manifest {
    pub fn validate(&self) -> Result<(), UpdateError> {
        SemVer::parse(&self.version)?;
        validate_public_https_url(&self.url)?;
        if self.sha256.len() != 64
            || !self
                .sha256
                .chars()
                .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
        {
            return Err(UpdateError::InvalidManifest(
                "sha256 debe ser 64 hex en minúsculas".to_string(),
            ));
        }
        if self.size == 0 {
            return Err(UpdateError::InvalidManifest(
                "size debe ser entero >= 1".to_string(),
            ));
        }
        DateTime::parse_from_rfc3339(&self.published_at)
            .map_err(|_| UpdateError::InvalidManifest("published_at no es RFC3339".to_string()))?;
        Ok(())
    }
}

/// Parsea y valida el manifiesto; cualquier campo extra o inválido lo rechaza.
pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, UpdateError> {
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err(UpdateError::InvalidManifest(
            "manifiesto demasiado grande".to_string(),
        ));
    }
    let manifest: Manifest = serde_json::from_slice(bytes)
        .map_err(|error| UpdateError::InvalidManifest(error.to_string()))?;
    manifest.validate()?;
    Ok(manifest)
}

/// `true` si `candidate` es estrictamente mayor que `current`.
pub fn is_newer(current: &str, candidate: &str) -> Result<bool, UpdateError> {
    let current = SemVer::parse(current)?;
    let candidate = SemVer::parse(candidate)?;
    Ok(candidate > current)
}

pub fn sha256_file(path: &Path) -> Result<(String, u64), UpdateError> {
    let mut file = File::open(path).map_err(|error| {
        UpdateError::Download(format!("no se pudo abrir {}: {error}", path.display()))
    })?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let read = file.read(&mut buffer).map_err(|error| {
            UpdateError::Download(format!("error leyendo {}: {error}", path.display()))
        })?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total += read as u64;
    }
    Ok((hex::encode(hasher.finalize()), total))
}

pub fn verify_artifact(
    path: &Path,
    expected_sha: &str,
    expected_size: u64,
) -> Result<(), UpdateError> {
    let (actual_sha, actual_size) = sha256_file(path)?;
    if actual_size != expected_size {
        return Err(UpdateError::SizeMismatch {
            expected: expected_size,
            actual: actual_size,
        });
    }
    if actual_sha != expected_sha {
        return Err(UpdateError::Sha256Mismatch {
            expected: expected_sha.to_string(),
            actual: actual_sha,
        });
    }
    Ok(())
}

fn https_client(timeout: Duration) -> Result<reqwest::Client, UpdateError> {
    reqwest::Client::builder()
        .timeout(timeout)
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("demasiadas redirecciones");
            }
            match validate_public_https_url(attempt.url().as_str()) {
                Ok(()) => attempt.follow(),
                Err(_) => attempt.error("redirección a destino https no público"),
            }
        }))
        .build()
        .map_err(|error| UpdateError::Download(error.to_string()))
}

fn ensure_private_dir(dir: &Path) -> Result<(), UpdateError> {
    fs::create_dir_all(dir).map_err(|error| {
        UpdateError::Prepare(format!("no se pudo crear {}: {error}", dir.display()))
    })?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let status = std::process::Command::new("icacls")
            .arg(dir)
            .arg("/inheritance:r")
            .arg("/grant:r")
            .arg("*S-1-5-18:(OI)(CI)F")
            .arg("*S-1-5-32-544:(OI)(CI)F")
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|error| {
                UpdateError::Prepare(format!("no se pudo ejecutar icacls: {error}"))
            })?;
        if !status.success() {
            return Err(UpdateError::Prepare(format!(
                "icacls falló al restringir {}",
                dir.display()
            )));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn hidden_command(program: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = std::process::Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(not(windows))]
fn hidden_command(program: &str) -> std::process::Command {
    std::process::Command::new(program)
}

fn command_output(command: &mut std::process::Command) -> Result<(bool, String), UpdateError> {
    let output = command
        .output()
        .map_err(|error| UpdateError::Prepare(format!("no se pudo ejecutar comando: {error}")))?;
    let mut text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !stderr.is_empty() {
        if !text.is_empty() {
            text.push_str(" | ");
        }
        text.push_str(&stderr);
    }
    Ok((output.status.success(), text))
}

fn delete_scheduled_task(task_name: &str) {
    let _ = command_output(
        hidden_command("schtasks.exe")
            .arg("/Delete")
            .arg("/TN")
            .arg(task_name)
            .arg("/F"),
    );
}

/// Fase observable de un ciclo de actualización (para `/status` y la GUI).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdatePhase {
    Checking,
    Downloading {
        version: String,
    },
    Scheduled {
        version: String,
    },
    UpToDate {
        current: String,
        remote: String,
    },
    Result {
        version: String,
        exit_code: i32,
        rolled_back: bool,
    },
    Failed {
        message: String,
    },
}

pub struct UpdateRuntime {
    manifest_url: String,
    current_version: String,
    paths: UpdatePaths,
}

impl UpdateRuntime {
    /// `None` cuando el opt-in está apagado (valor por defecto).
    pub fn new(section: &AutoUpdateSection) -> Option<Self> {
        if !section.enabled {
            return None;
        }
        Some(Self::with_paths(section, UpdatePaths::default()))
    }

    /// Runtime para un disparo manual (botón de Ajustes de la GUI): no exige
    /// `enabled=true`; el agente sigue validando manifiesto HTTPS, SHA-256 y
    /// tamaño antes de tocar el servicio.
    pub fn manual(section: &AutoUpdateSection) -> Self {
        Self::with_paths(section, UpdatePaths::default())
    }

    pub fn with_paths(section: &AutoUpdateSection, paths: UpdatePaths) -> Self {
        Self {
            manifest_url: section.manifest_url.clone(),
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            paths,
        }
    }

    async fn fetch_manifest(&self) -> Result<Manifest, UpdateError> {
        validate_public_https_url(&self.manifest_url)
            .map_err(|error| UpdateError::ManifestFetch(error.to_string()))?;
        let client = https_client(MANIFEST_TIMEOUT)
            .map_err(|error| UpdateError::ManifestFetch(error.to_string()))?;
        let response = client
            .get(&self.manifest_url)
            .send()
            .await
            .map_err(|error| UpdateError::ManifestFetch(error.to_string()))?;
        if !response.status().is_success() {
            return Err(UpdateError::ManifestFetch(format!(
                "HTTP {}",
                response.status()
            )));
        }
        if let Some(length) = response.content_length() {
            if length > MAX_MANIFEST_BYTES as u64 {
                return Err(UpdateError::InvalidManifest(
                    "manifiesto demasiado grande".to_string(),
                ));
            }
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|error| UpdateError::ManifestFetch(error.to_string()))?;
        parse_manifest(&bytes)
    }

    async fn download_manifest(&self, manifest: &Manifest) -> Result<PathBuf, UpdateError> {
        validate_public_https_url(&manifest.url)?;
        let version_dir = self.paths.updates_dir().join(&manifest.version);
        ensure_private_dir(&version_dir)?;
        let part_path = version_dir.join("agent.zip.part");
        let zip_path = version_dir.join("agent.zip");
        let _ = fs::remove_file(&part_path);

        let client = https_client(DOWNLOAD_TIMEOUT)?;
        let mut response = client
            .get(&manifest.url)
            .send()
            .await
            .map_err(|error| UpdateError::Download(error.to_string()))?;
        if !response.status().is_success() {
            return Err(UpdateError::Download(format!("HTTP {}", response.status())));
        }
        if let Some(length) = response.content_length() {
            if length != manifest.size {
                return Err(UpdateError::SizeMismatch {
                    expected: manifest.size,
                    actual: length,
                });
            }
        }

        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&part_path)
            .map_err(|error| {
                UpdateError::Prepare(format!("no se pudo crear {}: {error}", part_path.display()))
            })?;
        let mut total = 0u64;
        loop {
            let chunk = response.chunk().await.map_err(|error| {
                let _ = fs::remove_file(&part_path);
                UpdateError::Download(error.to_string())
            })?;
            let Some(chunk) = chunk else { break };
            total = total.saturating_add(chunk.len() as u64);
            if total > manifest.size {
                let _ = fs::remove_file(&part_path);
                return Err(UpdateError::SizeMismatch {
                    expected: manifest.size,
                    actual: total,
                });
            }
            if let Err(error) = file.write_all(&chunk) {
                let _ = fs::remove_file(&part_path);
                return Err(UpdateError::Prepare(format!(
                    "error escribiendo {}: {error}",
                    part_path.display()
                )));
            }
        }
        if let Err(error) = file.flush() {
            let _ = fs::remove_file(&part_path);
            return Err(UpdateError::Prepare(format!(
                "error cerrando {}: {error}",
                part_path.display()
            )));
        }
        drop(file);
        if let Err(error) = verify_artifact(&part_path, &manifest.sha256, manifest.size) {
            let _ = fs::remove_file(&part_path);
            return Err(error);
        }
        let _ = fs::remove_file(&zip_path);
        fs::rename(&part_path, &zip_path).map_err(|error| {
            UpdateError::Prepare(format!("no se pudo publicar el ZIP: {error}"))
        })?;
        Ok(zip_path)
    }

    fn verify_package(&self, zip_path: &Path) -> Result<(), UpdateError> {
        let script = self.paths.verify_script();
        if !script.is_file() {
            return Err(UpdateError::Verification(format!(
                "no existe {}",
                script.display()
            )));
        }
        let (ok, output) = command_output(
            hidden_command("powershell.exe")
                .arg("-NoProfile")
                .arg("-ExecutionPolicy")
                .arg("Bypass")
                .arg("-File")
                .arg(&script)
                .arg("-ZipPath")
                .arg(zip_path),
        )?;
        if ok {
            Ok(())
        } else {
            let tail: String = output
                .chars()
                .rev()
                .take(800)
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            Err(UpdateError::Verification(tail))
        }
    }

    fn write_request(&self, manifest: &Manifest, zip_path: &Path) -> Result<(), UpdateError> {
        let request = UpdateRequest {
            version: manifest.version.clone(),
            zip_path: zip_path.display().to_string(),
            sha256: manifest.sha256.clone(),
            size: manifest.size,
        };
        let bytes = serde_json::to_vec_pretty(&request)
            .map_err(|error| UpdateError::Prepare(error.to_string()))?;
        let path = self.paths.request_path();
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, bytes).map_err(|error| {
            UpdateError::Prepare(format!("no se pudo escribir {}: {error}", tmp.display()))
        })?;
        let _ = fs::remove_file(&path);
        fs::rename(&tmp, &path).map_err(|error| {
            UpdateError::Prepare(format!("no se pudo publicar update-request: {error}"))
        })?;
        Ok(())
    }

    fn schedule_task(&self, version: &str) -> Result<String, UpdateError> {
        let helper = self.paths.apply_script();
        if !helper.is_file() {
            return Err(UpdateError::Schedule(format!(
                "no existe {}",
                helper.display()
            )));
        }
        let task_name = format!("{TASK_PREFIX}{version}");
        // `schtasks /ST` interpreta la hora en el reloj LOCAL de Windows, no
        // en UTC. El disparo inmediato posterior (`/Run`) ejecuta ya la tarea,
        // pero la hora programada debe estar en hora local para no dejarla en
        // el pasado o en el futuro si `/Run` falla y se reintenta.
        let start = (Utc::now() + chrono::Duration::minutes(2))
            .with_timezone(&chrono::Local)
            .format("%H:%M")
            .to_string();
        let mut action = format!(
            "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"{}\" -Service SC-Sentinel-Agent -StatusAddr \"{}\"",
            helper.display(),
            self.paths.status_addr
        );
        // El helper deriva la carpeta de instalación de su propia ruta
        // (<InstallDir>\tools\apply-agent-update.ps1). Solo hace falta pasar
        // `-DataDir` cuando no es el valor por defecto de ProgramData.
        if self.paths.data_dir != default_data_dir() {
            action.push_str(&format!(" -DataDir \"{}\"", self.paths.data_dir.display()));
        }
        let (ok, output) = command_output(
            hidden_command("schtasks.exe")
                .arg("/Create")
                .arg("/TN")
                .arg(&task_name)
                .arg("/TR")
                .arg(&action)
                .arg("/SC")
                .arg("ONCE")
                .arg("/ST")
                .arg(&start)
                .arg("/RU")
                .arg("SYSTEM")
                .arg("/RL")
                .arg("HIGHEST")
                .arg("/F"),
        )?;
        if !ok {
            return Err(UpdateError::Schedule(output));
        }
        let (ok, output) = command_output(
            hidden_command("schtasks.exe")
                .arg("/Run")
                .arg("/TN")
                .arg(&task_name),
        )?;
        if !ok {
            delete_scheduled_task(&task_name);
            return Err(UpdateError::Schedule(output));
        }
        Ok(task_name)
    }

    async fn wait_result(&self, version: &str) -> Option<UpdateResult> {
        let deadline = tokio::time::Instant::now() + RESULT_TIMEOUT;
        let result_path = self.paths.result_path();
        loop {
            if let Ok(bytes) = fs::read(&result_path) {
                if let Ok(result) = serde_json::from_slice::<UpdateResult>(&bytes) {
                    if result.version == version {
                        return Some(result);
                    }
                }
            }
            if tokio::time::Instant::now() >= deadline {
                return None;
            }
            tokio::time::sleep(RESULT_POLL).await;
        }
    }

    /// Un ciclo de auto-update. Los motivos de omisión se registran como
    /// `auto_update_skipped` y no abortan el agente.
    pub async fn run_once(&self) -> Result<(), UpdateError> {
        self.run_once_with(|_| {}).await
    }

    /// Igual que `run_once`, informando cada fase al llamador (el agente lo
    /// publica en `/status` para que la GUI muestre el progreso y se cierre a
    /// tiempo antes de reemplazar `sc-gui.exe`).
    pub async fn run_once_with<F: Fn(&UpdatePhase)>(&self, progress: F) -> Result<(), UpdateError> {
        if !cfg!(windows) {
            tracing::info!(
                event = "auto_update_skipped",
                reason = "unsupported_platform",
                "auto-update solo aplica en Windows"
            );
            progress(&UpdatePhase::Failed {
                message: "auto-update solo aplica en Windows".to_string(),
            });
            return Ok(());
        }
        progress(&UpdatePhase::Checking);
        let manifest = match self.fetch_manifest().await {
            Ok(manifest) => manifest,
            Err(error) => {
                tracing::info!(
                    event = "auto_update_skipped",
                    reason = "manifest_unavailable",
                    %error,
                    "manifiesto de auto-update ausente o inválido"
                );
                progress(&UpdatePhase::Failed {
                    message: format!("manifiesto no disponible: {error}"),
                });
                return Ok(());
            }
        };
        if !is_newer(&self.current_version, &manifest.version)? {
            tracing::info!(
                event = "auto_update_skipped",
                reason = "not_newer",
                current = %self.current_version,
                remote = %manifest.version,
                "la versión publicada no es mayor que la instalada"
            );
            progress(&UpdatePhase::UpToDate {
                current: self.current_version.clone(),
                remote: manifest.version.clone(),
            });
            return Ok(());
        }
        progress(&UpdatePhase::Downloading {
            version: manifest.version.clone(),
        });
        let zip_path = self.download_manifest(&manifest).await?;
        tracing::info!(
            event = "auto_update_downloaded",
            version = %manifest.version,
            size = manifest.size,
            "ZIP de auto-update descargado y verificado"
        );
        self.verify_package(&zip_path)?;
        self.write_request(&manifest, &zip_path)?;
        let _ = fs::remove_file(self.paths.result_path());
        let task_name = self.schedule_task(&manifest.version)?;
        progress(&UpdatePhase::Scheduled {
            version: manifest.version.clone(),
        });
        tracing::info!(
            event = "auto_update_scheduled",
            version = %manifest.version,
            task = %task_name,
            "actualización programada"
        );
        let result = self.wait_result(&manifest.version).await;
        delete_scheduled_task(&task_name);
        match result {
            Some(result) => {
                tracing::info!(
                    event = "auto_update_result",
                    version = %result.version,
                    exit_code = result.exit_code,
                    rolled_back = result.rolled_back,
                    "resultado de auto-update recibido"
                );
                progress(&UpdatePhase::Result {
                    version: result.version,
                    exit_code: result.exit_code,
                    rolled_back: result.rolled_back,
                });
                Ok(())
            }
            None => {
                tracing::warn!(
                    event = "auto_update_result_timeout",
                    version = %manifest.version,
                    "sin update-result.json dentro del tope; la tarea se eliminó"
                );
                progress(&UpdatePhase::Failed {
                    message: "sin resultado de la actualización dentro del tope".to_string(),
                });
                Ok(())
            }
        }
    }
}

// Formato RFC3339 canónico para metadatos de pruebas y utilidades.
#[allow(dead_code)]
pub fn published_at_now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_manifest() -> Manifest {
        Manifest {
            version: "0.1.18".to_string(),
            url: "https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/download/v0.1.18/sc-sentinel-agent-v0.1.18-windows-x64.zip".to_string(),
            sha256: "a".repeat(64),
            size: 1234,
            published_at: "2026-12-28T04:00:00Z".to_string(),
        }
    }

    #[test]
    fn parsea_manifiesto_valido() {
        let manifest = valid_manifest();
        let bytes = serde_json::to_vec(&manifest).expect("json");
        let parsed = parse_manifest(&bytes).expect("manifiesto válido");
        assert_eq!(parsed, manifest);
    }

    #[test]
    fn rechaza_manifiesto_con_campos_invalidos() {
        let mut m = valid_manifest();
        m.sha256 = "A".repeat(64);
        assert!(m.validate().is_err());
        m = valid_manifest();
        m.sha256 = "a".repeat(63);
        assert!(m.validate().is_err());
        m = valid_manifest();
        m.size = 0;
        assert!(m.validate().is_err());
        m = valid_manifest();
        m.url = "http://github.com/a.zip".to_string();
        assert!(m.validate().is_err());
        m.url = "https://127.0.0.1/a.zip".to_string();
        assert!(m.validate().is_err());
        m.url = "https://user@example.test/a.zip".to_string();
        assert!(m.validate().is_err());
        m = valid_manifest();
        m.published_at = "ayer".to_string();
        assert!(m.validate().is_err());
        m = valid_manifest();
        m.version = "1.2".to_string();
        assert!(m.validate().is_err());
    }

    #[test]
    fn rechaza_manifiesto_con_campos_desconocidos_o_faltantes() {
        let mut value = serde_json::to_value(valid_manifest()).expect("json");
        value
            .as_object_mut()
            .expect("objeto")
            .insert("extra".to_string(), serde_json::json!(true));
        let bytes = serde_json::to_vec(&value).expect("json");
        assert!(parse_manifest(&bytes).is_err());

        let value = serde_json::json!({ "version": "0.1.18" });
        let bytes = serde_json::to_vec(&value).expect("json");
        assert!(parse_manifest(&bytes).is_err());
    }

    #[test]
    fn comparacion_semver() {
        assert!(is_newer("0.1.17", "0.1.18").expect("semver"));
        assert!(!is_newer("0.1.18", "0.1.18").expect("semver"));
        assert!(!is_newer("0.2.0", "0.1.18").expect("semver"));
        assert!(is_newer("0.1.17", "0.2.0").expect("semver"));
        assert!(is_newer("0.1.17", "1.0.0").expect("semver"));
        assert!(!is_newer("1.0.0", "1.0.0-rc.1").expect("semver"));
        assert!(is_newer("1.0.0-rc.1", "1.0.0").expect("semver"));
        assert!(is_newer("1.0.0-alpha.1", "1.0.0-beta.1").expect("semver"));
        assert!(is_newer("1.0.0-beta.2", "1.0.0-beta.10").expect("semver"));
        assert!(SemVer::parse("v0.1.18").is_err());
        assert!(SemVer::parse("01.0.0").is_err());
        assert!(SemVer::parse("1.0").is_err());
        assert!(SemVer::parse("1.0.0+").is_err());
    }

    #[test]
    fn verifica_sha_y_tamano_del_artefacto() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("agent.zip");
        let content = b"zip-de-prueba";
        fs::write(&path, content).expect("escribe");
        let expected_sha = hex::encode(Sha256::digest(content));
        verify_artifact(&path, &expected_sha, content.len() as u64).expect("válido");
        let error = verify_artifact(&path, &"b".repeat(64), content.len() as u64)
            .expect_err("sha inválido");
        assert!(matches!(error, UpdateError::Sha256Mismatch { .. }));
        let error = verify_artifact(&path, &expected_sha, content.len() as u64 + 1)
            .expect_err("tamaño inválido");
        assert!(matches!(error, UpdateError::SizeMismatch { .. }));
    }

    #[test]
    fn opt_in_apagado_no_crea_runtime() {
        let section = AutoUpdateSection::default();
        assert!(UpdateRuntime::new(&section).is_none());
        let mut enabled = section;
        enabled.enabled = true;
        assert!(UpdateRuntime::new(&enabled).is_some());
    }
}
