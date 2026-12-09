export type DebugLevel = "log" | "info" | "warn" | "error" | "security" | "bot";

export type DebugEntry = {
    timestamp: number;
    level: DebugLevel;
    message: string;
};

export const DEBUG_LOG_LIMIT = 120;
export const DEBUG_ERROR_LIMIT = 50;

const logBuffer: DebugEntry[] = [];
const errorBuffer: DebugEntry[] = [];
let captureInstalled = false;
let captureEnabled = true;

const pushEntry = (buffer: DebugEntry[], entry: DebugEntry, limit: number) => {
    buffer.push(entry);
    if (buffer.length > limit) {
        buffer.splice(0, buffer.length - limit);
    }
};

const stripAnsi = (input: string) =>
    input.replace(/\x1B\[[0-9;]*m/g, "");

const truncate = (value: string, max = 1400) =>
    value.length > max ? `${value.slice(0, max - 3)}...` : value;

const formatError = (error: Error) =>
    truncate(error.stack ?? `${error.name}: ${error.message}`);

const formatArg = (arg: unknown) => {
    if (typeof arg === "string") return arg;
    if (arg instanceof Error) return formatError(arg);
    try {
        return JSON.stringify(arg);
    } catch {
        return String(arg);
    }
};

const formatConsoleMessage = (args: unknown[]) =>
    args.map(formatArg).join(" ").trim();

const detectLevel = (fallback: DebugLevel, message: string): DebugLevel => {
    const clean = stripAnsi(message);
    if (clean.includes("[ERROR]")) return "error";
    if (clean.includes("[SECURITY]")) return "security";
    if (clean.includes("[BOT]")) return "bot";
    return fallback;
};

export const recordDebugLog = (level: DebugLevel, message: string) => {
    if (!captureEnabled) return;
    const entry: DebugEntry = {
        timestamp: Date.now(),
        level,
        message: truncate(message),
    };

    pushEntry(logBuffer, entry, DEBUG_LOG_LIMIT);

    if (level === "error" || level === "security") {
        pushEntry(errorBuffer, entry, DEBUG_ERROR_LIMIT);
    }
};

export const clearDebugBuffers = () => {
    logBuffer.length = 0;
    errorBuffer.length = 0;
};

export const setDebugCaptureEnabled = (enabled: boolean) => {
    captureEnabled = enabled;
};

export const installDebugCapture = () => {
    if (captureInstalled) return;
    captureInstalled = true;

    const originalLog = console.log.bind(console);
    const originalWarn = console.warn.bind(console);
    const originalError = console.error.bind(console);

    console.log = (...args: unknown[]) => {
        const message = formatConsoleMessage(args);
        if (message) {
            recordDebugLog(detectLevel("log", message), message);
        }
        originalLog(...args);
    };

    console.warn = (...args: unknown[]) => {
        const message = formatConsoleMessage(args);
        if (message) {
            recordDebugLog(detectLevel("warn", message), message);
        }
        originalWarn(...args);
    };

    console.error = (...args: unknown[]) => {
        const message = formatConsoleMessage(args);
        if (message) {
            recordDebugLog("error", message);
        }
        originalError(...args);
    };

    process.on("unhandledRejection", (reason) => {
        const message =
            reason instanceof Error ? formatError(reason) : String(reason);
        recordDebugLog("error", `Unhandled rejection: ${message}`);
    });

    process.on("uncaughtException", (error) => {
        recordDebugLog("error", `Uncaught exception: ${formatError(error)}`);
    });
};

export const getDebugLogs = (since?: number) =>
    since ? logBuffer.filter((entry) => entry.timestamp >= since) : [...logBuffer];

export const getDebugErrors = (since?: number) =>
    since
        ? errorBuffer.filter((entry) => entry.timestamp >= since)
        : [...errorBuffer];
