// StartupSentinelService: keeps startup alive no matter what fails, and turns
// every failure into an actionable diagnosis.
//
// Responsibilities:
//   - Track every boot phase (status, duration, error) for /healthz and the
//     startup report.
//   - Capture any startup error, pinpoint the exact file:line with a code
//     frame, classify it, and build a ready-to-paste AI fix prompt.
//   - Ask the configured AI providers (Gemini, then OpenRouter) for a
//     diagnosis of each unique failure, in the background.
//   - Persist the report to disk and expose it over HTTP (loopback/token
//     gated), including via a dependency-free rescue HTTP server when the
//     main web surface never came up.
//
// Hard rule: this module imports ONLY node builtins at the top level, and no
// public function ever throws. The sentinel must survive a completely broken
// application graph, anything heavier (staff logging, Discord) is reached
// through guarded dynamic imports.

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type StartupPhaseStatus =
    | "running"
    | "ok"
    | "failed"
    | "timed_out"
    | "skipped";

export type StartupPhase = {
    name: string;
    status: StartupPhaseStatus;
    startedAt: string;
    durationMs: number | null;
    error: string | null;
};

export type StartupErrorClassification =
    | "configuration"
    | "module_resolution"
    | "port_conflict"
    | "network"
    | "filesystem"
    | "database"
    | "discord_auth"
    | "discord"
    | "unknown";

export type AiDiagnosis = {
    provider: string;
    model: string;
    diagnosis: string;
    at: string;
};

export type StartupIncident = {
    id: number;
    context: string;
    critical: boolean;
    at: string;
    message: string;
    stack: string | null;
    classification: StartupErrorClassification;
    file: string | null;
    line: number | null;
    column: number | null;
    codeFrame: string | null;
    fixPrompt: string;
    aiDiagnosis: AiDiagnosis | null;
    aiDiagnosisState: "pending" | "done" | "unavailable" | "skipped_duplicate";
    occurrences: number;
};

export type ConfigurationIssueLike = {
    key: string;
    message: string;
    fallback: string;
};

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

const MAX_INCIDENTS = 50;
const CODE_FRAME_CONTEXT_LINES = 6;
const AI_REQUEST_TIMEOUT_MS = 25_000;

const rootDir = process.cwd();
const bootStartedAt = new Date().toISOString();

const phases = new Map<string, StartupPhase>();
const incidents: StartupIncident[] = [];
const incidentBySignature = new Map<string, StartupIncident>();
let incidentCounter = 0;
let sentinelInstalled = false;
let rescueServer: http.Server | null = null;

let aiCallsUsed = 0;
let aiQueue: Promise<void> = Promise.resolve();

const maxAiCalls = (() => {
    const parsed = Number.parseInt(
        process.env.STARTUP_SENTINEL_MAX_AI_CALLS ?? "",
        10,
    );
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 6;
})();

const sentinelLog = (message: string, level: "info" | "error" = "info") => {
    const line = `[STARTUP SENTINEL] ${message}`;
    if (level === "error") console.error(line);
    else console.log(line);
};

const getConfigurationIssues = (): ConfigurationIssueLike[] => {
    const issues = (globalThis as Record<string, unknown>)
        .__VINDEVS_CONFIG_ISSUES__;
    return Array.isArray(issues) ? (issues as ConfigurationIssueLike[]) : [];
};

/* ------------------------------------------------------------------ */
/* Pinpointing                                                         */
/* ------------------------------------------------------------------ */

// Paths may contain spaces (e.g. "My Work/..."), so parse stack lines
// paren-aware first and only fall back to a whitespace-free match.
const PAREN_FRAME_PATTERN =
    /\((?:file:\/\/)?([^()]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)):(\d+)(?::(\d+))?\)/;
const AT_FRAME_PATTERN =
    /\bat\s+(?:file:\/\/)?([^()]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)):(\d+)(?::(\d+))?\s*$/;
const BARE_LOCATION_PATTERN =
    /(?:file:\/\/)?((?:[A-Za-z]:)?[^\s()'"]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)):(\d+)(?::(\d+))?/;

const matchFrameInLine = (
    line: string,
): { file: string; line: number; column: number | null } | null => {
    const match =
        PAREN_FRAME_PATTERN.exec(line) ??
        AT_FRAME_PATTERN.exec(line) ??
        BARE_LOCATION_PATTERN.exec(line);
    if (!match) return null;
    return {
        file: normalizeStackPath(match[1].trim()),
        line: Number.parseInt(match[2], 10),
        column: match[3] ? Number.parseInt(match[3], 10) : null,
    };
};

const normalizeStackPath = (raw: string): string => {
    let value = raw;
    if (value.startsWith("file://")) value = value.slice("file://".length);
    try {
        value = decodeURIComponent(value);
    } catch {}
    return value;
};

const isProjectPath = (filePath: string): boolean =>
    !filePath.includes("node_modules") &&
    !filePath.startsWith("node:") &&
    (path.isAbsolute(filePath)
        ? filePath.startsWith(rootDir)
        : filePath.startsWith("src/") || filePath.startsWith("./src/"));

const pinpointFromError = (
    error: unknown,
): { file: string | null; line: number | null; column: number | null } => {
    try {
        const stack =
            error instanceof Error ? (error.stack ?? "") : String(error ?? "");
        const candidates: Array<{
            file: string;
            line: number;
            column: number | null;
        }> = [];
        for (const stackLine of stack.split(/\r?\n/)) {
            const frame = matchFrameInLine(stackLine);
            if (frame) candidates.push(frame);
        }

        const projectHit = candidates.find((candidate) =>
            isProjectPath(candidate.file),
        );
        const hit = projectHit ?? candidates[0] ?? null;
        return hit ?? { file: null, line: null, column: null };
    } catch {
        return { file: null, line: null, column: null };
    }
};

const buildCodeFrame = (
    filePath: string | null,
    lineNumber: number | null,
): string | null => {
    try {
        if (!filePath || !lineNumber) return null;
        const resolved = path.isAbsolute(filePath)
            ? filePath
            : path.join(rootDir, filePath);
        if (!fs.existsSync(resolved)) return null;

        const lines = fs.readFileSync(resolved, "utf8").split(/\r?\n/);
        const start = Math.max(0, lineNumber - 1 - CODE_FRAME_CONTEXT_LINES);
        const end = Math.min(
            lines.length,
            lineNumber + CODE_FRAME_CONTEXT_LINES,
        );
        const width = String(end).length;

        return lines
            .slice(start, end)
            .map((content, index) => {
                const current = start + index + 1;
                const marker = current === lineNumber ? ">" : " ";
                return `${marker} ${String(current).padStart(width)} | ${content}`;
            })
            .join("\n");
    } catch {
        return null;
    }
};

const classifyError = (
    message: string,
    stack: string,
): StartupErrorClassification => {
    const haystack = `${message}\n${stack}`.toLowerCase();

    if (
        /env-var|environment variable|"[a-z0-9_]+" is a required variable|missing required/i.test(
            haystack,
        )
    ) {
        return "configuration";
    }
    if (/cannot find module|module not found|err_module_not_found|failed to resolve import/.test(haystack)) {
        return "module_resolution";
    }
    if (/eaddrinuse|address already in use|listen eacces/.test(haystack)) {
        return "port_conflict";
    }
    if (
        /an invalid token was provided|expected token to be set|discord bot token is empty|disallowed intents/.test(
            haystack,
        )
    ) {
        return "discord_auth";
    }
    if (/discord|gateway|shard/.test(haystack)) {
        return "discord";
    }
    if (/vindb|prisma|mongodb|database/.test(haystack)) {
        return "database";
    }
    if (
        /econnrefused|etimedout|enotfound|econnreset|fetch failed|socket hang up|network/.test(
            haystack,
        )
    ) {
        return "network";
    }
    if (/enoent|eacces|eperm|emfile|enospc|no such file/.test(haystack)) {
        return "filesystem";
    }
    return "unknown";
};

/* ------------------------------------------------------------------ */
/* Fix prompt + AI diagnosis                                           */
/* ------------------------------------------------------------------ */

const buildFixPrompt = (incident: {
    context: string;
    message: string;
    stack: string | null;
    classification: StartupErrorClassification;
    file: string | null;
    line: number | null;
    column: number | null;
    codeFrame: string | null;
}): string => {
    const configIssues = getConfigurationIssues();
    const parts: Array<string | null> = [
        "My app hit an error during startup. Find and fix the root cause.",
        "",
        `Repository: ${rootDir}`,
        `Startup phase / context: ${incident.context}`,
        `Error classification: ${incident.classification}`,
        `Error: ${incident.message}`,
        incident.file
            ? `Exact location: ${incident.file}:${incident.line}${incident.column ? `:${incident.column}` : ""}`
            : "Exact location: not resolvable from the stack; identify it from the stack trace below.",
    ];

    if (incident.codeFrame) {
        parts.push("", "Code at that location:", "```", incident.codeFrame, "```");
    }
    if (incident.stack) {
        parts.push("", "Stack trace:", "```", incident.stack.slice(0, 4000), "```");
    }
    if (configIssues.length > 0) {
        parts.push(
            "",
            "Known configuration issues at boot (missing required env vars, replaced by fallbacks):",
            ...configIssues.map(
                (issue) => `- ${issue.key}: ${issue.message}`,
            ),
        );
    }

    parts.push(
        "",
        "Requirements:",
        "- Fix the root cause, not the symptom.",
        "- Keep every other startup behavior unchanged.",
        "- Validate with `npm run typecheck` and by rebooting via `npm run start:local`.",
    );

    return parts.filter((line): line is string => line !== null).join("\n");
};

const DIAGNOSIS_SYSTEM_PROMPT = [
    "You are a senior TypeScript/Bun/Node.js production engineer.",
    "A service hit an error during startup. Using the report, answer with EXACTLY this structure:",
    "ROOT CAUSE: <one or two sentences>",
    "EXACT LOCATION: <file:line, or 'unknown'>",
    "FIX: <numbered, concrete steps or a code patch>",
    "PREVENTION: <one sentence on how to avoid recurrence>",
    "CONFIDENCE: <high|medium|low>",
].join("\n");

const fetchWithTimeout = async (
    url: string,
    options: RequestInit,
): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
};

const parseModelList = (value: string | undefined): string[] =>
    (value ?? "")
        .split(/[,\s]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);

const envFlagEnabled = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

const isGeminiEnabled = () => envFlagEnabled(process.env.AI_ENABLE_GEMINI);

// A rate-limited or retired primary model must not silence the diagnosis:
// walk the same fallback pools the app's AiAssistService uses.
const geminiModelPool = (): string[] => [
    ...new Set([
        process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash-lite",
        ...parseModelList(process.env.GEMINI_MODEL_FALLBACKS),
        "gemini-2.0-flash",
        "gemini-1.5-flash-latest",
    ]),
];

const openRouterModelPool = (): string[] => [
    ...new Set([
        process.env.OPENROUTER_MODEL?.trim() ||
            "nvidia/nemotron-3-super-120b-a12b:free",
        ...parseModelList(process.env.OPENROUTER_MODEL_FALLBACKS),
        "openai/gpt-4o-mini",
        "google/gemini-2.0-flash-001",
        "anthropic/claude-3.5-haiku",
        "nvidia/nemotron-3-super-120b-a12b:free",
        "arcee-ai/trinity-large-preview:free",
        "google/gemma-4-31b-it:free",
    ]),
];

const askGemini = async (prompt: string): Promise<AiDiagnosis | null> => {
    if (!isGeminiEnabled()) return null;

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;

    for (const model of geminiModelPool()) {
        try {
            const response = await fetchWithTimeout(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                        contents: [
                            {
                                parts: [
                                    {
                                        text: `${DIAGNOSIS_SYSTEM_PROMPT}\n\n${prompt}`,
                                    },
                                ],
                            },
                        ],
                    }),
                },
            );
            if (!response.ok) continue;

            const payload = (await response.json()) as {
                candidates?: Array<{
                    content?: { parts?: Array<{ text?: string }> };
                }>;
            };
            const text = payload.candidates?.[0]?.content?.parts
                ?.map((part) => part.text ?? "")
                .join("")
                .trim();
            if (text) {
                return {
                    provider: "gemini",
                    model,
                    diagnosis: text,
                    at: new Date().toISOString(),
                };
            }
        } catch {}
    }
    return null;
};

const askOpenRouter = async (prompt: string): Promise<AiDiagnosis | null> => {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) return null;

    for (const model of openRouterModelPool()) {
        try {
            const response = await fetchWithTimeout(
                "https://openrouter.ai/api/v1/chat/completions",
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        authorization: `Bearer ${apiKey}`,
                    },
                    body: JSON.stringify({
                        model,
                        messages: [
                            { role: "system", content: DIAGNOSIS_SYSTEM_PROMPT },
                            { role: "user", content: prompt },
                        ],
                    }),
                },
            );
            if (!response.ok) continue;

            const payload = (await response.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
            };
            const text = payload.choices?.[0]?.message?.content?.trim();
            if (text) {
                return {
                    provider: "openrouter",
                    model,
                    diagnosis: text,
                    at: new Date().toISOString(),
                };
            }
        } catch {}
    }
    return null;
};

const mirrorDiagnosisToStaffLog = async (incident: StartupIncident) => {
    try {
        // Heavy import, reached lazily and only best-effort, so a broken app
        // graph or offline Discord can never take the sentinel down with it.
        const { sendStaffLog } = await import(
            "@/services/StaffServerService/logRouter"
        );
        const location = incident.file
            ? `${incident.file}:${incident.line}`
            : "location unresolved";
        const lines = [
            `**Startup incident**, ${incident.context}`,
            `Error: ${incident.message.slice(0, 300)}`,
            `Location: ${location} (${incident.classification})`,
        ];
        if (incident.aiDiagnosis) {
            lines.push(
                "",
                `AI diagnosis (${incident.aiDiagnosis.provider}):`,
                incident.aiDiagnosis.diagnosis.slice(0, 1200),
            );
        }
        await sendStaffLog("ops", { content: lines.join("\n") });
    } catch {
        // Staff logging is a bonus surface, never a requirement.
    }
};

const runAiDiagnosis = (incident: StartupIncident) => {
    aiQueue = aiQueue.then(async () => {
        try {
            if (aiCallsUsed >= maxAiCalls) {
                incident.aiDiagnosisState = "unavailable";
                schedulePersist();
                return;
            }
            aiCallsUsed += 1;

            const providers = isGeminiEnabled()
                ? [askOpenRouter, askGemini]
                : [askOpenRouter];
            for (const provider of providers) {
                try {
                    const result = await provider(incident.fixPrompt);
                    if (result) {
                        incident.aiDiagnosis = result;
                        incident.aiDiagnosisState = "done";
                        sentinelLog(
                            `AI diagnosis for "${incident.context}" (${result.provider}/${result.model}):\n${result.diagnosis}`,
                            "error",
                        );
                        schedulePersist();
                        void mirrorDiagnosisToStaffLog(incident);
                        return;
                    }
                } catch {}
            }

            incident.aiDiagnosisState = "unavailable";
            sentinelLog(
                `AI diagnosis unavailable for "${incident.context}" (no provider configured/reachable). ` +
                    `The fix prompt is in the startup report.`,
                "error",
            );
            schedulePersist();
            void mirrorDiagnosisToStaffLog(incident);
        } catch {
            incident.aiDiagnosisState = "unavailable";
        }
    });
};

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

const resolveReportDirectory = (): string | null => {
    const candidates = [
        process.env.STARTUP_REPORT_DIR?.trim(),
        path.join(rootDir, "data", "startup-reports"),
        path.join(os.tmpdir(), "astralbot-startup-reports"),
    ].filter((value): value is string => Boolean(value));

    for (const candidate of candidates) {
        try {
            fs.mkdirSync(candidate, { recursive: true });
            return candidate;
        } catch {}
    }
    return null;
};

let persistTimer: ReturnType<typeof setTimeout> | null = null;

const persistReport = () => {
    try {
        const directory = resolveReportDirectory();
        if (!directory) return;
        fs.writeFileSync(
            path.join(directory, "sentinel-latest.json"),
            JSON.stringify(getStartupReport(), null, 2),
        );

        const newest = incidents[incidents.length - 1];
        if (newest) {
            const promptDocument = [
                `# Startup incident, ${newest.at}`,
                "",
                `Context: ${newest.context}`,
                "",
                "Paste the prompt below into Claude Code (or any AI assistant) to fix the failure:",
                "",
                "````",
                newest.fixPrompt,
                "````",
                "",
                newest.aiDiagnosis
                    ? `## AI diagnosis (${newest.aiDiagnosis.provider}/${newest.aiDiagnosis.model})\n\n${newest.aiDiagnosis.diagnosis}`
                    : "## AI diagnosis\n\nPending or unavailable, check sentinel-latest.json.",
            ].join("\n");
            fs.writeFileSync(
                path.join(directory, "SENTINEL_FIX_PROMPT.md"),
                promptDocument,
            );
        }
    } catch {}
};

const schedulePersist = () => {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
        persistTimer = null;
        persistReport();
    }, 300);
    persistTimer.unref?.();
};

/* ------------------------------------------------------------------ */
/* Public API: capture + phases                                        */
/* ------------------------------------------------------------------ */

export const captureStartupError = (
    context: string,
    error: unknown,
    options?: { critical?: boolean },
): StartupIncident | null => {
    try {
        const message =
            error instanceof Error
                ? error.message
                : String(error ?? "unknown error");
        const stack = error instanceof Error ? (error.stack ?? null) : null;
        const pinpoint = pinpointFromError(error);
        const signature = `${context}|${pinpoint.file}:${pinpoint.line}|${message.slice(0, 200)}`;

        const existing = incidentBySignature.get(signature);
        if (existing) {
            existing.occurrences += 1;
            schedulePersist();
            return existing;
        }

        incidentCounter += 1;
        const incident: StartupIncident = {
            id: incidentCounter,
            context,
            critical: options?.critical ?? false,
            at: new Date().toISOString(),
            message,
            stack,
            classification: classifyError(message, stack ?? ""),
            file: pinpoint.file,
            line: pinpoint.line,
            column: pinpoint.column,
            codeFrame: buildCodeFrame(pinpoint.file, pinpoint.line),
            fixPrompt: "",
            aiDiagnosis: null,
            aiDiagnosisState: "pending",
            occurrences: 1,
        };
        incident.fixPrompt = buildFixPrompt(incident);

        incidents.push(incident);
        incidentBySignature.set(signature, incident);
        if (incidents.length > MAX_INCIDENTS) {
            incidents.shift();
        }

        sentinelLog(
            `Captured startup error in "${context}": ${message}` +
                (incident.file
                    ? `, pinpointed at ${incident.file}:${incident.line}`
                    : ", no project frame resolvable") +
                ` [${incident.classification}]`,
            "error",
        );
        if (incident.codeFrame) {
            sentinelLog(`Code frame:\n${incident.codeFrame}`, "error");
        }

        runAiDiagnosis(incident);
        schedulePersist();
        return incident;
    } catch {
        return null;
    }
};

const recordPhase = (
    name: string,
    status: StartupPhaseStatus,
    startedAtMs: number,
    error?: unknown,
) => {
    try {
        phases.set(name, {
            name,
            status,
            startedAt: new Date(startedAtMs).toISOString(),
            durationMs: status === "running" ? null : Date.now() - startedAtMs,
            error:
                error === undefined
                    ? null
                    : error instanceof Error
                      ? error.message
                      : String(error),
        });
        if (status !== "running") schedulePersist();
    } catch {}
};

/**
 * Run a boot phase that must never take the process down. Failures are
 * captured, diagnosed, and reported; the caller receives null.
 */
export const guardStartupStep = async <T>(
    label: string,
    task: () => Promise<T> | T,
    options?: { critical?: boolean },
): Promise<T | null> => {
    const startedAt = Date.now();
    recordPhase(label, "running", startedAt);
    try {
        const result = await task();
        recordPhase(label, "ok", startedAt);
        return result;
    } catch (error) {
        recordPhase(label, "failed", startedAt, error);
        captureStartupError(label, error, { critical: options?.critical });
        return null;
    }
};

/**
 * Same as guardStartupStep but with a soft timeout: on expiry the boot
 * continues and the task keeps running in the background (its late failure
 * is still captured).
 */
export const guardStartupStepWithTimeout = async <T>(
    label: string,
    timeoutMs: number,
    task: () => Promise<T> | T,
): Promise<T | null> => {
    const startedAt = Date.now();
    recordPhase(label, "running", startedAt);

    const taskOutcome = Promise.resolve()
        .then(task)
        .then(
            (value) => ({ status: "completed" as const, value }),
            (error) => ({ status: "failed" as const, error }),
        );

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const outcome =
        timeoutMs > 0
            ? await Promise.race([
                  taskOutcome,
                  new Promise<{ status: "timed_out" }>((resolve) => {
                      timeoutId = setTimeout(
                          () => resolve({ status: "timed_out" }),
                          timeoutMs,
                      );
                  }),
              ])
            : await taskOutcome;
    if (timeoutId) clearTimeout(timeoutId);

    if (outcome.status === "timed_out") {
        recordPhase(label, "timed_out", startedAt);
        void taskOutcome.then((finalOutcome) => {
            if (finalOutcome.status === "failed") {
                recordPhase(label, "failed", startedAt, finalOutcome.error);
                captureStartupError(`${label} (after timeout)`, finalOutcome.error);
            } else {
                recordPhase(label, "ok", startedAt);
            }
        });
        return null;
    }

    if (outcome.status === "failed") {
        recordPhase(label, "failed", startedAt, outcome.error);
        captureStartupError(label, outcome.error);
        return null;
    }

    recordPhase(label, "ok", startedAt);
    return outcome.value;
};

export const markPhaseSkipped = (name: string, reason?: string) => {
    recordPhase(name, "skipped", Date.now(), reason);
};

/* ------------------------------------------------------------------ */
/* Reports                                                             */
/* ------------------------------------------------------------------ */

export const getStartupSummary = () => {
    const phaseList = [...phases.values()];
    return {
        bootStartedAt,
        phases: {
            total: phaseList.length,
            ok: phaseList.filter((phase) => phase.status === "ok").length,
            failed: phaseList.filter((phase) => phase.status === "failed").length,
            timedOut: phaseList.filter((phase) => phase.status === "timed_out")
                .length,
            running: phaseList.filter((phase) => phase.status === "running")
                .length,
        },
        incidents: incidents.length,
        criticalIncidents: incidents.filter((incident) => incident.critical)
            .length,
        configurationIssues: getConfigurationIssues().map((issue) => issue.key),
        lastIncident: incidents.length
            ? {
                  context: incidents[incidents.length - 1].context,
                  message: incidents[incidents.length - 1].message,
                  location: incidents[incidents.length - 1].file
                      ? `${incidents[incidents.length - 1].file}:${incidents[incidents.length - 1].line}`
                      : null,
              }
            : null,
    };
};

export const getStartupReport = () => ({
    bootStartedAt,
    generatedAt: new Date().toISOString(),
    rootDir,
    pid: process.pid,
    summary: getStartupSummary(),
    configurationIssues: getConfigurationIssues(),
    phases: [...phases.values()],
    incidents,
});

/* ------------------------------------------------------------------ */
/* HTTP surfaces                                                       */
/* ------------------------------------------------------------------ */

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

type MinimalRequest = {
    socket?: { remoteAddress?: string | null };
    headers: Record<string, string | string[] | undefined>;
    url?: string;
};

export const isReportRequestAuthorized = (req: MinimalRequest): boolean => {
    try {
        if (process.env.NODE_ENV !== "production") return true;
        if (LOOPBACK_ADDRESSES.has(req.socket?.remoteAddress ?? "")) {
            return true;
        }

        const configuredToken = process.env.STARTUP_REPORT_TOKEN?.trim();
        if (!configuredToken) return false;

        const headerToken = req.headers["x-startup-report-token"];
        const headerValue = Array.isArray(headerToken)
            ? headerToken[0]
            : headerToken;
        if (headerValue?.trim() === configuredToken) return true;

        const queryToken = /[?&]token=([^&]+)/.exec(req.url ?? "")?.[1];
        return queryToken === configuredToken;
    } catch {
        return false;
    }
};

/**
 * Register the startup-report endpoint on the main express app. Typed
 * structurally so this module never imports express.
 */
export const installSentinelEndpoints = (app: {
    get: (
        path: string,
        handler: (req: MinimalRequest, res: {
            status: (code: number) => { json: (body: unknown) => unknown };
        }) => void,
    ) => unknown;
}) => {
    try {
        app.get("/startup-report", (req, res) => {
            if (!isReportRequestAuthorized(req)) {
                res.status(403).json({
                    success: false,
                    error: "forbidden",
                    hint: "Call from loopback or provide x-startup-report-token.",
                });
                return;
            }
            res.status(200).json({ success: true, report: getStartupReport() });
        });
    } catch (error) {
        captureStartupError("sentinel endpoint registration", error);
    }
};

/**
 * Dependency-free keep-alive HTTP server for when the main web surface
 * could not come up at all: keeps /healthz answering and serves the
 * startup report so the failure is observable instead of a dead port.
 */
export const startRescueServer = (portOverride?: number): void => {
    try {
        if (rescueServer) return;

        const port =
            portOverride ??
            Number.parseInt(process.env.PORT ?? "", 10) ??
            3000;
        const resolvedPort =
            Number.isInteger(port) && port > 0 && port <= 65_535 ? port : 3000;

        const server = http.createServer((req, res) => {
            try {
                const url = req.url ?? "/";
                if (url.startsWith("/healthz") || url.startsWith("/readyz")) {
                    res.writeHead(url.startsWith("/healthz") ? 200 : 503, {
                        "content-type": "application/json; charset=utf-8",
                        "cache-control": "no-store",
                    });
                    res.end(
                        JSON.stringify({
                            success: url.startsWith("/healthz"),
                            status: "rescue",
                            rescueMode: true,
                            startup: getStartupSummary(),
                        }),
                    );
                    return;
                }

                if (url.startsWith("/startup-report")) {
                    if (!isReportRequestAuthorized(req)) {
                        res.writeHead(403, {
                            "content-type": "application/json; charset=utf-8",
                        });
                        res.end(JSON.stringify({ success: false, error: "forbidden" }));
                        return;
                    }
                    res.writeHead(200, {
                        "content-type": "application/json; charset=utf-8",
                        "cache-control": "no-store",
                    });
                    res.end(JSON.stringify({ success: true, report: getStartupReport() }));
                    return;
                }

                res.writeHead(503, {
                    "content-type": "text/html; charset=utf-8",
                    "cache-control": "no-store",
                    "retry-after": "30",
                });
                res.end(
                    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\" /><title>VinDevs is recovering</title></head>" +
                        "<body style=\"margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display',system-ui,'Segoe UI',sans-serif\">" +
                        "<main style=\"width:min(32rem,calc(100vw - 3rem));padding:2rem;border:1px solid rgba(255,255,255,0.12);border-radius:1.25rem;background:rgba(255,255,255,0.04)\">" +
                        "<h1>VinDevs is recovering.</h1>" +
                        "<p style=\"color:rgba(248,250,252,0.78);line-height:1.6\">Startup hit a problem. The failure has been pinpointed and diagnosed automatically; the service will retry on its own. Please check back shortly.</p>" +
                        "</main></body></html>",
                );
            } catch {
                try {
                    res.writeHead(500);
                    res.end();
                } catch {}
            }
        });

        server.on("error", (error) => {
            rescueServer = null;
            sentinelLog(
                `Rescue server could not bind port ${resolvedPort}: ${
                    error instanceof Error ? error.message : String(error)
                }. Retrying in 15s.`,
                "error",
            );
            const retry = setTimeout(() => startRescueServer(portOverride), 15_000);
            retry.unref?.();
        });

        server.listen(resolvedPort, "0.0.0.0", () => {
            sentinelLog(
                `Rescue server is answering on port ${resolvedPort} (/healthz, /startup-report).`,
            );
        });
        rescueServer = server;
    } catch (error) {
        captureStartupError("rescue server", error);
    }
};

export const stopRescueServer = () => {
    try {
        rescueServer?.close();
    } catch {}
    rescueServer = null;
};

/* ------------------------------------------------------------------ */
/* Global handlers                                                     */
/* ------------------------------------------------------------------ */

export const installStartupSentinel = () => {
    if (sentinelInstalled) return;
    sentinelInstalled = true;

    // Registering these listeners also switches Node/Bun away from the
    // default die-on-uncaught behavior: the process stays alive, the error
    // gets pinpointed and diagnosed instead.
    process.on("uncaughtException", (error) => {
        captureStartupError("uncaughtException", error, { critical: true });
    });
    process.on("unhandledRejection", (reason) => {
        captureStartupError("unhandledRejection", reason, { critical: true });
    });
    process.on("exit", () => {
        try {
            persistReport();
        } catch {}
    });

    sentinelLog(
        "Installed: startup errors will be pinpointed, AI-diagnosed, and never fatal.",
    );
};
