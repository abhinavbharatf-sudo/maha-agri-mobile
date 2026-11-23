# MAHA-AGRI RMS: External Controller & ChatGPT Integration Feasibility Report

## Executive Summary
This report analyzes technical architectures for enabling external AI controllers (such as ChatGPT, Claude, custom LLM orchestrators, or continuous integration runners) to submit engineering/QA tasks, trigger verification suites, and retrieve test artifacts and evidence packages programmatically.

---

## 1. Core Security & Compliance Constraints
In accordance with the **MAHA-AGRI Government Digital Operations Platform** security mandates:
1.  **Strict Prohibition of Open HTTP Endpoints:** Exposing unauthenticated HTTP listeners or open webhooks on local ports (`0.0.0.0` or `127.0.0.1`) creates severe SSRF, unauthorized remote code execution (RCE), and candidate PII leakage vectors. Such endpoints are strictly barred.
2.  **Environment Quarantine:** Any integration mechanism must interact strictly with the **Staging** environment (`vlpschmvotaunsxcunnn`). Production (`dmtetjahbxedugszztla`) must remain permanently isolated and read-only.
3.  **Read-Only Database Safety:** Automated verification must execute without inserting, mutating, or deleting candidate records.
4.  **Mandatory PII Masking:** All artifacts returned to external controllers must have candidate personal identifiable information (PII) masked.

---

## 2. Evaluated Integration Architectures

### Architecture Option A: Model Context Protocol (MCP) Server Bridge
*   **Mechanism:** Implement a local MCP server (running over standard input/output `stdio`) adhering to the Anthropic/Google MCP standard.
*   **Capabilities Exposed to Controller:**
    *   `maha_run_typecheck()`: Executes strict TypeScript check.
    *   `maha_run_unit_tests()`: Runs 449 unit/regression specs.
    *   `maha_run_e2e_suite()`: Executes the 14 Playwright workspace tests.
    *   `maha_export_evidence()`: Packages masked screenshots and summary into ZIP.
    *   `maha_verify_all()`: Unified pipeline execution.
*   **Security Posture:** Highly secure. Communicates over authenticated standard I/O pipes between the controller process and local agent without network socket exposure.
*   **Controller Compatibility:** Supported natively by Antigravity, Claude Code, Cursor, and any MCP-compliant client. ChatGPT can interface with this via ChatGPT Desktop MCP or custom tool bridges.

### Architecture Option B: CLI Execution Wrapper (Recommended Immediate Baseline)
*   **Mechanism:** External controller executes tasks through the unified verification CLI interface:
    ```bash
    npm --prefix project run verify:all
    ```
*   **Output Contract:** Emits structured terminal output and generates machine-readable `project/artifacts/interview-management/summary.json` along with `MAHA_AGRI_RMS_AUTOMATED_EVIDENCE.zip`.
*   **Security Posture:** Zero network exposure. Operates within the established sandbox/shell boundary with explicit exit codes (0 for pass, non-zero for failure).
*   **Controller Compatibility:** 100% universal across all agent harnesses, scripts, and CI/CD pipelines (GitHub Actions, Jenkins, local shell wrappers).

### Architecture Option C: File-Based IPC Task Queue (Asynchronous Agent Bridge)
*   **Mechanism:** A directory-based mailbox pattern:
    *   `project/tasks/inbox/`: External controller drops JSON task manifests (e.g. `{"task": "VERIFY_INTERVIEW_WORKSPACES", "timestamp": "..."}`).
    *   `project/tasks/outbox/`: A background watcher daemon executes the requested task and writes `{"status": "PASSED", "zipPath": "...", "timestamp": "..."}`.
*   **Security Posture:** Highly secure. File system permissions enforce isolation; no network ports or sockets are opened.
*   **Controller Compatibility:** Ideal for asynchronous, multi-agent swarms where agents exchange work via persistent shared files.

---

## 3. Comparison Matrix

| Evaluation Dimension | Option A: MCP Server Bridge | Option B: CLI Execution Wrapper | Option C: File-Based IPC Queue |
| :--- | :--- | :--- | :--- |
| **Setup Complexity** | Moderate (MCP schema & tools) | Minimal (Ready immediately) | Low (File watcher script) |
| **Security & Isolation** | High (Stdio IPC) | High (Shell execution) | Maximum (Filesystem boundary) |
| **Port Exposure Risk** | Zero (No TCP ports) | Zero (No TCP ports) | Zero (No TCP ports) |
| **Controller Portability** | MCP-enabled tools | Universal | File-aware agents |
| **Evidence Retrieval** | Direct JSON tool response | JSON summary + ZIP | Output JSON manifest + ZIP |
| **Execution Latency** | Near real-time | Immediate execution | Queue polling interval (~1-2s) |

---

## 4. Recommended Implementation Strategy
1.  **Immediate Production Standard (Phase 1):** Use **Option B (CLI Execution Wrapper)** via `npm --prefix project run verify:all`. This provides an immediate, foolproof, zero-overhead verification pipeline that works across all developer machines and continuous integration servers.
2.  **Autonomous Controller Interface (Phase 2):** For ChatGPT / external LLM controllers, package the CLI wrapper into an **Option A (MCP Server)** plugin. This allows ChatGPT or Antigravity subagents to invoke verification tools natively in conversational turns without manual command copying.
