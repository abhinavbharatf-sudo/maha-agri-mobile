# MAHA-AGRI Platform — Autonomous Software Development Operating System Architecture

## 1. System Classification & Baseline

*   **Platform Name:** MAHA-AGRI Government Digital Operations Platform
*   **Repository Root:** `e:\project-bolt-sb1-qsboyjjv\project`
*   **Staging Supabase Reference:** `vlpschmvotaunsxcunnn` (Development & QA target)
*   **Production Supabase Reference:** `dmtetjahbxedugszztla` (Strictly QUARANTINED & Untouched)
*   **Architecture Mandate:** 100% Vendor-Neutral, Open Standards (React 18, Vite, Tailwind CSS, PostgreSQL, NestJS, Flutter).

---

## 2. Autonomous SDLC Orchestration Architecture

```mermaid
flowchart TD
    subgraph External_Controllers["External Controllers & Agent Clients"]
        CP[ChatGPT Desktop / MCP Client]
        CL[Antigravity / Local Agent]
        CLI[Operator CLI]
    end

    subgraph MCP_Layer["MCP Protocol Bridge (STDIO)"]
        MCPServer["Local MCP Server (JSON-RPC 2.0)\nproject/orchestrator/mcp-server.js"]
    end

    subgraph Core_Orchestrator["Central SDLC Orchestrator"]
        ORCH["SDLC Orchestrator Engine\nproject/orchestrator/orchestrator.js"]
        STORE["Persistent Task Store\nproject/artifacts/orchestrator/tasks/"]
        GATE["Human Approval Gatekeeper\nproject/orchestrator/approval-gate.js"]
        GIT["Git Checkpoint & Rollback\nproject/orchestrator/git-manager.js"]
    end

    subgraph Specialized_Agents["Specialized Autonomous Agent Adapters"]
        RA["Requirement & Architecture Agent"]
        DA["Development Agent"]
        DBA["Database & API Review Agent"]
        QA["QA & Regression Agent"]
        BA["Browser & Playwright Agent"]
        CA["Independent Code Review Agent"]
    end

    subgraph Execution_Pipeline["Verification Pipeline (verify:all)"]
        TSC["1. TypeScript Compilation (tsc --noEmit)"]
        UNIT["2. Unit & Regression Tests (449 tests)"]
        BUILD["3. Production Bundle Build (vite build)"]
        E2E["4. Playwright Workspaces Suite (14 tests)"]
        EV["5. Evidence Packaging (ZIP Export)"]
    end

    CP -->|STDIO JSON-RPC| MCPServer
    CL -->|STDIO JSON-RPC| MCPServer
    CLI -->|CLI Commands| ORCH

    MCPServer --> ORCH
    ORCH <--> STORE
    ORCH <--> GATE
    ORCH <--> GIT

    ORCH --> RA
    ORCH --> DA
    ORCH --> DBA
    ORCH --> QA
    ORCH --> BA
    ORCH --> CA

    QA --> TSC
    QA --> UNIT
    QA --> BUILD
    BA --> E2E
    QA --> EV
```

---

## 3. Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> ANALYSING: Start Task
    ANALYSING --> PLANNED: Requirements & Risks Analyzed
    ANALYSING --> BLOCKED: Scope Violation or Missing Pre-conditions
    
    PLANNED --> AWAITING_APPROVAL: High-Risk Action Detected (DB Migration, Prod, Auth)
    AWAITING_APPROVAL --> PLANNED: Operator Approved
    AWAITING_APPROVAL --> BLOCKED: Operator Denied
    
    PLANNED --> IMPLEMENTING: Checkpoint Created
    IMPLEMENTING --> TESTING: Code Changes Applied
    
    TESTING --> REVIEWING: TypeScript, Unit, Build & Browser Passed
    TESTING --> IMPLEMENTING: Recoverable Failure (Auto-Retry)
    TESTING --> ROLLED_BACK: Retry Budget Exceeded (Safe Rollback)
    
    REVIEWING --> COMPLETED: Independent Review & Security Passed
    REVIEWING --> ROLLED_BACK: Review Failed / Policy Breach
    
    ROLLED_BACK --> FAILED
    COMPLETED --> [*]
    FAILED --> [*]
    BLOCKED --> [*]
```

---

## 4. Subsystem Responsibilities

1.  **Central Orchestrator:** Manages the task lifecycle, persists state transitions to disk, enforces strict retry limits, dispatches to agents, and collates final reports.
2.  **Specialized Agent Adapters:** Independent modules with defined inputs and outputs for requirement parsing, code edits, DB impact analysis, QA test runs, browser interactions, and code reviews.
3.  **Human Approval Gatekeeper:** Enforces hard boundary checks before any production touch, schema alteration, data mutation, or credential modification can occur.
4.  **Git Checkpoint & Rollback:** Automatically captures pre-edit Git tree state, isolates modifications on a task branch/checkpoint, generates clean diffs, and executes clean rollbacks if tests fail.
5.  **MCP STDIO Bridge:** Standard JSON-RPC 2.0 interface exposing tasks, status, results, and verification to external controllers (ChatGPT, Antigravity, Claude) over secure standard I/O pipes.
