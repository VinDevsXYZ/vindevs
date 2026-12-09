import { assertProductionRuntimeSafety } from "./utils/runtimeSafety";
// Config
import Configuration, { configurationIssues } from "./Configuration";

// Dependencies
import type { Client } from "@/utils/SapphireClient";
import { logMessage } from "@utils/logger";
import { VindbDatabase } from "@/utils/prisma";
import { registerLazyFileRoutes } from "@/utils/lazyFileRouter";

import express from "express";
import fs from "fs";
import path from "path";
import { gzipSync } from "zlib";
import { fileURLToPath } from "url";
import compression from "compression";
import { installDebugCapture } from "@/services/DebugService";
import {
    captureStartupError,
    guardStartupStep,
    guardStartupStepWithTimeout,
    getStartupSummary,
    installSentinelEndpoints,
    startRescueServer,
} from "@/services/StartupSentinelService";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PREMIUM_VOICE_ARCHIVE_SWEEP_MS = 30 * 60 * 1000;
const PREMIUM_BENEFIT_EXPIRY_SWEEP_MS = 15 * 60 * 1000;
const ASSET_PAYOUT_SWEEP_MS = 60 * 60 * 1000;
const ROBLOX_GAMEPASS_CLEANUP_SWEEP_MS = 60 * 60 * 1000;
const MARKETPLACE_FORUM_RECONCILIATION_MS = 5 * 60 * 1000;
const MARKETPLACE_FORUM_RECONCILIATION_START_DELAY_MS = 60 * 1000;
const MARKETPLACE_REVISION_SWEEP_MS = 60 * 60 * 1000;
const MARKETPLACE_EXPIRATION_SWEEP_MS = 60 * 60 * 1000;
const MARKETPLACE_NUDGE_SWEEP_MS = 60 * 60 * 1000;
const STAFF_OS_SWEEP_MS = 24 * 60 * 60 * 1000;
// Automod decisions store the offending message content so staff can review
// what was actually removed. That copy is the retention obligation, and this
// sweep is the only thing that discharges it, daily is the coarsest cadence
// that still keeps the 90-day window honest.
const AUTOMOD_DECISION_SWEEP_MS = 24 * 60 * 60 * 1000;
const WORKSPACE_INACTIVITY_SWEEP_MS = 12 * 60 * 60 * 1000;
const PROTECTED_DEAL_SWEEP_MS = 60 * 60 * 1000;
// Deliberately frequent: every cycle this is late is a window where a customer
// has paid and the deal still shows as unfunded.
const STRIPE_RECOVERY_SWEEP_MS = 15 * 60 * 1000;
// Plan expiry is recomputed from the dates on every entitlement read, so this
// sweep only settles the stored status and the downgrade side effects. Hourly
// is ample.
const ORG_PLAN_EXPIRY_SWEEP_MS = 60 * 60 * 1000;
const VIDEO_FEED_SYNC_SWEEP_MS = 30 * 60 * 1000;
const X_FEED_SYNC_SWEEP_MS = 30 * 60 * 1000;
let webServer: import("node:http").Server | null = null;
let marketplaceForumSchedulerStarted = false;
let marketplaceForumReconciliationPromise: Promise<void> | null = null;

installDebugCapture();

// Missing required env vars no longer throw inside Configuration (they get
// inert fallbacks so the boot can proceed); report them here so the sentinel
// pinpoints exactly which variables need fixing and asks the AI for the fix.
if (configurationIssues.length > 0) {
    captureStartupError(
        "configuration",
        new Error(
            `Missing or invalid required environment variables: ${configurationIssues
                .map((issue) => issue.key)
                .join(", ")}. The app booted with fallback values; features depending on these will be degraded.`,
        ),
        { critical: true },
    );
}

const parseBooleanEnv = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

assertProductionRuntimeSafety();

const testerProgramMode = parseBooleanEnv(process.env.TESTER_PROGRAM_MODE);
const testerProgramHost = (
    process.env.TESTER_PROGRAM_HOST ?? "testing-program.vindevs.xyz"
)
    .trim()
    .toLowerCase();

const isTesterProgramRequest = (req: express.Request) => {
    if (!testerProgramMode || !testerProgramHost) return false;
    const forwardedHost = req.headers["x-forwarded-host"];
    const rawHost =
        (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ??
        req.headers.host ??
        "";
    const hostname = rawHost
        .split(",")[0]
        ?.trim()
        .toLowerCase()
        .replace(/:\d+$/, "");
    // Local preview shares the same root behavior as the public tunnel. It
    // prevents an agreement reload from dropping a tester onto the unrelated
    // main-app root when they open http://127.0.0.1:3310 directly.
    return (
        hostname === testerProgramHost ||
        hostname === "127.0.0.1" ||
        hostname === "localhost"
    );
};

const startupConnectivityDegraded = parseBooleanEnv(
    process.env.STARTUP_CONNECTIVITY_DEGRADED,
);
const startupDisableDiscordBoot = parseBooleanEnv(
    process.env.STARTUP_DISABLE_DISCORD_BOOT,
);
const startupDisableSecurityMiddleware = parseBooleanEnv(
    process.env.STARTUP_DISABLE_SECURITY_MIDDLEWARE,
);
const startupHeartbeatEnabled = parseBooleanEnv(
    process.env.STARTUP_HEARTBEAT_ENABLED,
);
const startupDiscordMinimal = parseBooleanEnv(
    process.env.STARTUP_DISCORD_MINIMAL,
);
const startupSkipVindbPreload = parseBooleanEnv(
    process.env.STARTUP_SKIP_VINDB_PRELOAD,
);
const startupSkipVindbBackgroundWarmup = parseBooleanEnv(
    process.env.STARTUP_SKIP_VINDB_BACKGROUND_WARMUP,
);

if (startupDisableDiscordBoot) {
    logMessage(
        "STARTUP_DISABLE_DISCORD_BOOT is enabled. Skipping Discord send guard import for local diagnostics.",
        "bot",
    );
} else {
    void import("@/utils/discordSendGuard")
        .then(({ installDiscordComponentsV2SendGuard }) => {
            installDiscordComponentsV2SendGuard();
        })
        .catch((error) => {
            captureStartupError("discord send guard", error);
            logMessage(
                `Failed to install Discord send guard: ${
                    error instanceof Error ? error.message : String(error)
                }`,
                "error",
            );
        });
}

const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });

// Both step runners delegate to the StartupSentinel: failures are recorded,
// pinpointed (file:line + code frame), AI-diagnosed, and NEVER propagate,
// the boot always continues and the outcome lands in /startup-report.
const runStartupStep = async <T>(
    label: string,
    task: () => Promise<T> | T,
): Promise<T | null> => {
    const startedAt = Date.now();
    logMessage(`Startup step: ${label}...`, "bot");
    const result = await guardStartupStep(label, task);
    if (result === null) {
        logMessage(
            `Startup step failed (captured by sentinel, boot continues): ${label} (${Date.now() - startedAt}ms).`,
            "error",
        );
    } else {
        logMessage(
            `Startup step complete: ${label} (${Date.now() - startedAt}ms).`,
            "bot",
        );
    }
    return result;
};

const runStartupStepWithTimeout = async <T>(
    label: string,
    timeoutMs: number,
    task: () => Promise<T> | T,
): Promise<T | null> => {
    const startedAt = Date.now();
    logMessage(
        `Startup step: ${label}...${timeoutMs > 0 ? ` (timeout ${timeoutMs}ms)` : ""}`,
        "bot",
    );
    const result = await guardStartupStepWithTimeout(label, timeoutMs, task);
    logMessage(
        `Startup step ${result === null ? "timed out or failed (captured by sentinel, boot continues)" : "complete"}: ${label} (${Date.now() - startedAt}ms).`,
        result === null ? "error" : "bot",
    );
    return result;
};

const isDiscordClientReady = (client: Client | null | undefined) => {
    if (!client) return false;
    if (client.isReady()) return true;

    const readyAt = (client as { readyAt?: Date | null }).readyAt;
    const user = (client as { user?: unknown }).user;
    return Boolean(readyAt && user);
};

const startHttpServer = async (
    expressApp: express.Express,
    _getHealthState: () => {
        webSurfaceReady: boolean;
        webSurfaceFailure: string | null;
        discordReady: boolean;
    },
): Promise<{ server: import("node:http").Server; port: number }> => {
    const host = "0.0.0.0";
    const configuredPort = Number(
        process.env.PORT ?? Configuration.webApp.api.basePort ?? 3000,
    );
    const port =
        Number.isInteger(configuredPort) &&
        configuredPort > 0 &&
        configuredPort <= 65_535
            ? configuredPort
            : 3000;

    const bindOnce = () =>
        new Promise<import("node:http").Server>((resolve, reject) => {
            const listener = expressApp.listen(port, host, () => {
                logMessage(
                    `Listening on ${host}:${port} (loopback: 127.0.0.1:${port})`,
                );
                resolve(listener);
            });

            listener.once("error", reject);
            listener.on("close", () => {
                logMessage("HTTP server closed unexpectedly.", "error");
            });
            listener.on("error", (error) => {
                logMessage(
                    `HTTP server error: ${error instanceof Error ? error.message : String(error)}`,
                    "error",
                );
            });
        });

    const adoptServer = (server: import("node:http").Server) => {
        // Behind Cloudflare the default 5s keepAliveTimeout races the proxy's
        // pooled connections and churns/aborts them; keep the origin side open
        // longer than the proxy. headersTimeout must exceed keepAliveTimeout.
        server.keepAliveTimeout = 65_000;
        server.headersTimeout = 66_000;
        webServer = server;
    };

    // A busy port (usually an old instance still shutting down) must not be
    // fatal: try a few quick binds, then keep retrying in the background
    // forever while the rest of the boot continues.
    const QUICK_BIND_ATTEMPTS = 5;
    let lastBindError: unknown = null;
    for (let attempt = 1; attempt <= QUICK_BIND_ATTEMPTS; attempt++) {
        try {
            const server = await bindOnce();
            adoptServer(server);
            return { server, port };
        } catch (error) {
            lastBindError = error;
            logMessage(
                `Web server failed to bind ${host}:${port} (attempt ${attempt}/${QUICK_BIND_ATTEMPTS}): ${
                    error instanceof Error ? error.message : String(error)
                }. Retrying in 2s.`,
                "error",
            );
            await sleep(2000);
        }
    }

    void (async () => {
        while (!webServer) {
            await sleep(10_000);
            try {
                const server = await bindOnce();
                adoptServer(server);
                logMessage(
                    `Web server recovered: now listening on ${host}:${port}.`,
                    "bot",
                );
            } catch {}
        }
    })();

    throw lastBindError instanceof Error
        ? lastBindError
        : new Error(String(lastBindError ?? "web server bind failed"));
};

const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const readHeaderInt = (value: string | string[] | undefined): number => {
    const raw = Array.isArray(value) ? value[0] : value;
    const parsed = Number.parseInt(raw?.trim() ?? "", 10);
    return Number.isFinite(parsed) ? parsed : 0;
};

const requestMayHaveBody = (req: express.Request) => {
    const method = req.method.toUpperCase();
    if (BODY_METHODS.has(method)) {
        return true;
    }

    if (typeof req.headers["transfer-encoding"] === "string") {
        return true;
    }

    return readHeaderInt(req.headers["content-length"]) > 0;
};

const installRequestBodyParsers = (expressApp: express.Express) => {
    const jsonParser = express.json({
        limit: "1mb",
        verify: (req, _res, buf) => {
            (req as { rawBody?: Buffer }).rawBody = buf;
        },
    });
    const urlencodedParser = express.urlencoded({
        extended: true,
        limit: "1mb",
    });

    expressApp.use((req, res, next) => {
        if (!requestMayHaveBody(req)) {
            next();
            return;
        }

        jsonParser(req, res, (jsonError) => {
            if (jsonError) {
                next(jsonError);
                return;
            }

            urlencodedParser(req, res, next);
        });
    });
};

const STATIC_ASSET_EXTENSIONS = new Set([
    ".avif",
    ".css",
    ".gif",
    ".ico",
    ".jpg",
    ".jpeg",
    ".js",
    ".json",
    ".mjs",
    ".mp3",
    ".mp4",
    ".ogg",
    ".otf",
    ".png",
    ".svg",
    ".ttf",
    ".wasm",
    ".webm",
    ".webp",
    ".woff",
    ".woff2",
]);
const VERSIONED_PUBLIC_CACHE_CONTROL = "public, max-age=31536000, immutable";
const DEFAULT_PUBLIC_ASSET_CACHE_CONTROL =
    "public, max-age=3600, stale-while-revalidate=86400";

const isStaticAssetPath = (requestPath: string) =>
    STATIC_ASSET_EXTENSIONS.has(path.extname(requestPath).toLowerCase());

const installPublicStaticCacheHints = (expressApp: express.Express) => {
    expressApp.use((req, res, next) => {
        if (isStaticAssetPath(req.path)) {
            res.locals.publicStaticCacheControl =
                typeof req.query.v === "string" && req.query.v.trim()
                    ? VERSIONED_PUBLIC_CACHE_CONTROL
                    : DEFAULT_PUBLIC_ASSET_CACHE_CONTROL;
        }
        next();
    });
};

const PUBLIC_STATIC_ROOT = path.resolve("public");
const PRECOMPRESSED_CONTENT_TYPES: Record<string, string> = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
};
const PRECOMPRESS_MIN_BYTES = 8 * 1024;
const PRECOMPRESS_SCAN_TARGETS: Array<{ dir: string; exts: Set<string> }> = [
    {
        dir: path.join(PUBLIC_STATIC_ROOT, "ux", "shell"),
        exts: new Set([".css", ".js"]),
    },
    {
        dir: path.join(PUBLIC_STATIC_ROOT, "ux", "vindb"),
        exts: new Set([".css", ".js"]),
    },
    {
        dir: path.join(PUBLIC_STATIC_ROOT, "ux"),
        exts: new Set([".css", ".js"]),
    },
];
const pendingPrecompressPaths = new Set<string>();

const refreshPrecompressedSibling = async (filePath: string) => {
    if (pendingPrecompressPaths.has(filePath)) return;
    pendingPrecompressPaths.add(filePath);
    try {
        const buffer = await fs.promises.readFile(filePath);
        await fs.promises.writeFile(
            `${filePath}.gz`,
            gzipSync(buffer, { level: 9 }),
        );
    } catch {
        // Ignore transient write failures; live compression middleware handles the response.
    } finally {
        pendingPrecompressPaths.delete(filePath);
    }
};

// Serve <asset>.gz siblings (built by precompressPublicAssets) so the big
// css/js bundles are not re-gzipped by the compression middleware on every
// request. compression() skips responses that already carry Content-Encoding.
const installPrecompressedPublicAssets = (expressApp: express.Express) => {
    expressApp.use(async (req, res, next) => {
        try {
            if (req.method !== "GET") {
                next();
                return;
            }

            const contentType =
                PRECOMPRESSED_CONTENT_TYPES[
                    path.extname(req.path).toLowerCase()
                ];
            if (!contentType) {
                next();
                return;
            }

            if (
                !/\bgzip\b/i.test(String(req.headers["accept-encoding"] ?? ""))
            ) {
                next();
                return;
            }

            let decodedPath: string;
            try {
                decodedPath = decodeURIComponent(req.path);
            } catch {
                next();
                return;
            }

            const assetPath = path.join(PUBLIC_STATIC_ROOT, decodedPath);
            if (!assetPath.startsWith(PUBLIC_STATIC_ROOT + path.sep)) {
                next();
                return;
            }

            const gzPath = `${assetPath}.gz`;
            const [assetStats, gzStats] = await Promise.all([
                fs.promises.stat(assetPath).catch(() => null),
                fs.promises.stat(gzPath).catch(() => null),
            ]);
            // Only serve a sibling at least as fresh as its source file.
            if (
                !assetStats?.isFile() ||
                !gzStats?.isFile() ||
                gzStats.mtimeMs < assetStats.mtimeMs
            ) {
                if (
                    assetStats?.isFile() &&
                    assetStats.size > PRECOMPRESS_MIN_BYTES
                ) {
                    void refreshPrecompressedSibling(assetPath);
                }
                next();
                return;
            }

            res.setHeader("Content-Type", contentType);
            res.setHeader("Content-Encoding", "gzip");
            res.setHeader("Vary", "Accept-Encoding");
            const cacheControl = res.locals.publicStaticCacheControl as
                | string
                | undefined;
            if (cacheControl) {
                res.setHeader("Cache-Control", cacheControl);
            }
            // cacheControl:false so sendFile keeps the header set above.
            res.sendFile(gzPath, { cacheControl: false }, (error) => {
                if (error) next(error);
            });
        } catch (error) {
            next(error);
        }
    });
};

// Pre-gzip the heavy public css/js (e.g. the ~1MB shell render.css) once at
// boot instead of compressing them per request. Fire-and-forget after the
// server is listening; requests fall back to live gzip until siblings exist.
const precompressPublicAssets = async () => {
    for (const { dir, exts } of PRECOMPRESS_SCAN_TARGETS) {
        let entries: string[];
        try {
            entries = await fs.promises.readdir(dir);
        } catch {
            continue;
        }

        for (const entry of entries) {
            if (!exts.has(path.extname(entry).toLowerCase())) {
                continue;
            }

            const filePath = path.join(dir, entry);
            try {
                const stats = await fs.promises.stat(filePath);
                if (!stats.isFile() || stats.size <= PRECOMPRESS_MIN_BYTES) {
                    continue;
                }

                const gzPath = `${filePath}.gz`;
                const gzStats = await fs.promises
                    .stat(gzPath)
                    .catch(() => null);
                if (gzStats && gzStats.mtimeMs >= stats.mtimeMs) {
                    continue;
                }

                await fs.promises.writeFile(
                    gzPath,
                    gzipSync(await fs.promises.readFile(filePath), {
                        level: 9,
                    }),
                );
            } catch (error) {
                logMessage(
                    `Precompress failed for ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
                    "error",
                );
            }
        }
    }
};

let discordClientPromise: Promise<Client> | null = null;

const resetDiscordClient = () => {
    discordClientPromise = null;
};

const getDiscordClient = async () => {
    if (!discordClientPromise) {
        discordClientPromise = (async () => {
            logMessage(
                "Discord client init: importing registerApplicationCommands.",
                "bot",
            );
            await import("./registerApplicationCommands");
            logMessage(
                "Discord client init: imported registerApplicationCommands.",
                "bot",
            );

            logMessage("Discord client init: importing SapphireClient.", "bot");
            const { Client: DiscordClient } =
                await import("@/utils/SapphireClient");
            logMessage("Discord client init: imported SapphireClient.", "bot");

            const shardConfig = Configuration.discordApp.bot.sharding;
            logMessage(
                `Discord client init: tokenPresent=${Boolean(Configuration.discordApp.bot.clientToken)}, clientIdPresent=${Boolean(Configuration.discordApp.bot.clientId)}.`,
                "bot",
            );
            logMessage(
                `Discord client init: shard config shards=${
                    shardConfig.shards === "auto"
                        ? "auto"
                        : Array.isArray(shardConfig.shards)
                          ? `[${shardConfig.shards.join(", ")}]`
                          : "default"
                }, shardCount=${typeof shardConfig.shardCount === "number" ? shardConfig.shardCount : "default"}.`,
                "bot",
            );

            return new DiscordClient({
                token: Configuration.discordApp.bot.clientToken,
                clientid: Configuration.discordApp.bot.clientId,
                shards: shardConfig.shards ?? undefined,
                shardCount: shardConfig.shardCount ?? undefined,
            });
        })();
    }

    return discordClientPromise;
};

// Branded 404 for anything no route claimed. Registered after the file
// routes so real pages always win; JSON for API-shaped requests.
const installNotFoundHandler = (expressApp: express.Express) => {
    expressApp.use((req, res) => {
        if (req.path.startsWith("/api/") || !req.accepts("html")) {
            res.status(404).json({ success: false, error: "not_found" });
            return;
        }

        res.status(404).send(`<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>Page not found - VinDevs</title>
    <script>
        (() => {
            let mode = "dark";
            try { mode = localStorage.getItem("vindevs-color-mode") === "light" ? "light" : "dark"; }
            catch { mode = "dark"; }
            document.documentElement.setAttribute("data-color-mode", mode);
        })();
    </script>
    <style>
        :root { color-scheme: dark; --page-bg:#0f1115; --page-text:#f8fafc; --page-card:rgba(255,255,255,0.04); --page-line:rgba(255,255,255,0.12); --page-muted:rgba(248,250,252,0.78); --page-accent:#5fe3c5; }
        :root[data-color-mode="light"] { color-scheme: light; --page-bg:#ffffff; --page-text:#000000; --page-card:#ffffff; --page-line:rgba(0,0,0,0.16); --page-muted:rgba(0,0,0,0.74); --page-accent:#0e8f72; }
        body {
            margin: 0;
            min-height: 100dvh;
            display: grid;
            place-items: center;
            background: var(--page-bg);
            color: var(--page-text);
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
        }
        main {
            width: min(34rem, calc(100vw - 3rem));
            padding: 2.25rem;
            border: 1px solid var(--page-line);
            border-radius: 1.25rem;
            background: var(--page-card);
        }
        .code { color: var(--page-accent); font-weight: 800; font-size: 0.8rem; letter-spacing: 0.14em; }
        h1 { margin: 0.5rem 0 0.75rem; font-size: 1.6rem; line-height: 1.2; text-wrap: balance; }
        p { margin: 0 0 1.5rem; color: var(--page-muted); line-height: 1.6; }
        nav { display: flex; flex-wrap: wrap; gap: 0.6rem; }
        a {
            padding: 0.55rem 1rem;
            border: 1px solid var(--page-line);
            border-radius: 0.65rem;
            color: var(--page-text);
            text-decoration: none;
            font-weight: 600;
            font-size: 0.9rem;
        }
        a.primary { border-color: transparent; background: var(--page-accent); color: #06251c; }
        a:hover { border-color: var(--page-accent); }
        a.primary:hover { filter: brightness(1.06); }
    </style>
</head>
<body>
    <main>
        <span class="code">404</span>
        <h1>This page doesn't exist.</h1>
        <p>The link may be outdated, or the page moved. Nothing you had is lost.</p>
        <nav>
            <a class="primary" href="/">Go home</a>
            <a href="/marketplace">Marketplace</a>
            <a href="/portfolios">Creators</a>
            <a href="javascript:history.back()">Go back</a>
        </nav>
    </main>
</body>
</html>`);
    });
};

const installRequestErrorHandler = (expressApp: express.Express) => {
    expressApp.use(
        (
            error: unknown,
            req: express.Request,
            res: express.Response,
            _next: express.NextFunction,
        ) => {
            const message =
                error instanceof Error ? error.message : String(error);
            logMessage(
                `Unhandled request error on ${req.method} ${req.originalUrl}: ${message}`,
                "error",
            );

            if (res.headersSent) {
                res.end();
                return;
            }

            if (req.accepts("html")) {
                res.status(500).send(`<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>VinDevs error</title>
    <script>
        (() => {
            let mode = "dark";
            try { mode = localStorage.getItem("vindevs-color-mode") === "light" ? "light" : "dark"; }
            catch { mode = "dark"; }
            document.documentElement.setAttribute("data-color-mode", mode);
        })();
    </script>
    <style>
        :root { color-scheme: dark; --page-bg:#0f1115; --page-text:#f8fafc; --page-card:rgba(255,255,255,0.04); --page-line:rgba(255,255,255,0.12); --page-muted:rgba(248,250,252,0.78); }
        :root[data-color-mode="light"] { color-scheme: light; --page-bg:#ffffff; --page-text:#000000; --page-card:#ffffff; --page-line:rgba(0,0,0,0.16); --page-muted:rgba(0,0,0,0.74); }
        body {
            margin: 0;
            min-height: 100vh;
            display: grid;
            place-items: center;
            background: var(--page-bg);
            color: var(--page-text);
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
        }
        main {
            width: min(32rem, calc(100vw - 3rem));
            padding: 2rem;
            border: 1px solid var(--page-line);
            border-radius: 1.25rem;
            background: var(--page-card);
        }
        p {
            color: var(--page-muted);
            line-height: 1.6;
        }
    </style>
</head>
<body>
    <main>
        <h1>Something went wrong.</h1>
        <p>The request failed before the page could finish rendering.</p>
        <p>Please retry in a moment.</p>
    </main>
</body>
</html>`);
                return;
            }

            res.status(500).json({
                success: false,
                error: "internal_server_error",
            });
        },
    );
};

const logShardRuntime = (AppClient: Client) => {
    const activeShardIds = [...AppClient.ws.shards.keys()].sort(
        (a, b) => a - b,
    );
    const shardCount =
        typeof AppClient.options.shardCount === "number"
            ? AppClient.options.shardCount
            : activeShardIds.length;
    logMessage(
        `Shard runtime: ${activeShardIds.length}/${shardCount} shard(s) active${
            activeShardIds.length > 0 ? ` [${activeShardIds.join(", ")}]` : ""
        }.`,
        "bot",
    );
};

const runMarketplaceForumReconciliation = async (reason: string) => {
    if (marketplaceForumReconciliationPromise) {
        return marketplaceForumReconciliationPromise;
    }

    marketplaceForumReconciliationPromise = (async () => {
        const [
            { refreshAssetListingNetwork },
            { refreshMarketplacePostNetwork },
            { syncForumAssetsForSale },
        ] = await Promise.all([
            import("@/services/AssetMarketplaceService"),
            import("@/services/MarketplaceService/functions/PostManager"),
            import("@/services/AssetMarketplaceService/forumIngest"),
        ]);

        const settle = async <T>(task: () => Promise<T>) => {
            try {
                return {
                    status: "fulfilled" as const,
                    value: await task(),
                };
            } catch (reason) {
                return {
                    status: "rejected" as const,
                    reason,
                };
            }
        };

        // These jobs all use the primary Discord REST client. Keep them
        // sequential so interaction acknowledgements retain rate-limit headroom.
        const marketplaceRefresh = await settle(refreshMarketplacePostNetwork);
        const forumSync = await settle(syncForumAssetsForSale);
        const assetRefresh = await settle(refreshAssetListingNetwork);

        if (marketplaceRefresh.status === "fulfilled") {
            const summary = marketplaceRefresh.value;
            if (
                summary.createdDeliveries > 0 ||
                summary.removedDeliveries > 0 ||
                summary.failedPosts > 0
            ) {
                logMessage(
                    `Marketplace refresh (${reason}): ${summary.refreshedPosts}/${summary.scanned} posts, ${summary.editedMessages} edited, ${summary.createdDeliveries} created, ${summary.removedDeliveries} removed, ${summary.failedPosts} failed.`,
                );
            }
        } else {
            console.error(
                `Failed to refresh marketplace posts (${reason}):`,
                marketplaceRefresh.reason,
            );
        }

        if (forumSync.status === "fulfilled") {
            const summary = forumSync.value;
            if (
                summary.importedListings > 0 ||
                summary.promptedSellers > 0 ||
                summary.deactivatedListings > 0
            ) {
                logMessage(
                    `Forum asset sync (${reason}): ${summary.scannedForums} forums, ${summary.scannedThreads} threads, ${summary.importedListings} imported, ${summary.deactivatedListings} deactivated, ${summary.promptedSellers} prompts sent.`,
                );
            }
        } else {
            console.error(
                `Failed to sync forum assets (${reason}):`,
                forumSync.reason,
            );
        }

        if (assetRefresh.status === "fulfilled") {
            const summary = assetRefresh.value;
            if (
                summary.editedMessages > 0 ||
                summary.createdDeliveries > 0 ||
                summary.removedDeliveries > 0 ||
                summary.failedListings > 0
            ) {
                logMessage(
                    `Asset refresh (${reason}): ${summary.refreshedListings}/${summary.scanned} listings, ${summary.editedMessages} edited, ${summary.createdDeliveries} created, ${summary.removedDeliveries} removed, ${summary.failedListings} failed.`,
                );
            }
        } else {
            console.error(
                `Failed to refresh asset forum posts (${reason}):`,
                assetRefresh.reason,
            );
        }
    })()
        .catch((error) => {
            console.error(
                `Failed to reconcile marketplace and forum posts (${reason}):`,
                error,
            );
        })
        .finally(() => {
            marketplaceForumReconciliationPromise = null;
        });

    return marketplaceForumReconciliationPromise;
};

const startMarketplaceForumScheduler = () => {
    if (marketplaceForumSchedulerStarted) return;
    marketplaceForumSchedulerStarted = true;

    const timer = setInterval(() => {
        void runMarketplaceForumReconciliation("interval");
    }, MARKETPLACE_FORUM_RECONCILIATION_MS);
    timer.unref?.();

    const startupTimer = setTimeout(() => {
        void runMarketplaceForumReconciliation("startup-delayed");
    }, MARKETPLACE_FORUM_RECONCILIATION_START_DELAY_MS);
    startupTimer.unref?.();
    logMessage(
        "Marketplace and forum post reconciliation scheduled every 5 minutes after a 60-second startup delay.",
        "bot",
    );
};

const runDiscordReadyStartup = async (AppClient: Client, startTime: number) => {
    const endTime = Date.now() - startTime;
    logMessage(`Connected to Discord API in ${endTime}ms.`, "bot");
    logMessage(`Currently signed in as: ${AppClient.user!.username}.`);
    logShardRuntime(AppClient);
    const commandStore = AppClient.stores.get("commands");
    const listenerStore = AppClient.stores.get("listeners");
    const enabledCommands = commandStore
        ? [...commandStore.values()].filter((command) => command.enabled).length
        : 0;
    logMessage(
        `Sapphire stores loaded: commands=${enabledCommands}/${commandStore?.size ?? 0}, listeners=${listenerStore?.size ?? 0}.`,
        "bot",
    );
    import("@/services/ExternalBotIntegrationService")
        .then(({ startExternalWebhookDispatcher }) => {
            startExternalWebhookDispatcher();
        })
        .catch((error) => {
            console.error(
                "Failed to start external webhook dispatcher:",
                error,
            );
        });

    // Deliberately ahead of the degraded-startup guard below: automod keeps
    // scanning messages during failover, so the boot where its state is least
    // observable is exactly the boot where it must still be reported. Both
    // steps are local (lexicon = disk, domains = a single capped VinDB read).
    await runStartupStep("automod bootstrap", async () => {
        const [{ loadLexicon }, { primeDomainCache }] = await Promise.all([
            import("@/services/AutomodService/lexicon"),
            import("@/services/AutomodService/domains"),
        ]);

        const lexicon = await loadLexicon();
        logMessage(
            `[automod] lexicon loaded: ${lexicon.terms.length} term(s), ${lexicon.allowTerms.length} allow phrase(s) from ${lexicon.sources.length} file(s).`,
            "bot",
        );
        // A lexicon that failed to parse leaves automod switched "on" while it
        // matches nothing. Those two states must never diverge silently.
        for (const problem of lexicon.errors) {
            logMessage(`[automod] lexicon error: ${problem}`, "error");
        }
        if (lexicon.terms.length === 0) {
            logMessage(
                "[automod] lexicon compiled to zero terms, no lexicon rule can match in this process.",
                "error",
            );
        }

        // Nothing warms this cache on the message path: the links detector only
        // reads the synchronous accessor, which reports "no opinion" while the
        // cache is cold. Without this prime, staff domain verdicts are invisible
        // until a staff surface happens to touch them.
        await primeDomainCache();

        // Minimal boot registers zero Sapphire listeners, so "automod is
        // configured" and "automod runs" are different facts. Report the one
        // that is actually true for this process.
        const automodListenersAttached = Boolean(
            listenerStore?.get("automod-message-create") &&
                listenerStore?.get("automod-message-update"),
        );
        logMessage(
            automodListenersAttached
                ? "[automod] message listeners attached (create + update); messages are being scanned."
                : "[automod] message listeners are NOT attached, no message will be scanned in this process.",
            automodListenersAttached ? "bot" : "error",
        );
    });

    if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) {
        logMessage(
            VindbDatabase.isLocalOnlyMode()
                ? "VinDB primary mode is enabled. Skipping external-database Discord-ready startup jobs."
                : "Startup connectivity is degraded. Skipping nonessential Discord-ready startup jobs to preserve web responsiveness.",
            "bot",
        );
        return;
    }

    startMarketplaceForumScheduler();

    const [
        { initializeServerDirectory, pruneUnregisteredGuilds },
        { startDigitalFootprintScheduler },
        { scheduleBehaviorBackfill },
        { archiveExpiredPremiumVoiceRooms, expirePremiumBenefits },
        { startPromotionScheduler },
        { startEngagementGiveawayScheduler },
        {
            initializeDreamersCompanionDedicatedClient,
            startDreamersCompanionScheduler,
        },
        { releaseMaturedAssetPayouts },
        { cleanupExpiredRobloxPayoutGamepasses },
        { sweepMarketplacePostRetention, sweepMarketplaceRevisionDeadlines },
        { runMarketplaceNudgeSweep },
        { startVinGrowthScheduler },
    ] = await Promise.all([
        import("@/services/GuildService"),
        import("@/community/telemetry"),
        import("@/community/telemetry"),
        import("@/services/PremiumService"),
        import("@/services/PromotionService"),
        import("@/services/EngagementGiveawayService"),
        import("@/services/DreamersCompanionService"),
        import("@/services/AssetMarketplaceService"),
        import("@/services/Payments/robloxAutomation"),
        import("@/services/MarketplaceService/functions/PostManager"),
        import("@/services/MarketplaceNudgeService"),
        import("@/community/telemetry"),
    ]);

    await runStartupStep("server directory sync", async () => {
        await initializeServerDirectory();
        await pruneUnregisteredGuilds();
    });

    await runStartupStep("digital footprint scheduler", async () => {
        startDigitalFootprintScheduler();
    });

    await runStartupStep("behavior backfill", async () => {
        scheduleBehaviorBackfill("startup");
    });

    const runMarketplaceRevisionSweep = async (reason: string) => {
        try {
            const summary = await sweepMarketplaceRevisionDeadlines();
            if (summary.remindersSent > 0 || summary.autoRejected > 0) {
                logMessage(
                    `Marketplace revision sweep (${reason}): ${summary.scanned} scanned, ${summary.remindersSent} reminders, ${summary.autoRejected} auto-rejected.`,
                );
            }
        } catch (error) {
            logMessage(
                `Failed to sweep marketplace revisions (${reason}).`,
                "error",
            );
        }
    };

    const runMarketplaceExpirationSweep = async (reason: string) => {
        try {
            const summary = await sweepMarketplacePostRetention();
            if (
                summary.removed > 0 ||
                summary.removedDeliveries > 0 ||
                summary.imagesDeleted > 0 ||
                summary.notificationsSent > 0
            ) {
                logMessage(
                    `Marketplace retention sweep (${reason}): ${summary.scanned} scanned, ${summary.removed} posts removed, ${summary.removedDeliveries} deliveries removed, ${summary.imagesDeleted} images deleted, ${summary.notificationsSent} notifications sent.`,
                );
            }
        } catch {
            logMessage(
                `Failed to sweep marketplace post retention (${reason}).`,
                "error",
            );
        }
    };

    const runMarketplaceNudges = async (reason: string) => {
        try {
            const summary = await runMarketplaceNudgeSweep();
            if (summary.created > 0 || summary.delivered > 0) {
                logMessage(
                    `Marketplace nudges (${reason}): ${summary.scanned} scanned, ${summary.created} created, ${summary.delivered} delivered.`,
                );
            }
        } catch (error) {
            logMessage(
                `Failed to run marketplace nudges (${reason}).`,
                "error",
            );
        }
    };

    const runPremiumVoiceSweep = async (reason: string) => {
        try {
            const archived = await archiveExpiredPremiumVoiceRooms();
            if (archived > 0) {
                logMessage(
                    `Archived ${archived} expired premium voice room(s) (${reason}).`,
                );
            }
        } catch (error) {
            logMessage(
                `Failed to archive expired premium voice rooms (${reason}).`,
                "error",
            );
        }
    };

    const runPremiumBenefitExpirySweep = async (reason: string) => {
        try {
            const expired = await expirePremiumBenefits();
            if (expired > 0) {
                logMessage(
                    `Expired Premium benefits for ${expired} user(s) (${reason}).`,
                );
            }
        } catch (error) {
            logMessage(
                `Failed to expire Premium benefits (${reason}).`,
                "error",
            );
        }
    };

    const runAssetPayoutSweep = async (reason: string) => {
        try {
            const released = await releaseMaturedAssetPayouts();
            if (released > 0) {
                logMessage(
                    `Released ${released} held asset payout(s) (${reason}).`,
                );
            }
        } catch (error) {
            logMessage(`Failed to release asset payouts (${reason}).`, "error");
        }
    };

    const runProtectedDealSweep = async (reason: string) => {
        try {
            const { runProtectedDealSweep: sweep } = await import(
                "@/services/MiddlemanService/dealFlow"
            );
            const result = await sweep();
            if (result.expired || result.released || result.stuck) {
                logMessage(
                    `Protected deal sweep (${reason}): ${result.released} released, ${result.expired} offers expired, ${result.reminded} reminded, ${result.stuck} stuck.`,
                );
            }
        } catch (error) {
            logMessage(`Protected deal sweep failed (${reason}).`, "error");
        }
    };

    const runRobloxGamepassCleanupSweep = async (reason: string) => {
        try {
            const cleaned = await cleanupExpiredRobloxPayoutGamepasses();
            if (cleaned > 0) {
                logMessage(
                    `Disabled ${cleaned} expired Roblox payout gamepass(es) (${reason}).`,
                );
            }
        } catch (error) {
            logMessage(
                `Failed to clean up expired Roblox payout gamepasses (${reason}).`,
                "error",
            );
        }
    };

    const runStaffOsSweep = async (reason: string) => {
        try {
            const { runStaffOsDailySweep } =
                await import("@/services/StaffOSService");
            const result = await runStaffOsDailySweep();
            if (
                result.strikesExpired ||
                result.leaveRefreshed ||
                result.rewardsSettled
            ) {
                logMessage(
                    `Staff OS sweep (${reason}): ${result.strikesExpired} strike(s) expired, ${result.leaveRefreshed} leave status(es) refreshed, ${result.rewardsSettled} reward(s) settled.`,
                );
            }
        } catch (error) {
            logMessage(`Failed to run Staff OS sweep (${reason}).`, "error");
        }
    };

    const runWorkspaceInactivitySweep = async (reason: string) => {
        try {
            const { sweepMiddlemanWorkspaceInactivity } = await import(
                "@/services/MiddlemanService/inactivitySweep"
            );
            const summary = await sweepMiddlemanWorkspaceInactivity();
            if (summary.inactive > 0 || summary.notificationsSent > 0) {
                logMessage(
                    `Workspace inactivity sweep (${reason}): ${summary.scanned} scanned, ${summary.inactive} inactive, ${summary.notificationsSent} removal warnings sent.`,
                );
            }
        } catch {
            logMessage(
                `Failed to sweep workspace inactivity (${reason}).`,
                "error",
            );
        }
    };

    const runVideoFeedSync = async (reason: string) => {
        try {
            const { syncAllVideoChannels } = await import(
                "@/services/VideoFeedService"
            );
            const summary = await syncAllVideoChannels();
            if (summary.channels > 0) {
                logMessage(
                    `Video feed sync (${reason}): ${summary.channels} channel(s), ${summary.videos} video(s) synced, ${summary.failures} failure(s).`,
                );
            }
        } catch {
            logMessage(`Failed to sync video feeds (${reason}).`, "error");
        }
    };

    const runXFeedSync = async (reason: string) => {
        try {
            const { syncAllXAccounts } = await import(
                "@/services/XFeedService"
            );
            const summary = await syncAllXAccounts();
            if (summary.accounts > 0) {
                logMessage(
                    `X feed sync (${reason}): ${summary.accounts} account(s), ${summary.posts} post(s) synced, ${summary.failures} failure(s).`
                );
            }
        } catch {
            logMessage(`Failed to sync X feeds (${reason}).`, "error");
        }
    };

    // Stripe is the authority on what was collected. If webhook delivery is
    // broken, this is the only thing standing between a charged customer and a
    // case that still reads "awaiting payment", the state that caused the same
    // buyer to be charged twice for one $30 deal.
    const runStripeRecoverySweep = async (reason: string) => {
        try {
            const { recoverUnfulfilledStripePayments } = await import(
                "@/services/Payments/stripeRecovery"
            );
            const result = await recoverUnfulfilledStripePayments({ reason });
            if (result.recovered > 0 || result.failed > 0) {
                logMessage(
                    `Stripe recovery sweep (${reason}): ${result.recovered} payment(s) recovered, ${result.failed} failed, ${result.paid} paid session(s) scanned.`,
                    result.failed > 0 ? "error" : "bot",
                );
            }
        } catch {
            logMessage(`Failed to run Stripe recovery sweep (${reason}).`, "error");
        }
    };

    const runOrgPlanExpirySweep = async (reason: string) => {
        try {
            const { sweepOrgPlanExpiry } = await import(
                "@/services/OrganizationService/entitlements"
            );
            const result = await sweepOrgPlanExpiry();
            if (result.downgraded.length > 0) {
                logMessage(
                    `Organization plan sweep (${reason}): ${result.downgraded.length} of ${result.checked} organization(s) downgraded after their term and grace window elapsed.`,
                    "bot",
                );
            }
        } catch {
            logMessage(
                `Failed to run organization plan expiry sweep (${reason}).`,
                "error",
            );
        }
    };

    const runAutomodDecisionSweep = async (reason: string) => {
        try {
            const { sweepExpiredDecisions } = await import(
                "@/services/AutomodService/decisions"
            );
            const deleted = await sweepExpiredDecisions();
            if (deleted > 0) {
                logMessage(
                    `Automod decision retention sweep (${reason}): ${deleted} decision(s) past the retention window deleted.`,
                );
            }
        } catch {
            logMessage(
                `Failed to sweep expired automod decisions (${reason}).`,
                "error",
            );
        }
    };

    // Register recurring intervals up front so they keep firing regardless of
    // whether the corresponding startup step completes or times out.
    setInterval(
        () => runMarketplaceRevisionSweep("interval"),
        MARKETPLACE_REVISION_SWEEP_MS,
    );
    setInterval(
        () => runWorkspaceInactivitySweep("interval"),
        WORKSPACE_INACTIVITY_SWEEP_MS,
    );
    setInterval(
        () => runMarketplaceExpirationSweep("interval"),
        MARKETPLACE_EXPIRATION_SWEEP_MS,
    );
    setInterval(
        () => runMarketplaceNudges("interval"),
        MARKETPLACE_NUDGE_SWEEP_MS,
    );
    setInterval(
        () => runPremiumVoiceSweep("interval"),
        PREMIUM_VOICE_ARCHIVE_SWEEP_MS,
    );
    setInterval(
        () => runPremiumBenefitExpirySweep("interval"),
        PREMIUM_BENEFIT_EXPIRY_SWEEP_MS,
    );
    setInterval(() => runAssetPayoutSweep("interval"), ASSET_PAYOUT_SWEEP_MS);
    setInterval(
        () => runProtectedDealSweep("interval"),
        PROTECTED_DEAL_SWEEP_MS,
    );
    setInterval(
        () => runRobloxGamepassCleanupSweep("interval"),
        ROBLOX_GAMEPASS_CLEANUP_SWEEP_MS,
    );
    setInterval(() => runStaffOsSweep("interval"), STAFF_OS_SWEEP_MS);
    setInterval(
        () => runAutomodDecisionSweep("interval"),
        AUTOMOD_DECISION_SWEEP_MS,
    );
    setInterval(
        () => runVideoFeedSync("interval"),
        VIDEO_FEED_SYNC_SWEEP_MS,
    );
    setInterval(() => runXFeedSync("interval"), X_FEED_SYNC_SWEEP_MS);
    setInterval(
        () => runStripeRecoverySweep("interval"),
        STRIPE_RECOVERY_SWEEP_MS,
    );
    setInterval(
        () => runOrgPlanExpirySweep("interval"),
        ORG_PLAN_EXPIRY_SWEEP_MS,
    );

    // Run all startup sweeps concurrently. Steps with sequential dependencies
    // are chained locally inside Promise.all.
    await Promise.all([
        runStartupStep("marketplace revision sweep", () =>
            runMarketplaceRevisionSweep("startup"),
        ),
        runStartupStep("marketplace expiration sweep", () =>
            runMarketplaceExpirationSweep("startup"),
        ),
        runStartupStep("marketplace nudges", () =>
            runMarketplaceNudges("startup"),
        ),
        runStartupStep("premium voice sweep", () =>
            runPremiumVoiceSweep("startup"),
        ),
        runStartupStep("premium benefit expiry sweep", () =>
            runPremiumBenefitExpirySweep("startup"),
        ),
        runStartupStep("promotion scheduler", () => {
            startPromotionScheduler();
        }),
        runStartupStep("engagement giveaway scheduler", () => {
            startEngagementGiveawayScheduler();
        }),
        runStartupStep("vingrowth executive scheduler", () => {
            startVinGrowthScheduler();
        }),
        // Drives every published event's trigger timeline, draws giveaways as
        // they close, and runs the CE retention sweep. Imported lazily so the
        // CE service graph stays off the boot path until it is needed.
        runStartupStep("community events scheduler", async () => {
            const { startCommunityEvents } = await import(
                "@/services/CommunityEventsService"
            );
            startCommunityEvents();
        }),
        runStartupStep("dreamers companion client", () =>
            initializeDreamersCompanionDedicatedClient(),
        ).then(() =>
            runStartupStep("dreamers companion scheduler", () => {
                startDreamersCompanionScheduler();
            }),
        ),
        runStartupStep("asset payout sweep", () =>
            runAssetPayoutSweep("startup"),
        ),
        runStartupStep("protected deal sweep", () =>
            runProtectedDealSweep("startup"),
        ),
        runStartupStep("Roblox gamepass cleanup sweep", () =>
            runRobloxGamepassCleanupSweep("startup"),
        ),
        runStartupStep("staff os sweep", () => runStaffOsSweep("startup")),
        runStartupStep("automod decision retention sweep", () =>
            runAutomodDecisionSweep("startup"),
        ),
        runStartupStep("workspace inactivity sweep", () =>
            runWorkspaceInactivitySweep("startup"),
        ),
        runStartupStep("video feed sync", () => runVideoFeedSync("startup")),
        runStartupStep("X feed sync", () => runXFeedSync("startup")),
        // Runs early and loudly: a malformed Stripe signing secret rejects every
        // webhook delivery, which looks exactly like "nobody paid" while money is
        // being collected. Never let that fail silently again.
        runStartupStep("stripe recovery sweep", () =>
            runStripeRecoverySweep("startup"),
        ),
        runStartupStep("organization plan expiry sweep", () =>
            runOrgPlanExpirySweep("startup"),
        ),
        runStartupStep("payment configuration check", async () => {
            const { reportPaymentConfigHealth } = await import(
                "@/services/Payments/configHealth"
            );
            const issues = reportPaymentConfigHealth();
            const critical = issues.filter(
                (issue) => issue.severity === "critical",
            );
            if (critical.length) {
                logMessage(
                    `Payment configuration has ${critical.length} critical issue(s): ${critical
                        .map((issue) => issue.key)
                        .join(", ")}. Payments may be collected without being fulfilled.`,
                    "error",
                );
            }
        }),
    ]);
};

const isPermanentDiscordAuthError = (error: unknown) => {
    const message = (
        error instanceof Error ? (error.stack ?? error.message) : String(error)
    ).toLowerCase();

    return (
        message.includes("expected token to be set for this request") ||
        message.includes("discord bot token is empty") ||
        message.includes("an invalid token was provided")
    );
};

const connectDiscordWithRetry = async (
    getClient: () => Promise<Client>,
    setClient: (client: Client) => void,
    startTime: number,
) => {
    const connectTimeoutMs = Configuration.discordApp.bot.connectTimeoutMs;
    const retryDelayMs = Configuration.discordApp.bot.retryDelayMs;
    let attempt = 0;

    while (true) {
        attempt += 1;
        const attemptStartedAt = Date.now();
        const AppClient = await getClient();
        setClient(AppClient);
        logMessage(
            `Discord connect attempt ${attempt} starting${
                connectTimeoutMs > 0 ? ` (timeout ${connectTimeoutMs}ms)` : ""
            }.`,
            "bot",
        );

        try {
            logMessage(
                `Discord connect attempt ${attempt}: calling AppClient.Connect().`,
                "bot",
            );
            await AppClient.Connect({
                timeoutMs: connectTimeoutMs,
            });
            logMessage(
                `Discord connect attempt ${attempt}: AppClient.Connect() resolved.`,
                "bot",
            );
            logMessage(
                `Discord ready on attempt ${attempt} (${Date.now() - attemptStartedAt}ms).`,
                "bot",
            );
            // Defer database warmups until after Discord is ready so boot time
            // is dominated by the gateway login, not VinDB hydration.
            // Both blocks run under sentinel guards: a failing post-ready job
            // must never masquerade as a gateway failure and trigger a
            // pointless reconnect loop.
            void guardStartupStep("background warmups", runBackgroundWarmups);
            await guardStartupStep("discord-ready startup", () =>
                runDiscordReadyStartup(AppClient, startTime),
            );
            return;
        } catch (error) {
            const message =
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error);
            logMessage(
                `Discord connect attempt ${attempt} failed after ${
                    Date.now() - attemptStartedAt
                }ms: ${message}`,
                "error",
            );
            resetDiscordClient();

            if (isPermanentDiscordAuthError(error)) {
                logMessage(
                    "Discord connect aborted due to a non-retriable auth/configuration error.",
                    "error",
                );
                throw error;
            }

            // Diagnose the first transient failure so a stuck retry loop
            // (wrong intents, blocked egress, ...) is explained immediately
            // instead of after hours of silent retries.
            if (attempt === 1) {
                captureStartupError("discord connect", error);
            }

            logMessage(
                `Retrying Discord connection in ${retryDelayMs}ms.`,
                "bot",
            );
            await sleep(retryDelayMs);
        }
    }
};

const runBackgroundWarmups = async () => {
    if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) {
        logMessage(
            VindbDatabase.isLocalOnlyMode()
                ? "VinDB primary mode is enabled. Skipping external-database background warmups during startup."
                : "Startup connectivity is degraded. Skipping database background warmups during startup.",
            "bot",
        );
        return;
    }

    const warmupTimeoutMs = Configuration.startup.warmupTimeoutMs;
    const [{ initializeSessionStore }, { LoadMutes }, { LoadBans }] =
        await Promise.all([
            import("@/services/AuthService/sessionStore"),
            import("./services/InfractionService/Mutes/Manager"),
            import("./services/InfractionService/Bans/Manager"),
        ]);

    await Promise.all([
        runStartupStepWithTimeout(
            "session store preload",
            warmupTimeoutMs,
            async () => {
                await initializeSessionStore();
            },
        ),
        runStartupStepWithTimeout(
            "mute scheduler preload",
            warmupTimeoutMs,
            async () => {
                await LoadMutes();
            },
        ),
        runStartupStepWithTimeout(
            "ban scheduler preload",
            warmupTimeoutMs,
            async () => {
                await LoadBans();
            },
        ),
    ]);
};

// Minimal Discord boot: plain discord.js Client with no Sapphire commands/listeners.
// Used when STARTUP_DISCORD_MINIMAL=1 so local dev gets a real container.client
// without loading all slash-command handlers.
const bootMinimalDiscordClient = async (
    onReady?: (client: Client) => void,
): Promise<Client> => {
    const [{ Client: DjsClient, GatewayIntentBits, Partials, Events }, { container }] =
        await Promise.all([
            import("discord.js"),
            import("@sapphire/framework"),
        ]);

    const token = Configuration.discordApp.bot.clientToken;
    const client = new DjsClient({
        intents: Object.values(GatewayIntentBits).filter(
            (v) => typeof v === "number",
        ) as number[],
        partials: Object.values(Partials).filter(
            (v) => typeof v === "number",
        ) as number[],
    });

    await new Promise<void>((resolve, reject) => {
        client.once(Events.ClientReady, () => resolve());
        client.once("error", (err) => reject(err));
        client.login(token).catch(reject);
    });

    // Wire the ready plain client into Sapphire's global container so every
    // service that reads container.client finds a live, ready client.
    (container as { client: unknown }).client = client;
    onReady?.(client as unknown as Client);

    // Load slash-command builders + interaction handlers, wire the dispatcher,
    // then register commands globally via REST.
    const { loadCommands, registerCommandsGlobally, wireInteractionDispatch } =
        await import("@/utils/minimalDiscordLoader");
    const { commandBuilders, commandDispatch, handlerDispatch } =
        await loadCommands(__dirname);
    wireInteractionDispatch(
        client as unknown as Client,
        commandDispatch,
        handlerDispatch,
    );
    await registerCommandsGlobally(
        client as unknown as Client,
        commandBuilders,
    );

    return client as unknown as Client;
};

// Start Application (invoked by the bootstrap in src/index.ts, which guards
// even module-load failures of this file's import graph).
export const startApp = async (clearCommands?: boolean) => {
    try {
        const startTime = Date.now();
        logMessage("Starting connection...", "bot");

        const shardConfig = Configuration.discordApp.bot.sharding;
        if (shardConfig.shards === "auto") {
            logMessage("Discord sharding mode: auto", "bot");
        } else if (
            Array.isArray(shardConfig.shards) &&
            shardConfig.shards.length > 0
        ) {
            logMessage(
                `Discord sharding mode: manual [${shardConfig.shards.join(", ")}]`,
                "bot",
            );
        } else {
            logMessage("Discord sharding mode: default (single shard)", "bot");
        }
        if (typeof shardConfig.shardCount === "number") {
            logMessage(
                `Discord shard count override: ${shardConfig.shardCount}`,
                "bot",
            );
        }
        let AppClient: Client | null = null;
        const isDiscordReady = () => isDiscordClientReady(AppClient);
        let discordBootStarted = false;

        const startDiscordBoot = () => {
            if (discordBootStarted) {
                return;
            }
            discordBootStarted = true;

            if (startupConnectivityDegraded) {
                logMessage(
                    "Startup connectivity is degraded, but Discord boot will continue immediately.",
                    "bot",
                );
            }

            if (startupDiscordMinimal) {
                logMessage(
                    "Discord boot: minimal mode enabled, skipping Sapphire commands/listeners.",
                    "bot",
                );
                // This path never reaches runDiscordReadyStartup, so automod's
                // status line is never printed there. Say it here instead:
                // with no listeners registered, automod is off, not quiet.
                logMessage(
                    "[automod] inactive for this process: STARTUP_DISCORD_MINIMAL registers no Sapphire listeners, so no message is scanned and no decision is recorded.",
                    "bot",
                );
                void bootMinimalDiscordClient((client) => {
                    AppClient = client;
                    logMessage(
                        `Discord minimal boot: gateway ready as ${(client as any).user?.username ?? "unknown"}.`,
                        "bot",
                    );
                })
                    .then((client) => {
                        AppClient = client;
                        logMessage(
                            `Discord minimal boot: ready as ${(client as any).user?.username ?? "unknown"}.`,
                            "bot",
                        );
                    })
                    .catch((error) => {
                        captureStartupError("discord minimal boot", error, {
                            critical: true,
                        });
                        logMessage(
                            `Discord minimal boot failed: ${
                                error instanceof Error
                                    ? (error.stack ?? error.message)
                                    : String(error)
                            }`,
                            "error",
                        );
                    });
                return;
            }

            logMessage("Discord boot: beginning client initialization.", "bot");
            void getDiscordClient()
                .then((client) => {
                    logMessage(
                        "Discord boot: client initialization resolved.",
                        "bot",
                    );
                    AppClient = client;
                    logMessage(
                        "Discord boot: starting gateway connect loop.",
                        "bot",
                    );
                    return connectDiscordWithRetry(
                        getDiscordClient,
                        (nextClient) => {
                            AppClient = nextClient;
                        },
                        startTime,
                    );
                })
                .then(() => {
                    logMessage("Discord boot: startup flow completed.", "bot");
                })
                .catch((error) => {
                    captureStartupError("discord boot", error, {
                        critical: true,
                    });
                    logMessage(
                        `Failed to initialize Discord client: ${
                            error instanceof Error
                                ? (error.stack ?? error.message)
                                : String(error)
                        }. The web surface stays up; the sentinel has the diagnosis.`,
                        "error",
                    );
                });
        };

        if (clearCommands) {
            AppClient = await getDiscordClient();
            await AppClient.Connect({
                timeoutMs: Configuration.discordApp.bot.connectTimeoutMs,
            });
            return await AppClient.ClearGlobalCommands();
        }

        const expressApp = express();
        let webSurfaceReady = false;
        let webSurfaceFailure: string | null = null;

        const writeHealthJson = (
            res: express.Response,
            status: number,
            payload: Record<string, unknown>,
        ) => {
            const body = JSON.stringify(payload);
            res.status(status);
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.setHeader("cache-control", "no-store");
            res.setHeader("content-length", String(Buffer.byteLength(body)));
            res.end(body);
        };

        // Keep health endpoints fully isolated from compression/body parsing and
        // later middleware so they always answer during startup diagnostics.
        expressApp.get("/healthz", (_req, res) => {
            writeHealthJson(res, 200, {
                success: true,
                status: "ok",
                webSurfaceReady,
                discordReady: isDiscordReady(),
                webSurfaceFailure,
                startup: getStartupSummary(),
            });
        });
        expressApp.get("/readyz", (_req, res) => {
            writeHealthJson(res, webSurfaceReady ? 200 : 503, {
                success: webSurfaceReady,
                status: webSurfaceReady ? "ready" : "starting",
                webSurfaceReady,
                discordReady: isDiscordReady(),
                webSurfaceFailure,
                startup: getStartupSummary(),
            });
        });
        // Full startup report (phases, incidents, code frames, AI diagnoses).
        // Loopback/token gated; registered before the readiness gate so it
        // stays reachable even when the web surface never becomes ready.
        installSentinelEndpoints(expressApp);

        // ChatGPT MCP app (/mcp + OAuth + .well-known). Mounted before the
        // readiness gate and body parsers: the handler parses its own bodies
        // and must keep answering while the web surface warms up.
        try {
            const { installVinDevsMcp } = await import(
                "@/utils/vindevsMcpBridge"
            );
            await installVinDevsMcp(expressApp);
        } catch (error) {
            captureStartupError("vindevs mcp bridge", error);
            console.error("VinDevs MCP bridge failed to load:", error);
        }

        expressApp.use((req, res, next) => {
            if (webSurfaceReady) {
                next();
                return;
            }

            const statusCode = webSurfaceFailure ? 500 : 503;
            const payload = {
                success: false,
                status: webSurfaceFailure ? "error" : "starting",
                webSurfaceReady,
                discordReady: isDiscordReady(),
                webSurfaceFailure,
            };

            if (req.accepts("html")) {
                res.status(statusCode).send(`<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>VinDevs is starting</title>
    <script>
        (() => {
            let mode = "dark";
            try { mode = localStorage.getItem("vindevs-color-mode") === "light" ? "light" : "dark"; }
            catch { mode = "dark"; }
            document.documentElement.setAttribute("data-color-mode", mode);
        })();
    </script>
    <style>
        :root { color-scheme: dark; --page-bg:#0f1115; --page-text:#f8fafc; --page-card:rgba(255,255,255,0.04); --page-line:rgba(255,255,255,0.12); --page-muted:rgba(248,250,252,0.78); }
        :root[data-color-mode="light"] { color-scheme: light; --page-bg:#ffffff; --page-text:#000000; --page-card:#ffffff; --page-line:rgba(0,0,0,0.16); --page-muted:rgba(0,0,0,0.74); }
        body {
            margin: 0;
            min-height: 100vh;
            display: grid;
            place-items: center;
            background: var(--page-bg);
            color: var(--page-text);
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
        }
        main {
            width: min(32rem, calc(100vw - 3rem));
            padding: 2rem;
            border: 1px solid var(--page-line);
            border-radius: 1.25rem;
            background: var(--page-card);
        }
        p {
            color: var(--page-muted);
            line-height: 1.6;
        }
    </style>
</head>
<body>
    <main>
        <h1>${webSurfaceFailure ? "VinDevs failed to boot." : "VinDevs is starting."}</h1>
        <p>${
            webSurfaceFailure
                ? "The web surface failed during startup. Check server logs for the first bootstrap error."
                : "The origin is online and finishing startup. Retry in a moment."
        }</p>
    </main>
</body>
</html>`);
                return;
            }

            writeHealthJson(res, statusCode, payload);
        });

        await runStartupStep("web server", async () => {
            await startHttpServer(expressApp, () => ({
                webSurfaceReady,
                webSurfaceFailure,
                discordReady: isDiscordReady(),
            }));
        });

        void precompressPublicAssets().catch((error) => {
            logMessage(
                `Precompress sweep failed: ${error instanceof Error ? error.message : String(error)}`,
                "error",
            );
        });

        // Enable gzip compression to shrink HTML/JSON responses.
        // Server-Sent Events must NOT be buffered/compressed.
        expressApp.use(
            compression({
                threshold: 1024,
                filter: (req, res) => {
                    if (req.path.startsWith("/api/spectator/stream")) {
                        return false;
                    }
                    return compression.filter(req, res);
                },
            }),
        );
        try {
            const mediaPathsModulePromise =
                import("@/services/StorageService/mediaPaths");
            const pageCategoryMiddlewarePromise =
                import("@/middleware/pageCategory");
            const authSessionMiddlewarePromise =
                import("@/middleware/authSession");
            const securityMiddlewarePromise = startupDisableSecurityMiddleware
                ? null
                : import("@/middleware/security");
            const operationalAnalyticsMiddlewarePromise =
                startupConnectivityDegraded
                    ? null
                    : import("@/services/OperationalAnalyticsService");
            const vinGrowthMiddlewarePromise = startupConnectivityDegraded
                ? null
                : import("@/community/telemetry");

            installPublicStaticCacheHints(expressApp);
            installPrecompressedPublicAssets(expressApp);
            expressApp.use(
                express.static("public", {
                    etag: true,
                    lastModified: true,
                    maxAge: 0,
                    setHeaders(res, filePath) {
                        const cacheControl = res.locals
                            .publicStaticCacheControl as string | undefined;
                        if (cacheControl) {
                            res.setHeader("Cache-Control", cacheControl);
                            return;
                        }

                        if (path.extname(filePath).toLowerCase() === ".html") {
                            res.setHeader("Cache-Control", "no-cache");
                        }
                    },
                }),
            );

            const reactUmdDirectory = path.resolve("node_modules/react/umd");
            const reactDomUmdDirectory = path.resolve(
                "node_modules/react-dom/umd",
            );
            const threeUmdDirectory = path.resolve("node_modules/three/build");
            expressApp.use(
                "/vendor/react",
                express.static(reactUmdDirectory, {
                    maxAge: "30d",
                    immutable: true,
                }),
            );
            expressApp.use(
                "/vendor/react-dom",
                express.static(reactDomUmdDirectory, {
                    maxAge: "30d",
                    immutable: true,
                }),
            );
            expressApp.use(
                "/vendor/three",
                express.static(threeUmdDirectory, {
                    maxAge: "30d",
                    immutable: true,
                }),
            );

            const { getMediaStoragePath } = await mediaPathsModulePromise;
            logMessage("Web bootstrap: media paths loaded.", "bot");
            const modelUploadDirectory = getMediaStoragePath("models");
            const documentUploadDirectory = getMediaStoragePath("documents");
            const audioUploadDirectory = getMediaStoragePath("audio");

            expressApp.use(
                "/media/models",
                express.static(modelUploadDirectory, {
                    maxAge: "7d",
                    setHeaders(res) {
                        res.setHeader("Access-Control-Allow-Origin", "*");
                        res.setHeader(
                            "cache-control",
                            "public, max-age=604800",
                        );
                        res.setHeader("content-disposition", "inline");
                    },
                }),
            );
            expressApp.use(
                "/media/models",
                express.static(path.resolve("data/models/uploads")),
            );

            expressApp.use(
                "/media/documents",
                express.static(documentUploadDirectory, {
                    maxAge: "3d",
                    setHeaders(res) {
                        res.setHeader("Access-Control-Allow-Origin", "*");
                        res.setHeader(
                            "cache-control",
                            "public, max-age=259200",
                        );
                        res.setHeader("content-disposition", "inline");
                    },
                }),
            );
            expressApp.use(
                "/media/documents",
                express.static(path.resolve("data/documents/uploads")),
            );

            expressApp.use(
                "/media/audio",
                express.static(audioUploadDirectory, {
                    maxAge: "7d",
                    setHeaders(res) {
                        res.setHeader("Access-Control-Allow-Origin", "*");
                        res.setHeader(
                            "cache-control",
                            "public, max-age=604800",
                        );
                        res.setHeader("content-disposition", "inline");
                    },
                }),
            );
            expressApp.use(
                "/media/audio",
                express.static(path.resolve("data/audio/uploads")),
            );

            installRequestBodyParsers(expressApp);

            const { installAuthSessionMiddleware } =
                await authSessionMiddlewarePromise;
            logMessage("Web bootstrap: auth session middleware loaded.", "bot");
            installAuthSessionMiddleware(expressApp);
            if (testerProgramMode) {
                // The public Tunnel is pinned to a dedicated hostname. Keep
                // the program at its own root without changing the primary
                // VinDevs home route or exposing extra local services.
                expressApp.use((req, res, next) => {
                    if (isTesterProgramRequest(req)) {
                        res.setHeader("Cache-Control", "no-store, private");
                        if (
                            (req.method === "GET" || req.method === "HEAD") &&
                            req.path === "/"
                        ) {
                            req.url = `/testing-program${req.url.slice(1)}`;
                        }
                    }
                    next();
                });
            }
            if (startupConnectivityDegraded) {
                logMessage(
                    "STARTUP_CONNECTIVITY_DEGRADED is enabled. Skipping analytics and VinGrowth middleware for local diagnostics.",
                    "bot",
                );
            } else {
                const { installOperationalAnalyticsMiddleware } =
                    await operationalAnalyticsMiddlewarePromise!;
                logMessage(
                    "Web bootstrap: operational analytics middleware loaded.",
                    "bot",
                );
                installOperationalAnalyticsMiddleware(expressApp);
                const { installVinGrowthMiddleware } =
                    await vinGrowthMiddlewarePromise!;
                logMessage(
                    "Web bootstrap: VinGrowth middleware loaded.",
                    "bot",
                );
                installVinGrowthMiddleware(expressApp);
            }

            if (startupDisableSecurityMiddleware) {
                logMessage(
                    "STARTUP_DISABLE_SECURITY_MIDDLEWARE is enabled. Skipping security middleware for local diagnostics.",
                    "bot",
                );
            } else {
                const { installSecurityMiddleware } =
                    await securityMiddlewarePromise!;
                installSecurityMiddleware(expressApp);
            }
            const { installPageCategoryMiddleware } =
                await pageCategoryMiddlewarePromise;
            logMessage(
                "Web bootstrap: page category middleware loaded.",
                "bot",
            );
            installPageCategoryMiddleware(expressApp);

            await runStartupStep("route registration", async () => {
                registerLazyFileRoutes(expressApp, {
                    directory: path.join(__dirname, "routes"),
                    logger: (message) => logMessage(message, "bot"),
                });
            });
            installNotFoundHandler(expressApp);
            installRequestErrorHandler(expressApp);

            webSurfaceFailure = null;
            webSurfaceReady = true;
            logMessage("Web surface routes are ready.", "bot");
        } catch (error) {
            // A broken web surface is degraded, not fatal: the readiness gate
            // keeps serving the failure page while the sentinel pinpoints and
            // diagnoses the error, and Discord + warmups still boot below.
            webSurfaceFailure =
                error instanceof Error ? error.message : String(error);
            captureStartupError("web surface bootstrap", error, {
                critical: true,
            });
            logMessage(
                `Web surface bootstrap failed: ${webSurfaceFailure}. Boot continues in degraded mode; see /startup-report for the diagnosis.`,
                "error",
            );
        }

        // Start Discord only after the web surface finished bootstrapping
        // (ready or degraded) so health endpoints keep responding even if
        // gateway boot is slow, and so a web failure never blocks the bot.
        if (startupDisableDiscordBoot) {
            logMessage(
                "STARTUP_DISABLE_DISCORD_BOOT is enabled. Skipping Discord boot for diagnostics.",
                "bot",
            );
        } else {
            setImmediate(() => {
                logMessage(
                    "Scheduling Discord boot after web surface readiness.",
                    "bot",
                );
                startDiscordBoot();
            });
        }

        // Load VinDB metadata after the web listener and routes are already live.
        // Hosted local-only deployments skip the blocking preload because
        // getStatus() performs a full model load, which can block the event
        // loop on persistent volumes.
        if (!startupSkipVindbPreload) {
            void runStartupStepWithTimeout(
                "vindb preload",
                Configuration.startup.warmupTimeoutMs,
                async () => {
                    await VindbDatabase.getStatus();
                },
            );
        }

        if (startupSkipVindbBackgroundWarmup) {
            logMessage(
                "STARTUP_SKIP_VINDB_BACKGROUND_WARMUP is enabled. Skipping VinDB background warmup.",
                "bot",
            );
        } else {
            // Always warm the remaining collections shortly after boot, one
            // at a time with event-loop yields. Without this, lazy-load mode
            // makes the first request that touches a big collection
            // (UserProfile is ~75 MB) pay its entire parse inside the
            // request.
            const vindbWarmupTimer = setTimeout(() => {
                logMessage("VinDB background warmup starting.", "bot");
                void VindbDatabase.warmAllModels();
            }, 3000);
            vindbWarmupTimer.unref?.();
        }

        logMessage(
            "Core systems are online. Web surface, background warmups, and Discord boot will continue in parallel.",
            "bot",
        );

        if (startupHeartbeatEnabled) {
            setInterval(() => {
                logMessage(
                    `Startup heartbeat: webSurfaceReady=${webSurfaceReady}, discordReady=${isDiscordReady()}, webSurfaceFailure=${webSurfaceFailure ?? "null"}`,
                    "bot",
                );
            }, 2000);
        }
    } catch (error) {
        // Last line of defense: nothing above should throw anymore, but if
        // something does, the process stays alive, the sentinel pinpoints and
        // diagnoses the failure, and a rescue server keeps the port answering
        // when the main listener never bound.
        captureStartupError("startApp", error, { critical: true });
        logMessage(
            "Startup hit an unexpected error in the main flow. The process stays alive; see /startup-report or data/startup-reports/ for the pinpointed diagnosis and fix prompt.",
            "error",
        );
        if (!webServer) {
            startRescueServer();
        }
    }
};
