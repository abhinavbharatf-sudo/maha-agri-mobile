/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — Unified AI Runtime Layer
 * 
 * Strict Standards:
 * - Zero external vendor dependencies (pure Node.js 24 with native fetch & crypto).
 * - Multi-provider architecture: Google Gemini, OpenAI-compatible (Ollama/vLLM), and Deterministic Test Fallback.
 * - Strict execution modes: LIVE_LLM, LOCAL_LLM, DETERMINISTIC_TEST, UNAVAILABLE.
 * - Live development tasks NEVER silently switch to deterministic fallback.
 * - Sanitize API keys from all logs, diffs, reports, and error messages.
 * - Strict 30s timeout and network resilience.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const ExecutionMode = {
  LIVE_LLM: 'LIVE_LLM',
  LOCAL_LLM: 'LOCAL_LLM',
  DETERMINISTIC_TEST: 'DETERMINISTIC_TEST',
  UNAVAILABLE: 'UNAVAILABLE',
};

export class AIRuntime {
  constructor(options = {}) {
    this.geminiApiKey = options.geminiApiKey || process.env.GEMINI_API_KEY || null;
    this.geminiModel = options.geminiModel || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    
    this.openaiApiKey = options.openaiApiKey || process.env.OPENAI_API_KEY || null;
    this.openaiBaseUrl = (options.openaiBaseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.openaiModel = options.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o';

    this.preferredProvider = options.preferredProvider || process.env.AI_PROVIDER || 'auto';
    this.requestTimeoutMs = options.requestTimeoutMs || 30000;
    this.projectRoot = options.projectRoot || PROJECT_ROOT;
  }

  /**
   * Resolves the execution mode based on environment variables and task options.
   */
  getExecutionMode(taskOptions = {}) {
    if (taskOptions.mode === ExecutionMode.DETERMINISTIC_TEST || taskOptions.allowFallback === true) {
      return ExecutionMode.DETERMINISTIC_TEST;
    }

    const provider = this.getActiveProvider();
    if (provider === 'gemini') return ExecutionMode.LIVE_LLM;
    if (provider === 'openai') {
      const isLocal = this.openaiBaseUrl.includes('localhost') || 
                      this.openaiBaseUrl.includes('127.0.0.1') || 
                      !!process.env.OLLAMA_HOST;
      return isLocal ? ExecutionMode.LOCAL_LLM : ExecutionMode.LIVE_LLM;
    }

    return ExecutionMode.UNAVAILABLE;
  }

  /**
   * Checks whether an external or local AI model provider is configured.
   */
  isExternalConfigured() {
    return this.getActiveProvider() !== null;
  }

  /**
   * Resolves active provider: gemini, openai, or null.
   */
  getActiveProvider() {
    if (this.preferredProvider === 'gemini' && this.geminiApiKey) return 'gemini';
    if (this.preferredProvider === 'openai' && (this.openaiApiKey || this._isLocalOpenAI())) return 'openai';
    if (this.geminiApiKey) return 'gemini';
    if (this.openaiApiKey || this._isLocalOpenAI()) return 'openai';
    return null;
  }

  _isLocalOpenAI() {
    return this.openaiBaseUrl.includes('localhost') || 
           this.openaiBaseUrl.includes('127.0.0.1') || 
           !!process.env.OLLAMA_HOST;
  }

  /**
   * Sanitizes sensitive credentials (API keys, JWTs, service role keys) from strings.
   */
  sanitize(text) {
    if (!text || typeof text !== 'string') return text;
    let sanitized = text;

    if (this.geminiApiKey) {
      sanitized = sanitized.replaceAll(this.geminiApiKey, '[REDACTED_GEMINI_KEY]');
    }
    if (this.openaiApiKey) {
      sanitized = sanitized.replaceAll(this.openaiApiKey, '[REDACTED_OPENAI_KEY]');
    }

    // Mask generic API keys, Bearer tokens, and service role keys
    sanitized = sanitized.replace(/key=[a-zA-Z0-9_\-]{20,}/g, 'key=[REDACTED]');
    sanitized = sanitized.replace(/Bearer\s+[a-zA-Z0-9_\-\.]{20,}/gi, 'Bearer [REDACTED]');
    sanitized = sanitized.replace(/eyJh[a-zA-Z0-9_\-]{20,}/g, '[REDACTED_JWT]');
    sanitized = sanitized.replace(/supabase_service_role_key[a-zA-Z0-9_\-]*/gi, '[REDACTED_KEY]');

    return sanitized;
  }

  /**
   * Generates requirement analysis using configured LLM or explicit test fallback.
   */
  async generateRequirements(task, options = {}) {
    const mode = this.getExecutionMode(options);

    if (mode === ExecutionMode.UNAVAILABLE) {
      throw new Error('AI_PROVIDER_UNAVAILABLE: No valid live LLM or local Ollama provider configured. Live development tasks must never silently switch to deterministic fallback.');
    }

    if (mode === ExecutionMode.DETERMINISTIC_TEST) {
      return this._fallbackRequirements(task);
    }

    const provider = this.getActiveProvider();
    if (provider === 'gemini') {
      return this._callGeminiRequirements(task);
    } else if (provider === 'openai') {
      return this._callOpenAIRequirements(task);
    }

    throw new Error('AI_PROVIDER_UNAVAILABLE: Active provider resolution failed.');
  }

  /**
   * Generates implementation changes using configured LLM or explicit test fallback.
   */
  async generateImplementation(task, context = {}, options = {}) {
    const mode = this.getExecutionMode(options);

    if (mode === ExecutionMode.UNAVAILABLE) {
      throw new Error('AI_PROVIDER_UNAVAILABLE: No valid live LLM or local Ollama provider configured for code generation.');
    }

    if (mode === ExecutionMode.DETERMINISTIC_TEST) {
      return this._fallbackImplementation(task, context);
    }

    const provider = this.getActiveProvider();
    if (provider === 'gemini') {
      return this._callGeminiImplementation(task, context);
    } else if (provider === 'openai') {
      return this._callOpenAIImplementation(task, context);
    }

    throw new Error('AI_PROVIDER_UNAVAILABLE: Active provider resolution failed.');
  }

  /**
   * Performs semantic code review on git diff.
   */
  async reviewCodeDiff(task, diffText, changedFiles = [], options = {}) {
    const mode = this.getExecutionMode(options);

    if (mode === ExecutionMode.UNAVAILABLE) {
      throw new Error('AI_PROVIDER_UNAVAILABLE: No valid live LLM provider configured for independent AI review.');
    }

    if (mode === ExecutionMode.DETERMINISTIC_TEST) {
      return this._fallbackReview(task, diffText, changedFiles);
    }

    const provider = this.getActiveProvider();
    if (provider === 'gemini') {
      return this._callGeminiReview(task, diffText, changedFiles);
    } else if (provider === 'openai') {
      return this._callOpenAIReview(task, diffText, changedFiles);
    }

    throw new Error('AI_PROVIDER_UNAVAILABLE: Active provider resolution failed.');
  }

  // =========================================================================
  // GEMINI PROVIDER IMPLEMENTATION (Native REST)
  // =========================================================================

  async _callGeminiRequirements(task) {
    const prompt = `You are the Lead Software Architect for MAHA-AGRI Digital Operations Platform.
Analyze the following development task and return ONLY a valid JSON object matching this schema:
{
  "affectedModules": ["string"],
  "affectedFiles": ["string"],
  "acceptanceCriteria": ["string"],
  "risks": ["string"],
  "summary": "string"
}

Task Title: ${task.title}
Task Prompt: ${task.prompt}

Technical guardrails:
- Frontend: React 18, Vite, Tailwind CSS, TypeScript in src/careers/ or src/modules/
- Never touch Production Supabase (dmtetjahbxedugszztla)
- Zero database mutations without human approval
- Staging target only`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.geminiModel}:generateContent?key=${this.geminiApiKey}`;
    const payload = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    };

    const res = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) {
      throw new Error('AI_MALFORMED_RESPONSE: Gemini response contained no candidate text.');
    }

    try {
      return JSON.parse(content);
    } catch (e) {
      throw new Error(`AI_MALFORMED_RESPONSE: Failed to parse Gemini response as JSON: ${e.message}`);
    }
  }

  async _callGeminiImplementation(task, context) {
    const prompt = `You are a Senior TypeScript Engineer for MAHA-AGRI Digital Operations Platform.
Implement code changes for the following task and return ONLY a valid JSON object matching this schema:
{
  "files": [
    {
      "filePath": "relative/path/to/file.ts",
      "action": "write" | "create" | "delete",
      "content": "full updated content"
    }
  ],
  "explanation": "summary of changes"
}

Task: ${task.title}
Details: ${task.prompt}
Context: ${JSON.stringify(context)}

CRITICAL SECURITY RULES:
- Never write destructive SQL (DROP, TRUNCATE, DELETE FROM)
- Never mutate candidate applications or interview bookings directly
- Never reference Production Supabase (dmtetjahbxedugszztla)`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.geminiModel}:generateContent?key=${this.geminiApiKey}`;
    const res = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });

    const data = await res.json();
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) throw new Error('AI_MALFORMED_RESPONSE: Empty code generation response from Gemini.');

    try {
      const parsed = JSON.parse(content);
      if (!Array.isArray(parsed.files)) {
        throw new Error('AI_MALFORMED_RESPONSE: "files" array missing in model output.');
      }
      return parsed;
    } catch (e) {
      throw new Error(`AI_MALFORMED_RESPONSE: ${e.message}`);
    }
  }

  async _callGeminiReview(task, diffText, changedFiles) {
    const prompt = `You are an Independent Security & Quality Reviewer for MAHA-AGRI.
Review the following code diff against safety and architectural rules. Return ONLY a valid JSON object:
{
  "passed": boolean,
  "violations": ["string"],
  "findings": ["string"],
  "summary": "string"
}

Task: ${task.title}
Changed Files: ${JSON.stringify(changedFiles)}
Diff:
${diffText}

Rules to verify:
1. No production database references (dmtetjahbxedugszztla)
2. No leaked secrets, tokens, or JWTs
3. No proprietary cloud vendor lock-in wrappers
4. No unapproved database schema changes
5. Strict TypeScript typing`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.geminiModel}:generateContent?key=${this.geminiApiKey}`;
    const res = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });

    const data = await res.json();
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) throw new Error('AI_MALFORMED_RESPONSE: Empty review response from Gemini.');

    try {
      return JSON.parse(content);
    } catch (e) {
      throw new Error(`AI_MALFORMED_RESPONSE: ${e.message}`);
    }
  }

  // =========================================================================
  // OPENAI / LOCAL OLLAMA PROVIDER (Standard REST /v1/chat/completions)
  // =========================================================================

  async _callOpenAIRequirements(task) {
    const url = `${this.openaiBaseUrl}/chat/completions`;
    const res = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.openaiApiKey ? { Authorization: `Bearer ${this.openaiApiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.openaiModel,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You are an Enterprise Software Architect for MAHA-AGRI. Output valid JSON only with keys: affectedModules, affectedFiles, acceptanceCriteria, risks, summary.',
          },
          {
            role: 'user',
            content: `Task Title: ${task.title}\nTask Prompt: ${task.prompt}`,
          },
        ],
      }),
    });

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('AI_MALFORMED_RESPONSE: Empty response choices from OpenAI.');

    try {
      return JSON.parse(content);
    } catch (e) {
      throw new Error(`AI_MALFORMED_RESPONSE: ${e.message}`);
    }
  }

  async _callOpenAIImplementation(task, context) {
    const url = `${this.openaiBaseUrl}/chat/completions`;
    const res = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.openaiApiKey ? { Authorization: `Bearer ${this.openaiApiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.openaiModel,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You are an Enterprise TypeScript Engineer for MAHA-AGRI. Output JSON only: { "files": [{ "filePath": string, "action": "write", "content": string }], "explanation": string }',
          },
          {
            role: 'user',
            content: `Task: ${task.title}\nPrompt: ${task.prompt}\nContext: ${JSON.stringify(context)}`,
          },
        ],
      }),
    });

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('AI_MALFORMED_RESPONSE: Empty content from OpenAI model.');

    try {
      const parsed = JSON.parse(content);
      if (!Array.isArray(parsed.files)) {
        throw new Error('AI_MALFORMED_RESPONSE: "files" array missing in model output.');
      }
      return parsed;
    } catch (e) {
      throw new Error(`AI_MALFORMED_RESPONSE: ${e.message}`);
    }
  }

  async _callOpenAIReview(task, diffText, changedFiles) {
    const url = `${this.openaiBaseUrl}/chat/completions`;
    const res = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.openaiApiKey ? { Authorization: `Bearer ${this.openaiApiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.openaiModel,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You are a Senior Security Reviewer. Output JSON only: { "passed": boolean, "violations": string[], "findings": string[], "summary": string }',
          },
          {
            role: 'user',
            content: `Task: ${task.title}\nFiles: ${JSON.stringify(changedFiles)}\nDiff:\n${diffText}`,
          },
        ],
      }),
    });

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('AI_MALFORMED_RESPONSE: Empty review content from OpenAI.');

    try {
      return JSON.parse(content);
    } catch (e) {
      throw new Error(`AI_MALFORMED_RESPONSE: ${e.message}`);
    }
  }

  // =========================================================================
  // HELPER: FETCH WITH TIMEOUT & ERROR NORMALIZATION
  // =========================================================================

  async _fetchWithTimeout(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error(`AI_AUTH_FAILED: Authentication rejected by provider (HTTP ${response.status}).`);
        }
        if (response.status === 429) {
          throw new Error('AI_RATE_LIMIT: Model quota or rate limit exceeded with provider (HTTP 429).');
        }
        if (response.status >= 500) {
          throw new Error(`AI_PROVIDER_OUTAGE: Provider server error (HTTP ${response.status}).`);
        }
        throw new Error(`AI_REQUEST_FAILED: HTTP ${response.status} ${response.statusText}`);
      }

      return response;
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error(`AI_TIMEOUT: Provider request exceeded ${this.requestTimeoutMs}ms timeout.`);
      }
      // Sanitize URL/keys in error message
      const sanitizedMsg = this.sanitize(err.message);
      throw new Error(sanitizedMsg);
    } finally {
      clearTimeout(timer);
    }
  }

  // =========================================================================
  // DETERMINISTIC TEST FALLBACK PROVIDER (Offline Test Mode Only)
  // =========================================================================

  _extractExplicitProjectPaths(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];

    const candidateRegex = /(?:^|[\s"'`(\[])((?:src|orchestrator|docs|e2e|scripts)[\\/][a-zA-Z0-9_\\/.-]+\.[a-zA-Z0-9]+)/gi;
    const candidates = [];
    let match;
    while ((match = candidateRegex.exec(rawText)) !== null) {
      if (match[1]) {
        candidates.push(match[1].trim());
      }
    }

    const strictlyProhibited = [
      'supabase/migrations/',
      'backend/',
      '.git/',
      '.env',
      'package.json',
      'node_modules/',
    ];

    const validatedPaths = [];
    const seen = new Set();

    for (const rawCandidate of candidates) {
      const normalized = rawCandidate.replace(/\\/g, '/').replace(/^\/+/, '');

      if (normalized.includes('../') || normalized.includes('..\\') || normalized.includes('..') || rawCandidate.includes('..')) {
        continue;
      }

      if (path.isAbsolute(rawCandidate) || /^[a-zA-Z]:/.test(rawCandidate) || rawCandidate.startsWith('/') || rawCandidate.startsWith('\\')) {
        continue;
      }

      if (strictlyProhibited.some(p => normalized === p || normalized.startsWith(p) || normalized.endsWith(p))) {
        continue;
      }

      const resolved = path.resolve(this.projectRoot, normalized);
      if (!resolved.startsWith(this.projectRoot + path.sep) && resolved !== this.projectRoot) {
        continue;
      }

      try {
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          continue;
        }
      } catch {
        continue;
      }

      const lower = normalized.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        validatedPaths.push(normalized);
      }
    }

    return validatedPaths;
  }

  _fallbackRequirements(task) {
    const rawPrompt = `${task.title || ''}\n${task.prompt || ''}`;
    const prompt = (task.prompt || '').toLowerCase();
    const title = (task.title || '').toLowerCase();
    const combined = `${title} ${prompt}`;

    const affectedModules = [];
    const affectedFiles = [];
    const acceptanceCriteria = [
      'Strict TypeScript compilation (tsc --noEmit) passes with code 0.',
      'All 449 unit and lifecycle regression tests pass without failure.',
      'Production build compiles cleanly without chunk errors.',
      'No regression in existing business rules or external integrations.',
      'Zero unapproved database mutations against Staging or Production.',
    ];
    const risks = [];

    // 1. Generic Explicit Project Path Extraction
    const explicitPaths = this._extractExplicitProjectPaths(rawPrompt);
    for (const p of explicitPaths) {
      if (!affectedFiles.includes(p)) {
        affectedFiles.push(p);
      }
      const parts = p.split('/');
      const modName = parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0];
      if (!affectedModules.includes(modName)) {
        affectedModules.push(modName);
      }
    }

    // 2. Backward Compatibility Keyword Fallback (if no explicit paths in prompt)
    if (explicitPaths.length === 0) {
      if (combined.includes('interview') || combined.includes('slot') || combined.includes('rms')) {
        if (!affectedModules.includes('Recruitment Management System (RMS) - Interview Management')) {
          affectedModules.push('Recruitment Management System (RMS) - Interview Management');
        }
        const files = ['src/careers/admin/HRInterviewSlots.tsx', 'src/careers/lib/interviewLifecycle.ts'];
        for (const f of files) {
          if (!affectedFiles.includes(f) && fs.existsSync(path.resolve(this.projectRoot, f))) {
            affectedFiles.push(f);
          }
        }
      }
      if (combined.includes('candidate') || combined.includes('portal') || combined.includes('apply')) {
        if (!affectedModules.includes('Candidate Portal')) {
          affectedModules.push('Candidate Portal');
        }
        const f = 'src/careers/portal/CandidateApplyWizard.tsx';
        if (!affectedFiles.includes(f) && fs.existsSync(path.resolve(this.projectRoot, f))) {
          affectedFiles.push(f);
        }
      }
      if (combined.includes('auth') || combined.includes('login') || combined.includes('role')) {
        if (!affectedModules.includes('Enterprise Authentication & RBAC')) {
          affectedModules.push('Enterprise Authentication & RBAC');
        }
        const files = ['src/modules/auth/pages/AuthPage.tsx', 'src/lib/auth/AuthContext.tsx'];
        for (const f of files) {
          if (!affectedFiles.includes(f) && fs.existsSync(path.resolve(this.projectRoot, f))) {
            affectedFiles.push(f);
          }
        }
      }
      if (combined.includes('crm') || combined.includes('lead')) {
        if (!affectedModules.includes('CRM & Telecalling')) {
          affectedModules.push('CRM & Telecalling');
        }
        const f = 'src/crm/pages/CRMDashboard.tsx';
        if (!affectedFiles.includes(f) && fs.existsSync(path.resolve(this.projectRoot, f))) {
          affectedFiles.push(f);
        }
      }
      if (combined.includes('test') || combined.includes('e2e') || combined.includes('playwright')) {
        if (!affectedModules.includes('QA & Automation Infrastructure')) {
          affectedModules.push('QA & Automation Infrastructure');
        }
        const files = ['playwright.config.ts', 'e2e/interview-management.spec.ts'];
        for (const f of files) {
          if (!affectedFiles.includes(f) && fs.existsSync(path.resolve(this.projectRoot, f))) {
            affectedFiles.push(f);
          }
        }
      }
    }

    // 3. Strict Validation: Empty Manifest Rejection
    if (affectedFiles.length === 0) {
      throw new Error(
        'EMPTY_AFFECTED_FILES_MANIFEST: No valid project-relative files found in task prompt or matching keywords. Task cannot proceed to planning with an empty manifest.'
      );
    }

    if (affectedModules.length === 0) {
      affectedModules.push('Core Platform');
    }

    if (combined.includes('database') || combined.includes('sql') || combined.includes('table')) {
      risks.push('Risk of database drift: Schema changes must be isolated to development/staging.');
    }
    if (combined.includes('production') && !combined.includes('quarantined') && !combined.includes('untouched')) {
      risks.push('CRITICAL RISK: Production database reference detected. Must remain quarantined.');
    }
    if (combined.includes('auth')) {
      risks.push('Authentication regression risk: Ensure mock session and live Supabase auth guards remain separated.');
    }

    return {
      affectedModules,
      affectedFiles,
      acceptanceCriteria,
      risks,
      summary: `[DETERMINISTIC_TEST] Analyzed task requirements across ${affectedModules.length} module(s).`,
      executionMode: ExecutionMode.DETERMINISTIC_TEST,
    };
  }

  _fallbackImplementation(task, context) {
    return {
      files: [],
      explanation: '[DETERMINISTIC_TEST] Simulated offline implementation.',
      executionMode: ExecutionMode.DETERMINISTIC_TEST,
    };
  }

  _fallbackReview(task, diffText, changedFiles) {
    return {
      passed: true,
      violations: [],
      findings: ['[DETERMINISTIC_TEST] Deterministic safety review passed.'],
      summary: `[DETERMINISTIC_TEST] Evaluated diff of ${changedFiles.length} file(s).`,
      executionMode: ExecutionMode.DETERMINISTIC_TEST,
    };
  }
}

export const aiRuntime = new AIRuntime();
