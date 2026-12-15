use std::{collections::HashMap, sync::Mutex};

use serde::Serialize;

use crate::activation::{entitlement, state, store};
use crate::force_clean;
use crate::host_process::{self, HostInfo, HostProcessManager};
use crate::ledger::{self, Clock};

#[cfg(windows)]
use crate::usb::{enumerate::enumerate_usb_devices, model::UsbObservationState};

#[cfg(windows)]
use crate::wpd::discovery::{enumerate_devices, WpdDeviceDescriptor};

pub struct HostState {
    pub manager: Mutex<HostProcessManager>,
    wpd_session_ids: Mutex<WpdSessionIds>,
}

impl HostState {
    pub fn new() -> Self {
        Self {
            manager: Mutex::new(HostProcessManager::new()),
            wpd_session_ids: Mutex::new(WpdSessionIds::default()),
        }
    }
}

#[derive(Default)]
struct WpdSessionIds {
    by_pnp_device_id: HashMap<String, String>,
    next_id: u64,
}

impl WpdSessionIds {
    fn id_for(&mut self, pnp_device_id: &str) -> Result<String, String> {
        let key = pnp_device_id.to_ascii_lowercase();

        if let Some(existing) = self.by_pnp_device_id.get(&key) {
            return Ok(existing.clone());
        }

        self.next_id = self
            .next_id
            .checked_add(1)
            .ok_or_else(|| "WPD_SESSION_ID_EXHAUSTED".to_string())?;

        // Presentation correlation only. This is not an authorization token
        // and intentionally contains no native Windows PnP identifier.
        let session_device_id = format!("wpd-session-{:08}", self.next_id);

        self.by_pnp_device_id.insert(key, session_device_id.clone());

        Ok(session_device_id)
    }
}

#[cfg(test)]
mod tests {
    use super::WpdSessionIds;

    #[test]
    fn same_wpd_device_reuses_session_id_case_insensitively() {
        let mut ids = WpdSessionIds::default();

        let first = ids
            .id_for(r"USB\VID_04E8&PID_6860\ABC123")
            .expect("first session id");

        let second = ids
            .id_for(r"usb\vid_04e8&pid_6860\abc123")
            .expect("second session id");

        assert_eq!(first, second);
    }

    #[test]
    fn different_wpd_devices_receive_distinct_session_ids() {
        let mut ids = WpdSessionIds::default();

        let first = ids
            .id_for(r"USB\VID_04E8&PID_6860\ABC123")
            .expect("first session id");

        let second = ids
            .id_for(r"USB\VID_04E8&PID_6860\XYZ789")
            .expect("second session id");

        assert_ne!(first, second);
    }

    #[test]
    fn session_id_does_not_expose_native_pnp_id() {
        let mut ids = WpdSessionIds::default();
        let native_id = r"USB\VID_04E8&PID_6860\PRIVATE_DEVICE_ID";

        let session_id = ids.id_for(native_id).expect("session id");

        assert!(!session_id.contains(native_id));
        assert!(!session_id.contains("VID_04E8"));
        assert!(session_id.starts_with("wpd-session-"));
    }

    #[test]
    fn approved_credit_rule_debits_once_for_completed_run_scan_and_zero_for_failures_or_redownloads() {
        use crate::activation::api::SignedSnapshot;
        use crate::activation::entitlement;
        use crate::ledger::{self, FixedClock, LedgerEvent};

        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let home = std::env::temp_dir().join(format!(
            "cyvra-cmd-credit-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&home).expect("temp home");

        let snap = SignedSnapshot {
            payload: r#"{"licenseId":"LIC-1","scansRemaining":10}"#.to_string(),
            signature: "c2ln".to_string(),
        };
        entitlement::export(&home, &snap, "2026-10-31T08:00:00Z").expect("export");
        let clock = FixedClock::new(1_793_434_800); // 2026-10-31T08:20:00Z

        // 1. Failed scan -> 0 ledger entries, 0 debits
        super::record_scan_ledger_at(
            &home,
            "RUN_SCAN",
            r#"{"status":"ERROR","error":{"code":"SCAN_FAILED","message":"adb lost"}}"#,
            &clock,
        )
        .expect("failed scan");
        assert!(ledger::read_entries(&home).unwrap().is_empty());

        // 2. Completed scan + Report 1 -> 1 SCAN_COMMITTED + 1 SCAN_DEBITED + 1 entitlement debit
        let ok_scan = r#"{"status":"OK","payload":{"scanStatus":"COMPLETED","sessionUuid":"sess-a10s-01","reportId":"CYVRA-R1-2026-000101"}}"#;
        super::record_scan_ledger_at(&home, "RUN_SCAN", ok_scan, &clock).expect("ok scan");

        // 3. Repeated processing of same completed session -> 0 duplicate debits
        super::record_scan_ledger_at(&home, "RUN_SCAN", ok_scan, &clock).expect("replay scan");

        // 4. Report re-downloads & blocked sanitization -> 0 additional debits
        for (cmd, resp) in [
            ("GET_DEVICE_REPORT", r#"{"status":"OK","payload":{"reportId":"CYVRA-R1-2026-000101"}}"#),
            ("EXPORT_REPORT", r#"{"status":"OK","payload":{"reportId":"CYVRA-R1-2026-000101"}}"#),
            ("SANITIZE_START", r#"{"status":"ERROR","error":{"code":"SANITIZE_NOT_ELIGIBLE","message":"Requires Device Owner"}}"#),
            ("SANITIZE_AUTHORIZE", r#"{"status":"OK","payload":{"lifecycleOutcome":"BLOCKED_NOT_EXECUTED","certificateId":"CYVRA-ATTEMPT-2026-0001"}}"#),
            ("GET_FINAL_REPORT", r#"{"status":"OK","payload":{"certificateId":"CYVRA-ATTEMPT-2026-0001"}}"#),
        ] {
            super::record_scan_ledger_at(&home, cmd, resp, &clock).expect("non-debit cmd");
        }

        let entries = ledger::read_entries(&home).unwrap();
        ledger::verify_chain(&entries).expect("valid chain");
        assert_eq!(
            entries.iter().map(|e| e.event).collect::<Vec<_>>(),
            vec![LedgerEvent::ScanCommitted, LedgerEvent::ScanDebited]
        );
        assert_eq!(entries[0].subject.as_deref(), Some("sess-a10s-01"));
        assert_eq!(
            entries[1].subject.as_deref(),
            Some("sess-a10s-01:CYVRA-R1-2026-000101")
        );

        let ent_json: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(entitlement::entitlement_path(&home)).unwrap(),
        )
        .unwrap();
        assert_eq!(
            ent_json["debits"].as_array().expect("debits").len(),
            1,
            "exactly 1 credit consumed across scan + replay + re-downloads + blocked sanitize"
        );
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInfoResult {
    pub connected: bool,
    pub protocol_version: String,
    pub request_id: String,
    pub host_version: String,
}

/// Rust Windows USB plane summary (FSB-003 authority).
///
/// Raw PnP device-instance identities intentionally stay internal
/// (canonical guideline P0: raw PnP ID exposure).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsbObservationSummary {
    pub observation_state: String,
    pub device_count: usize,
    pub observed_at: String,
    pub source: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStateResult {
    pub connection_state: String,
    pub usb_state: String,
    pub adb_state: String,
    pub adb_available: bool,
    pub ready_to_scan: bool,
    pub status_message: String,
    pub operator_action_required: Option<String>,
    pub device_descriptor: Option<serde_json::Value>,
    pub usb_observation: UsbObservationSummary,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WpdDeviceResult {
    pub session_device_id: String,
    pub friendly_name: Option<String>,
    pub manufacturer: Option<String>,
    pub description: Option<String>,
}

#[cfg(windows)]
impl WpdDeviceResult {
    fn from_descriptor(value: WpdDeviceDescriptor, session_device_id: String) -> Self {
        Self {
            session_device_id,
            friendly_name: value.friendly_name,
            manufacturer: value.manufacturer,
            description: value.description,
        }
    }
}

#[tauri::command]
pub async fn get_host_info(state: tauri::State<'_, HostState>) -> Result<HostInfoResult, String> {
    let mut manager = state
        .manager
        .lock()
        .map_err(|_| "HOST_STATE_LOCK_FAILED".to_string())?;

    let HostInfo {
        protocol_version,
        request_id,
        host_version,
    } = manager.get_host_info()?;

    Ok(HostInfoResult {
        connected: true,
        protocol_version,
        request_id,
        host_version,
    })
}

/// Generic JSON-lines pass-through to the Kotlin Host.
///
/// `command` is a `HostCommand` name and `payload` a JSON object string; both
/// are handed to [`HostProcessManager::send_host_command`], which stamps the
/// `protocolVersion` / `requestId` envelope, writes one line to the Host's stdin
/// and reads the single line it answers with on stdout.
///
/// The response is returned **verbatim, including a `status: "ERROR"` envelope**.
/// `LICENSE_REQUIRED`, `SANITIZE_PHRASE_MISMATCH` and a blocked purge outcome
/// (`BLOCKED_NOT_ELIGIBLE`, `BLOCKED_ELIGIBILITY_NOT_ESTABLISHED`,
/// `FAILED_TRIGGER_NOT_ISSUED` or `TRIGGER_OUTCOME_INDETERMINATE`) are protocol
/// answers the UI must render
/// accurately, not exceptions. `Err` is reserved for the bridge itself failing,
/// which is a genuinely different class of problem:
///
/// * `Ok(response)` - the Host answered, whatever its status.
/// * `Err(message)` - the Host could not be reached or its envelope was invalid.
#[tauri::command]
pub async fn send_host_command(
    state: tauri::State<'_, HostState>,
    command: String,
    payload: String,
) -> Result<String, String> {
    /*
     * Write the request line under the manager lock and register a per-requestId
     * response channel, then release the lock before awaiting the response so
     * multiple concurrent device scans (`RUN_SCAN`) and queries can execute in
     * parallel and resolve out-of-order by `requestId`.
     */
    let (request_id, rx) = {
        let mut manager = state
            .manager
            .lock()
            .map_err(|_| "HOST_STATE_LOCK_FAILED".to_string())?;

        manager.enqueue_host_command(&command, &payload)?
    };

    let recv_outcome = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_secs(
            host_process::HOST_COMMAND_TIMEOUT_SECS,
        ))
    })
    .await
    .map_err(|e| format!("HOST_ASYNC_JOIN_FAILED: {}", e))?;

    if matches!(recv_outcome, Err(std::sync::mpsc::RecvTimeoutError::Timeout)) {
        if let Ok(manager) = state.manager.lock() {
            manager.remove_pending(&request_id);
        }
    }

    let line = HostProcessManager::finalize_host_command(&request_id, recv_outcome)?;

    /*
     * Scan transactions are recorded on this side of the wire rather than by
     * the Host, because this is the only place that sees both halves: the
     * command asked for and the answer actually given. The Host stays a pure
     * protocol engine and the ledger keeps exactly one writer.
     *
     * It runs after the host lock is released - the ledger takes its own file
     * lock, and holding two locks across a disk write in acquisition order is
     * how an accidental lock order gets baked in.
     */
    let recorded = {
        let command = command.clone();
        let line = line.clone();
        tauri::async_runtime::spawn_blocking(move || record_scan_ledger(&command, &line)).await
    };

    match recorded {
        Ok(Ok(())) => {}
        Ok(Err(error)) => log::warn!("scan ledger entry not written: {error}"),
        Err(error) => log::warn!("scan ledger task failed: {error}"),
    }

    Ok(line)
}

/// Whether the Host is running on the restricted offline lease right now.
///
/// Answered by comparing the snapshot the Host was actually handed in
/// `entitlement.json` against the offline lease the server signed at
/// activation. That file is the only source that can settle the question
/// without guessing, because it is the very document the Host reads to decide
/// what it is allowed to do.
///
/// `false` when the comparison cannot be made. Reaching that would mean there
/// is no activation store or no entitlement file - and no scan could have been
/// performed in that condition - so this is a fallback for a fault rather than
/// a second answer. It is written here so the provenance label on a scan row
/// cannot drift from the licence state that scan was performed under.
fn on_offline_lease(home: &std::path::Path) -> bool {
    store::read(home)
        .ok()
        .flatten()
        .and_then(|stored| entitlement::on_offline_lease(home, &stored.offline_lease.signature))
        .unwrap_or(false)
}

/// Appends the ledger entry and entitlement settlement implied by a completed
/// scan exchange, enforcing the Approved Credit Rule (§4 & §9):
///
/// **One credit is consumed for one successfully completed phone scan session
/// and its associated Report 1 generation.**
///
/// Credits are **never** deducted for:
/// - Failed or incomplete scans (`status != "OK"`, or missing `sessionUuid` / `reportId`)
/// - Report re-downloads (`GET_DEVICE_REPORT`, `EXPORT_REPORT`, `GET_FINAL_REPORT`)
/// - Unsupported-device eligibility checks (`SANITIZE_START`)
/// - Blocked or failed sanitization attempts (`SANITIZE_AUTHORIZE`, `SANITIZE_EXECUTE`)
/// - Repeated processing of the same completed scan session (idempotent by `sessionUuid`)
fn record_scan_ledger(command: &str, line: &str) -> Result<(), ledger::LedgerError> {
    if command != "RUN_SCAN" {
        return Ok(());
    }
    let home = host_process::cyvra_home().map_err(|_| ledger::LedgerError::HomeUnavailable)?;
    record_scan_ledger_at(&home, command, line, &ledger::SystemClock)
}

fn record_scan_ledger_at(
    home: &std::path::Path,
    command: &str,
    line: &str,
    clock: &dyn ledger::Clock,
) -> Result<(), ledger::LedgerError> {
    if command != "RUN_SCAN" {
        return Ok(());
    }

    let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
        return Ok(());
    };
    if value.get("status").and_then(|status| status.as_str()) != Some("OK") {
        return Ok(());
    }

    let Some(payload) = value.get("payload") else {
        return Ok(());
    };
    if let Some(scan_status) = payload.get("scanStatus").and_then(|s| s.as_str()) {
        if scan_status != "COMPLETED" {
            return Ok(());
        }
    }

    let Some(session_uuid) = payload
        .get("sessionUuid")
        .and_then(|it| it.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(());
    };
    let Some(report_id) = payload
        .get("reportId")
        .and_then(|it| it.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(());
    };

    let offline = on_offline_lease(home);
    let debit_subject = format!("{session_uuid}:{report_id}");

    ledger::append(
        home,
        ledger::LedgerRequest::new(ledger::LedgerEvent::ScanCommitted)
            .subject(session_uuid)
            .offline(offline)
            .unique(),
        clock,
    )?;

    ledger::append(
        home,
        ledger::LedgerRequest::new(ledger::LedgerEvent::ScanDebited)
            .subject(&debit_subject)
            .offline(offline)
            .unique(),
        clock,
    )?;

    match entitlement::record_debit(home, &debit_subject, &state::iso8601(clock.now_unix())) {
        Ok(debit) => log::info!("entitlement settled for Report 1 session: {}", debit.subject),
        Err(error) => log::warn!("entitlement debit not persisted (recoverable from ledger): {error}"),
    }

    Ok(())
}

/// Reads the revision ledger for the "Transaction Ledger" view.
///
/// Returns the entries **and** the verdict of recomputing their hash chain
/// separately, rather than refusing the read when the chain does not hold. An
/// operator looking at a tampered ledger needs to see what it says - and be
/// told plainly that it no longer checks out - far more than they need an
/// empty screen with no explanation.
///
/// `verified` is `null` when the file does not exist yet: an installation that
/// has never recorded an event has an *absent* ledger, not a broken one, and
/// calling that "unverified" would cry wolf before there was anything to see.
#[tauri::command]
pub async fn ledger_read() -> LedgerReadResult {
    let home = match host_process::cyvra_home() {
        Ok(root) => root,
        Err(error) => {
            return LedgerReadResult {
                entries: Vec::new(),
                verified: None,
                error: Some(error),
                raw: None,
            }
        }
    };

    let entries = match ledger::read_entries(&home) {
        Ok(entries) => entries,
        Err(error) => {
            return LedgerReadResult {
                entries: Vec::new(),
                verified: Some(false),
                error: Some(error.to_string()),
                raw: ledger::read_raw(&home),
            }
        }
    };

    if entries.is_empty() {
        return LedgerReadResult {
            entries: Vec::new(),
            verified: None,
            error: None,
            raw: ledger::read_raw(&home),
        };
    }

    let verified = ledger::verify_chain(&entries).is_ok();

    LedgerReadResult {
        entries,
        verified: Some(verified),
        error: None,
        raw: ledger::read_raw(&home),
    }
}

/// What the ledger view is allowed to see: the entries, whether they chain,
/// and a read failure if the file could not be opened at all.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerReadResult {
    pub entries: Vec<ledger::LedgerEntry>,
    /// `Some(true)`/`Some(false)` once a ledger exists, `None` when there is none.
    pub verified: Option<bool>,
    pub error: Option<String>,
    /// The file verbatim, so the view can parse `ledger.jsonl` for itself.
    ///
    /// `None` when there is no file, which is not a failure: an installation
    /// that has never recorded an event has no history yet, not a missing one.
    pub raw: Option<String>,
}

/// Evaluates device connection state using authoritative Windows USB truth.
///
/// Physical USB state comes from a fresh SetupAPI present-device
/// enumeration ("notification is a trigger, enumeration is truth").
/// The Host receives that state through the GET_DEVICE_STATE payload
/// and must never re-derive it from ADB discovery (FSB-003).
#[tauri::command]
pub async fn get_device_state(
    state: tauri::State<'_, HostState>,
) -> Result<DeviceStateResult, String> {
    #[cfg(windows)]
    {
        let observation = tauri::async_runtime::spawn_blocking(enumerate_usb_devices)
            .await
            .map_err(|error| format!("USB_ENUMERATION_TASK_FAILED: {error}"))?;

        let usb_connected = observation.observation_state == UsbObservationState::UsbPresent;

        let usb_observation_state = match observation.observation_state {
            UsbObservationState::UsbPresent => "USB_PRESENT",
            UsbObservationState::UsbNotPresent => "USB_NOT_PRESENT",
            UsbObservationState::UsbObservationUnknown => "USB_OBSERVATION_UNKNOWN",
        };

        let device_state = {
            let mut manager = state
                .manager
                .lock()
                .map_err(|_| "HOST_STATE_LOCK_FAILED".to_string())?;

            manager.get_device_state(usb_connected, usb_observation_state)?
        };

        Ok(DeviceStateResult {
            connection_state: device_state.connection_state,
            usb_state: device_state.usb_state,
            adb_state: device_state.adb_state,
            adb_available: device_state.adb_available,
            ready_to_scan: device_state.ready_to_scan,
            status_message: device_state.status_message,
            operator_action_required: device_state.operator_action_required,
            device_descriptor: device_state.device_descriptor,
            usb_observation: UsbObservationSummary {
                observation_state: usb_observation_state.to_string(),
                device_count: observation.devices.len(),
                observed_at: observation.observed_at,
                source: observation.source,
            },
        })
    }

    #[cfg(not(windows))]
    {
        let _ = state;

        Err("GET_DEVICE_STATE is only supported on Windows".to_string())
    }
}

#[tauri::command]
pub async fn get_wpd_devices(
    state: tauri::State<'_, HostState>,
) -> Result<Vec<WpdDeviceResult>, String> {
    #[cfg(windows)]
    {
        let devices = tauri::async_runtime::spawn_blocking(enumerate_devices)
            .await
            .map_err(|error| format!("WPD_ENUMERATION_TASK_FAILED: {error}"))??;

        let mut session_ids = state
            .wpd_session_ids
            .lock()
            .map_err(|_| "WPD_SESSION_ID_LOCK_FAILED".to_string())?;

        let mut results = Vec::with_capacity(devices.len());

        for device in devices {
            let session_device_id = session_ids.id_for(&device.pnp_device_id)?;

            results.push(WpdDeviceResult::from_descriptor(device, session_device_id));
        }

        Ok(results)
    }

    #[cfg(not(windows))]
    {
        let _ = state;

        Err(
            "WPD_UNSUPPORTED_PLATFORM: Windows Portable Devices are only available on Windows"
                .to_string(),
        )
    }
}

#[tauri::command]
pub async fn scan_wpd_device_metadata(
    state: tauri::State<'_, HostState>,
    session_device_id: String,
) -> Result<crate::wpd::scanner::WpdScanResult, String> {
    #[cfg(windows)]
    {
        use crate::wpd::discovery::enumerate_devices;
        use crate::wpd::scanner::{scan_device_metadata, WPD_SCAN_OPEN_FAILED};
        use windows::{
            core::PCWSTR,
            Win32::{
                Devices::PortableDevices::{
                    IPortableDevice, IPortableDeviceValues, PortableDeviceFTM,
                    PortableDeviceValues, WPD_CLIENT_DESIRED_ACCESS,
                },
                Foundation::GENERIC_READ,
                System::Com::{
                    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                    COINIT_MULTITHREADED,
                },
            },
        };

        // Look up PnP device ID from session ID
        let session_ids = state
            .wpd_session_ids
            .lock()
            .map_err(|_| "WPD_SESSION_ID_LOCK_FAILED".to_string())?;

        let pnp_device_id = session_ids
            .by_pnp_device_id
            .iter()
            .find(|(_, sid)| **sid == session_device_id)
            .map(|(id, _)| id.clone())
            .ok_or_else(|| "WPD_SESSION_NOT_FOUND".to_string())?;

        drop(session_ids);

        // Initialize COM
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
            .ok()
            .map_err(|e| format!("WPD_COM_INIT_FAILED: {}", e))?;

        // Open device with GENERIC_READ
        let client_info: IPortableDeviceValues =
            unsafe { CoCreateInstance(&PortableDeviceValues, None, CLSCTX_INPROC_SERVER) }
                .map_err(|e| format!("{}: {}", WPD_SCAN_OPEN_FAILED, e))?;

        unsafe { client_info.SetUnsignedIntegerValue(&WPD_CLIENT_DESIRED_ACCESS, GENERIC_READ.0) }
            .map_err(|e| format!("{}: {}", WPD_SCAN_OPEN_FAILED, e))?;

        let device: IPortableDevice =
            unsafe { CoCreateInstance(&PortableDeviceFTM, None, CLSCTX_INPROC_SERVER) }
                .map_err(|e| format!("{}: {}", WPD_SCAN_OPEN_FAILED, e))?;

        let pnp_wide: Vec<u16> = pnp_device_id
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        unsafe { device.Open(PCWSTR::from_raw(pnp_wide.as_ptr()), &client_info) }
            .map_err(|e| format!("{}: {}", WPD_SCAN_OPEN_FAILED, e))?;

        // Get device metadata for the result
        let devices = enumerate_devices()?;
        let device_descriptor = devices
            .iter()
            .find(|d| d.pnp_device_id.eq_ignore_ascii_case(&pnp_device_id));

        let friendly_name = device_descriptor.and_then(|d| d.friendly_name.clone());
        let manufacturer = device_descriptor.and_then(|d| d.manufacturer.clone());

        // Perform the scan
        let result = scan_device_metadata(&device, &session_device_id, friendly_name, manufacturer);

        // Close device
        unsafe { device.Close() }.ok();
        unsafe { CoUninitialize() };

        result
    }

    #[cfg(not(windows))]
    {
        let _ = (state, session_device_id);
        Err("WPD_UNSUPPORTED_PLATFORM".to_string())
    }
}

// ---------------------------------------------------------------------------
// Force-clean assessment (WP-3)
//
// The decision core of the PUR-DO-WIPE force-clean sequence, exposed as a
// native capability the application invokes directly.
//
// Everything here is pure parsing of text the caller already holds. No command
// in this block opens a device, starts a process, writes a file, or removes an
// account. The destructive half of the sequence remains the operator-driven
// driver, which is gated separately - and an assessment is never evidence that
// a wipe happened, only that these strings parsed this way.
// ---------------------------------------------------------------------------

/// What a force-clean assessment reports.
///
/// A parsed count, whether it could be read at all, the enrolment verdict, and
/// the ladder that *would* be attempted. It reports no outcome of any action,
/// because no action was taken.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForceCleanAssessmentResult {
    /// `-1` when the `Accounts:` header could not be read. Never a fabricated 0.
    pub account_count: i32,
    /// `false` when the count is unreadable, so a caller cannot mistake `-1`
    /// for a measured value.
    pub readable: bool,
    pub device_owner_ready: bool,
    /// Whether this build exposes `cmd account remove-account`.
    pub primitive_available: bool,
    pub ladder: Vec<force_clean::Rung>,
    pub authenticator_packages: Vec<force_clean::RemovalEntry>,
}

/// Assesses how clean a device is, from captures the caller already holds.
///
/// Takes two strings: the output of `dumpsys content` (for the account count)
/// and the output of `cmd account help` (for the primitive probe). Both are
/// supplied rather than fetched, so this command cannot reach a device at all.
///
/// The count is `-1` when the header could not be read. Callers must treat that
/// as failure and never as zero - a silent 0 reports a dirty device as clean,
/// which is precisely the false positive Samsung's dump format induces.
#[tauri::command]
pub async fn force_clean_assess(
    content_dump: String,
    primitive_usage: String,
) -> ForceCleanAssessmentResult {
    let account_count = force_clean::account_count_from_content_dump(&content_dump);
    let primitive_available = force_clean::remove_account_primitive_available(&primitive_usage);
    let authenticators = force_clean::authenticator_map(&content_dump);

    ForceCleanAssessmentResult {
        readable: account_count >= 0,
        device_owner_ready: force_clean::device_owner_precondition(account_count),
        account_count,
        primitive_available,
        ladder: force_clean::removal_ladder(primitive_available),
        authenticator_packages: force_clean::removal_order(&authenticators),
    }
}

/// Redacts an account identifier to a non-identifying token.
///
/// Provided so that anything persisted by the application - a log line, an
/// attestation, a report - carries a token instead of an address. Only the
/// local-part *length* survives; the domain and the local part are dropped
/// entirely, so the token cannot be reversed, matched against a wordlist, or
/// correlated across runs.
#[tauri::command]
pub async fn force_clean_redact(
    identifier: String,
    account_type: String,
) -> String {
    force_clean::identifier_token(&identifier, &account_type)
}

/// Redacts a whole account list at once.
///
/// The batched form of `force_clean_redact`, for the UI hierarchy dump where
/// One UI briefly reveals account names. Those names are needed transiently to
/// tap the right row; anything persisted comes from here, and never carries the
/// identifier.
#[tauri::command]
pub async fn force_clean_redact_view(
    accounts: Vec<force_clean::AccountInput>,
) -> Vec<force_clean::RedactedAccount> {
    let borrowed: Vec<force_clean::AccountRef<'_>> = accounts
        .iter()
        .map(force_clean::AccountRef::from)
        .collect();

    force_clean::redacted_account_view(&borrowed)
}

/// Builds the attestation record for a completed force-clean run.
///
/// Identifier-free by construction: counts, types, rungs, timestamps and
/// outcomes. Nothing that reaches it may carry an account identifier - only a
/// local-part *length* survives redaction - so the record can be committed while
/// the phone's actual contents stay on the phone.
///
/// It records what the caller reports happened. It does not verify that the run
/// occurred, and must not be read as though it did: an attestation is a record
/// of a claim, not proof of an operation.
#[tauri::command]
pub async fn force_clean_attestation(
    baseline_count: i32,
    final_count: i32,
    device_model: String,
    android_release: String,
    primitive_status: String,
    attempts: Vec<force_clean::Attempt>,
    removed_packages: Vec<String>,
    started_at: String,
    completed_at: String,
) -> force_clean::AttestationRecord {
    force_clean::new_attestation_record(
        baseline_count,
        final_count,
        &device_model,
        &android_release,
        &primitive_status,
        attempts,
        removed_packages,
        &started_at,
        &completed_at,
    )
}

/// Opens the reports directory (%USERPROFILE%\Downloads\CYVRA\ or configured folder)
/// in native Windows Explorer.
///
/// Creates the directory if it does not already exist, and returns the resolved path.
#[tauri::command]
pub async fn open_reports_folder(folder_path: Option<String>) -> Result<String, String> {
    let target_dir = if let Some(p) = folder_path.filter(|s| !s.trim().is_empty()) {
        std::path::PathBuf::from(p)
    } else {
        match std::env::var("CYVRA_DOWNLOADS_DIR") {
            Ok(v) if !v.trim().is_empty() => std::path::PathBuf::from(v),
            _ => {
                let user_profile = std::env::var("USERPROFILE")
                    .or_else(|_| std::env::var("HOME"))
                    .map_err(|e| format!("Could not resolve user profile directory: {}", e))?;
                std::path::PathBuf::from(user_profile).join("Downloads").join("CYVRA")
            }
        }
    };

    if !target_dir.exists() {
        std::fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Could not create reports directory '{}': {}", target_dir.display(), e))?;
    }

    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(&target_dir)
            .spawn()
            .map_err(|e| format!("Failed to launch Windows Explorer: {}", e))?;
    }
    #[cfg(not(windows))]
    {
        #[cfg(target_os = "macos")]
        let cmd = "open";
        #[cfg(not(target_os = "macos"))]
        let cmd = "xdg-open";
        std::process::Command::new(cmd)
            .arg(&target_dir)
            .spawn()
            .map_err(|e| format!("Failed to open directory: {}", e))?;
    }

    Ok(target_dir.to_string_lossy().to_string())
}

/// Returns the resolved reports output path without launching Windows Explorer.
#[tauri::command]
pub async fn get_reports_folder_path() -> Result<String, String> {
    let target_dir = match std::env::var("CYVRA_DOWNLOADS_DIR") {
        Ok(v) if !v.trim().is_empty() => std::path::PathBuf::from(v),
        _ => {
            let user_profile = std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .map_err(|e| format!("Could not resolve user profile directory: {}", e))?;
            std::path::PathBuf::from(user_profile).join("Downloads").join("CYVRA")
        }
    };
    Ok(target_dir.to_string_lossy().to_string())
}

/// Non-blocking manifest update check against `build-manifest.json`.
/// Degrades gracefully when the workstation is offline.
#[tauri::command]
pub async fn check_for_updates() -> Result<crate::updater::UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(crate::updater::check_for_updates)
        .await
        .map_err(|e| format!("UPDATE_CHECK_JOIN_FAILED: {e}"))
}

/// Downloads the manifest-listed installer, strictly verifies its SHA-256 digest,
/// and launches the Windows NSIS upgrade installer.
#[tauri::command]
pub async fn install_available_update() -> Result<crate::updater::UpdateInstallResult, String> {
    tauri::async_runtime::spawn_blocking(crate::updater::download_and_launch_update)
        .await
        .map_err(|e| format!("UPDATE_INSTALL_JOIN_FAILED: {e}"))?
}
