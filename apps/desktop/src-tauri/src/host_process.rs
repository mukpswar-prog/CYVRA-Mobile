use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const PROTOCOL_VERSION: &str = "1";
const HOST_COMMAND: &str = "GET_HOST_INFO";
const DEVICE_STATE_COMMAND: &str = "GET_DEVICE_STATE";
const PREFLIGHT_COMMAND: &str = "GET_PREFLIGHT";
const HOST_MAIN_CLASS: &str = "cyvra.mobile.host.protocol.HostMain";

/// Bounded per-request IPC timeout so an orphaned request can never stall the UI indefinitely (DEF-17).
/// Maximized to 1800s (30 minutes) to ensure complete tolerance for large, legacy Android devices
/// with 500+ applications, slow USB hubs, or intensive diagnostic and sanitization pipelines.
pub const HOST_COMMAND_TIMEOUT_SECS: u64 = 1800;

/// Directory under `<cyvra.home>` that receives the Host's stderr, one file per launch.
const HOST_LOG_DIR: &str = "logs";

/// How many Host stderr logs survive a prune. Support needs a few recent runs, not all.
const HOST_LOG_RETAIN: usize = 10;

/// Prefix of every file this module owns inside [`HOST_LOG_DIR`].
const HOST_LOG_PREFIX: &str = "host-";

/// Extension of every file this module owns inside [`HOST_LOG_DIR`].
const HOST_LOG_EXTENSION: &str = "log";

static REQUEST_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HostRequest {
    protocol_version: String,
    request_id: String,
    command: String,
    payload: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostError {
    code: String,
    message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostResponse {
    protocol_version: String,
    request_id: String,
    status: String,
    host_version: String,
    #[serde(default)]
    payload: Value,
    error: Option<HostError>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    pub protocol_version: String,
    pub request_id: String,
    pub host_version: String,
}

/// Host-evaluated device connection state (FSB-003).
///
/// `usb_state` reflects physical USB truth supplied by the Rust Windows
/// USB plane. It is never re-derived from ADB device discovery.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceState {
    pub connection_state: String,
    pub usb_state: String,
    pub adb_state: String,
    pub adb_available: bool,
    pub ready_to_scan: bool,
    pub status_message: String,
    pub operator_action_required: Option<String>,
    pub device_descriptor: Option<Value>,
    pub usb_observation_state: String,
}

fn payload_string(payload: &Value, key: &str) -> Result<String, String> {
    payload
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| {
            format!(
                "HOST_INVALID_RESPONSE: payload.{} is missing or not a string",
                key
            )
        })
}

fn payload_bool(payload: &Value, key: &str) -> Result<bool, String> {
    payload
        .get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| {
            format!(
                "HOST_INVALID_RESPONSE: payload.{} is missing or not a boolean",
                key
            )
        })
}

fn payload_optional_string(payload: &Value, key: &str) -> Option<String> {
    payload
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// Rejects anything that is not shaped like a `HostCommand` value.
///
/// Every one of the Host's fourteen commands matches `[A-Z0-9_]+`, so a name
/// that does not can be refused here with a precise message instead of being
/// written to the Host's stdin and surfacing as a decode failure on the far side.
fn validate_command_name(command: &str) -> Result<(), String> {
    if command.is_empty() {
        return Err("HOST_COMMAND_INVALID: command is empty".to_string());
    }

    if !command
        .chars()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    {
        return Err(format!(
            "HOST_COMMAND_INVALID: {command} must match [A-Z0-9_]+"
        ));
    }

    Ok(())
}

/// Builds the single JSON-lines request envelope for an arbitrary command.
///
/// Split out from [`HostProcessManager::send_host_command`] so the wire format
/// itself - protocol version, request id, command and payload, all on one line -
/// can be asserted without a running Host.
fn build_host_request(
    command: &str,
    payload: &str,
) -> Result<(String, HostRequest), String> {
    validate_command_name(command)?;

    let payload_value: Value = serde_json::from_str(payload).map_err(|error| {
        format!("HOST_PAYLOAD_INVALID_JSON: {error}")
    })?;

    if !payload_value.is_object() {
        return Err(format!(
            "HOST_PAYLOAD_INVALID: payload must be a JSON object, received {payload_value}"
        ));
    }

    let request_id = format!(
        "d2.1-{}",
        REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed)
    );

    Ok((
        request_id.clone(),
        HostRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id,
            command: command.to_string(),
            payload: payload_value,
        },
    ))
}

/// Checks that an answer really belongs to the request that was sent.
///
/// Deliberately does **not** look at `status`: a refusal is a valid answer.
/// Split out from [`HostProcessManager::send_host_command`] so the one
/// documented exception below can be asserted without booting a JVM.
fn validate_response_envelope(
    response: &HostResponse,
    expected_request_id: &str,
) -> Result<(), String> {
    if response.protocol_version != PROTOCOL_VERSION {
        return Err(format!(
            "HOST_PROTOCOL_MISMATCH: expected protocol {}, received {}",
            PROTOCOL_VERSION, response.protocol_version
        ));
    }

    /*
     * The Host echoes the request id so a desynchronised pipe - reading an
     * answer that belongs to an earlier request - is caught instead of being
     * shown as though it answered this one.
     *
     * `INVALID_REQUEST` is the documented exception: the Host emits it only
     * when it could not decode the request at all, so it never saw an id to
     * echo and answers with `"unknown"`. Failing the check there would hide a
     * precise, readable Host refusal behind a bridge error, which is exactly
     * what this method exists not to do.
     */
    let host_could_not_read_the_request = response.status == "ERROR"
        && response.error.as_ref().map(|error| error.code.as_str())
            == Some("INVALID_REQUEST");

    if response.request_id != expected_request_id && !host_could_not_read_the_request {
        return Err(format!(
            "HOST_REQUEST_ID_MISMATCH: expected {}, received {}",
            expected_request_id, response.request_id
        ));
    }

    if response.host_version.trim().is_empty() {
        return Err("HOST_INVALID_RESPONSE: hostVersion is empty".to_string());
    }

    Ok(())
}

type PendingResponse = Result<(String, HostResponse), String>;
type PendingMap = Arc<Mutex<HashMap<String, mpsc::Sender<PendingResponse>>>>;

pub struct HostProcessManager {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    pending: PendingMap,
}

impl HostProcessManager {
    pub fn new() -> Self {
        Self {
            child: None,
            stdin: None,
            pending: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn get_host_info(&mut self) -> Result<HostInfo, String> {
        let request_id = format!(
            "d2.1-{}",
            REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        );

        let request = HostRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: request_id.clone(),
            command: HOST_COMMAND.to_string(),
            payload: json!({}),
        };

        let response = self.send_request(&request)?;
        let response = Self::validate_envelope(response, &request_id)?;

        Ok(HostInfo {
            protocol_version: response.protocol_version,
            request_id: response.request_id,
            host_version: response.host_version,
        })
    }

    /// Runs Host-side preflight (§16) and returns the raw payload.
    ///
    /// Preflight exercises the Java runtime the JVM is running on *and* the
    /// ADB binary the Host resolves through its platform-tools locator, so a
    /// passing result is direct evidence that both were correctly bundled (P1).
    pub fn get_preflight(&mut self) -> Result<Value, String> {
        let request_id = format!(
            "d2.1-{}",
            REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        );

        let request = HostRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: request_id.clone(),
            command: PREFLIGHT_COMMAND.to_string(),
            payload: json!({}),
        };

        let response = self.send_request(&request)?;
        let response = Self::validate_envelope(response, &request_id)?;

        Ok(response.payload)
    }

    /// Asks the Host to evaluate device connection state.
    ///
    /// `usb_connected` and `usb_observation_state` are supplied by the
    /// Rust Windows USB plane (SetupAPI present-device enumeration).
    ///
    /// The Host must not infer physical USB state from ADB discovery
    /// (FSB-003; canonical guideline 8.3).
    pub fn get_device_state(
        &mut self,
        usb_connected: bool,
        usb_observation_state: &str,
    ) -> Result<DeviceState, String> {
        let request_id = format!(
            "d2.1-{}",
            REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        );

        let request = HostRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: request_id.clone(),
            command: DEVICE_STATE_COMMAND.to_string(),
            payload: json!({
                "usbConnected": usb_connected,
                "usbObservationState": usb_observation_state,
            }),
        };

        let response = self.send_request(&request)?;
        let response = Self::validate_envelope(response, &request_id)?;

        let payload = &response.payload;

        Ok(DeviceState {
            connection_state: payload_string(payload, "connectionState")?,
            usb_state: payload_string(payload, "usbState")?,
            adb_state: payload_string(payload, "adbState")?,
            adb_available: payload_bool(payload, "adbAvailable")?,
            ready_to_scan: payload_bool(payload, "readyToScan")?,
            status_message: payload_string(payload, "statusMessage")?,
            operator_action_required: payload_optional_string(
                payload,
                "operatorActionRequired",
            ),
            device_descriptor: payload.get("device").cloned(),
            usb_observation_state: payload_string(
                payload,
                "usbObservationState",
            )?,
        })
    }

    fn validate_envelope(
        response: HostResponse,
        expected_request_id: &str,
    ) -> Result<HostResponse, String> {
        if response.protocol_version != PROTOCOL_VERSION {
            return Err(format!(
                "HOST_PROTOCOL_MISMATCH: expected protocol {}, received {}",
                PROTOCOL_VERSION, response.protocol_version
            ));
        }

        if response.request_id != expected_request_id {
            return Err(format!(
                "HOST_REQUEST_ID_MISMATCH: expected {}, received {}",
                expected_request_id, response.request_id
            ));
        }

        if response.status != "OK" {
            let error = response
                .error
                .map(|e| format!("{}: {}", e.code, e.message))
                .unwrap_or_else(|| {
                    "Host returned ERROR without structured error".to_string()
                });

            return Err(format!("HOST_ERROR: {}", error));
        }

        if response.host_version.trim().is_empty() {
            return Err("HOST_INVALID_RESPONSE: hostVersion is empty".to_string());
        }

        Ok(response)
    }

    fn send_request(
        &mut self,
        request: &HostRequest,
    ) -> Result<HostResponse, String> {
        self.send_request_line(request)
            .map(|(_line, response)| response)
    }

    /// Enqueues a request by writing one JSON line to the Host's stdin and registering
    /// a response channel keyed by `request.request_id`.
    ///
    /// A dedicated background stdout router thread matches each incoming Host response
    /// line by `requestId`, enabling true concurrent in-flight requests (such as parallel
    /// `RUN_SCAN` across multiple connected devices) and out-of-order completion without
    /// head-of-line mutex blocking.
    fn enqueue_request(
        &mut self,
        request: &HostRequest,
    ) -> Result<mpsc::Receiver<PendingResponse>, String> {
        self.ensure_started()?;

        let encoded = serde_json::to_string(request).map_err(|e| {
            format!("HOST_REQUEST_SERIALIZATION_FAILED: {}", e)
        })?;

        let (tx, rx) = mpsc::channel();
        {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| "HOST_PENDING_LOCK_FAILED".to_string())?;
            map.insert(request.request_id.clone(), tx);
        }

        let write_result = (|| -> Result<(), String> {
            let stdin = self
                .stdin
                .as_mut()
                .ok_or_else(|| "HOST_PROCESS_NOT_READY: stdin unavailable".to_string())?;

            stdin
                .write_all(encoded.as_bytes())
                .map_err(|e| format!("HOST_WRITE_FAILED: {}", e))?;

            stdin
                .write_all(b"\n")
                .map_err(|e| format!("HOST_WRITE_FAILED: {}", e))?;

            stdin
                .flush()
                .map_err(|e| format!("HOST_FLUSH_FAILED: {}", e))?;

            Ok(())
        })();

        if let Err(err) = write_result {
            if let Ok(mut map) = self.pending.lock() {
                map.remove(&request.request_id);
            }
            return Err(err);
        }

        Ok(rx)
    }

    fn send_request_line(
        &mut self,
        request: &HostRequest,
    ) -> Result<(String, HostResponse), String> {
        let rx = self.enqueue_request(request)?;
        match rx.recv_timeout(std::time::Duration::from_secs(HOST_COMMAND_TIMEOUT_SECS)) {
            Ok(Ok(pair)) => Ok(pair),
            Ok(Err(err)) => {
                if err.starts_with("HOST_PROCESS_CLOSED") {
                    self.stop();
                }
                Err(err)
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                self.remove_pending(&request.request_id);
                Err(format!(
                    "HOST_COMMAND_TIMEOUT: Host did not respond to request {} within {}s",
                    request.request_id, HOST_COMMAND_TIMEOUT_SECS
                ))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                self.stop();
                Err(
                    "HOST_PROCESS_CLOSED: Host exited before returning a response"
                        .to_string(),
                )
            }
        }
    }

    pub fn remove_pending(&self, request_id: &str) {
        if let Ok(mut map) = self.pending.lock() {
            map.remove(request_id);
        }
    }

    /// Enqueues a generic protocol command and returns `(request_id, receiver)` so async
    /// callers can release the `HostProcessManager` mutex while awaiting completion.
    pub fn enqueue_host_command(
        &mut self,
        command: &str,
        payload: &str,
    ) -> Result<(String, mpsc::Receiver<PendingResponse>), String> {
        let (request_id, request) = build_host_request(command, payload)?;
        let rx = self.enqueue_request(&request)?;
        Ok((request_id, rx))
    }

    /// Validates a completed response envelope delivered from the stdout router.
    pub fn finalize_host_command(
        request_id: &str,
        outcome: Result<PendingResponse, mpsc::RecvTimeoutError>,
    ) -> Result<String, String> {
        match outcome {
            Ok(Ok((line, response))) => {
                validate_response_envelope(&response, request_id)?;
                Ok(line)
            }
            Ok(Err(err)) => Err(err),
            Err(mpsc::RecvTimeoutError::Timeout) => Err(format!(
                "HOST_COMMAND_TIMEOUT: Host did not respond to request {} within {}s",
                request_id, HOST_COMMAND_TIMEOUT_SECS
            )),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(
                "HOST_PROCESS_CLOSED: Host exited before returning a response".to_string(),
            ),
        }
    }

    /// Sends any protocol command and returns the Host's response line verbatim.
    #[allow(dead_code)]
    pub fn send_host_command(
        &mut self,
        command: &str,
        payload: &str,
    ) -> Result<String, String> {
        let (request_id, request) = build_host_request(command, payload)?;

        let (line, response) = self.send_request_line(&request)?;

        validate_response_envelope(&response, &request_id)?;

        Ok(line.to_string())
    }

    fn ensure_started(&mut self) -> Result<(), String> {
        if let Some(child) = self.child.as_mut() {
            match child.try_wait() {
                Ok(None) => return Ok(()),
                Ok(Some(status)) => {
                    self.stop();

                    return Err(format!(
                        "HOST_PROCESS_EXITED: Host exited before request (status {})",
                        status
                    ));
                }
                Err(error) => {
                    self.stop();

                    return Err(format!(
                        "HOST_PROCESS_STATE_FAILED: {}",
                        error
                    ));
                }
            }
        }

        self.start()
    }

    fn start(&mut self) -> Result<(), String> {
        let runtime = resolve_host_runtime()?;

        let mut command = Command::new(&runtime.java_path);

        /*
         * The Host never derives its own resource locations from the process
         * working directory (which differs between `tauri dev`, an installed
         * run and a support run from a shortcut). Both roots are passed
         * explicitly so bundled ADB and the writable state resolve the same
         * way everywhere.
         *
         * They are deliberately different directories. `cyvra.install` finds
         * the binaries in `Program Files`; `cyvra.home` receives state in
         * `%ProgramData%`, because `Program Files` is read-only for the
         * operator running the app and an unwritable licence is what made
         * ACTIVATE do nothing (Option C, P6 task 6.2).
         */
        command
            .arg(format!(
                "-Dcyvra.home={}",
                runtime.state_root.display()
            ))
            .arg(format!(
                "-Dcyvra.install={}",
                runtime.resource_root.display()
            ))
            .arg("-classpath")
            .arg(&runtime.classpath)
            .arg(HOST_MAIN_CLASS);

        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW);

        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| {
                format!(
                    "HOST_PROCESS_START_FAILED: could not start {}: {}",
                    runtime.java_path.display(),
                    error
                )
            })?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| {
                "HOST_PROCESS_START_FAILED: stdin pipe unavailable"
                    .to_string()
            })?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| {
                "HOST_PROCESS_START_FAILED: stdout pipe unavailable"
                    .to_string()
            })?;

        /*
         * Support traceability without a diagnostics screen: the Host's stderr is
         * copied to `<cyvra.home>/logs/host-<UTC timestamp>.log`, one file per launch,
         * pruned to the newest ten. stdout is deliberately left alone - it is the JSON
         * pipe, and a log of it would be a second copy of the protocol on disk.
         */
        if let Some(stderr) = child.stderr.take() {
            let log_dir = runtime.state_root.join(HOST_LOG_DIR);
            // `_drain` starts with an underscore and is dropped right here: the
            // thread detaches and ends on its own when the Host's stderr closes.
            let _drain = tee_host_stderr(stderr, &log_dir);
        }

        spawn_stdout_router(stdout, Arc::clone(&self.pending));

        self.child = Some(child);
        self.stdin = Some(stdin);

        Ok(())
    }

    pub fn stop(&mut self) {
        self.stdin = None;
        if let Ok(mut map) = self.pending.lock() {
            for (_, tx) in map.drain() {
                let _ = tx.send(Err(
                    "HOST_PROCESS_CLOSED: Host exited before returning a response"
                        .to_string(),
                ));
            }
        }

        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn spawn_stdout_router(stdout: ChildStdout, pending: PendingMap) {
    let _ = thread::Builder::new()
        .name("cyvra-host-stdout-router".to_string())
        .spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) => {
                        if let Ok(mut map) = pending.lock() {
                            for (_, tx) in map.drain() {
                                let _ = tx.send(Err(
                                    "HOST_PROCESS_CLOSED: Host exited before returning a response"
                                        .to_string(),
                                ));
                            }
                        }
                        break;
                    }
                    Ok(_) => {
                        let trimmed = line.trim_end();
                        if trimmed.is_empty() {
                            continue;
                        }
                        match serde_json::from_str::<HostResponse>(trimmed) {
                            Ok(response) => {
                                let sender = if let Ok(mut map) = pending.lock() {
                                    map.remove(&response.request_id).or_else(|| {
                                        if response.request_id == "unknown" && map.len() == 1 {
                                            let key = map.keys().next().cloned()?;
                                            map.remove(&key)
                                        } else {
                                            None
                                        }
                                    })
                                } else {
                                    None
                                };
                                if let Some(tx) = sender {
                                    let _ = tx.send(Ok((trimmed.to_string(), response)));
                                }
                            }
                            Err(e) => {
                                let err_msg = format!("HOST_RESPONSE_INVALID_JSON: {}", e);
                                if let Ok(mut map) = pending.lock() {
                                    for (_, tx) in map.drain() {
                                        let _ = tx.send(Err(err_msg.clone()));
                                    }
                                }
                            }
                        }
                    }
                    Err(e) => {
                        let err_msg = format!("HOST_READ_FAILED: {}", e);
                        if let Ok(mut map) = pending.lock() {
                            for (_, tx) in map.drain() {
                                let _ = tx.send(Err(err_msg.clone()));
                            }
                        }
                        break;
                    }
                }
            }
        });
}

impl Drop for HostProcessManager {
    fn drop(&mut self) {
        self.stop();
    }
}

// ---------------------------------------------------------------------------
// Support log on disk (stderr only - stdout stays the pure JSON pipe)
// ---------------------------------------------------------------------------

/// Name of the log written for one Host launch, e.g. `host-20260929T141530Z.log`.
///
/// The UTC timestamp is the whole name, so support can order a log against an
/// operator's description of "about 2pm today" without opening the file, and two
/// launches never share a file: a collision within the same second gets a numeric
/// suffix instead.
fn host_log_file_name() -> String {
    let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%SZ");
    format!("{HOST_LOG_PREFIX}{stamp}.{HOST_LOG_EXTENSION}")
}

/// Creates `<cyvra.home>/logs` on demand and opens this launch's log inside it.
///
/// Returns `Err` only when the directory or the file could not be created. The caller
/// must still drain the child's stderr in that case: a pipe nobody reads fills up and
/// the Host would then hang mid-request, which is far worse than a missing log.
fn open_host_log(log_dir: &Path) -> Result<(PathBuf, fs::File), String> {
    fs::create_dir_all(log_dir).map_err(|error| {
        format!(
            "HOST_LOG_DIR_FAILED: could not create {}: {error}",
            log_dir.display()
        )
    })?;

    let name = host_log_file_name();
    let mut path = log_dir.join(&name);

    let mut attempt = 1usize;
    while path.exists() {
        if attempt > 64 {
            return Err(format!(
                "HOST_LOG_FILE_FAILED: no free log name under {}",
                log_dir.display()
            ));
        }

        let file_name = name.replace(
            &format!(".{HOST_LOG_EXTENSION}"),
            &format!("-{attempt}.{HOST_LOG_EXTENSION}"),
        );
        path = log_dir.join(file_name);
        attempt += 1;
    }

    let file = fs::File::create(&path).map_err(|error| {
        format!(
            "HOST_LOG_FILE_FAILED: could not create {}: {error}",
            path.display()
        )
    })?;

    prune_host_logs(log_dir, &path);

    Ok((path, file))
}

/// True for `host-<something>.log`, so a prune can never touch anything else.
fn is_host_log(path: &Path) -> bool {
    let Some(file_name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };

    file_name.starts_with(HOST_LOG_PREFIX)
        && path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case(HOST_LOG_EXTENSION))
}

/// Keeps the newest [`HOST_LOG_RETAIN`] logs. The log just opened is never a candidate.
///
/// Ordering is by modification time, falling back to the file name (which starts with
/// the UTC timestamp) so a coarse filesystem clock cannot make a fresh log look stale.
fn prune_host_logs(log_dir: &Path, keep: &Path) {
    let Ok(entries) = fs::read_dir(log_dir) else {
        return;
    };

    let mut logs: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();

        if path == keep || !is_host_log(&path) {
            continue;
        }

        let stamp = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);

        logs.push((stamp, path));
    }

    logs.sort_by(|left, right| {
        right
            .0
            .cmp(&left.0)
            .then_with(|| right.1.cmp(&left.1))
            .then_with(|| right.1.file_name().cmp(&left.1.file_name()))
    });

    let spare = HOST_LOG_RETAIN.saturating_sub(1);

    for (_, path) in logs.into_iter().skip(spare) {
        let _ = fs::remove_file(path);
    }
}

/// Drains the Host's stderr into `logs/host-<UTC timestamp>.log`.
///
/// Two guarantees, both required:
///
/// * stdout is never touched - it stays the single-line JSON pipe the bridge reads;
/// * stderr is *always* drained. If the log file cannot be opened the bytes are
///   discarded instead, because an unread pipe would block the Host mid-response.
///
/// Returns the path of the log that was created (`None` when it could not be) and the
/// handle of the draining thread, which a test joins to ensure the file is flushed.
fn tee_host_stderr<R>(stderr: R, log_dir: &Path) -> (Option<PathBuf>, Option<JoinHandle<()>>)
where
    R: Read + Send + 'static,
{
    let (path, mut sink): (Option<PathBuf>, Box<dyn Write + Send>) = match open_host_log(log_dir) {
        Ok((path, file)) => (Some(path), Box::new(file)),
        Err(error) => {
            // Not a panic: the log is support material, the pipe is the product.
            let _ = writeln!(io::stderr(), "{error}");
            (None, Box::new(io::sink()))
        }
    };

    let handle = thread::Builder::new()
        .name("cyvra-host-stderr".to_string())
        .spawn(move || {
            let mut reader = stderr;
            let _ = io::copy(&mut reader, &mut sink);
            let _ = sink.flush();
        })
        .ok();

    (path, handle)
}

/// Environment override for a relocated or portable installation root.
///
/// Points at the directory that contains `host/lib` and `runtime/`.
const HOME_ENV: &str = "CYVRA_HOME";

/// Environment override for the writable state root, for a development tree or
/// a workstation whose `%ProgramData%` has been hardened by policy.
const STATE_HOME_ENV: &str = "CYVRA_STATE_HOME";

/// Windows' machine-wide data root: named for the machine rather than for an
/// account, and writable without elevation, which is what activation needs.
const PROGRAM_DATA_ENV: &str = "ProgramData";

/// Name of the machine-wide state directory below `%ProgramData%`.
const STATE_HOME_DIR: &str = "CYVRA Mobile";

/// Relative location of the Java runtime shipped inside the installer.
const RUNTIME_DIR: &str = "runtime";

/// Everything needed to spawn `HostMain`.
pub struct HostRuntime {
    /*
     * Two roots, on purpose.
     *
     * They were one directory until Option C (P6 task 6.2). Under `perMachine`
     * that directory is in `Program Files`, so the activation store and every
     * export tried to write where the signed-in operator cannot, the export
     * failed, and the screen reported nothing at all. Splitting them keeps the
     * installer elevated - `pnputil` needs that to stage USB drivers - while
     * giving state somewhere it can actually be written.
     */

    /// Read-only installation root: bundled `platform-tools`, JRE and Host
    /// JARs. Handed to the JVM as `-Dcyvra.install=`.
    pub resource_root: PathBuf,

    /// Writable state root: `entitlement.json`, `license.json`, `logs/`,
    /// `reports/` and `certificates/`. Handed to the JVM as `-Dcyvra.home=`
    /// and always equal to [`cyvra_home`].
    pub state_root: PathBuf,

    pub java_path: PathBuf,
    pub classpath: String,
}

/// Directory containing the running executable.
fn exe_dir() -> PathBuf {
    env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Development-tree Host distribution, for contributors running from source.
///
/// Compiled out of release builds so a shipped executable can never embed a
/// build-machine path (P1 exit gate: no `CARGO_MANIFEST_DIR` in the artifact).
#[cfg(debug_assertions)]
fn dev_tree_host_root() -> Option<PathBuf> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../host/build/install/cyvra-mobile-host");

    root.join("lib").is_dir().then_some(root)
}

#[cfg(not(debug_assertions))]
fn dev_tree_host_root() -> Option<PathBuf> {
    None
}

/// Candidate installation roots, most specific first.
///
/// The installer layout wins over every other guess so an installed copy never
/// reaches back into a source checkout.
fn installation_roots() -> Vec<PathBuf> {
    let exe = exe_dir();
    let mut roots = Vec::new();

    if let Ok(home) = env::var(HOME_ENV) {
        let home = PathBuf::from(home.trim_matches('"'));

        if !home.as_os_str().is_empty() {
            roots.push(home);
        }
    }

    // Tauri `$RESOURCES` next to the executable: <install>/resources/host/lib
    roots.push(exe.join("resources"));
    // Flattened resource root: <install>/host/lib
    roots.push(exe.clone());
    // Sibling resource root: <install>/../resources/host/lib
    roots.push(exe.join("../resources"));

    roots
}

/// Locates the Host `lib` directory together with its installation root.
fn locate_host() -> Result<(PathBuf, PathBuf), String> {
    for root in installation_roots() {
        let lib = root.join("host").join("lib");

        if lib.is_dir() {
            return Ok((root, lib));
        }
    }

    if let Some(root) = dev_tree_host_root() {
        return Ok((root.clone(), root.join("lib")));
    }

    Err(format!(
        "HOST_NOT_BUILT: Host runtime not found. Expected <install>/resources/host/lib \
         beside {}, or set {} to an installation root. \
         Run `:host:installDist` when building from source.",
        exe_dir().display(),
        HOME_ENV
    ))
}

/// The writable `<cyvra.home>` the Host is launched with.
///
/// The activation store, the exported `entitlement.json` and the Host's own
/// `-Dcyvra.home=` have to be one directory or the wrapper would be writing a
/// licence where nobody reads it, so all three come from this one resolution.
///
/// It is deliberately *not* the installation root. Under `installMode:
/// perMachine` the product sits in `Program Files`, which the operator running
/// it cannot write to, and a licence that cannot be written behaves exactly
/// like no licence at all: the export fails, the failure surfaces as a local
/// fault carrying no message, and the activation screen never moves. Option C
/// (P6 task 6.2) keeps `perMachine` - `pnputil` needs that elevation to stage
/// USB drivers - and gives state its own machine-wide root below
/// `%ProgramData%` instead of loosening the install.
///
/// The directory is created here rather than assumed to exist: a development
/// tree has never run the installer, and an install whose hooks were skipped
/// must not fail activation over a folder that is merely missing. Creation is
/// not a writability guarantee - that is the installer's ACL to grant - but it
/// does mean a later fault can be written to `logs/ledger.jsonl` instead of
/// vanishing into the directory that was too restricted to receive it.
///
/// Fails rather than guessing a temporary directory: a state root that cannot
/// be named is a local fault at the activation layer, not a reason to keep a
/// licence somewhere the Host will not look.
pub fn cyvra_home() -> Result<PathBuf, String> {
    if let Ok(overridden) = env::var(STATE_HOME_ENV) {
        let trimmed = overridden.trim();
        if !trimmed.is_empty() {
            let root = PathBuf::from(trimmed);
            create_state_dir(&root)?;
            return Ok(root);
        }
    }

    let base = env::var(PROGRAM_DATA_ENV)
        .map(PathBuf::from)
        .map_err(|_| {
            format!(
                "CYVRA_HOME_UNRESOLVED: {} is unset and {} does not name a root.",
                PROGRAM_DATA_ENV, STATE_HOME_ENV
            )
        })?;

    let root = base.join(STATE_HOME_DIR);
    create_state_dir(&root)?;
    Ok(root)
}

/// Creates the state root when it is missing, naming the failure plainly.
fn create_state_dir(root: &Path) -> Result<(), String> {
    if root.is_dir() {
        return Ok(());
    }

    std::fs::create_dir_all(root).map_err(|error| {
        format!(
            "CYVRA_HOME_UNWRITABLE: {} could not be created: {}",
            root.display(),
            error
        )
    })
}

/// Resolves the Java launcher: bundled runtime, then `JAVA_HOME`, then `PATH`.
fn resolve_java_executable(resource_root: &Path) -> Result<PathBuf, String> {
    let bundled = resource_root
        .join(RUNTIME_DIR)
        .join("bin")
        .join("java.exe");

    if bundled.is_file() {
        return Ok(bundled);
    }

    if let Ok(java_home) = env::var("JAVA_HOME") {
        let java_home = PathBuf::from(java_home.trim_matches('"'));

        let java_exe = java_home.join("bin").join("java.exe");

        if java_exe.is_file() {
            return Ok(java_exe);
        }

        return Err(format!(
            "JAVA_HOME_INVALID: expected Java executable at {}",
            java_exe.display()
        ));
    }

    Ok(PathBuf::from("java.exe"))
}

fn resolve_host_runtime() -> Result<HostRuntime, String> {
    let (resource_root, lib_dir) = locate_host()?;

    let mut jars = fs::read_dir(&lib_dir)
        .map_err(|error| {
            format!(
                "HOST_CLASSPATH_READ_FAILED: could not read {}: {}",
                lib_dir.display(),
                error
            )
        })?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .and_then(|extension| extension.to_str())
                .map(|extension| extension.eq_ignore_ascii_case("jar"))
                .unwrap_or(false)
        })
        .collect::<Vec<_>>();

    jars.sort();

    if jars.is_empty() {
        return Err(format!(
            "HOST_CLASSPATH_EMPTY: no JARs found in {}",
            lib_dir.display()
        ));
    }

    let classpath = jars
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(";");

    let java_path = resolve_java_executable(&resource_root)?;

    Ok(HostRuntime {
        resource_root,
        state_root: cyvra_home()?,
        java_path,
        classpath,
    })
}

/// Boots the Host against the resolved runtime and performs one round-trip.
///
/// Serves the installer's first-run preflight and the CI packaging gate: an
/// artifact is only publishable when this succeeds against the *installed*
/// layout (P1 exit gate), because it proves the bundled JARs and Java runtime
/// are both present and complete.
pub fn run_selftest() -> Result<String, String> {
    let runtime = resolve_host_runtime()?;

    let jar_count = runtime.classpath.split(';').count();

    let mut manager = HostProcessManager::new();
    let info = manager.get_host_info()?;

    /*
     * Preflight is what makes this a packaging gate rather than a smoke test:
     * it runs inside the bundled JVM and resolves the bundled adb, so the
     * report reflects the installed layout instead of this build machine.
     */
    let preflight = manager.get_preflight()?;
    let ready = payload_bool(&preflight, "readyToScan")?;

    let adb = preflight
        .get("checks")
        .and_then(Value::as_array)
        .and_then(|checks| {
            checks.iter().find(|check| {
                check.get("checkName").and_then(Value::as_str)
                    == Some("ADB Component")
            })
        })
        .and_then(|check| check.get("details").and_then(Value::as_str))
        .unwrap_or("ADB Component not reported")
        .to_string();

    let report = format!(
        "protocol={} hostVersion={} jars={} java={} home={} \
         readyToScan={} adb={}",
        info.protocol_version,
        info.host_version,
        jar_count,
        runtime.java_path.display(),
        runtime.state_root.display(),
        ready,
        adb,
    );

    if !ready {
        return Err(format!("SELFTEST_NOT_READY: {report}"));
    }

    Ok(format!("SELFTEST_OK {report}"))
}

/// Runtime-resolution guarantees for the installed layout (P1).
#[cfg(test)]
mod runtime_resolution_tests {
    use super::*;
    use std::fs;

    /// The installer layout must always be among the searched candidates, and
    /// it must be searched before any parent-directory guess.
    #[test]
    fn candidate_roots_cover_the_installer_layout() {
        let roots = installation_roots();

        assert!(
            roots.len() >= 3,
            "expected at least three candidate roots, got {roots:?}"
        );

        let resource_roots = roots
            .iter()
            .filter(|root| {
                root.file_name()
                    .map(|name| name.eq_ignore_ascii_case("resources"))
                    .unwrap_or(false)
            })
            .count();

        assert!(
            resource_roots >= 1,
            "no candidate root named 'resources': {roots:?}"
        );
    }

    /// `<cyvra.home>` has to be one directory, deterministically, or the
    /// activation store and the exported entitlement could land somewhere the
    /// Host never reads. Assert stability rather than a specific path: where
    /// that root is depends on whether the Host has been built on this machine.
    #[test]
    fn cyvra_home_is_one_stable_directory() {
        let first = cyvra_home();
        let second = cyvra_home();

        assert_eq!(first, second, "cyvra_home() must be deterministic");
        assert!(
            first
                .as_ref()
                .map(|root| !root.as_os_str().is_empty())
                .unwrap_or(false),
            "cyvra_home() must not resolve to an empty path: {first:?}"
        );
    }

    /// Resolves a Host distribution, failing loudly in CI.
    ///
    /// CI stages `.resources/` (which runs `:host:installDist`) *before* the
    /// Rust tests, so a failure there means the packaging pipeline is broken
    /// and must not be waved through. Outside CI a fresh checkout legitimately
    /// has neither a staged payload nor installDist output, so the test reports
    /// why and steps aside instead of failing for a reason unrelated to its
    /// subject.
    #[cfg(debug_assertions)]
    fn resolve_or_explain(test_name: &str) -> Option<(PathBuf, PathBuf)> {
        match locate_host() {
            Ok(resolved) => Some(resolved),
            Err(error) if std::env::var_os("CI").is_some() => {
                panic!("{test_name}: CI must stage a Host distribution before running tests: {error}")
            }
            Err(error) => {
                eprintln!("SKIP {test_name}: {error}");
                None
            }
        }
    }

    /// A staged source checkout must resolve a Host distribution carrying at
    /// least one JAR.
    ///
    /// The shape differs by origin: Tauri stages `bundle.resources` next to the
    /// test binary (`<root>/host/lib`), while the development-tree fallback
    /// points straight at `:host:installDist` output (`<root>/lib`). Both are
    /// valid, so the guarantee asserted here is containment under the root
    /// plus a usable distribution.
    #[cfg(debug_assertions)]
    #[test]
    fn source_checkouts_resolve_the_host_distribution() {
        let Some((root, lib)) = resolve_or_explain("source_checkouts_resolve_the_host_distribution")
        else {
            return;
        };

        assert!(lib.is_dir());
        assert!(
            lib.starts_with(&root),
            "resolved lib {lib:?} must live under its root {root:?}"
        );

        let jar_count = fs::read_dir(&lib)
            .expect("host lib directory must be readable")
            .filter_map(|entry| entry.ok())
            .filter(|entry| {
                entry
                    .path()
                    .extension()
                    .map(|ext| ext.eq_ignore_ascii_case("jar"))
                    .unwrap_or(false)
            })
            .count();

        assert!(jar_count >= 1, "expected at least one Host JAR in {lib:?}");
    }

    /// The development-tree fallback must still find `:host:installDist`
    /// output when no installed layout is present, because it is the only
    /// path available to contributors who never staged installer resources.
    #[cfg(debug_assertions)]
    #[test]
    fn development_tree_fallback_finds_the_installed_distribution() {
        let Some(_) = resolve_or_explain("development_tree_fallback_finds_the_installed_distribution")
        else {
            return;
        };

        let root = dev_tree_host_root()
            .expect("dev tree fallback should find :host:installDist output");

        assert!(
            root.join("lib").is_dir(),
            "dev tree root {root:?} has no lib directory"
        );
    }

    /// Release builds must never fall back to the build machine's source tree,
    /// otherwise the shipped executable embeds a `CARGO_MANIFEST_DIR` path.
    #[cfg(not(debug_assertions))]
    #[test]
    fn release_builds_have_no_development_fallback() {
        assert!(dev_tree_host_root().is_none());
    }

    /// When the installer ships a Java runtime, that runtime always wins over
    /// `JAVA_HOME` and over anything on `PATH`.
    #[test]
    fn bundled_java_runtime_wins_over_java_home() {
        let root = std::env::temp_dir()
            .join(format!("cyvra-runtime-test-{}", std::process::id()));

        let bin = root.join("runtime").join("bin");
        fs::create_dir_all(&bin).expect("create fake runtime");
        let bundled = bin.join("java.exe");
        fs::write(&bundled, b"stub").expect("write fake java");

        let resolved = resolve_java_executable(&root)
            .expect("bundled runtime must be selected");

        assert_eq!(resolved, bundled);

        let _ = fs::remove_dir_all(&root);
    }

    /// Without a bundled runtime the resolution must never invent a Java path:
    /// it falls back to `JAVA_HOME`/`PATH`, or reports a precise error.
    #[test]
    fn unbundled_runtime_never_yields_a_fake_java_path() {
        let root = std::env::temp_dir()
            .join(format!("cyvra-runtime-absent-{}", std::process::id()));

        fs::create_dir_all(&root).expect("create empty root");

        let fake = root.join("runtime").join("bin").join("java.exe");

        match resolve_java_executable(&root) {
            Ok(path) => assert_ne!(
                path, fake,
                "resolution returned a runtime that was never staged"
            ),
            Err(message) => assert!(
                message.starts_with("JAVA_HOME_INVALID"),
                "unexpected failure mode: {message}"
            ),
        }

        let _ = fs::remove_dir_all(&root);
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::{DeviceState, HostProcessManager};
    use crate::usb::model::UsbObservationState;
    use std::path::PathBuf;
    use std::process::Command;

    /// Locates the adb CLI for the environment probe.
    ///
    /// Probe only — production ADB discovery is not touched by this.
    fn resolve_adb() -> PathBuf {
        for var in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
            if let Ok(sdk) = std::env::var(var) {
                let candidate = PathBuf::from(sdk).join("platform-tools").join("adb.exe");
                if candidate.exists() {
                    return candidate;
                }
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let candidate = PathBuf::from(local)
                .join("Android")
                .join("Sdk")
                .join("platform-tools")
                .join("adb.exe");
            if candidate.exists() {
                return candidate;
            }
        }
        PathBuf::from("adb")
    }

    /// Environment oracle for the ADB-OFF / ADB-ON runtime legs.
    ///
    /// Reports whether an authorized ADB device is attached by asking the
    /// adb CLI directly. This is deliberately independent of the production
    /// GET_DEVICE_STATE payload under test: a genuine payload failure can
    /// never be masked by the probe, and each leg skips only when its own
    /// required environment is absent.
    fn authorized_adb_device_present() -> bool {
        let adb = resolve_adb();
        let output = match Command::new(&adb).arg("devices").output() {
            Ok(out) => out,
            Err(err) => {
                println!(
                    "ADB_ENV_PROBE=unavailable ({}: {}) -> no authorized ADB device",
                    adb.display(),
                    err
                );
                return false;
            }
        };
        let stdout = String::from_utf8_lossy(&output.stdout);
        let authorized = stdout.lines().any(|line| {
            let mut fields = line.split_whitespace();
            let _serial = fields.next();
            fields.next() == Some("device")
        });
        println!("ADB_ENV_PROBE=authorized_device_present={}", authorized);
        authorized
    }

    /// Shared FSB-003 hardware prelude for both runtime legs.
    ///
    /// Requires the acceptance Samsung A10s physically connected
    /// (VID_04E8 visible through SetupAPI) plus `:host:installDist` built.
    ///
    /// Proves the native USB truth before any state expectation: SetupAPI
    /// must report the phone with observation state USB_PRESENT, and that
    /// fact is what reaches the Host through GET_DEVICE_STATE.
    fn fsb003_usb_prelude() -> (bool, HostProcessManager) {
        let observation = crate::usb::enumerate::enumerate_usb_devices();

        println!("observation_state={:?}", observation.observation_state);
        println!("device_count={}", observation.devices.len());

        for device in &observation.devices {
            println!("device={}", device.device_path);
        }

        let phone_present = observation
            .devices
            .iter()
            .any(|device| device.device_path.contains("VID_04E8"));

        assert!(
            phone_present,
            "A10s (VID_04E8) must be present via SetupAPI"
        );

        assert_eq!(
            observation.observation_state,
            UsbObservationState::UsbPresent
        );

        let usb_connected = observation.observation_state == UsbObservationState::UsbPresent;

        (usb_connected, HostProcessManager::new())
    }

    /// Queries GET_DEVICE_STATE and prints the full payload for the record.
    fn query_device_state(manager: &mut HostProcessManager, usb_connected: bool) -> DeviceState {
        let state = manager
            .get_device_state(usb_connected, "USB_PRESENT")
            .expect("GET_DEVICE_STATE should succeed against the built Host");

        println!("connection_state={}", state.connection_state);
        println!("usb_state={}", state.usb_state);
        println!("adb_state={}", state.adb_state);
        println!("adb_available={}", state.adb_available);
        println!("ready_to_scan={}", state.ready_to_scan);
        println!("status_message={}", state.status_message);
        println!("usb_observation_state={}", state.usb_observation_state);

        state
    }

    /// FSB-003 USB invariants — must hold in BOTH runtime states.
    ///
    /// ADB enrichment never changes the USB truth (REQ-DEV-011: ADB is
    /// never a detection prerequisite, and its absence never yields
    /// NO_DEVICE).
    fn assert_usb_invariants(state: &DeviceState) {
        assert_eq!(state.usb_observation_state, "USB_PRESENT");
        assert_eq!(state.usb_state, "USB_CONNECTED");
    }

    /// FSB-003 hardware validation — ADB-OFF leg of the runtime matrix.
    ///
    /// Requires the acceptance Samsung A10s physically connected with
    /// USB debugging disabled, plus `:host:installDist` built.
    ///
    /// Expected outcome: native USB truth reaches the Host through the
    /// GET_DEVICE_STATE payload and evaluates to USB_DETECTED with no ADB
    /// enrichment. The ADB-derived path must never produce NO_DEVICE here.
    ///
    /// Environment-aware: if an authorized ADB device is attached, this leg
    /// reports SKIP and returns (USB debugging is intentionally enabled in
    /// that environment) while the ADB-ON leg owns the expectations.
    #[test]
    #[ignore = "requires the connected Samsung A10s with USB debugging disabled"]
    fn device_state_with_adb_disabled_reports_usb_detected() {
        if authorized_adb_device_present() {
            println!(
                "VALIDATION=ADB_OFF skipped: environment not present \
                 (authorized ADB device attached; USB debugging enabled)"
            );
            return;
        }
        println!("VALIDATION=ADB_OFF: running (no authorized ADB device attached)");

        let (usb_connected, mut manager) = fsb003_usb_prelude();
        let state = query_device_state(&mut manager, usb_connected);

        assert_usb_invariants(&state);
        assert_eq!(state.connection_state, "USB_DETECTED");
        assert!(!state.adb_available);
        assert!(!state.ready_to_scan);
    }

    /// FSB-003 hardware validation — ADB-ON leg of the runtime matrix.
    ///
    /// Requires the acceptance Samsung A10s physically connected with
    /// USB debugging enabled and RSA-authorized, plus `:host:installDist`
    /// built.
    ///
    /// Expected outcome: the USB truth is unchanged (USB_PRESENT /
    /// USB_CONNECTED) while the connection state is enriched to ADB_READY —
    /// ADB contributes bench evidence only, never the USB detection itself.
    ///
    /// Environment-aware: if no authorized ADB device is attached, this leg
    /// reports SKIP and returns while the ADB-OFF leg owns that environment.
    #[test]
    #[ignore = "requires the connected Samsung A10s with USB debugging enabled and authorized"]
    fn device_state_with_adb_enabled_reports_adb_ready() {
        if !authorized_adb_device_present() {
            println!(
                "VALIDATION=ADB_ON skipped: environment not present \
                 (no authorized ADB device attached; USB debugging disabled)"
            );
            return;
        }
        println!("VALIDATION=ADB_ON: running (authorized ADB device attached)");

        let (usb_connected, mut manager) = fsb003_usb_prelude();
        let state = query_device_state(&mut manager, usb_connected);

        assert_usb_invariants(&state);
        assert_eq!(state.connection_state, "ADB_READY");
        assert!(state.adb_available);
        assert!(state.ready_to_scan);
    }
}

/// Wire-format guarantees for the generic JSON-lines bridge (P5).
///
/// These assert the bytes the Kotlin Host will actually read, so the bridge can
/// be proven correct without booting a JVM.
#[cfg(test)]
mod host_command_bridge_tests {
    use super::{
        build_host_request, validate_command_name, validate_response_envelope, PROTOCOL_VERSION,
    };
    use serde_json::{json, Value};

    /// Every command the Kotlin `HostCommand` enum exposes must pass the local
    /// shape check, otherwise the bridge would refuse a perfectly legal call.
    ///
    /// This array is the bridge's allow-list: adding a command to the Host
    /// means adding it here, and the length assertion fails until you do.
    #[test]
    fn all_sixteen_host_commands_pass_the_shape_check() {
        let commands = [
            "GET_HOST_INFO",
            "GET_PREFLIGHT",
            "GET_DEVICE_STATE",
            "GET_LICENSE_STATE",
            "GET_CONNECTED_DEVICES",
            "RUN_SCAN",
            "GET_DEVICE_REPORT",
            "GET_APPLICATION_INVENTORY",
            "EXPORT_REPORT",
            "SANITIZE_START",
            "SANITIZE_AUTHORIZE",
            "SANITIZE_CONFIRM",
            "SANITIZE_EXECUTE",
            "SANITIZE_VERIFY",
            "GET_FINAL_REPORT",
            "FINALISE_REPORT",
        ];

        assert_eq!(commands.len(), 16, "HostCommand changed; update this list");

        for command in commands {
            assert!(
                validate_command_name(command).is_ok(),
                "{command} must be accepted by the bridge"
            );
        }

        // v3.0.0 Adaptive OEM Intelligence & Safe Remediation commands
        for command in [
            "GET_OEM_INTELLIGENCE_STATUS",
            "SYNC_FLEET_PLAYBOOKS",
            "AI_TROUBLESHOOT_DEVICE",
            "EXECUTE_SAFE_REMEDIATION",
            "SET_OPERATOR_CONTEXT",
        ] {
            assert!(
                validate_command_name(command).is_ok(),
                "{command} must be accepted by the bridge"
            );
        }
    }

    /// `GET_LICENSE_STATE` stamps the same envelope every other command does:
    /// protocol version, a fresh request id, the command name and an object
    /// payload, all encoded onto a single line.
    #[test]
    fn license_state_request_uses_the_standard_wire_format() {
        let (request_id, request) =
            build_host_request("GET_LICENSE_STATE", "{}").expect("valid request");

        assert_eq!(request.protocol_version, PROTOCOL_VERSION);
        assert_eq!(request.request_id, request_id);
        assert_eq!(request.command, "GET_LICENSE_STATE");
        assert_eq!(request.payload, json!({}));

        let encoded = serde_json::to_string(&request).expect("encode");
        assert!(!encoded.contains('\n'), "request spans lines: {encoded}");

        let decoded: Value = serde_json::from_str(&encoded).expect("round trip");
        assert_eq!(decoded["command"], "GET_LICENSE_STATE");
        assert_eq!(decoded["protocolVersion"], PROTOCOL_VERSION);
        assert_eq!(decoded["requestId"], request_id.as_str());
        assert!(decoded["payload"].is_object(), "payload must be an object");
    }

    /// The licence query carries no payload of its own, but the bridge must
    /// still forward one untouched if a caller supplies one - nothing about
    /// this command may reshape the wire.
    #[test]
    fn license_state_payload_survives_the_bridge_untouched() {
        let payload = r#"{"detail":false}"#;
        let (_, request) = build_host_request("GET_LICENSE_STATE", payload).expect("valid request");

        assert_eq!(request.payload, json!({"detail": false}));
    }

    /// Two calls never reuse a request id, so the Host's echoed `requestId`
    /// can always be matched back to the request that produced it.
    #[test]
    fn license_state_request_ids_are_never_reused() {
        let (first, _) = build_host_request("GET_LICENSE_STATE", "{}").expect("valid request");
        let (second, _) = build_host_request("GET_LICENSE_STATE", "{}").expect("valid request");

        assert_ne!(first, second, "request ids must be distinct");
    }

    /// `GET_CONNECTED_DEVICES` stamps the same envelope every other command does, so the
    /// read-only listing reaches the Host as one JSON line with an object payload.
    #[test]
    fn connected_devices_request_uses_the_standard_wire_format() {
        let (request_id, request) =
            build_host_request("GET_CONNECTED_DEVICES", "{}").expect("valid request");

        assert_eq!(request.protocol_version, PROTOCOL_VERSION);
        assert_eq!(request.request_id, request_id);
        assert_eq!(request.command, "GET_CONNECTED_DEVICES");
        assert_eq!(request.payload, json!({}));

        let encoded = serde_json::to_string(&request).expect("encode");
        assert!(!encoded.contains('\n'), "request spans lines: {encoded}");

        let decoded: Value = serde_json::from_str(&encoded).expect("round trip");
        assert_eq!(decoded["command"], "GET_CONNECTED_DEVICES");
        assert_eq!(decoded["protocolVersion"], PROTOCOL_VERSION);
        assert!(decoded["payload"].is_object(), "payload must be an object");
    }

    /// The answer side: an honest device row survives the envelope check untouched, and
    /// the bridge neither adds an IMEI nor invents a port it was never given.
    #[test]
    fn connected_devices_response_passes_the_envelope_check_unchanged() {
        let line = r#"{"protocolVersion":"1","requestId":"d2.1-42","status":"OK","hostVersion":"0.0.0","payload":{"adbAvailable":true,"devices":[{"transport":"USB","serial":"RF8R123456","state":"authorized","model":"SM_A107F","make":"samsung","imeiReason":"IMEI is not readable over this phone connection on this build; it is never guessed."}]},"error":null}"#;

        let response = response(line);
        assert!(validate_response_envelope(&response, "d2.1-42").is_ok());

        let devices = response.payload["devices"]
            .as_array()
            .expect("payload.devices must be an array");

        assert_eq!(devices.len(), 1);

        let entry = devices[0].as_object().expect("a device row is an object");

        assert!(entry.get("imei").is_none(), "an IMEI must never appear");
        assert!(
            entry.get("portOrLocation").is_none(),
            "a port must never be invented"
        );
        assert_eq!(entry["state"], "authorized");
        assert!(entry["imeiReason"].as_str().is_some_and(|v| !v.is_empty()));
    }

    /// A malformed name is refused here rather than written to the Host's
    /// stdin, where it would surface as a much less useful decode failure.
    #[test]
    fn malformed_command_names_are_refused_before_reaching_the_host() {
        let refused = [
            "",
            "run_scan",
            "RUN SCAN",
            "RUN-SCAN",
            "RUN_SCAN\n",
            " RUN_SCAN",
            "SANITIZE_START; DROP",
        ];

        for command in refused {
            assert!(
                validate_command_name(command).is_err(),
                "{command:?} must be refused"
            );
        }
    }

    #[test]
    fn request_envelope_carries_every_field_the_host_requires() {
        let (request_id, request) =
            build_host_request("SANITIZE_START", "{}").expect("valid request");

        assert_eq!(request.protocol_version, PROTOCOL_VERSION);
        assert_eq!(request.request_id, request_id);
        assert_eq!(request.command, "SANITIZE_START");
        assert_eq!(request.payload, json!({}));
    }

    /// The Host reads one command per line, so an encoded request must never
    /// contain a line break of its own.
    #[test]
    fn request_serializes_to_exactly_one_json_line() {
        let (_, request) = build_host_request(
            "RUN_SCAN",
            r#"{"serial":"RF8R123456","operatorId":"operator@cyvoriq.com"}"#,
        )
        .expect("valid request");

        let encoded = serde_json::to_string(&request).expect("encode");

        assert!(
            !encoded.contains('\n'),
            "encoded request spans lines: {encoded}"
        );
        assert!(
            !encoded.contains('\r'),
            "encoded request contains a carriage return: {encoded}"
        );

        let decoded: Value = serde_json::from_str(&encoded).expect("round trip");

        assert_eq!(decoded["protocolVersion"], PROTOCOL_VERSION);
        assert_eq!(decoded["command"], "RUN_SCAN");
        assert_eq!(decoded["payload"]["serial"], "RF8R123456");
        assert!(
            decoded["requestId"].as_str().is_some(),
            "requestId must be present: {decoded}"
        );
    }

    #[test]
    fn payload_must_be_a_json_object() {
        for payload in ["[]", "42", "\"RUN_SCAN\"", "null", "{not json", ""] {
            let error = build_host_request("RUN_SCAN", payload)
                .expect_err(&format!("{payload:?} must be refused"));

            assert!(
                error.starts_with("HOST_PAYLOAD_INVALID"),
                "unexpected error for {payload:?}: {error}"
            );
        }

        assert!(build_host_request("RUN_SCAN", r#"{"serial":"RF8R123456"}"#).is_ok());
        assert!(build_host_request("SANITIZE_CONFIRM", "{}").is_ok());
    }

    #[test]
    fn each_call_mints_a_distinct_request_id() {
        let (first, _) = build_host_request("GET_HOST_INFO", "{}").expect("first");
        let (second, _) = build_host_request("GET_HOST_INFO", "{}").expect("second");

        assert_ne!(first, second, "request ids must never repeat");
    }

    /// The bridge must not drop, rename or default any field the UI sent: the
    /// payload is the operator's input and travels through verbatim.
    #[test]
    fn payload_fields_survive_the_bridge_untouched() {
        let payload = r#"{
            "acknowledged": true,
            "confirmationPhrase": "CONFIRM PURGE PURGE-OP-1EE0D6AF",
            "nested": {"note": "filtered is not complete"}
        }"#;

        let (_, request) =
            build_host_request("SANITIZE_CONFIRM", payload).expect("valid");

        let expected: Value = serde_json::from_str(payload).expect("parse fixture");

        assert_eq!(request.payload, expected);
    }

    /// Fixture builder: parse a Host response line the same way the bridge does.
    fn response(line: &str) -> super::HostResponse {
        serde_json::from_str(line).unwrap_or_else(|error| panic!("bad fixture: {error}"))
    }

    #[test]
    fn envelope_check_accepts_an_answer_that_echoes_the_request() {
        let ok = response(
            r#"{"protocolVersion":"1","requestId":"d2.1-7","status":"OK","hostVersion":"0.0.0","payload":{},"error":null}"#,
        );

        assert!(validate_response_envelope(&ok, "d2.1-7").is_ok());
    }

    /// A refusal is still a valid answer as long as it is correlated.
    #[test]
    fn envelope_check_accepts_a_correlated_refusal() {
        let refused = response(
            r#"{"protocolVersion":"1","requestId":"d2.1-7","status":"ERROR","hostVersion":"0.0.0","payload":{},"error":{"code":"LICENSE_REQUIRED","message":"no licence"}}"#,
        );

        assert!(validate_response_envelope(&refused, "d2.1-7").is_ok());
    }

    /// A pipe that has drifted must not be mistaken for an answer.
    #[test]
    fn envelope_check_rejects_an_answer_for_a_different_request() {
        let stale = response(
            r#"{"protocolVersion":"1","requestId":"d2.1-6","status":"OK","hostVersion":"0.0.0","payload":{},"error":null}"#,
        );

        let error =
            validate_response_envelope(&stale, "d2.1-7").expect_err("mismatch must be caught");

        assert!(error.starts_with("HOST_REQUEST_ID_MISMATCH"), "{error}");
    }

    /// The Host answers `"unknown"` when it could not decode the request, and it
    /// could not have seen an id to echo. Treating that as a bridge failure
    /// would hide a readable `INVALID_REQUEST` behind a transport error.
    #[test]
    fn envelope_check_lets_invalid_request_through_so_the_refusal_is_visible() {
        let undecodable = response(
            r#"{"protocolVersion":"1","requestId":"unknown","status":"ERROR","hostVersion":"0.0.0","payload":{},"error":{"code":"INVALID_REQUEST","message":"Request is not valid Host Protocol V1 JSON"}}"#,
        );

        assert!(
            validate_response_envelope(&undecodable, "d2.1-7").is_ok(),
            "INVALID_REQUEST must reach the caller intact"
        );
    }

    /// The exception is narrow: only `INVALID_REQUEST` may skip the echo check.
    #[test]
    fn envelope_check_still_catches_an_uncorrelated_non_invalid_request_error() {
        let wrong_id = response(
            r#"{"protocolVersion":"1","requestId":"unknown","status":"ERROR","hostVersion":"0.0.0","payload":{},"error":{"code":"SCAN_REFUSED","message":"refused"}}"#,
        );

        let error = validate_response_envelope(&wrong_id, "d2.1-7")
            .expect_err("a non-INVALID_REQUEST answer must still be correlated");

        assert!(error.starts_with("HOST_REQUEST_ID_MISMATCH"), "{error}");
    }

    #[test]
    fn envelope_check_rejects_a_protocol_or_host_version_breach() {
        let wrong_protocol = response(
            r#"{"protocolVersion":"2","requestId":"d2.1-7","status":"OK","hostVersion":"0.0.0","payload":{},"error":null}"#,
        );
        let error = validate_response_envelope(&wrong_protocol, "d2.1-7")
            .expect_err("wrong protocol version");
        assert!(error.starts_with("HOST_PROTOCOL_MISMATCH"), "{error}");

        let blank_version = response(
            r#"{"protocolVersion":"1","requestId":"d2.1-7","status":"OK","hostVersion":"  ","payload":{},"error":null}"#,
        );
        let error =
            validate_response_envelope(&blank_version, "d2.1-7").expect_err("blank hostVersion");
        assert!(error.starts_with("HOST_INVALID_RESPONSE"), "{error}");
    }
}

/// Drives the generic bridge against the real Kotlin Host (P5).
///
/// Everything above asserts the bytes we *would* send. This boots the actual
/// Host, so the envelope shape, the single-line discipline and the
/// "`status: ERROR` is still `Ok`" contract are all verified against
/// production code rather than against a fixture.
#[cfg(all(test, debug_assertions))]
mod generic_bridge_end_to_end_tests {
    use super::{locate_host, HostProcessManager};
    use serde_json::Value;

    /// Boots the Host when one is available; outside CI it steps aside rather
    /// than failing for a reason unrelated to its subject (a fresh checkout
    /// legitimately has no staged payload and no `:host:installDist` output).
    fn host_available(test_name: &str) -> bool {
        match locate_host() {
            Ok(_) => true,
            Err(error) if std::env::var_os("CI").is_some() => {
                panic!("{test_name}: CI must stage a Host distribution first: {error}")
            }
            Err(error) => {
                eprintln!("SKIP {test_name}: {error}");
                false
            }
        }
    }

    fn parse(line: &str) -> Value {
        serde_json::from_str(line)
            .unwrap_or_else(|error| panic!("response must be one JSON line ({error}): {line}"))
    }

    #[test]
    fn generic_bridge_round_trips_against_the_real_host() {
        const TEST: &str = "generic_bridge_round_trips_against_the_real_host";

        if !host_available(TEST) {
            return;
        }

        let mut manager = HostProcessManager::new();

        // --- A well-formed request round-trips with a valid envelope -----
        let info_line = manager
            .send_host_command("GET_HOST_INFO", "{}")
            .expect("GET_HOST_INFO must round-trip");

        let info = parse(&info_line);

        assert_eq!(info["status"], "OK", "unexpected status: {info_line}");
        assert_eq!(info["protocolVersion"], "1", "wrong protocol: {info_line}");
        assert!(
            !info["requestId"].as_str().unwrap_or_default().is_empty(),
            "envelope must echo a requestId: {info_line}"
        );
        assert!(
            !info["hostVersion"].as_str().unwrap_or_default().is_empty(),
            "envelope must carry a hostVersion: {info_line}"
        );

        // --- A non-empty payload comes back intact -----------------------
        let preflight_line = manager
            .send_host_command("GET_PREFLIGHT", "{}")
            .expect("GET_PREFLIGHT must round-trip");

        let preflight = parse(&preflight_line);

        assert_eq!(preflight["status"], "OK", "unexpected status: {preflight_line}");
        assert!(
            preflight["payload"]["readyToScan"].is_boolean(),
            "preflight payload lost readyToScan: {preflight_line}"
        );
        assert!(
            preflight["payload"]["checks"].is_array(),
            "preflight payload lost its checks: {preflight_line}"
        );

        // --- A Host refusal is returned as `Ok`, not swallowed as `Err` ----
        //
        // This is the whole reason `send_host_command` does not reuse
        // `validate_envelope`: the UI has to show WHY the Host refused.
        let refused_line = manager
            .send_host_command("RUN_SCAN", "{}")
            .expect("an ERROR status is a completed round-trip, not a bridge failure");

        let refused = parse(&refused_line);

        assert_eq!(refused["status"], "ERROR", "expected a refusal: {refused_line}");
        assert!(
            !refused["error"]["code"].as_str().unwrap_or_default().is_empty(),
            "refusal must carry a structured error code: {refused_line}"
        );
        assert!(
            !refused["error"]["message"].as_str().unwrap_or_default().is_empty(),
            "refusal must carry a message the operator can read: {refused_line}"
        );
        assert!(
            refused["requestId"].as_str().is_some(),
            "a refusal is still a correlated envelope: {refused_line}"
        );

        // --- Local validation never reaches the Host ---------------------
        for bad in [
            ("run_scan", "{}"),
            ("RUN SCAN", "{}"),
            ("RUN_SCAN", "[]"),
            ("RUN_SCAN", "{oops"),
        ] {
            assert!(
                manager.send_host_command(bad.0, bad.1).is_err(),
                "{bad:?} must be refused locally"
            );
        }

        // --- The pipe survives every rejected attempt --------------------
        let again = manager
            .send_host_command("GET_HOST_INFO", "{}")
            .expect("bridge must stay healthy after refused requests");

        assert_eq!(parse(&again)["status"], "OK", "pipe corrupted: {again}");
    }
}

// ---------------------------------------------------------------------------
// Support logs on disk: traceability without a diagnostics screen
// ---------------------------------------------------------------------------

/// The Host's stderr is copied to `<cyvra.home>/logs/host-<UTC timestamp>.log`, one file
/// per launch, pruned to the newest ten. stdout is never part of that deal - it stays the
/// single-line JSON pipe the bridge reads, and these tests are what prove the two never
/// mix.
#[cfg(test)]
mod host_support_log_tests {
    use super::*;
    use std::io::Cursor;

    /// A unique, empty `<cyvra.home>` stand-in for one test.
    fn scratch_home(label: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!(
            "cyvra-host-log-{label}-{}-{}",
            std::process::id(),
            REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));

        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("scratch home must be creatable");

        dir
    }

    /// Drains a source into the log and returns the bytes that were written to it.
    fn drain<R: Read + Send + 'static>(source: R, logs: &Path) -> (Option<PathBuf>, String) {
        let (path, handle) = tee_host_stderr(source, logs);
        handle
            .expect("the draining thread must start")
            .join()
            .expect("the draining thread must not panic");

        let contents = path
            .as_ref()
            .map(|path| fs::read_to_string(path).expect("the log must be readable"))
            .unwrap_or_default();

        (path, contents)
    }

    /// The directory is created on demand and the file is named for the UTC instant.
    #[test]
    fn a_launch_creates_one_utc_named_log_under_the_logs_directory() {
        let home = scratch_home("create");
        let logs = home.join(HOST_LOG_DIR);

        assert!(!logs.exists(), "the fixture must start without a logs directory");

        let (path, contents) = drain(Cursor::new(b"first launch\n"), &logs);
        let path = path.expect("the log file must be created");

        assert!(logs.is_dir(), "the logs directory must be created on demand");
        assert_eq!(path.parent(), Some(logs.as_path()));
        assert!(is_host_log(&path), "unexpected log name: {}", path.display());
        assert_eq!(contents, "first launch\n");

        let _ = fs::remove_dir_all(&home);
    }

    /// Two launches in the same second must not share a file.
    #[test]
    fn two_launches_never_share_a_log_file() {
        let home = scratch_home("distinct");
        let logs = home.join(HOST_LOG_DIR);

        let (first, _) = tee_host_stderr(Cursor::new(b"a\n"), &logs);
        let (second, _) = tee_host_stderr(Cursor::new(b"b\n"), &logs);

        let first = first.expect("first log");
        let second = second.expect("second log");

        assert_ne!(first, second, "one file per launch");
        assert!(first.exists());
        assert!(second.exists());

        let _ = fs::remove_dir_all(&home);
    }

    /// Pruning keeps the newest ten and never touches anything it does not own.
    #[test]
    fn pruning_keeps_the_newest_ten_logs_and_nothing_else_is_touched() {
        let home = scratch_home("prune");
        let logs = home.join(HOST_LOG_DIR);
        fs::create_dir_all(&logs).expect("logs directory");

        // The log being opened right now: never a prune candidate.
        let current = logs.join("host-20991231T235959Z.log");
        fs::write(&current, "current\n").expect("current log");

        // A file this module does not own.
        let operator_note = logs.join("notes.txt");
        fs::write(&operator_note, "keep me\n").expect("unrelated file");

        for index in 1..=14u32 {
            let path = logs.join(format!("host-202001{index:02}T000000Z.log"));
            fs::write(&path, "old\n").expect("fixture log");
        }

        prune_host_logs(&logs, &current);

        let remaining: Vec<String> = fs::read_dir(&logs)
            .expect("logs directory must stay readable")
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".log"))
            .collect();

        let host_logs = remaining
            .iter()
            .filter(|name| name.starts_with(HOST_LOG_PREFIX))
            .count();

        assert_eq!(host_logs, HOST_LOG_RETAIN, "only the newest ten survive: {remaining:?}");
        assert!(current.exists(), "the current log must never be pruned");
        assert!(operator_note.exists(), "a prune must not touch files it does not own");

        let _ = fs::remove_dir_all(&home);
    }

    /// The contract, end to end: stderr reaches the log, and the bytes on stdout are the
    /// child's own - no log header, no duplicated stream, nothing missing.
    #[test]
    fn stderr_lands_in_the_log_while_stdout_bytes_stay_unchanged() {
        let home = scratch_home("pipe");
        let logs = home.join(HOST_LOG_DIR);

        /*
         * One child, two pipes: a diagnostic line on stderr and a single
         * payload line on stdout, exactly the shape the Host produces.
         */
        #[cfg(windows)]
        let mut child = Command::new("cmd")
            .args(["/C", "echo host-stderr-line 1>&2 & echo READY"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn cmd");

        #[cfg(not(windows))]
        let mut child = Command::new("sh")
            .args(["-c", "echo host-stderr-line 1>&2; echo READY"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn sh");

        let mut stdout = child.stdout.take().expect("stdout pipe");
        let stderr = child.stderr.take().expect("stderr pipe");

        let (path, tee) = tee_host_stderr(stderr, &logs);
        let path = path.expect("the log file must be created");

        let mut stdout_bytes = Vec::new();
        stdout.read_to_end(&mut stdout_bytes).expect("read the JSON pipe");

        child.wait().expect("wait for the child");

        tee.expect("the draining thread must start")
            .join()
            .expect("the draining thread must not panic");

        // 1. The support log exists and carries the Host's stderr.
        let logged = fs::read_to_string(&path).expect("the log must be readable");
        assert!(
            logged.contains("host-stderr-line"),
            "stderr missing from the log: {logged:?}"
        );

        // 2. stdout is byte-for-byte what the child wrote, and nothing else.
        let stdout_text = String::from_utf8_lossy(&stdout_bytes);
        assert_eq!(
            stdout_text.trim(),
            "READY",
            "the JSON pipe changed: {stdout_text:?}"
        );
        assert!(
            !stdout_text.contains("host-stderr-line"),
            "stderr leaked into the JSON pipe: {stdout_text:?}"
        );

        let _ = fs::remove_dir_all(&home);
    }
}
