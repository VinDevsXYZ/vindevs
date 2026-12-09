// Dependencies
import chalk, { type ChalkInstance } from "chalk";

// Structured, leveled logging.
//
// In production (NODE_ENV=production) every log is emitted as a single-line JSON
// object so it can be shipped to / parsed by a log aggregator. In development it
// is pretty-printed with chalk colours. All output carries an ISO timestamp and
// a level. The historical `logMessage(message, type)` and `logger(message)`
// helpers are preserved (they route through the new core), so the ~200 existing
// callers keep working unchanged.

export type LogLevel = "debug" | "info" | "warn" | "error";

// Type Definitions
export type LogType =
    | "bot"
    | "error"
    | "default"
    | "security"
    | "ban_scheduler"
    | "mute_scheduler";
export type LogStringsType = {
    [key in LogType]: {
        title: string;
        colour: ChalkInstance;
        level: LogLevel;
    };
};

// J: logStrings
export const logStrings: LogStringsType = {
    bot: {
        title: "BOT",
        colour: chalk.greenBright,
        level: "info",
    },
    error: {
        title: "ERROR",
        colour: chalk.redBright,
        level: "error",
    },
    default: {
        title: "LOG",
        colour: chalk.greenBright,
        level: "info",
    },
    security: {
        title: "SECURITY",
        colour: chalk.red,
        level: "warn",
    },
    ban_scheduler: {
        title: "BAN SCHEDULER",
        colour: chalk.yellowBright,
        level: "info",
    },
    mute_scheduler: {
        title: "MUTE SCHEDULER",
        colour: chalk.yellowBright,
        level: "info",
    },
};

const isProduction = process.env.NODE_ENV === "production";

const levelConsole: Record<LogLevel, (...args: unknown[]) => void> = {
    debug: console.debug.bind(console),
    info: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
};

export type LogFields = Record<string, unknown>;

export type LogOptions = {
    /** Severity. Defaults to the level mapped from `type`, else "info". */
    level?: LogLevel;
    /** Category/tag (drives the dev colour + title). Defaults to "default". */
    type?: LogType;
    /** Arbitrary structured metadata included in JSON output. */
    fields?: LogFields;
};

/**
 * Core logging entrypoint. Prefer the level helpers (logInfo/logWarn/...) for
 * new code; this is exported for callers that need to pass a dynamic level.
 */
export const log = (message: string, options: LogOptions = {}) => {
    const type: LogType = options.type ?? "default";
    const meta = logStrings[type] ?? logStrings.default;
    const level: LogLevel = options.level ?? meta.level;
    const emit = levelConsole[level] ?? levelConsole.info;
    const timestamp = new Date().toISOString();

    if (isProduction) {
        emit(
            JSON.stringify({
                timestamp,
                level,
                type,
                msg: message,
                ...(options.fields ?? {}),
            })
        );
        return;
    }

    const prefix = chalk.bold(meta.colour(`[${meta.title}]`));
    const dim = chalk.dim(timestamp);
    if (options.fields && Object.keys(options.fields).length > 0) {
        emit(`${dim} ${prefix} ${message}`, options.fields);
    } else {
        emit(`${dim} ${prefix} ${message}`);
    }
};

// --- Level helpers (preferred for new code) ---
export const logDebug = (message: string, fields?: LogFields) =>
    log(message, { level: "debug", fields });
export const logInfo = (message: string, fields?: LogFields) =>
    log(message, { level: "info", fields });
export const logWarn = (message: string, fields?: LogFields) =>
    log(message, { level: "warn", fields });
export const logError = (message: string, error?: unknown, fields?: LogFields) => {
    const errorFields =
        error instanceof Error
            ? { error: error.message, stack: error.stack }
            : error !== undefined
            ? { error }
            : {};
    log(message, { level: "error", type: "error", fields: { ...errorFields, ...fields } });
};

// --- Backwards-compatible API (unchanged call signatures) ---

// F: logMessage
export const logMessage = function (message: string, type?: LogType) {
    log(message, { type: type ?? "default" });
};

// src/utils/logger.ts
export const logger = (message: string) => {
    log(message, { type: "default" });
};
