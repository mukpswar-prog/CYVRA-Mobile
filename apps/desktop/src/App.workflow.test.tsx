import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const { invokeMock, getVersionMock } = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__CYVRA_BUILD_COMMIT__ = "70afcf7";
  return {
    invokeMock: vi.fn(),
    getVersionMock: vi.fn(),
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: getVersionMock }));

import App from "./App";

function hostEnvelope(
  command: string,
  status: "OK" | "ERROR",
  payload: Record<string, unknown> = {},
  errorMessage?: string,
): string {
  return JSON.stringify({
    protocolVersion: 1,
    requestId: `req-${command}`,
    command,
    status,
    payload,
    error: status === "ERROR" ? { code: "REFUSED", message: errorMessage ?? "Refused" } : null,
  });
}

function verifiedOperatorSession() {
  const now = Date.now();
  const approvedAtUtc = new Date(now - 5 * 60_000).toISOString();
  const expiresAtUtc = new Date(now + 12 * 60 * 60_000).toISOString();
  return {
    activated: true,
    registeredEmailMasked: "op**@orgaano.com",
    shiftValidityHours: 12,
    companyProfile: {
      companyName: "Orgaano Pvt. Ltd.",
      facilityLocation: "Bengaluru Processing Hub",
      branchCode: "BLR-01",
      registrationId: "ISO-27001-99",
    },
    activeShift: {
      approvalRef: "OP-2026-ORGA01",
      companyName: "Orgaano Pvt. Ltd.",
      facilityLocation: "Bengaluru Processing Hub",
      branchCode: "BLR-01",
      registrationId: "ISO-27001-99",
      technicianName: "Rajesh Kumar",
      employeeId: "EMP-1042",
      role: "Senior Diagnostics Technician",
      shiftBatchRef: "SHIFT-A",
      registeredEmailMasked: "op**@orgaano.com",
      approvedAtUtc,
      expiresAtUtc,
    },
    offline: false,
  };
}

describe("App desktop scan-to-seal workflow", () => {
  it("describes the six-stage workflow and actual step unlock rules in Help", async () => {
    getVersionMock.mockResolvedValue("1.1.0");
    invokeMock.mockImplementation(async (cmd: string, args?: { command?: string }) => {
      if (cmd === "operator_get_session") {
        return verifiedOperatorSession();
      }
      if (cmd === "get_host_info") {
        return {
          workstationName: "CYVRA-WS",
          version: "1.1.0",
          connected: true,
          protocolVersion: 1,
          jarPath: "host.jar",
        };
      }
      if (cmd === "get_device_state") {
        return { device: { serial: "RF8R123456" }, raw: "{}" };
      }
      if (cmd === "send_host_command") {
        const hostCmd = args?.command ?? "";
        if (hostCmd === "SET_OPERATOR_CONTEXT") {
          return hostEnvelope("SET_OPERATOR_CONTEXT", "OK", { active: true });
        }
        if (hostCmd === "GET_PREFLIGHT") {
          return hostEnvelope("GET_PREFLIGHT", "OK", { readyToScan: true });
        }
        if (hostCmd === "GET_CONNECTED_DEVICES") {
          return hostEnvelope("GET_CONNECTED_DEVICES", "OK", {
            adbAvailable: true,
            devices: [
              {
                serial: "RF8R123456",
                adbState: "device",
                connectionStatus: "READY_TO_SCAN",
                model: "SM-A525F",
              },
            ],
          });
        }
        if (hostCmd === "GET_LICENSE_STATE") {
          return hostEnvelope("GET_LICENSE_STATE", "OK", { present: true });
        }
      }
      return "{}";
    });

    render(<App />);
    const deviceScanTab = screen.getByRole("button", { name: /^4\s*Device Scan$/i });
    await waitFor(() => expect(deviceScanTab).not.toBeDisabled());
    fireEvent.click(deviceScanTab);

    expect(
      await screen.findByText(
        /The workflow has six stages: Step 1 \(Connect\) is tracked live per slot/i,
      ),
    ).toBeInTheDocument();
  }, 20_000);

  it("pre-fills verified Operator ID on Step 6 (Download) for FINALISE_REPORT and clears sealed state on a new scan", async () => {
    let scanShouldSucceed = true;
    getVersionMock.mockResolvedValue("1.1.0");
    invokeMock.mockImplementation(
      async (cmd: string, args?: { command?: string; payload?: string }) => {
        if (cmd === "operator_get_session") {
          return verifiedOperatorSession();
        }
        if (cmd === "get_host_info") {
          return {
            workstationName: "CYVRA-WS",
            version: "1.1.0",
            connected: true,
            protocolVersion: 1,
            jarPath: "host.jar",
          };
        }
        if (cmd === "get_device_state") {
          return { device: { serial: "RF8R123456" }, raw: "{}" };
        }
        if (cmd === "send_host_command") {
          const hostCmd = args?.command ?? "";
          if (hostCmd === "SET_OPERATOR_CONTEXT") {
            return hostEnvelope("SET_OPERATOR_CONTEXT", "OK", { active: true });
          }
          if (hostCmd === "GET_PREFLIGHT") {
            return hostEnvelope("GET_PREFLIGHT", "OK", { readyToScan: true });
          }
          if (hostCmd === "GET_CONNECTED_DEVICES") {
            return hostEnvelope("GET_CONNECTED_DEVICES", "OK", {
              adbAvailable: true,
              devices: [
                {
                  serial: "RF8R123456",
                  adbState: "device",
                  connectionStatus: "READY_TO_SCAN",
                  model: "SM-A525F",
                },
              ],
            });
          }
          if (hostCmd === "GET_LICENSE_STATE") {
            return hostEnvelope("GET_LICENSE_STATE", "OK", { present: true });
          }
          if (hostCmd === "RUN_SCAN") {
            if (scanShouldSucceed) {
              return hostEnvelope("RUN_SCAN", "OK", {
                sessionUuid: "11111111-2222-4333-8444-555555555555",
                enumerationCompleteness: "COMPLETE",
              });
            }
            return hostEnvelope("RUN_SCAN", "ERROR", {}, "Device disconnected mid-scan");
          }
          if (hostCmd === "FINALISE_REPORT") {
            const parsed = JSON.parse(args?.payload ?? "{}") as { operatorId?: string };
            return hostEnvelope("FINALISE_REPORT", "OK", {
              operatorId: parsed.operatorId,
              sealDigest: "sha256-deadbeefcafe",
              reportJsonPath: "C:\\cyvra\\reports\\final-report.json",
              zipPath: "C:\\cyvra\\reports\\final-report.zip",
            });
          }
        }
        return "{}";
      },
    );

    render(<App />);
    const deviceScanTab = screen.getByRole("button", { name: /^4\s*Device Scan$/i });
    await waitFor(() => expect(deviceScanTab).not.toBeDisabled());
    fireEvent.click(deviceScanTab);

    // Wait for host connection and serial adoption so "Scan phone" is enabled
    const runScanBtn = await screen.findByText("Scan phone");
    await waitFor(() => expect(runScanBtn).not.toBeDisabled());

    // Run initial scan using verified shift operator
    fireEvent.click(runScanBtn);

    // Wait for scan completion and navigate to Step 6 (Download)
    await screen.findByText("11111111-2222-4333-8444-555555555555");
    const downloadStepTab = screen
      .getByText("Download", { selector: ".stage-tab-label" })
      .closest("button")!;
    fireEvent.click(downloadStepTab);

    // On Step 6, verified operator from Step 1 is pre-populated and Finalise is ready
    const finaliseBtn = screen.getByText("Finalise and seal the report");
    const step6OperatorInput = screen.getByPlaceholderText(
      /Name or ID of the authorising operator/i,
    );
    expect(step6OperatorInput).toHaveValue("Rajesh Kumar (EMP-1042)");
    expect(finaliseBtn).not.toBeDisabled();

    // Seal the report
    fireEvent.click(finaliseBtn);

    expect(await screen.findByText("sha256-deadbeefcafe")).toBeInTheDocument();

    // Now return to Step 2 (Scan) and run a subsequent scan that fails:
    // the previous scan's sealed report digest must be cleared immediately.
    scanShouldSucceed = false;
    const scanStepTab = screen
      .getByText("Scan", { selector: ".stage-tab-label" })
      .closest("button")!;
    fireEvent.click(scanStepTab);

    const runScanAgainBtn = screen.getByText("Scan phone");
    fireEvent.click(runScanAgainBtn);

    expect(await screen.findByText(/Device disconnected mid-scan/i)).toBeInTheDocument();

    expect(screen.queryByText("sha256-deadbeefcafe")).not.toBeInTheDocument();
  }, 45_000);

  it("renders concise H/W SCN, App SCN, SAN, VER headers, separate per-device Download Report buttons, and independent multi-device controls", async () => {
    const sentCommands: Array<{ command: string; payload: Record<string, unknown> }> = [];

    getVersionMock.mockResolvedValue("0.1.0");
    invokeMock.mockImplementation(
      async (cmd: string, args?: { command?: string; payload?: string }) => {
        if (cmd === "operator_get_session") {
          return verifiedOperatorSession();
        }
        if (cmd === "get_host_info") {
          return {
            connected: true,
            protocolVersion: "1.0",
            requestId: "init-1",
            hostVersion: "0.1.0",
          };
        }
        if (cmd === "get_device_state") {
          return {
            connectionState: "READY",
            usbState: "CONNECTED",
            adbState: "AUTHORIZED",
            adbAvailable: true,
            readyToScan: true,
            statusMessage: "Ready",
            operatorActionRequired: null,
            device: { serial: "RF8R123456", state: "device", model: "Pixel_7" },
          };
        }
        if (cmd === "send_host_command") {
          const hostCmd = args?.command ?? "";
          const parsedPayload = JSON.parse(args?.payload ?? "{}") as Record<string, unknown>;
          sentCommands.push({ command: hostCmd, payload: parsedPayload });

          if (hostCmd === "SET_OPERATOR_CONTEXT") {
            return hostEnvelope("SET_OPERATOR_CONTEXT", "OK", { active: true });
          }

          if (hostCmd === "GET_PREFLIGHT") {
            return hostEnvelope("GET_PREFLIGHT", "OK", { readyToScan: true });
          }
          if (hostCmd === "GET_CONNECTED_DEVICES") {
            return hostEnvelope("GET_CONNECTED_DEVICES", "OK", {
              adbAvailable: true,
              devices: [
                { serial: "RF8R123456", state: "authorized", model: "Pixel 7", make: "Google" },
                { serial: "RF8R999888", state: "authorized", model: "Galaxy S23", make: "Samsung" },
              ],
            });
          }
          if (hostCmd === "GET_LICENSE_STATE") {
            return hostEnvelope("GET_LICENSE_STATE", "OK", {
              present: true,
              status: "VALID",
              scansRemaining: 48,
            });
          }
          if (hostCmd === "RUN_SCAN") {
            const serial = String(parsedPayload.serial ?? "RF8R123456");
            return hostEnvelope("RUN_SCAN", "OK", {
              sessionUuid:
                serial === "RF8R123456"
                  ? "11111111-2222-4333-8444-555555555555"
                  : "99999999-2222-4333-8444-555555555555",
              serial,
              enumerationCompleteness: "COMPLETE",
              packageCount: serial === "RF8R123456" ? 12 : 24,
            });
          }
          if (hostCmd === "GET_APPLICATION_INVENTORY") {
            const serial = String(parsedPayload.serial ?? "RF8R123456");
            return hostEnvelope("GET_APPLICATION_INVENTORY", "OK", {
              sessionUuid:
                serial === "RF8R123456"
                  ? "11111111-2222-4333-8444-555555555555"
                  : "99999999-2222-4333-8444-555555555555",
              enumerationCompleteness: "COMPLETE",
              packageCount: serial === "RF8R123456" ? 12 : 24,
              packages: [],
            });
          }
          if (hostCmd === "EXPORT_REPORT") {
            const serial = String(parsedPayload.serial ?? "RF8R123456");
            return hostEnvelope("EXPORT_REPORT", "OK", {
              reportJsonPath: `C:\\cyvra\\reports\\${serial}\\report.json`,
              reportMarkdownPath: `C:\\cyvra\\reports\\${serial}\\report.md`,
              manifestPath: `C:\\cyvra\\reports\\${serial}\\manifest.json`,
            });
          }
        }
        return "{}";
      },
    );

    render(<App />);
    const deviceScanTab = screen.getByRole("button", { name: /^4\s*Device Scan$/i });
    await waitFor(() => expect(deviceScanTab).not.toBeDisabled());
    fireEvent.click(deviceScanTab);

    // Verify exact concise column headers and absence of Model / Make and Down-load columns
    expect((await screen.findAllByText("Hardware")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Applications").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Sanitization").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Verification").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Report").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("Model / Make")).not.toBeInTheDocument();
    expect(screen.queryByText(/Down-\s*load/i)).not.toBeInTheDocument();

    // Initially, both CYVRA.01 and CYVRA.02 have their own Download Report button disabled
    const slot1DownloadBtn = await screen.findByLabelText(
      "Download Report for CYVRA.01",
      {},
      { timeout: 10_000 },
    );
    const slot2DownloadBtn = await screen.findByLabelText(
      "Download Report for CYVRA.02",
      {},
      { timeout: 10_000 },
    );
    expect(slot1DownloadBtn).toBeDisabled();
    expect(slot2DownloadBtn).toBeDisabled();

    // Trigger Hardware Scan directly from CYVRA.01 row
    const slot1HwScanBtn = screen.getByLabelText(/CYVRA\.01 Hardware Scan:/i);
    await waitFor(() => expect(slot1HwScanBtn).not.toBeDisabled(), { timeout: 10_000 });
    fireEvent.click(slot1HwScanBtn);

    // CYVRA.01 Download Report becomes enabled while CYVRA.02 remains disabled
    await waitFor(() => expect(slot1DownloadBtn).not.toBeDisabled(), { timeout: 10_000 });
    expect(slot2DownloadBtn).toBeDisabled();

    // Trigger Hardware Scan directly from CYVRA.02 row
    const slot2HwScanBtn = screen.getByLabelText(/CYVRA\.02 Hardware Scan:/i);
    fireEvent.click(slot2HwScanBtn);

    // Both CYVRA.01 and CYVRA.02 now have independent Download Report buttons enabled
    await waitFor(() => expect(slot2DownloadBtn).not.toBeDisabled(), { timeout: 10_000 });
    expect(slot1DownloadBtn).not.toBeDisabled();

    // Download Report for CYVRA.01 specifically passes serial RF8R123456
    fireEvent.click(slot1DownloadBtn);
    await waitFor(
      () =>
        expect(
          sentCommands.some(
            (entry) => entry.command === "EXPORT_REPORT" && entry.payload.serial === "RF8R123456",
          ),
        ).toBe(true),
      { timeout: 10_000 },
    );

    // Open Workstation Licence and Operator dialog from header pill
    const licenseBtn = screen.getByLabelText(/Open Workstation Licence and Operator dialog/i);
    fireEvent.click(licenseBtn);
    expect(await screen.findByText(/Workstation Licence & Operator Identity/i)).toBeInTheDocument();

    // Click "Enter New Licence Key / Sign In" to open activation dialog
    const enterKeyBtn = screen.getByText("Enter New Licence Key / Sign In");
    fireEvent.click(enterKeyBtn);
    expect(await screen.findByText(/Workstation User ID & Serial Key/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Registered User ID (email)")).toBeInTheDocument();
    expect(screen.getByLabelText("Licence Key")).toBeInTheDocument();
  }, 45_000);

  it("supports simultaneous in-flight scans across devices and gates SANITIZE_CONFIRM on both H/W SCN and App SCN", async () => {
    const sentCommands: Array<{ command: string; payload: Record<string, unknown> }> = [];
    const scan1Deferred: { resolve?: (val: string) => void } = {};

    getVersionMock.mockResolvedValue("0.1.0");
    invokeMock.mockImplementation(
      async (cmd: string, args?: { command?: string; payload?: string }) => {
        if (cmd === "operator_get_session") {
          return verifiedOperatorSession();
        }
        if (cmd === "get_host_info") {
          return {
            connected: true,
            protocolVersion: "1.0",
            requestId: "init-1",
            hostVersion: "0.1.0",
          };
        }
        if (cmd === "get_device_state") {
          return {
            connectionState: "READY",
            usbState: "CONNECTED",
            adbState: "AUTHORIZED",
            adbAvailable: true,
            readyToScan: true,
            statusMessage: "Ready",
            operatorActionRequired: null,
            device: { serial: "RF8R123456", state: "device", model: "Pixel_7" },
          };
        }
        if (cmd === "send_host_command") {
          const hostCmd = args?.command ?? "";
          const parsedPayload = JSON.parse(args?.payload ?? "{}") as Record<string, unknown>;
          sentCommands.push({ command: hostCmd, payload: parsedPayload });

          if (hostCmd === "GET_PREFLIGHT") {
            return hostEnvelope("GET_PREFLIGHT", "OK", { readyToScan: true });
          }
          if (hostCmd === "GET_CONNECTED_DEVICES") {
            return hostEnvelope("GET_CONNECTED_DEVICES", "OK", {
              adbAvailable: true,
              devices: [
                { serial: "RF8R123456", state: "authorized", model: "Pixel 7", make: "Google" },
                { serial: "RF8R999888", state: "authorized", model: "Galaxy S23", make: "Samsung" },
              ],
            });
          }
          if (hostCmd === "GET_LICENSE_STATE") {
            return hostEnvelope("GET_LICENSE_STATE", "OK", {
              present: true,
              status: "VALID",
              scansRemaining: 10,
            });
          }
          if (hostCmd === "RUN_SCAN") {
            const serial = String(parsedPayload.serial ?? "");
            if (serial === "RF8R123456") {
              // Hold Device 1 scan in-flight so Device 2 can be launched concurrently
              return await new Promise<string>((resolve) => {
                scan1Deferred.resolve = resolve;
              });
            }
            return hostEnvelope("RUN_SCAN", "OK", {
              sessionUuid: "99999999-2222-4333-8444-555555555555",
              serial,
              enumerationCompleteness: "COMPLETE",
              packageCount: 24,
              hwReportGenerated: true,
              pdfPath: "C:\\Users\\User\\Downloads\\CYVRA\\CYVRA_001_RF8R999888-99999999_HW_SCAN_20261024-210000.pdf",
            });
          }
          if (hostCmd === "GET_APPLICATION_INVENTORY") {
            const serial = String(parsedPayload.serial ?? "");
            return hostEnvelope("GET_APPLICATION_INVENTORY", "OK", {
              sessionUuid:
                serial === "RF8R123456"
                  ? "11111111-2222-4333-8444-555555555555"
                  : "99999999-2222-4333-8444-555555555555",
              enumerationCompleteness: "COMPLETE",
              packageCount: 24,
              packages: [],
              appReportGenerated: true,
              pdfPath: "C:\\Users\\User\\Downloads\\CYVRA\\CYVRA_002_RF8R999888-99999999_APP_SCAN_20261024-210001.pdf",
            });
          }
          if (hostCmd === "SANITIZE_START") {
            const serial = String(parsedPayload.serial ?? "");
            return hostEnvelope("SANITIZE_START", "OK", {
              serial,
              step2PhraseRequired: `SANITIZE ${serial}`,
            });
          }
          if (hostCmd === "SANITIZE_AUTHORIZE") {
            const serial = String(parsedPayload.serial ?? "");
            return hostEnvelope("SANITIZE_AUTHORIZE", "OK", {
              serial,
              workflowMode: "CONSOLIDATED_SANITIZE_AUTHORIZE",
              executionStatus: "EXECUTION_SUCCEEDED",
              verificationCompleted: true,
              sanitizationAuditReportGenerated: true,
              sessionDisconnected: true,
              pdfPath: `C:\\Users\\User\\Downloads\\CYVRA\\CYVRA_003_${serial}-99999999_SANITIZATION_AUDIT_20261024-210002.pdf`,
            });
          }
        }
        return "{}";
      },
    );

    render(<App />);
    const deviceScanTab2 = screen.getByRole("button", { name: /^4\s*Device Scan$/i });
    await waitFor(() => expect(deviceScanTab2).not.toBeDisabled());
    fireEvent.click(deviceScanTab2);

    await screen.findByText(/LICENCE: ACTIVE/i, {}, { timeout: 10_000 });
    // Expand CYVRA.02 row to reveal per-device action buttons
    const slot2Row = (await screen.findAllByText("CYVRA.02"))[0];
    fireEvent.click(slot2Row);
    const slot2SanConfirmBtn = await screen.findByLabelText("Sanitize Device for CYVRA.02", {}, { timeout: 10_000 });
    const slot1HwBtn = screen.getByLabelText(/CYVRA\.01 Hardware Scan:/i);
    const slot2HwBtn = screen.getByLabelText(/CYVRA\.02 Hardware Scan:/i);

    await waitFor(() => expect(slot1HwBtn).not.toBeDisabled(), { timeout: 10_000 });
    expect(slot2SanConfirmBtn).toBeDisabled();

    // 1. Start Hardware Scan on CYVRA.01 (remains in flight)
    fireEvent.click(slot1HwBtn);
    await waitFor(() => expect(scan1Deferred.resolve).toBeDefined(), { timeout: 10_000 });

    // 2. While CYVRA.01 is scanning in flight, CYVRA.02 Hardware Scan must NOT be disabled!
    expect(slot2HwBtn).not.toBeDisabled();
    fireEvent.click(slot2HwBtn);

    // CYVRA.02 completes out-of-order while CYVRA.01 is still in flight
    const slot2DownloadBtn = screen.getByLabelText("Download Report for CYVRA.02");
    await waitFor(() => expect(slot2DownloadBtn).not.toBeDisabled(), { timeout: 10_000 });

    // Sanitize Device for CYVRA.02 is still disabled until Application Scan also completes
    expect(slot2SanConfirmBtn).toBeDisabled();

    // 3. Run Application Scan on CYVRA.02
    const slot2AppBtn = screen.getByLabelText(/CYVRA\.02 Application Scan:/i);
    fireEvent.click(slot2AppBtn);

    // Once both Hardware Scan and Application Scan have completed for CYVRA.02, Sanitize Device for CYVRA.02 becomes enabled
    await waitFor(() => expect(slot2SanConfirmBtn).not.toBeDisabled(), { timeout: 10_000 });

    // 4. Click Sanitize Device for CYVRA.02 and verify consolidated SANITIZE_AUTHORIZE is sent for RF8R999888
    fireEvent.click(slot2SanConfirmBtn);
    await waitFor(
      () =>
        expect(
          sentCommands.some(
            (c) =>
              c.command === "SANITIZE_AUTHORIZE" &&
              c.payload.serial === "RF8R999888" &&
              c.payload.consolidated === true &&
              c.payload.confirmationPhrase === "SANITIZE RF8R999888",
          ),
        ).toBe(true),
      { timeout: 10_000 },
    );

    // 5. Resolve CYVRA.01's in-flight scan and verify it completes cleanly
    scan1Deferred.resolve?.(
      hostEnvelope("RUN_SCAN", "OK", {
        sessionUuid: "11111111-2222-4333-8444-555555555555",
        serial: "RF8R123456",
        enumerationCompleteness: "COMPLETE",
        packageCount: 12,
        hwReportGenerated: true,
      }),
    );
    const slot1DownloadBtn = screen.getByLabelText("Download Report for CYVRA.01");
    await waitFor(() => expect(slot1DownloadBtn).not.toBeDisabled(), { timeout: 10_000 });
  }, 45_000);

  it("provides 7-page v3.0.0 navigation (Operator & Company, Setup Guide + AI, Pre-Check OEM, Device Scan, Erase & Verify, Physical Check, Credit Ledger) with tooltips and zero bleed", async () => {
    const sentCommands: Array<{ command: string; payload: Record<string, unknown> }> = [];

    getVersionMock.mockResolvedValue("3.0.0");
    invokeMock.mockImplementation(
      async (cmd: string, args?: { command?: string; payload?: string }) => {
        if (cmd === "operator_get_session") {
          return verifiedOperatorSession();
        }
        if (cmd === "get_host_info") {
          return {
            connected: true,
            protocolVersion: "1.0",
            requestId: "init-300",
            hostVersion: "3.0.0",
          };
        }
        if (cmd === "get_device_state") {
          return {
            connectionState: "READY",
            usbState: "CONNECTED",
            adbState: "AUTHORIZED",
            adbAvailable: true,
            readyToScan: true,
            statusMessage: "Ready",
            operatorActionRequired: null,
            device: { serial: "R9BN3015NQJ", state: "device", model: "SM_A107F" },
          };
        }
        if (cmd === "send_host_command") {
          const hostCmd = args?.command ?? "";
          const parsedPayload = JSON.parse(args?.payload ?? "{}") as Record<string, unknown>;
          sentCommands.push({ command: hostCmd, payload: parsedPayload });

          if (hostCmd === "GET_PREFLIGHT") {
            return hostEnvelope("GET_PREFLIGHT", "OK", { readyToScan: true });
          }
          if (hostCmd === "GET_CONNECTED_DEVICES") {
            return hostEnvelope("GET_CONNECTED_DEVICES", "OK", {
              adbAvailable: true,
              devices: [
                {
                  serial: "R9BN3015NQJ",
                  state: "authorized",
                  model: "SM_A107F",
                  make: "samsung",
                  opaqueReference: "DEV-6101A913",
                },
                {
                  serial: "AEFAWOYLEME6HI8T",
                  state: "authorized",
                  model: "CPH2693",
                  make: "OPPO",
                  opaqueReference: "DEV-B9E493F7",
                },
              ],
            });
          }
          if (hostCmd === "GET_LICENSE_STATE") {
            return hostEnvelope("GET_LICENSE_STATE", "OK", {
              present: true,
              status: "VALID",
              scansRemaining: 5,
            });
          }
          if (hostCmd === "RUN_SCAN") {
            const serial = String(parsedPayload.serial ?? "");
            return hostEnvelope("RUN_SCAN", "OK", {
              sessionUuid: `sess-${serial}`,
              serial,
              enumerationCompleteness: "FILTERED",
              effectiveCompleteness: "COMPLETE",
              s2EnumerationCompleteness: "COMPLETE",
              packageCount: 418,
            });
          }
          if (hostCmd === "GET_OEM_INTELLIGENCE_STATUS") {
            return hostEnvelope("GET_OEM_INTELLIGENCE_STATUS", "OK", {
              engineVersion: "3.0.0",
              catalogVersion: "3.0.0-seed.1",
              signedStrategyCount: 16,
              learnedRuleCount: 4,
              totalVerifiedRuns: 12,
              totalSelfHealedCount: 2,
              fleetPlaybookVersion: "fleet-v3.0.0-6",
              zeroPiiEnforced: true,
              offlineReady: true,
              predictions: [],
              recentHealingEvents: [],
            });
          }
          if (hostCmd === "AI_TROUBLESHOOT_DEVICE") {
            return hostEnvelope("AI_TROUBLESHOOT_DEVICE", "OK", {
              serial: parsedPayload.serial ?? "AEFAWOYLEME6HI8T",
              headline: "OEM USB Security Toggle Required (ColorOS V16.0.0)",
              plainEnglishRootCause: "ColorOS blocks USB Device Owner enrollment until Disable permission monitoring is enabled.",
              oemMenuPath: "Settings → System & update → Developer options",
              stepByStepFix: [
                "Open Developer Options on the phone.",
                "Turn ON Disable permission monitoring.",
              ],
              confidencePercent: 96,
              source: "LOCAL_EXPERT_ENGINE",
              safeActions: [
                {
                  actionId: "OPEN_DEV_OPTIONS",
                  label: "Open Developer Options on Phone",
                  tooltip: "Opens Developer Options directly on this phone.",
                },
              ],
            });
          }
          if (hostCmd === "SANITIZE_CHECK_PREREQUISITES") {
            const serial = String(parsedPayload.serial ?? "");
            return hostEnvelope("SANITIZE_CHECK_PREREQUISITES", "OK", {
              serial,
              manufacturer: serial === "R9BN3015NQJ" ? "samsung" : "OPPO",
              model: serial === "R9BN3015NQJ" ? "SM-A107F" : "CPH2693",
              androidVersion: serial === "R9BN3015NQJ" ? "11" : "16",
              apiLevel: serial === "R9BN3015NQJ" ? 30 : 36,
              oemSkin: serial === "R9BN3015NQJ" ? "Samsung One UI" : "ColorOS V16.0.0",
              oemFamilyDisplay: serial === "R9BN3015NQJ" ? "Samsung One UI" : "OPPO / OnePlus / Realme (ColorOS)",
              mlStrategyTitle: "Auto-Clear Non-FRP 3rd-Party App Accounts + Enroll",
              mlConfidencePercent: 96,
              mlRationale: "Matched via ML similarity (96% OS/OEM match).",
              agentInstalled: true,
              agentVersion: "3.0.0",
              deviceOwnerActive: false,
              deviceAdminActive: false,
              accountCount: serial === "R9BN3015NQJ" ? 0 : 7,
              accountProviders: serial === "R9BN3015NQJ" ? [] : ["Google (3)", "Telegram (1)"],
              frpAccountCount: serial === "R9BN3015NQJ" ? 0 : 3,
              frpAccountProviders: serial === "R9BN3015NQJ" ? [] : ["Google (3)"],
              thirdPartyAccountCount: serial === "R9BN3015NQJ" ? 0 : 4,
              thirdPartyAccountProviders: serial === "R9BN3015NQJ" ? [] : ["Telegram (1)", "WPS Office (1)"],
              secondaryUserCount: 0,
              canAutoProvisionDeviceOwner: serial === "R9BN3015NQJ",
              silentWipeReady: false,
              assistedResetAvailable: true,
              blockers: [],
              oemGuidance: ["Zero-touch ready when 0 FRP accounts exist."],
            });
          }
          if (hostCmd === "GET_CHECKLIST") {
            return hostEnvelope("GET_CHECKLIST", "OK", {
              expectedCount: 1,
              outcomes: ["PASS", "DEFECT_OBSERVED", "NOT_APPLICABLE", "NOT_PERFORMED"],
              checks: [
                {
                  id: "PHY-001",
                  domain: "Physical Casing",
                  item: "Enclosure and Chassis Integrity",
                  priority: "P1",
                  whyNotAutomatable: "Physical visual check.",
                },
              ],
              progress: { expectedCount: 1, answeredCount: 0, complete: false },
            });
          }
          if (hostCmd === "RECORD_CHECKLIST") {
            return hostEnvelope("RECORD_CHECKLIST", "OK", {
              checklistId: "CHK-300",
              recordedAt: "2026-12-16T06:00:00Z",
              attestationReportGenerated: true,
              attestationPdfPath: "C:\\Users\\User\\Downloads\\CYVRA\\CYVRA_004_DEV-6101A913_OPERATOR_ATTESTATION.pdf",
              attestationPdfFileName: "CYVRA_004_DEV-6101A913_OPERATOR_ATTESTATION.pdf",
              attestationPdfSha256: "abcdef0123456789abcdef0123456789",
              progress: { expectedCount: 1, answeredCount: 1, complete: true },
            });
          }
        }
        return "{}";
      },
    );

    render(<App />);

    // 1. Lands on Step 1 (Operator & Company) showing verified 12-hour shift, then opens Step 3 (Pre-Check OEM)
    expect(await screen.findByText(/Operator & Company Authorization/i, {}, { timeout: 10_000 })).toBeInTheDocument();
    expect((await screen.findAllByText(/OP-2026-ORGA01/i, {}, { timeout: 10_000 })).length).toBeGreaterThanOrEqual(1);

    // Verify all 7 top-level navigation tabs carry plain-English hover tooltips (title)
    const navButtons = [
      /^1\s*Operator & Company/i,
      /^2\s*Setup Guide$/i,
      /^3\s*Pre-Check \(OEM\)/i,
      /^4\s*Device Scan$/i,
      /^5\s*Erase & Verify/i,
      /^6\s*Physical Check/i,
      /^7\s*Credit Ledger$/i,
    ];
    for (const pattern of navButtons) {
      const btn = screen.getByRole("button", { name: pattern });
      expect(btn.getAttribute("title")).toBeTruthy();
    }

    // Open Step 3 (Pre-Check OEM) and verify all connected phones in parallel
    fireEvent.click(screen.getByRole("button", { name: /^3\s*Pre-Check \(OEM\)/i }));
    expect(await screen.findByText(/OEM Verification & Readiness Pre-Check/i, {}, { timeout: 10_000 })).toBeInTheDocument();
    const verifyAllBtn = await screen.findByRole("button", { name: /Verify All Connected \(2\)/i }, { timeout: 10_000 });
    fireEvent.click(verifyAllBtn);
    expect((await screen.findAllByText(/96%/i, {}, { timeout: 10_000 })).length).toBeGreaterThanOrEqual(1);

    // 2. Step 2: Setup Guide + Self-Learning AI Troubleshooting Copilot
    fireEvent.click(screen.getByRole("button", { name: /^2\s*Setup Guide$/i }));
    expect(await screen.findByText(/Universal Android Setup Guide & Self-Learning AI Assistant/i, {}, { timeout: 10_000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ask CYVRA AI/i }));
    expect(await screen.findByText(/OEM USB Security Toggle Required/i, {}, { timeout: 10_000 })).toBeInTheDocument();

    // 3. Step 4: Device Scan — Parallel Scan All (2) & Step 4 removed
    fireEvent.click(screen.getByRole("button", { name: /^4\s*Device Scan$/i }));
    await screen.findByText("Scan All (2)", {}, { timeout: 10_000 });
    expect(screen.queryByText(/Device sanitization & universal reset/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Scan All (2)"));
    await waitFor(
      () => {
        const scanned = sentCommands
          .filter((c) => c.command === "RUN_SCAN")
          .map((c) => c.payload.serial);
        expect(scanned).toContain("R9BN3015NQJ");
        expect(scanned).toContain("AEFAWOYLEME6HI8T");
      },
      { timeout: 10_000 },
    );

    // 4. Step 5: Erase & Verify isolates per-device state cleanly (CYVRA.02 vs CYVRA.01)
    fireEvent.click(screen.getByRole("button", { name: /^5\s*Erase & Verify/i }));
    expect(
      await screen.findByText(/Sanitization & Multi-OEM Control Center/i, {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/3 FRP Account\(s\): Google \(3\)/i, {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/ACTION REQUIRED FROM OPERATOR \(CYVRA\.02\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /CYVRA\.01/i }));
    expect(await screen.findByText(/0 FRP Accounts \(Clean\)/i, {}, { timeout: 10_000 })).toBeInTheDocument();

    // 5. Step 6: Physical Check (Optional) — defect note + stamped PDF + NO duplicate Set Operator button
    fireEvent.click(screen.getByRole("button", { name: /^6\s*Physical Check/i }));
    expect(await screen.findByText(/Optional Workflow/i, {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.queryByText(/Set Operator/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Active Technician/i)).not.toBeInTheDocument();
    const noteInput = await screen.findByLabelText("Observation note for PHY-001", {}, { timeout: 10_000 });
    fireEvent.change(noteInput, { target: { value: "Minor hairline scratch on back cover" } });
    fireEvent.click(screen.getByTitle("Mark PHY-001 as PASS"));
    fireEvent.click(screen.getByLabelText("Record Attestation for CYVRA.01"));

    await waitFor(
      () =>
        expect(
          sentCommands.some(
            (c) =>
              c.command === "RECORD_CHECKLIST" &&
              JSON.stringify(c.payload).includes("Minor hairline scratch on back cover"),
          ),
        ).toBe(true),
      { timeout: 10_000 },
    );
    expect(await screen.findByText(/Download Attested PDF Report/i, {}, { timeout: 10_000 })).toBeInTheDocument();
  }, 45_000);

  it("enforces Step 1 Company Email OTP gate before unlocking Steps 3-6, pushes SET_OPERATOR_CONTEXT to Host, and re-locks on End Shift", async () => {
    const sentCommands: Array<{ command: string; payload: Record<string, unknown> }> = [];
    const otpRequestInputs: unknown[] = [];

    getVersionMock.mockResolvedValue("3.0.0");
    invokeMock.mockImplementation(
      async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "operator_get_session") {
          return {
            activated: true,
            registeredEmailMasked: "op**@orgaano.com",
            shiftValidityHours: 12,
            companyProfile: {
              companyName: "",
              facilityLocation: "",
              branchCode: "",
              registrationId: "",
            },
            activeShift: null,
            offline: false,
          };
        }
        if (cmd === "operator_request_otp") {
          otpRequestInputs.push(args?.input);
          return {
            challengeId: "chl-001",
            registeredEmailMasked: "op**@orgaano.com",
            expiresAtUtc: new Date(Date.now() + 10 * 60_000).toISOString(),
            delivery: "resend",
            message: "Approval OTP emailed to op**@orgaano.com",
            devCode: null,
          };
        }
        if (cmd === "operator_verify_otp") {
          return {
            approved: true,
            shift: verifiedOperatorSession().activeShift,
          };
        }
        if (cmd === "operator_end_shift") {
          return true;
        }
        if (cmd === "get_host_info") {
          return {
            connected: true,
            protocolVersion: "1.0",
            requestId: "init-gate",
            hostVersion: "3.0.0",
          };
        }
        if (cmd === "get_device_state") {
          return { device: null, raw: "{}" };
        }
        if (cmd === "send_host_command") {
          const hostCmd = String(args?.command ?? "");
          const parsedPayload = JSON.parse(String(args?.payload ?? "{}")) as Record<string, unknown>;
          sentCommands.push({ command: hostCmd, payload: parsedPayload });
          if (hostCmd === "SET_OPERATOR_CONTEXT") {
            return hostEnvelope("SET_OPERATOR_CONTEXT", "OK", { active: !parsedPayload.clear });
          }
          if (hostCmd === "GET_PREFLIGHT") {
            return hostEnvelope("GET_PREFLIGHT", "OK", { readyToScan: true });
          }
          if (hostCmd === "GET_CONNECTED_DEVICES") {
            return hostEnvelope("GET_CONNECTED_DEVICES", "OK", { adbAvailable: true, devices: [] });
          }
          if (hostCmd === "GET_LICENSE_STATE") {
            return hostEnvelope("GET_LICENSE_STATE", "OK", { present: true, scansRemaining: 10 });
          }
        }
        return "{}";
      },
    );

    render(<App />);

    // 1. Before OTP approval: Steps 3–6 MUST be disabled, while Steps 1, 2, 7 stay open
    expect(await screen.findByText(/Workstation Bench Locked Pending Company Email OTP Approval/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^1\s*Operator & Company/i })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /^2\s*Setup Guide$/i })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /^7\s*Credit Ledger$/i })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /^3\s*.*Pre-Check \(OEM\)/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^4\s*.*Device Scan$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^5\s*.*Erase & Verify/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^6\s*.*Physical Check/i })).toBeDisabled();

    // 2. Fill customer company details + technician details and request OTP
    fireEvent.change(screen.getByLabelText(/Company Legal Name/i, { selector: "input" }), {
      target: { value: "Orgaano Pvt. Ltd." },
    });
    fireEvent.change(screen.getByLabelText(/Facility \/ Site Location/i, { selector: "input" }), {
      target: { value: "Bengaluru Processing Hub" },
    });
    fireEvent.change(screen.getByLabelText(/Technician Full Name/i, { selector: "input" }), {
      target: { value: "Rajesh Kumar" },
    });
    fireEvent.change(screen.getByLabelText(/Employee \/ Operator ID/i, { selector: "input" }), {
      target: { value: "EMP-1042" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Send 6-Digit Approval OTP to Company Email/i }));
    expect(await screen.findByText(/2\. Enter 6-Digit Company Approval OTP/i)).toBeInTheDocument();
    expect(otpRequestInputs.length).toBe(1);

    // 3. Enter 6-digit OTP & verify -> unlocks Steps 3–6 and pushes SET_OPERATOR_CONTEXT to Host
    fireEvent.change(screen.getByLabelText("6-digit Company Approval OTP"), { target: { value: "482910" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify OTP & Authorize 12-Hour Shift/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^3\s*Pre-Check \(OEM\)/i })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /^4\s*Device Scan$/i })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /^5\s*Erase & Verify/i })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /^6\s*Physical Check/i })).not.toBeDisabled();
    });

    await waitFor(() =>
      expect(
        sentCommands.some(
          (c) =>
            c.command === "SET_OPERATOR_CONTEXT" &&
            c.payload.companyName === "Orgaano Pvt. Ltd." &&
            c.payload.approvalRef === "OP-2026-ORGA01",
        ),
      ).toBe(true),
    );

    // 4. End Shift immediately re-locks Steps 3–6 and clears Host operator context
    fireEvent.click(screen.getByRole("button", { name: /^End Shift$/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^4\s*.*Device Scan$/i })).toBeDisabled();
    });
    await waitFor(() =>
      expect(
        sentCommands.some((c) => c.command === "SET_OPERATOR_CONTEXT" && c.payload.clear === true),
      ).toBe(true),
    );
  }, 30_000);
});
