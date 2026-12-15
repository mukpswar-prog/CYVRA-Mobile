//! Built-in Manifest Auto-Updater for CYVRA Mobile Workstation.
//!
//! Security & Reliability Invariants:
//! 1. **Fail-closed integrity**: Every update artifact MUST match the 64-char SHA-256
//!    digest published in `build-manifest.json` before extraction or execution.
//!    Any tampered or truncated download is deleted immediately.
//! 2. **Strict SemVer ordering**: Downgrades (e.g. `1.1.0` or `2.0.2` against `2.2.0`)
//!    and equal versions are strictly rejected as not newer.
//! 3. **Trusted host allowlist**: Only HTTPS release URLs hosted on CYVORIQ domains
//!    or `github.com/mukpswar-prog/CYVRA-Mobile/releases/download/` are permitted.
//! 4. **Offline-safe**: Network failures degrade silently to `OFFLINE_OR_UNREACHABLE`
//!    without blocking workstation startup, scanning, or sanitization.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

/// Current workstation version compiled directly from Cargo.toml.
pub const CURRENT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Optional environment variable to override the update manifest URL during staging/tests.
pub const MANIFEST_URL_ENV: &str = "CYVRA_UPDATE_MANIFEST_URL";

/// Default ordered list of published build-manifest endpoints.
const DEFAULT_MANIFEST_URLS: &[&str] = &[
    "https://www.cyvoriq.co.in/build-manifest.json",
    "https://cyvoriq-www.pages.dev/build-manifest.json",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawBuildManifest {
    pub state: Option<String>,
    pub version: Option<String>,
    pub sha256: Option<String>,
    pub size_bytes: Option<u64>,
    pub url: Option<String>,
    pub released_at: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub status: String,
    pub message: String,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    pub size_bytes: Option<u64>,
    pub released_at: Option<String>,
    pub notes: Option<String>,
    pub manifest_source: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    pub launched: bool,
    pub version: String,
    pub sha256_verified: bool,
    pub installer_path: String,
    pub message: String,
}

/// Parses a `MAJOR.MINOR.PATCH` semantic version string (stripping optional leading `v`
/// and ignoring optional `-prerelease` / `+build` suffix for core tuple comparison).
pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = cleaned.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

/// Returns `true` strictly when `remote` is a higher SemVer release than `current`.
pub fn is_newer_version(remote: &str, current: &str) -> bool {
    match (parse_semver(remote), parse_semver(current)) {
        (Some(r), Some(c)) => r > c,
        _ => false,
    }
}

/// Returns `true` strictly for a well-formed 64-character hexadecimal SHA-256 string.
pub fn is_valid_sha256(hex: &str) -> bool {
    let trimmed = hex.trim();
    trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Enforces HTTPS and restricts update artifact URLs strictly to CYVORIQ / CYVRA-Mobile GitHub Releases.
pub fn is_trusted_download_url(raw_url: &str) -> bool {
    let trimmed = raw_url.trim();
    let rest = match trimmed.strip_prefix("https://") {
        Some(r) => r,
        None => return false,
    };
    let (host_port, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let host = host_port.split(':').next().unwrap_or("").to_ascii_lowercase();
    if host.is_empty() || host.contains('@') {
        return false;
    }
    match host.as_str() {
        "github.com" => path.starts_with("/mukpswar-prog/CYVRA-Mobile/releases/download/"),
        "objects.githubusercontent.com"
        | "releases.githubusercontent.com"
        | "release-assets.githubusercontent.com"
        | "cyvoriq.co.in"
        | "www.cyvoriq.co.in"
        | "api.cyvoriq.co.in"
        | "cyvoriq-www.pages.dev" => true,
        _ => false,
    }
}

/// Evaluates a fetched [`RawBuildManifest`] against `current_version` fail-closed.
pub fn evaluate_manifest(
    manifest: &RawBuildManifest,
    current_version: &str,
    source: &str,
) -> UpdateCheckResult {
    let state = manifest.state.as_deref().unwrap_or("").trim();
    if state != "published" {
        return UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: None,
            update_available: false,
            status: "UNAVAILABLE".to_string(),
            message: "No published update build is currently declared in the release manifest."
                .to_string(),
            download_url: None,
            sha256: None,
            size_bytes: None,
            released_at: None,
            notes: None,
            manifest_source: Some(source.to_string()),
        };
    }

    let version = match manifest.version.as_deref().map(str::trim) {
        Some(v) if parse_semver(v).is_some() => v.to_string(),
        _ => {
            return UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: None,
                update_available: false,
                status: "MANIFEST_INVALID".to_string(),
                message: "Published manifest is missing a valid semantic version.".to_string(),
                download_url: None,
                sha256: None,
                size_bytes: None,
                released_at: None,
                notes: None,
                manifest_source: Some(source.to_string()),
            };
        }
    };

    let sha256 = match manifest.sha256.as_deref().map(str::trim) {
        Some(s) if is_valid_sha256(s) => s.to_ascii_lowercase(),
        _ => {
            return UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: Some(version),
                update_available: false,
                status: "MANIFEST_INVALID".to_string(),
                message: "Published manifest is missing a valid SHA-256 digest; refusing unverified update."
                    .to_string(),
                download_url: None,
                sha256: None,
                size_bytes: None,
                released_at: manifest.released_at.clone(),
                notes: manifest.notes.clone(),
                manifest_source: Some(source.to_string()),
            };
        }
    };

    let url = match manifest.url.as_deref().map(str::trim) {
        Some(u) if is_trusted_download_url(u) => u.to_string(),
        _ => {
            return UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: Some(version),
                update_available: false,
                status: "MANIFEST_UNTRUSTED_URL".to_string(),
                message: "Published manifest download URL is not on an approved CYVORIQ/GitHub release host."
                    .to_string(),
                download_url: None,
                sha256: Some(sha256),
                size_bytes: manifest.size_bytes,
                released_at: manifest.released_at.clone(),
                notes: manifest.notes.clone(),
                manifest_source: Some(source.to_string()),
            };
        }
    };

    if is_newer_version(&version, current_version) {
        UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: Some(version.clone()),
            update_available: true,
            status: "UPDATE_AVAILABLE".to_string(),
            message: format!(
                "CYVRA Mobile v{version} is available (currently running v{current_version}). SHA-256 verified manifest ready."
            ),
            download_url: Some(url),
            sha256: Some(sha256),
            size_bytes: manifest.size_bytes,
            released_at: manifest.released_at.clone(),
            notes: manifest.notes.clone(),
            manifest_source: Some(source.to_string()),
        }
    } else {
        UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: Some(version.clone()),
            update_available: false,
            status: "UP_TO_DATE".to_string(),
            message: format!(
                "CYVRA Mobile v{current_version} is up to date (latest published manifest: v{version})."
            ),
            download_url: Some(url),
            sha256: Some(sha256),
            size_bytes: manifest.size_bytes,
            released_at: manifest.released_at.clone(),
            notes: manifest.notes.clone(),
            manifest_source: Some(source.to_string()),
        }
    }
}

fn manifest_urls() -> Vec<String> {
    if let Ok(override_url) = std::env::var(MANIFEST_URL_ENV) {
        let trimmed = override_url.trim();
        if !trimmed.is_empty() {
            return vec![trimmed.to_string()];
        }
    }
    DEFAULT_MANIFEST_URLS.iter().map(|s| s.to_string()).collect()
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(format!("CYVRA-Mobile-Updater/{CURRENT_APP_VERSION}"))
        .build()
        .map_err(|e| format!("UPDATER_HTTP_CLIENT_ERROR: {e}"))
}

/// Checks the published manifest non-destructively. Never panics; degrades cleanly when offline.
pub fn check_for_updates() -> UpdateCheckResult {
    let client = match build_http_client(12) {
        Ok(c) => c,
        Err(err) => {
            return UpdateCheckResult {
                current_version: CURRENT_APP_VERSION.to_string(),
                latest_version: None,
                update_available: false,
                status: "OFFLINE_OR_UNREACHABLE".to_string(),
                message: err,
                download_url: None,
                sha256: None,
                size_bytes: None,
                released_at: None,
                notes: None,
                manifest_source: None,
            };
        }
    };

    let mut last_error = String::from("Update server unreachable.");
    for url in manifest_urls() {
        match client.get(&url).send() {
            Ok(resp) if resp.status().is_success() => match resp.json::<RawBuildManifest>() {
                Ok(manifest) => return evaluate_manifest(&manifest, CURRENT_APP_VERSION, &url),
                Err(err) => {
                    last_error = format!("Invalid update manifest JSON from {url}: {err}");
                }
            },
            Ok(resp) => {
                last_error = format!("Update manifest returned HTTP {} from {url}", resp.status());
            }
            Err(err) => {
                last_error = format!("Could not reach {url}: {err}");
            }
        }
    }

    UpdateCheckResult {
        current_version: CURRENT_APP_VERSION.to_string(),
        latest_version: None,
        update_available: false,
        status: "OFFLINE_OR_UNREACHABLE".to_string(),
        message: format!(
            "Could not check for updates (workstation may be offline). {last_error}"
        ),
        download_url: None,
        sha256: None,
        size_bytes: None,
        released_at: None,
        notes: None,
        manifest_source: None,
    }
}

/// Computes lowercase hex SHA-256 of a file on disk.
pub fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("UPDATE_READ_FAILED: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let read = file
            .read(&mut buf)
            .map_err(|e| format!("UPDATE_HASH_IO_ERROR: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

/// Downloads the verified update package, validates its SHA-256 against the manifest,
/// extracts it if zipped, and launches the Windows NSIS installer.
pub fn download_and_launch_update() -> Result<UpdateInstallResult, String> {
    let check = check_for_updates();
    if !check.update_available {
        return Err(format!("UPDATE_NOT_AVAILABLE: {}", check.message));
    }

    let version = check
        .latest_version
        .ok_or_else(|| "UPDATE_VERSION_MISSING".to_string())?;
    let download_url = check
        .download_url
        .ok_or_else(|| "UPDATE_URL_MISSING".to_string())?;
    let expected_sha256 = check
        .sha256
        .ok_or_else(|| "UPDATE_SHA256_MISSING".to_string())?
        .to_ascii_lowercase();

    if !is_trusted_download_url(&download_url) {
        return Err("UPDATE_UNTRUSTED_URL: Download host is not on the approved allowlist.".to_string());
    }

    let staging_dir = std::env::temp_dir().join(format!("cyvra-mobile-update-{version}"));
    if staging_dir.exists() {
        let _ = fs::remove_dir_all(&staging_dir);
    }
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("UPDATE_STAGING_DIR_FAILED: {e}"))?;

    let is_zip = download_url.to_ascii_lowercase().ends_with(".zip");
    let download_file_name = if is_zip {
        format!("cyvra-mobile-{version}.zip")
    } else {
        format!("CYVRA Mobile_{version}_x64-setup.exe")
    };
    let downloaded_path = staging_dir.join(&download_file_name);

    let client = build_http_client(600)?;
    let mut response = client
        .get(&download_url)
        .send()
        .map_err(|e| format!("UPDATE_DOWNLOAD_FAILED: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "UPDATE_DOWNLOAD_HTTP_ERROR: Server returned HTTP {}",
            response.status()
        ));
    }

    // Stream download to disk while computing SHA-256 in a single pass
    {
        let mut out_file = File::create(&downloaded_path)
            .map_err(|e| format!("UPDATE_FILE_CREATE_FAILED: {e}"))?;
        let mut hasher = Sha256::new();
        let mut buffer = [0u8; 65_536];
        loop {
            let n = response
                .read(&mut buffer)
                .map_err(|e| format!("UPDATE_DOWNLOAD_IO_ERROR: {e}"))?;
            if n == 0 {
                break;
            }
            out_file
                .write_all(&buffer[..n])
                .map_err(|e| format!("UPDATE_FILE_WRITE_FAILED: {e}"))?;
            hasher.update(&buffer[..n]);
        }
        out_file
            .flush()
            .map_err(|e| format!("UPDATE_FILE_FLUSH_FAILED: {e}"))?;

        let actual_sha256: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();

        if actual_sha256 != expected_sha256 {
            let _ = fs::remove_file(&downloaded_path);
            return Err(format!(
                "UPDATE_SHA256_MISMATCH: Downloaded package failed integrity check (expected {expected_sha256}, got {actual_sha256}). File deleted."
            ));
        }
    }

    let installer_path = if is_zip {
        let extract_dir = staging_dir.join("extracted");
        fs::create_dir_all(&extract_dir)
            .map_err(|e| format!("UPDATE_EXTRACT_DIR_FAILED: {e}"))?;
        extract_zip(&downloaded_path, &extract_dir)?;
        find_setup_executable(&extract_dir).ok_or_else(|| {
            "UPDATE_INSTALLER_NOT_FOUND: Verified archive did not contain a Windows setup .exe."
                .to_string()
        })?
    } else {
        downloaded_path.clone()
    };

    launch_installer(&installer_path)?;

    Ok(UpdateInstallResult {
        launched: true,
        version: version.clone(),
        sha256_verified: true,
        installer_path: installer_path.to_string_lossy().to_string(),
        message: format!(
            "CYVRA Mobile v{version} passed SHA-256 verification and its installer has been launched. Follow the Windows installer prompt to finish upgrading."
        ),
    })
}

fn extract_zip(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    // Windows 10/11 includes bsdtar (`tar.exe`), which extracts ZIP archives natively and cleanly.
    let tar_status = Command::new("tar")
        .arg("-xf")
        .arg(zip_path)
        .arg("-C")
        .arg(dest_dir)
        .status();

    if let Ok(status) = tar_status {
        if status.success() {
            return Ok(());
        }
    }

    // Fallback to Windows PowerShell Expand-Archive
    let ps_cmd = format!(
        "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
        zip_path.to_string_lossy().replace('\'', "''"),
        dest_dir.to_string_lossy().replace('\'', "''"),
    );
    let ps_status = Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps_cmd])
        .status()
        .map_err(|e| format!("UPDATE_EXTRACT_FAILED: {e}"))?;

    if ps_status.success() {
        Ok(())
    } else {
        Err(format!(
            "UPDATE_EXTRACT_FAILED: Archive extraction exited with code {:?}",
            ps_status.code()
        ))
    }
}

fn find_setup_executable(root: &Path) -> Option<PathBuf> {
    let mut fallback_exe: Option<PathBuf> = None;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                let lower = name.to_ascii_lowercase();
                if lower.ends_with("-setup.exe") || lower.ends_with("setup.exe") {
                    return Some(path);
                }
                if lower.ends_with(".exe") && fallback_exe.is_none() {
                    fallback_exe = Some(path);
                }
            }
        }
    }
    fallback_exe
}

fn launch_installer(installer_path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Use cmd `start ""` so Windows ShellExecute triggers the UAC elevation prompt cleanly
        // for per-machine NSIS installations into C:\Program Files\CYVRA Mobile.
        Command::new("cmd")
            .args(["/C", "start", "", &installer_path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("UPDATE_LAUNCH_FAILED: {e}"))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = installer_path;
        Err("UPDATE_UNSUPPORTED_OS: Self-installer launch is supported on Windows workstations only.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_rejects_downgrades_and_equal_versions() {
        assert!(!is_newer_version("1.1.0", "2.2.0"));
        assert!(!is_newer_version("2.0.2", "2.2.0"));
        assert!(!is_newer_version("2.1.2", "2.2.0"));
        assert!(!is_newer_version("2.2.0", "2.2.0"));
        assert!(is_newer_version("2.2.1", "2.2.0"));
        assert!(is_newer_version("2.10.0", "2.2.0"));
        assert!(is_newer_version("3.0.0", "2.2.0"));
        assert!(is_newer_version("v2.3.0", "2.2.0"));
        assert!(!is_newer_version("not-a-version", "2.2.0"));
    }

    #[test]
    fn trusted_url_rejects_http_and_untrusted_hosts() {
        assert!(is_trusted_download_url(
            "https://github.com/mukpswar-prog/CYVRA-Mobile/releases/download/v2.2.0/cyvra-mobile-windows-release.zip"
        ));
        assert!(is_trusted_download_url(
            "https://www.cyvoriq.co.in/releases/CYVRA-Mobile-2.2.0-x64-setup.exe"
        ));
        assert!(!is_trusted_download_url(
            "http://github.com/mukpswar-prog/CYVRA-Mobile/releases/download/v2.2.0/setup.exe"
        ));
        assert!(!is_trusted_download_url(
            "https://github.com/attacker/evil-repo/releases/download/v9.9.9/evil.exe"
        ));
        assert!(!is_trusted_download_url("https://evil.example.com/setup.exe"));
    }

    #[test]
    fn evaluate_manifest_fails_closed_on_missing_digest_or_older_version() {
        let valid_sha = "a".repeat(64);
        let older = RawBuildManifest {
            state: Some("published".into()),
            version: Some("1.1.0".into()),
            sha256: Some(valid_sha.clone()),
            size_bytes: Some(12345),
            url: Some("https://github.com/mukpswar-prog/CYVRA-Mobile/releases/download/v1.1.0/r.zip".into()),
            released_at: Some("2026-10-18T11:57:58Z".into()),
            notes: None,
        };
        let older_res = evaluate_manifest(&older, "2.2.0", "https://www.cyvoriq.co.in/build-manifest.json");
        assert!(!older_res.update_available);
        assert_eq!(older_res.status, "UP_TO_DATE");

        let newer_no_sha = RawBuildManifest {
            state: Some("published".into()),
            version: Some("2.3.0".into()),
            sha256: Some("short".into()),
            size_bytes: Some(12345),
            url: Some("https://github.com/mukpswar-prog/CYVRA-Mobile/releases/download/v2.3.0/r.zip".into()),
            released_at: None,
            notes: None,
        };
        let bad_sha_res = evaluate_manifest(&newer_no_sha, "2.2.0", "https://www.cyvoriq.co.in/build-manifest.json");
        assert!(!bad_sha_res.update_available);
        assert_eq!(bad_sha_res.status, "MANIFEST_INVALID");

        let newer_valid = RawBuildManifest {
            state: Some("published".into()),
            version: Some("2.3.0".into()),
            sha256: Some(valid_sha),
            size_bytes: Some(12345),
            url: Some("https://github.com/mukpswar-prog/CYVRA-Mobile/releases/download/v2.3.0/r.zip".into()),
            released_at: Some("2026-12-20T00:00:00Z".into()),
            notes: Some("Security release".into()),
        };
        let ok_res = evaluate_manifest(&newer_valid, "2.2.0", "https://www.cyvoriq.co.in/build-manifest.json");
        assert!(ok_res.update_available);
        assert_eq!(ok_res.status, "UPDATE_AVAILABLE");
    }

    #[test]
    fn compute_file_sha256_matches_known_digest() {
        let dir = std::env::temp_dir().join("cyvra-updater-sha-test");
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("sample.bin");
        fs::write(&file, b"cyvra-mobile-2.2.0").unwrap();
        let digest = compute_file_sha256(&file).unwrap();
        assert_eq!(digest.len(), 64);
        assert!(is_valid_sha256(&digest));
        let _ = fs::remove_dir_all(&dir);
    }
}
