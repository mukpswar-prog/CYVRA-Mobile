//! Customer Company Profile & 12-Hour OTP-Verified Operator Shift Authorization.
//!
//! Security & Audit Properties:
//! - Reads the workstation's DPAPI-protected `device_token` and customer email strictly
//!   in Rust; the raw `device_token` is never exposed to the WebView / React layer.
//! - Approval OTPs are dispatched strictly by the Cloudflare Worker to the customer's
//!   registered licence email (`mobile_serials.customer_email`), never to a client-supplied address.
//! - Once approved online, the 12-hour shift session is sealed with SHA-256 and cached at
//!   `<cyvra_home>/operator_session.json` so temporary Wi-Fi drops never interrupt an active
//!   50-device bench shift, while keeping saved company details across shift handoffs.

use crate::activation::{live_client, store};
use crate::host_process;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;

const SESSION_FILE_NAME: &str = "operator_session.json";
const SHIFT_VALIDITY_HOURS: u32 = 12;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanyProfileDto {
    pub company_name: String,
    pub facility_location: String,
    #[serde(default)]
    pub branch_code: String,
    #[serde(default)]
    pub registration_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorShiftDto {
    pub approval_ref: String,
    pub company_name: String,
    pub facility_location: String,
    #[serde(default)]
    pub branch_code: String,
    #[serde(default)]
    pub registration_id: String,
    pub technician_name: String,
    pub employee_id: String,
    pub role: String,
    #[serde(default)]
    pub shift_batch_ref: String,
    pub registered_email_masked: String,
    pub approved_at_utc: String,
    pub expires_at_utc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedOperatorSession {
    schema: String,
    bound_email_sha256: String,
    company_profile: CompanyProfileDto,
    active_shift: Option<OperatorShiftDto>,
    seal_sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorSessionStateDto {
    pub activated: bool,
    pub registered_email_masked: String,
    pub shift_validity_hours: u32,
    pub company_profile: CompanyProfileDto,
    pub active_shift: Option<OperatorShiftDto>,
    pub offline: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorOtpRequestInput {
    pub company_name: String,
    pub facility_location: String,
    #[serde(default)]
    pub branch_code: String,
    #[serde(default)]
    pub registration_id: String,
    pub technician_name: String,
    pub employee_id: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub shift_batch_ref: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorOtpChallengeDto {
    pub challenge_id: String,
    pub registered_email_masked: String,
    pub expires_at_utc: String,
    pub delivery: String,
    pub message: String,
    #[serde(default)]
    pub dev_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorVerifyResponseDto {
    pub approved: bool,
    pub shift: OperatorShiftDto,
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    format!("{:x}", hasher.finalize())
}

pub fn mask_email(email: &str) -> String {
    let trimmed = email.trim();
    if let Some(at) = trimmed.find('@') {
        if at <= 1 {
            return "***@***".to_string();
        }
        let local = &trimmed[..at];
        let domain = &trimmed[at + 1..];
        let visible_len = local.chars().count().min(2);
        let visible: String = local.chars().take(visible_len).collect();
        let hidden = "*".repeat(local.chars().count().saturating_sub(visible_len).max(2));
        format!("{visible}{hidden}@{domain}")
    } else {
        "***@***".to_string()
    }
}

fn session_path(home: &Path) -> PathBuf {
    home.join(SESSION_FILE_NAME)
}

fn compute_seal(bound_email_sha256: &str, profile: &CompanyProfileDto, shift: &Option<OperatorShiftDto>) -> String {
    let canonical = serde_json::json!({
        "schema": "cyvra.operator.session.v1",
        "boundEmailSha256": bound_email_sha256,
        "companyProfile": profile,
        "activeShift": shift,
    })
    .to_string();
    sha256_hex(&canonical)
}

fn is_shift_still_valid(shift: &OperatorShiftDto, now: DateTime<Utc>) -> bool {
    DateTime::parse_from_rfc3339(&shift.expires_at_utc)
        .map(|exp| exp.with_timezone(&Utc) > now)
        .unwrap_or(false)
}

fn read_persisted_session(home: &Path, bound_email: &str, now: DateTime<Utc>) -> (CompanyProfileDto, Option<OperatorShiftDto>) {
    let path = session_path(home);
    let raw = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(_) => return (CompanyProfileDto::default(), None),
    };
    let parsed: PersistedOperatorSession = match serde_json::from_str(&raw) {
        Ok(p) => p,
        Err(_) => return (CompanyProfileDto::default(), None),
    };
    let expected_email_hash = sha256_hex(&bound_email.trim().to_ascii_lowercase());
    if parsed.schema != "cyvra.operator.session.v1" || parsed.bound_email_sha256 != expected_email_hash {
        return (CompanyProfileDto::default(), None);
    }
    let expected_seal = compute_seal(&parsed.bound_email_sha256, &parsed.company_profile, &parsed.active_shift);
    if parsed.seal_sha256 != expected_seal {
        return (CompanyProfileDto::default(), None);
    }
    let valid_shift = parsed.active_shift.filter(|s| is_shift_still_valid(s, now));
    (parsed.company_profile, valid_shift)
}

fn write_persisted_session(
    home: &Path,
    bound_email: &str,
    profile: &CompanyProfileDto,
    shift: &Option<OperatorShiftDto>,
) -> Result<(), String> {
    std::fs::create_dir_all(home).map_err(|e| format!("Could not create CYVRA home dir: {e}"))?;
    let email_hash = sha256_hex(&bound_email.trim().to_ascii_lowercase());
    let seal = compute_seal(&email_hash, profile, shift);
    let record = PersistedOperatorSession {
        schema: "cyvra.operator.session.v1".to_string(),
        bound_email_sha256: email_hash,
        company_profile: profile.clone(),
        active_shift: shift.clone(),
        seal_sha256: seal,
    };
    let serialized = serde_json::to_string_pretty(&record)
        .map_err(|e| format!("Failed to serialize operator session: {e}"))?;
    let dest = session_path(home);
    let tmp = home.join(format!("{SESSION_FILE_NAME}.tmp"));
    std::fs::write(&tmp, &serialized).map_err(|e| format!("Failed to stage operator session: {e}"))?;
    if std::fs::rename(&tmp, &dest).is_err() {
        std::fs::write(&dest, &serialized).map_err(|e| format!("Failed to write operator session: {e}"))?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

fn api_base_url() -> String {
    let from_env = std::env::var(live_client::BASE_URL_ENV).ok();
    live_client::shipped_base_url(from_env.as_deref())
        .trim_end_matches('/')
        .to_string()
}

fn http_client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

fn load_activation() -> Result<(PathBuf, store::StoredActivation), String> {
    let home = host_process::cyvra_home().map_err(|e| format!("Installation root unavailable: {e}"))?;
    let stored = store::read(&home)
        .map_err(|e| format!("Activation store error: {e}"))?
        .ok_or_else(|| "Workstation is not activated. Activate with your company licence key first.".to_string())?;
    Ok((home, stored))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteProfileResponse {
    registered_email_masked: String,
    company_profile: CompanyProfileDto,
    active_shift: Option<OperatorShiftDto>,
}

#[tauri::command]
pub async fn operator_get_session() -> Result<OperatorSessionStateDto, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let home = match host_process::cyvra_home() {
            Ok(h) => h,
            Err(_) => {
                return Ok(OperatorSessionStateDto {
                    activated: false,
                    registered_email_masked: String::new(),
                    shift_validity_hours: SHIFT_VALIDITY_HOURS,
                    company_profile: CompanyProfileDto::default(),
                    active_shift: None,
                    offline: true,
                });
            }
        };

        let stored = match store::read(&home) {
            Ok(Some(s)) => s,
            _ => {
                return Ok(OperatorSessionStateDto {
                    activated: false,
                    registered_email_masked: String::new(),
                    shift_validity_hours: SHIFT_VALIDITY_HOURS,
                    company_profile: CompanyProfileDto::default(),
                    active_shift: None,
                    offline: true,
                });
            }
        };

        let now = Utc::now();
        let (mut local_profile, mut local_shift) = read_persisted_session(&home, &stored.email, now);
        let mut masked = mask_email(&stored.email);
        let mut offline = false;

        // Best-effort refresh from Cloudflare Worker to hydrate company profile / verify shift
        if let Ok(client) = http_client() {
            let url = format!("{}/v1/operator/profile", api_base_url());
            match client
                .post(&url)
                .header("X-CYVRA-Device-Token", &stored.device_token)
                .json(&serde_json::json!({}))
                .send()
            {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(remote) = resp.json::<RemoteProfileResponse>() {
                        if !remote.registered_email_masked.is_empty() {
                            masked = remote.registered_email_masked;
                        }
                        if local_profile.company_name.is_empty() && !remote.company_profile.company_name.is_empty() {
                            local_profile = remote.company_profile.clone();
                        }
                        if local_shift.is_none() {
                            if let Some(rs) = remote.active_shift.filter(|s| is_shift_still_valid(s, now)) {
                                local_shift = Some(rs);
                                let _ = write_persisted_session(&home, &stored.email, &local_profile, &local_shift);
                            }
                        }
                    }
                }
                _ => {
                    offline = true;
                }
            }
        } else {
            offline = true;
        }

        Ok(OperatorSessionStateDto {
            activated: true,
            registered_email_masked: masked,
            shift_validity_hours: SHIFT_VALIDITY_HOURS,
            company_profile: local_profile,
            active_shift: local_shift,
            offline,
        })
    })
    .await
    .map_err(|e| format!("Operator session check failed: {e}"))?
}

#[tauri::command]
pub async fn operator_request_otp(input: OperatorOtpRequestInput) -> Result<OperatorOtpChallengeDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_home, stored) = load_activation()?;
        let client = http_client()?;
        let url = format!("{}/v1/operator/request-otp", api_base_url());

        let resp = client
            .post(&url)
            .header("X-CYVRA-Device-Token", &stored.device_token)
            .json(&serde_json::json!({
                "companyName": input.company_name,
                "facilityLocation": input.facility_location,
                "branchCode": input.branch_code,
                "registrationId": input.registration_id,
                "technicianName": input.technician_name,
                "employeeId": input.employee_id,
                "role": input.role,
                "shiftBatchRef": input.shift_batch_ref,
            }))
            .send()
            .map_err(|e| format!("Could not reach CYVRA approval server (internet required to email OTP): {e}"))?;

        let status = resp.status();
        let body_text = resp.text().unwrap_or_default();
        if !status.is_success() {
            let err_msg = serde_json::from_str::<serde_json::Value>(&body_text)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(ToString::to_string))
                .unwrap_or_else(|| format!("Approval OTP request failed (HTTP {})", status.as_u16()));
            return Err(err_msg);
        }

        serde_json::from_str::<OperatorOtpChallengeDto>(&body_text)
            .map_err(|e| format!("Invalid OTP response from server: {e}"))
    })
    .await
    .map_err(|e| format!("OTP request task failed: {e}"))?
}

#[tauri::command]
pub async fn operator_verify_otp(challenge_id: String, code: String) -> Result<OperatorVerifyResponseDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (home, stored) = load_activation()?;
        let client = http_client()?;
        let url = format!("{}/v1/operator/verify-otp", api_base_url());

        let resp = client
            .post(&url)
            .header("X-CYVRA-Device-Token", &stored.device_token)
            .json(&serde_json::json!({
                "challengeId": challenge_id,
                "code": code,
            }))
            .send()
            .map_err(|e| format!("Could not reach CYVRA approval server to verify OTP: {e}"))?;

        let status = resp.status();
        let body_text = resp.text().unwrap_or_default();
        if !status.is_success() {
            let err_msg = serde_json::from_str::<serde_json::Value>(&body_text)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(ToString::to_string))
                .unwrap_or_else(|| format!("OTP verification failed (HTTP {})", status.as_u16()));
            return Err(err_msg);
        }

        let verified: OperatorVerifyResponseDto = serde_json::from_str(&body_text)
            .map_err(|e| format!("Invalid verification response from server: {e}"))?;

        let profile = CompanyProfileDto {
            company_name: verified.shift.company_name.clone(),
            facility_location: verified.shift.facility_location.clone(),
            branch_code: verified.shift.branch_code.clone(),
            registration_id: verified.shift.registration_id.clone(),
        };
        write_persisted_session(&home, &stored.email, &profile, &Some(verified.shift.clone()))?;
        Ok(verified)
    })
    .await
    .map_err(|e| format!("OTP verify task failed: {e}"))?
}

#[tauri::command]
pub async fn operator_end_shift() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let (home, stored) = load_activation()?;
        let now = Utc::now();
        let (profile, _shift) = read_persisted_session(&home, &stored.email, now);

        // Best-effort cloud audit closure
        if let Ok(client) = http_client() {
            let url = format!("{}/v1/operator/end-shift", api_base_url());
            let _ = client
                .post(&url)
                .header("X-CYVRA-Device-Token", &stored.device_token)
                .json(&serde_json::json!({}))
                .send();
        }

        // Preserve saved company details locally while clearing active shift
        write_persisted_session(&home, &stored.email, &profile, &None)?;
        Ok(true)
    })
    .await
    .map_err(|e| format!("End shift task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration as ChronoDuration;

    #[test]
    fn masks_customer_email_safely() {
        assert_eq!(mask_email("ops@orgaano.com"), "op**@orgaano.com");
        assert_eq!(mask_email("a@b.com"), "***@***");
    }

    #[test]
    fn persists_sealed_12h_shift_and_rejects_tampering_or_expiry() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_home = std::env::temp_dir().join(format!("cyvra-op-auth-{nanos}"));
        std::fs::create_dir_all(&tmp_home).unwrap();

        let now = Utc::now();
        let profile = CompanyProfileDto {
            company_name: "Orgaano Pvt. Ltd.".into(),
            facility_location: "Bengaluru Hub".into(),
            branch_code: "BLR-01".into(),
            registration_id: "ISO-27001-99".into(),
        };
        let shift = OperatorShiftDto {
            approval_ref: "OP-2026-ABCDEF".into(),
            company_name: profile.company_name.clone(),
            facility_location: profile.facility_location.clone(),
            branch_code: profile.branch_code.clone(),
            registration_id: profile.registration_id.clone(),
            technician_name: "Rajesh Kumar".into(),
            employee_id: "EMP-042".into(),
            role: "QA Lead".into(),
            shift_batch_ref: "SHIFT-A".into(),
            registered_email_masked: "op**@orgaano.com".into(),
            approved_at_utc: now.to_rfc3339(),
            expires_at_utc: (now + ChronoDuration::hours(12)).to_rfc3339(),
        };

        write_persisted_session(&tmp_home, "ops@orgaano.com", &profile, &Some(shift.clone())).unwrap();

        // Valid within 12-hour window
        let (loaded_profile, loaded_shift) = read_persisted_session(&tmp_home, "ops@orgaano.com", now + ChronoDuration::hours(6));
        assert_eq!(loaded_profile.company_name, "Orgaano Pvt. Ltd.");
        assert_eq!(loaded_shift.as_ref().map(|s| s.employee_id.as_str()), Some("EMP-042"));

        // Expired after 12 hours -> shift drops cleanly while company profile stays preserved!
        let (exp_profile, exp_shift) = read_persisted_session(&tmp_home, "ops@orgaano.com", now + ChronoDuration::hours(13));
        assert_eq!(exp_profile.company_name, "Orgaano Pvt. Ltd.");
        assert!(exp_shift.is_none());

        // Tampering with JSON invalidates SHA-256 seal
        let p = session_path(&tmp_home);
        let tampered = std::fs::read_to_string(&p).unwrap().replace("EMP-042", "FAKE-999");
        std::fs::write(&p, tampered).unwrap();
        let (_, tampered_shift) = read_persisted_session(&tmp_home, "ops@orgaano.com", now);
        assert!(tampered_shift.is_none());

        let _ = std::fs::remove_dir_all(&tmp_home);
    }
}
