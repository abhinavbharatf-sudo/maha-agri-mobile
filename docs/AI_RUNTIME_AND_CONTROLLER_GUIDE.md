# MAHA-AGRI Autonomous SDLC — AI Runtime & Controller Integration Guide

## 1. Executive Summary & Architectural Vision

The MAHA-AGRI Digital Operations Platform features a production-grade, AI-orchestrated Software Development Lifecycle (SDLC) operating system. It bridges high-level architectural intent into verifiable code modifications with automated verification, deep security gating, and autonomous rollbacks.

### Core Design Principles
1. **Zero Vendor Lock-In:** Pure Node.js 24 runtime utilizing native `globalThis.fetch` and standard protocols. No proprietary cloud wrappers, closed vendor SDKs, or cloud-locked agents.
2. **Quarantine & Safety Invariants:** 
   - Staging Supabase (`vlpschmvotaunsxcunnn`) is the sole development/QA target.
   - Production Supabase (`dmtetjahbxedugszztla`) remains **100% UNTOUCHED and quarantined**.
   - Zero unauthorized mutations on candidate records, applications, slot bookings, or evaluations.
3. **Multi-Model Interoperability:** Supports Google Gemini, OpenAI models, local offline models (Ollama / vLLM), and deterministic offline fallback.
4. **Defense in Depth:** Multi-tiered security gating combining context-aware prompt parsing, in-memory deep content inspection before disk writes, and dual-layer independent reviews.

---

## 2. Unified AI Runtime Layer (`orchestrator/ai-runtime.js`)

The AI Runtime provides a unified interface across all specialized agents (`RequirementAgent`, `DevelopmentAgent`, `ReviewAgent`).

```
                    ┌──────────────────────────────────────────────┐
                    │          MAHA-AGRI AI Runtime Layer         │
                    │         (orchestrator/ai-runtime.js)        │
                    └──────────────────────┬───────────────────────┘
                                           │
         ┌───────────────────┬─────────────┴─────────────┬───────────────────┐
         ▼                   ▼                           ▼                   ▼
┌──────────────────┐┌──────────────────┐┌──────────────────┐┌──────────────────┐
│  Google Gemini   ││  OpenAI Models   ││   Local Ollama   ││  Deterministic  │
│  (REST API v1b)  ││ (chat/completions││(localhost:11434) ││ Offline Fallback │
│ gemini-2.5-flash ││     gpt-4o)      ││   (v1 endpoint)  ││(Zero-Config CI) │
└──────────────────┘└──────────────────┘└──────────────────┘└──────────────────┘
```

### Provider Configuration & Environment Variables

| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `AI_PROVIDER` | `auto` | Preferred provider: `gemini`, `openai`, `fallback`, or `auto` |
| `GEMINI_API_KEY` | *(empty)* | Google Gemini API key (Activates Gemini 2.5/1.5 REST calls) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model variant (e.g., `gemini-2.5-flash`, `gemini-1.5-pro`) |
| `OPENAI_API_KEY` | *(empty)* | OpenAI API key for GPT-4o / GPT-4o-mini |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Base URL (set to `http://localhost:11434/v1` for local Ollama) |
| `OPENAI_MODEL` | `gpt-4o` | Model name for OpenAI or local Ollama |

### Core Runtime Capabilities

- `generateRequirements(task)`: Derives affected platform modules, file paths, acceptance criteria, and security risks.
- `generateImplementation(task, context)`: Synthesizes structured, minimal, type-safe file modifications matching technical standards.
- `reviewCodeDiff(task, diffText, changedFiles)`: Evaluates semantic diffs for security violations, architecture drift, and quality regressions.
- `isExternalConfigured()`: Returns `true` if an external LLM is configured; otherwise safely runs in deterministic fallback mode.

---

## 3. Advanced Security Controls & Deep Content Inspection

### Tier 1: Context-Aware Production Quarantine Check
Eliminates false positives by distinguishing between *defensive quarantine assertions* and *active target mutations*:
- **Defensive (Permitted):** `"Verify Staging slots and ensure production database remains quarantined."` ➔ `Approval Required: false`.
- **Targeting (Blocked):** `"Connect to dmtetjahbxedugszztla and export candidate table."` ➔ `Approval Required: true (Gated)`.

### Tier 2: Deep Content Inspector (`ApprovalGatekeeper.inspectContent`)
Audits the **exact in-memory file contents** before disk writes to prevent obfuscated or unintended code execution:
1. **Destructive SQL / DDL:** Immediately blocks `DROP TABLE`, `DROP DATABASE`, `TRUNCATE`, `ALTER TABLE`, and raw `DELETE FROM`.
2. **Protected Candidate Data Protection:** Blocks programmatic Supabase client mutations targeting:
   - `rms_candidates`
   - `rms_applications`
   - `rms_interview_bookings`
   - `rms_interview_evaluations`
   - `auth.users`
3. **Secret Leakage Prevention:** Scans for raw JWTs, `supabase_service_role_key`, Razorpay live keys (`rzp_live_`), and Stripe keys (`sk_live_`).
4. **Quarantine Enforcement:** Rejects any file containing the Production Supabase reference (`dmtetjahbxedugszztla`).

### Tier 3: Independent Dual-Layer Review (`ReviewAgent`)
Combines automated static regex auditing with AI semantic analysis to guarantee that generated patches adhere to strict project guidelines before testing begins.

---

## 4. External Controller & Client Integration Guide

### A. Antigravity & Claude Desktop (Native STDIO MCP)
The orchestrator implements the Model Context Protocol (MCP) standard `2024-11-05` over STDIO.

#### Claude Desktop Configuration (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "maha-agri-sdlc": {
      "command": "node",
      "args": [
        "e:\\project-bolt-sb1-qsboyjjv\\project\\orchestrator\\mcp-server.js"
      ],
      "env": {
        "GEMINI_API_KEY": "YOUR_GEMINI_API_KEY",
        "NODE_ENV": "development"
      }
    }
  }
}
```

### B. ChatGPT Integration Architecture

```
┌─────────────────────────────────┐
│     ChatGPT Web / Custom GPT    │
│      (https://chatgpt.com)      │
└────────────────┬────────────────┘
                 │ HTTPS / SSE (Model Context Protocol / OpenAPI)
                 ▼
┌────────────────────────────────────────────────────────┐
│   Secure Reverse Tunnel / Bridge (ngrok / Cloudflare)  │
└────────────────┬───────────────────────────────────────┘
                 │ Local HTTP (e.g. http://localhost:3000/sse)
                 ▼
┌────────────────────────────────────────────────────────┐
│     MAHA-AGRI MCP HTTP/SSE Bridge & Authenticator      │
│            (orchestrator/mcp-server.js)                │
└────────────────┬───────────────────────────────────────┘
                 │ Native STDIO Process Pipe
                 ▼
┌────────────────────────────────────────────────────────┐
│       MAHA-AGRI Autonomous SDLC Orchestrator Engine    │
│            (orchestrator/orchestrator.js)              │
└────────────────────────────────────────────────────────┘
```

#### Why ChatGPT Requires an HTTP/SSE Bridge
- **STDIO vs Web Gateway:** ChatGPT Web runs in a browser and cloud infrastructure; it cannot spawn local child processes (`node.exe`) on a user's Windows workstation directly.
- **Protocol Requirements:** ChatGPT can interact with local tools via:
  1. An MCP-to-SSE HTTP server running locally on a secure port with bearer token authentication.
  2. A secured public reverse proxy tunnel (e.g., Cloudflare Tunnel or ngrok) exposing the SSE endpoint.
  3. Custom GPT Actions defined via an OpenAPI 3.1 specification mapping directly to orchestrator tools.

#### ChatGPT Action OpenAPI Endpoints
The orchestrator tools map cleanly to RESTful HTTP endpoints:
- `POST /tasks` ➔ `submit_development_task`
- `GET /tasks/{taskId}` ➔ `get_task_status`
- `GET /tasks/{taskId}/result` ➔ `get_task_result`
- `POST /verify` ➔ `run_verification`
- `GET /evidence` ➔ `get_evidence_package`
- `POST /tasks/{taskId}/cancel` ➔ `cancel_task`

### C. Local Ollama Integration
For 100% air-gapped, zero-cost offline local development:
1. Start Ollama with `llama3.3` or `qwen2.5-coder`:
   ```bash
   ollama run qwen2.5-coder:14b
   ```
2. Configure environment variables in `project/.env` or execution shell:
   ```bash
   export AI_PROVIDER=openai
   export OPENAI_BASE_URL=http://localhost:11434/v1
   export OPENAI_MODEL=qwen2.5-coder:14b
   ```
3. Run the orchestrator:
   ```bash
   npm run orchestrator:cli
   ```

---

## 5. Verification & Acceptance Testing

To ensure full compliance before deploying or committing changes:

```bash
# 1. AI Runtime & Security Unit Suite
node orchestrator/__tests__/ai-runtime-and-security.test.mjs

# 2. Deep MCP STDIO Protocol Suite
node orchestrator/__tests__/mcp-protocol-deep.test.mjs

# 3. Approval Gate Security Suite
node orchestrator/__tests__/approval-gate-security.test.mjs

# 4. Full End-to-End Real Task Workflow
node orchestrator/__tests__/real-e2e-mcp-workflow.test.mjs

# 5. Full Platform Verification Suite
npm run verify:all
```
