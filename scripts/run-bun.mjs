import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
    OutputRing,
    pinpointError,
    buildCodeFrame,
    buildFixPrompt,
    diagnoseWithAI,
    writeCrashReport,
    printDoctorSummary,
} from "./lib/startup-doctor.mjs";

const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);

const resolveRuntimeBin = (name) => {
    const extension = process.platform === "win32" ? ".cmd" : "";
    const candidates = [
        path.join(rootDir, "node_modules", ".bin", `${name}${extension}`),
        path.join(process.env.HOME ?? "", ".bun", "bin", `${name}${extension}`),
        path.join("/opt/homebrew/bin", `${name}${extension}`),
        path.join("/usr/local/bin", `${name}${extension}`),
    ];

    return (
        candidates.find((candidate) => candidate && fs.existsSync(candidate)) ??
        name
    );
};

const runtimeArgs = process.argv.slice(2);
// A nonzero exit from `bun test` means failing tests, not a crash, the
// doctor only runs for app-style invocations.
const isTestRun = runtimeArgs[0] === "test";

const runtimeCommand = resolveRuntimeBin("bun");
const ring = new OutputRing();

const childEnv = { ...process.env };
if (!isTestRun && process.stdout.isTTY && childEnv.FORCE_COLOR === undefined) {
    childEnv.FORCE_COLOR = "1";
}

const child = spawn(runtimeCommand, runtimeArgs, {
    cwd: rootDir,
    env: childEnv,
    stdio: isTestRun ? "inherit" : ["inherit", "pipe", "pipe"],
});

child.stdout?.on("data", (chunk) => {
    ring.push(chunk);
    process.stdout.write(chunk);
});
child.stderr?.on("data", (chunk) => {
    ring.push(chunk);
    process.stderr.write(chunk);
});

const runCrashDoctor = async (exitCode, signal) => {
    const logTail = ring.tail();
    const pinpoint = pinpointError(logTail, rootDir);
    const report = {
        timestamp: new Date().toISOString(),
        mode: "run-bun",
        rootDir,
        exitCode,
        signal,
        restarts: 0,
        pinpoint,
        codeFrame: buildCodeFrame(pinpoint.file, pinpoint.line, rootDir),
        logTail,
        fixPrompt: null,
        aiDiagnosis: null,
    };
    report.fixPrompt = buildFixPrompt(report);
    report.aiDiagnosis = await diagnoseWithAI(report.fixPrompt);
    const savedPaths = writeCrashReport(rootDir, report);
    printDoctorSummary("[run-bun]", report, savedPaths);
};

child.on("exit", (code, signal) => {
    if (signal) {
        process.kill(process.pid, signal);
        return;
    }
    if (code !== 0 && !isTestRun) {
        void runCrashDoctor(code, signal).finally(() => {
            process.exit(code ?? 0);
        });
        return;
    }
    process.exit(code ?? 0);
});

child.on("error", (error) => {
    console.error(
        `[run-bun] Failed to start ${runtimeCommand}: ${error.message}`,
    );
    process.exit(1);
});
