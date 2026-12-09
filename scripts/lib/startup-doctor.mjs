// Startup doctor: crash pinpointing, AI diagnosis, and process supervision
// shared by the launcher scripts (start-localhost / start-globalhost / run-bun).
//
// Design rule: nothing in this module may ever throw out of its public
// functions. The doctor exists to keep startup alive; a broken doctor must
// degrade to "no diagnosis", never to a crash of its own.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const MAX_TAIL_BYTES = 64 * 1024;
const CODE_FRAME_CONTEXT_LINES = 6;
const AI_REQUEST_TIMEOUT_MS = 25_000;

/* ------------------------------------------------------------------ */
/* Output capture                                                      */
/* ------------------------------------------------------------------ */

export class OutputRing {
    constructor(maxBytes = MAX_TAIL_BYTES) {
        this.maxBytes = maxBytes;
        this.chunks = [];
        this.size = 0;
    }

    push(chunk) {
        try {
            const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
            this.chunks.push(text);
            this.size += text.length;
            while (this.size > this.maxBytes && this.chunks.length > 1) {
                this.size -= this.chunks[0].length;
                this.chunks.shift();
            }
        } catch {}
    }

    tail(maxChars = 12_000) {
        try {
            const joined = this.chunks.join("");
            return joined.length > maxChars ? joined.slice(-maxChars) : joined;
        } catch {
            return "";
        }
    }
}

const stripAnsi = (input) => input.replace(/\x1B\[[0-9;]*m/g, "");

/* ------------------------------------------------------------------ */
/* Error pinpointing                                                   */
/* ------------------------------------------------------------------ */

// Paths may contain spaces (e.g. "My Work/..."), so parse lines paren-aware
// first ("at fn (path:1:2)"), then "at path:1:2", then a whitespace-free match.
const PAREN_FRAME_PATTERN =
    /\((?:file:\/\/)?([^()]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)):(\d+)(?::(\d+))?\)/;
const AT_FRAME_PATTERN =
    /\bat\s+(?:file:\/\/)?([^()]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)):(\d+)(?::(\d+))?\s*$/;
const BARE_LOCATION_PATTERN =
    /(?:file:\/\/)?((?:[A-Za-z]:)?[^\s'"()]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)):(\d+)(?::(\d+))?/;

const matchFrameInLine = (line) => {
    const match =
        PAREN_FRAME_PATTERN.exec(line) ??
        AT_FRAME_PATTERN.exec(line) ??
        BARE_LOCATION_PATTERN.exec(line);
    if (!match) return null;
    return {
        file: match[1].trim(),
        line: Number.parseInt(match[2], 10),
        column: match[3] ? Number.parseInt(match[3], 10) : null,
    };
};

const isProjectFile = (filePath, rootDir) => {
    if (!filePath) return false;
    if (filePath.includes("node_modules")) return false;
    if (filePath.startsWith("node:")) return false;
    const resolved = path.isAbsolute(filePath)
        ? filePath
        : path.join(rootDir, filePath);
    return resolved.startsWith(rootDir);
};

/**
 * Scan console output (or a stack trace) for the most relevant project
 * source location. Prefers the last error block and the first frame inside
 * the repository (skipping node_modules / runtime internals).
 */
export const pinpointError = (outputText, rootDir) => {
    try {
        const text = stripAnsi(outputText ?? "");
        const lines = text.split(/\r?\n/);

        // Find the beginning of the last error block so locations from
        // ordinary startup logs don't win over the crash itself.
        let errorStart = 0;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (
                /(?:^|\s)(?:error|typeerror|rangeerror|syntaxerror|referenceerror|uncaught|unhandled|panic|fatal)[\s:]/i.test(
                    lines[i],
                )
            ) {
                errorStart = i;
                break;
            }
        }

        const candidates = [];
        for (const outputLine of lines.slice(errorStart)) {
            const frame = matchFrameInLine(outputLine);
            if (frame) candidates.push(frame);
        }

        const projectHit = candidates.find((c) => isProjectFile(c.file, rootDir));
        const hit = projectHit ?? candidates[0] ?? null;

        // The error message: first line of the last error block.
        const messageLine = lines
            .slice(errorStart)
            .find((line) => line.trim().length > 0);

        return {
            message: messageLine?.trim() ?? null,
            file: hit?.file ?? null,
            line: hit?.line ?? null,
            column: hit?.column ?? null,
            inProject: Boolean(projectHit),
        };
    } catch {
        return { message: null, file: null, line: null, column: null, inProject: false };
    }
};

/** Build a readable code frame around file:line, or null when unavailable. */
export const buildCodeFrame = (filePath, lineNumber, rootDir) => {
    try {
        if (!filePath || !lineNumber) return null;
        const resolved = path.isAbsolute(filePath)
            ? filePath
            : path.join(rootDir ?? process.cwd(), filePath);
        if (!fs.existsSync(resolved)) return null;

        const lines = fs.readFileSync(resolved, "utf8").split(/\r?\n/);
        const start = Math.max(0, lineNumber - 1 - CODE_FRAME_CONTEXT_LINES);
        const end = Math.min(lines.length, lineNumber + CODE_FRAME_CONTEXT_LINES);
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

/* ------------------------------------------------------------------ */
/* Fix prompt + AI diagnosis                                           */
/* ------------------------------------------------------------------ */

/**
 * A ready-to-paste prompt for an AI coding assistant (Claude Code, etc.)
 * containing everything needed to reproduce and fix the failure.
 */
export const buildFixPrompt = (report) => {
    const parts = [
        "My app failed during startup. Find and fix the root cause.",
        "",
        `Repository: ${report.rootDir}`,
        `Launch mode: ${report.mode}`,
        `When: ${report.timestamp}`,
        report.exitCode !== null && report.exitCode !== undefined
            ? `Process exit code: ${report.exitCode}`
            : null,
        report.signal ? `Terminated by signal: ${report.signal}` : null,
        "",
        `Error: ${report.pinpoint?.message ?? "unknown (see log tail below)"}`,
        report.pinpoint?.file
            ? `Exact location: ${report.pinpoint.file}:${report.pinpoint.line}${
                  report.pinpoint.column ? `:${report.pinpoint.column}` : ""
              }`
            : "Exact location: could not be determined from the output; identify it from the log tail below.",
    ];

    if (report.codeFrame) {
        parts.push("", "Code at that location:", "```", report.codeFrame, "```");
    }

    if (report.logTail) {
        parts.push(
            "",
            "Last console output before the failure:",
            "```",
            report.logTail.slice(-6000),
            "```",
        );
    }

    parts.push(
        "",
        "Requirements:",
        "- Fix the root cause, not the symptom.",
        "- Keep every other startup behavior unchanged.",
        "- Validate with `npm run typecheck` and by rebooting via `npm run start:local`.",
    );

    return parts.filter((line) => line !== null).join("\n");
};

const DIAGNOSIS_SYSTEM_PROMPT = [
    "You are a senior TypeScript/Bun/Node.js production engineer.",
    "A service crashed during startup. Using the crash report, answer with EXACTLY this structure:",
    "ROOT CAUSE: <one or two sentences>",
    "EXACT LOCATION: <file:line, or 'unknown'>",
    "FIX: <numbered, concrete steps or a code patch>",
    "PREVENTION: <one sentence on how to avoid recurrence>",
    "CONFIDENCE: <high|medium|low>",
].join("\n");

const fetchWithTimeout = async (url, options) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
};

const parseModelList = (value) =>
    (value ?? "")
        .split(/[,\s]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);

const envFlagEnabled = (value) => /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

const isGeminiEnabled = () => envFlagEnabled(process.env.AI_ENABLE_GEMINI);

// A rate-limited or retired primary model must not silence the diagnosis:
// walk the same fallback pools the app's AiAssistService uses.
const geminiModelPool = () => [
    ...new Set([
        process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash-lite",
        ...parseModelList(process.env.GEMINI_MODEL_FALLBACKS),
        "gemini-2.0-flash",
        "gemini-1.5-flash-latest",
    ]),
];

const openRouterModelPool = () => [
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

const askGemini = async (prompt) => {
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
                            { parts: [{ text: `${DIAGNOSIS_SYSTEM_PROMPT}\n\n${prompt}` }] },
                        ],
                    }),
                },
            );
            if (!response.ok) continue;

            const payload = await response.json();
            const text = payload?.candidates?.[0]?.content?.parts
                ?.map((part) => part?.text ?? "")
                .join("")
                .trim();
            if (text) return { provider: "gemini", model, diagnosis: text };
        } catch {}
    }
    return null;
};

const askOpenRouter = async (prompt) => {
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

            const payload = await response.json();
            const text = payload?.choices?.[0]?.message?.content?.trim();
            if (text) return { provider: "openrouter", model, diagnosis: text };
        } catch {}
    }
    return null;
};

/**
 * Ask the configured AI providers (OpenRouter first; Gemini only when
 * AI_ENABLE_GEMINI=1) to
 * diagnose the crash. Returns null when no provider is configured or all
 * of them fail, the caller still gets the local pinpoint + fix prompt.
 */
export const diagnoseWithAI = async (fixPrompt) => {
    const providers = isGeminiEnabled()
        ? [askOpenRouter, askGemini]
        : [askOpenRouter];
    for (const provider of providers) {
        try {
            const result = await provider(fixPrompt);
            if (result) return result;
        } catch {}
    }
    return null;
};

/* ------------------------------------------------------------------ */
/* Report persistence + console output                                 */
/* ------------------------------------------------------------------ */

export const resolveReportDirectory = (rootDir) => {
    const candidates = [
        process.env.STARTUP_REPORT_DIR?.trim(),
        path.join(rootDir, "data", "startup-reports"),
        path.join(os.tmpdir(), "astralbot-startup-reports"),
    ].filter(Boolean);

    for (const candidate of candidates) {
        try {
            fs.mkdirSync(candidate, { recursive: true });
            return candidate;
        } catch {}
    }
    return null;
};

export const writeCrashReport = (rootDir, report) => {
    try {
        const directory = resolveReportDirectory(rootDir);
        if (!directory) return null;

        const stamp = new Date(report.timestamp)
            .toISOString()
            .replace(/[:.]/g, "-");
        const jsonPath = path.join(directory, `crash-${stamp}.json`);
        fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(
            path.join(directory, "latest-crash.json"),
            JSON.stringify(report, null, 2),
        );

        const promptPath = path.join(directory, "FIX_PROMPT.md");
        const promptDocument = [
            `# Startup crash, ${report.timestamp}`,
            "",
            "Paste the prompt below into Claude Code (or any AI assistant) to fix the failure:",
            "",
            "````",
            report.fixPrompt,
            "````",
            "",
            report.aiDiagnosis
                ? `## AI diagnosis (${report.aiDiagnosis.provider}/${report.aiDiagnosis.model})\n\n${report.aiDiagnosis.diagnosis}`
                : "## AI diagnosis\n\nUnavailable (no AI provider reachable at crash time).",
        ].join("\n");
        fs.writeFileSync(promptPath, promptDocument);

        return { jsonPath, promptPath };
    } catch {
        return null;
    }
};

const BOX_WIDTH = 76;
const boxLine = (text = "") => {
    const clean = text.length > BOX_WIDTH - 4 ? `${text.slice(0, BOX_WIDTH - 7)}...` : text;
    return `│ ${clean.padEnd(BOX_WIDTH - 4)} │`;
};

export const printDoctorSummary = (tag, report, savedPaths) => {
    try {
        const lines = [
            `┌${"─".repeat(BOX_WIDTH - 2)}┐`,
            boxLine("STARTUP DOCTOR, the process failed, supervision kept it managed"),
            boxLine(),
            boxLine(`Error   : ${report.pinpoint?.message ?? "unknown"}`),
            boxLine(
                `Location: ${
                    report.pinpoint?.file
                        ? `${report.pinpoint.file}:${report.pinpoint.line}`
                        : "not identified (see log tail in the crash report)"
                }`,
            ),
        ];

        if (report.aiDiagnosis) {
            lines.push(boxLine(), boxLine(`AI diagnosis (${report.aiDiagnosis.provider}):`));
            for (const diagnosisLine of report.aiDiagnosis.diagnosis.split("\n").slice(0, 14)) {
                lines.push(boxLine(`  ${diagnosisLine}`));
            }
        } else {
            lines.push(boxLine(), boxLine("AI diagnosis: unavailable (no provider configured/reachable)"));
        }

        lines.push(boxLine());
        if (savedPaths) {
            lines.push(boxLine(`Crash report : ${savedPaths.jsonPath}`));
            lines.push(boxLine(`Fix prompt   : ${savedPaths.promptPath}`));
        }
        lines.push(`└${"─".repeat(BOX_WIDTH - 2)}┘`);

        console.error(lines.map((line) => `${tag} ${line}`).join("\n"));
    } catch {}
};

/* ------------------------------------------------------------------ */
/* Supervision                                                         */
/* ------------------------------------------------------------------ */

const asBool = (value) => /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

/**
 * Run `command args` under supervision: capture output, and when the child
 * exits abnormally, pinpoint the failure, ask an AI for the fix, persist the
 * crash report, and restart with exponential backoff. Restarts forever by
 * default (STARTUP_SUPERVISOR_MAX_RESTARTS overrides; STARTUP_SUPERVISOR=0
 * disables supervision entirely and reproduces the old single-shot behavior).
 */
export const superviseChild = ({ tag, rootDir, command, args, mode }) => {
    const supervisorEnabled = !(
        process.env.STARTUP_SUPERVISOR !== undefined &&
        !asBool(process.env.STARTUP_SUPERVISOR)
    );
    const maxRestarts = Number.parseInt(
        process.env.STARTUP_SUPERVISOR_MAX_RESTARTS ?? "",
        10,
    );
    const restartLimit = Number.isInteger(maxRestarts) && maxRestarts >= 0
        ? maxRestarts
        : Infinity;

    const INITIAL_BACKOFF_MS = 1_000;
    const MAX_BACKOFF_MS = 60_000;
    const HEALTHY_UPTIME_MS = 5 * 60 * 1_000;

    let backoffMs = INITIAL_BACKOFF_MS;
    let restarts = 0;
    let activeChild = null;
    let shuttingDown = false;

    // Forward termination signals so ctrl-c / service stop kills the child
    // instead of triggering a "crash" restart.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
        process.on(signal, () => {
            shuttingDown = true;
            try {
                activeChild?.kill(signal);
            } catch {}
            // Give the child a moment to exit cleanly, then follow it.
            setTimeout(() => process.exit(0), 2_000).unref?.();
        });
    }

    const handleCrash = async (exitCode, signal, ring) => {
        const timestamp = new Date().toISOString();
        const logTail = ring.tail();
        const pinpoint = pinpointError(logTail, rootDir);
        const codeFrame = buildCodeFrame(pinpoint.file, pinpoint.line, rootDir);

        const report = {
            timestamp,
            mode,
            rootDir,
            exitCode,
            signal,
            restarts,
            pinpoint,
            codeFrame,
            logTail,
            fixPrompt: null,
            aiDiagnosis: null,
        };
        report.fixPrompt = buildFixPrompt(report);

        console.error(
            `${tag} Process exited (${signal ? `signal ${signal}` : `code ${exitCode}`}). Running startup doctor...`,
        );
        report.aiDiagnosis = await diagnoseWithAI(report.fixPrompt);

        const savedPaths = writeCrashReport(rootDir, report);
        printDoctorSummary(tag, report, savedPaths);
        return report;
    };

    const launch = () => {
        const ring = new OutputRing();
        const startedAt = Date.now();

        // Pipe (not inherit) so the doctor can read the crash output while
        // still echoing everything through. FORCE_COLOR keeps dev logs
        // readable since the child no longer sees a TTY.
        const childEnv = { ...process.env };
        if (process.stdout.isTTY && childEnv.FORCE_COLOR === undefined) {
            childEnv.FORCE_COLOR = "1";
        }

        const child = spawn(command, args, {
            cwd: rootDir,
            env: childEnv,
            stdio: ["inherit", "pipe", "pipe"],
        });
        activeChild = child;

        child.stdout?.on("data", (chunk) => {
            ring.push(chunk);
            process.stdout.write(chunk);
        });
        child.stderr?.on("data", (chunk) => {
            ring.push(chunk);
            process.stderr.write(chunk);
        });

        child.on("error", (error) => {
            ring.push(`\nerror: failed to start ${command}: ${error.message}\n`);
            void onExit(1, null, ring, startedAt);
        });

        child.on("exit", (code, signal) => {
            void onExit(code, signal, ring, startedAt);
        });
    };

    const onExit = async (code, signal, ring, startedAt) => {
        activeChild = null;

        if (shuttingDown || (signal && code === null && ["SIGINT", "SIGTERM", "SIGHUP"].includes(signal))) {
            process.exit(0);
            return;
        }

        if (code === 0) {
            process.exit(0);
            return;
        }

        await handleCrash(code, signal, ring);

        if (!supervisorEnabled || restarts >= restartLimit) {
            console.error(
                `${tag} Supervision ${supervisorEnabled ? "restart limit reached" : "disabled"}; exiting with code ${code ?? 1}.`,
            );
            process.exit(code ?? 1);
            return;
        }

        // A long healthy run resets the backoff so an occasional crash after
        // hours of uptime restarts quickly instead of waiting a full minute.
        if (Date.now() - startedAt > HEALTHY_UPTIME_MS) {
            backoffMs = INITIAL_BACKOFF_MS;
        }

        restarts += 1;
        console.error(
            `${tag} Restarting in ${Math.round(backoffMs / 1000)}s (restart #${restarts}). The startup doctor report above pinpoints the failure.`,
        );
        setTimeout(() => {
            launch();
        }, backoffMs);
        backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
    };

    launch();
};
