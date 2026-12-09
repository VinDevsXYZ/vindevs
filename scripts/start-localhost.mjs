import fs from "node:fs";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { superviseChild } from "./lib/startup-doctor.mjs";

const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    ".."
);
// PORT passed explicitly by the invoker (e.g. a preview harness), captured
// before the .env files can fill it, so an explicit port always wins over
// LOCAL_TEST_PORT from .env.localtest.
const explicitPort = process.env.PORT?.trim() || "";
const envFile = path.join(rootDir, ".env");
const localTestEnvFile = path.join(rootDir, ".env.localtest");
const traceImports = process.argv.includes("--trace-imports");

const parseEnvLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return null;
    const equalsIndex = trimmed.indexOf("=");
    if (equalsIndex === -1) return null;

    const key = trimmed.slice(0, equalsIndex).trim();
    let value = trimmed.slice(equalsIndex + 1).trim();
    if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
    ) {
        value = value.slice(1, -1);
    }
    return key ? [key, value] : null;
};

const loadEnvFile = (filePath) => {
    if (!fs.existsSync(filePath)) return false;
    for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
        const entry = parseEnvLine(line);
        if (!entry) continue;
        const [key, value] = entry;
        process.env[key] ??= value;
    }
    return true;
};

loadEnvFile(envFile);
const loadedLocalTestEnv = loadEnvFile(localTestEnvFile);

const localTestMappings = [
    ["LOCAL_TEST_DISCORD", "DISCORD_TOKEN"],
    ["LOCAL_TEST_DISCORD_TOKEN", "DISCORD_TOKEN"],
    ["LOCAL_TEST_CLIENTID", "DISCORD_CLIENTID"],
    ["LOCAL_TEST_DISCORD_CLIENTID", "DISCORD_CLIENTID"],
    ["LOCAL_TEST_PUBLICKEY", "DISCORD_PUBLICKEY"],
    ["LOCAL_TEST_DISCORD_PUBLICKEY", "DISCORD_PUBLICKEY"],
    ["LOCAL_TEST_DM_TOKENS", "DISCORD_DM_TOKENS"],
    ["LOCAL_TEST_OAUTH_CLIENTID", "DISCORD_OAUTH_CLIENTID"],
    ["LOCAL_TEST_OAUTH_CLIENTSECRET", "DISCORD_OAUTH_CLIENTSECRET"],
    ["LOCAL_TEST_OAUTH_SECRET", "DISCORD_OAUTH_CLIENTSECRET"],
    ["LOCAL_TEST_OAUTH_SCOPES", "DISCORD_OAUTH_SCOPES"],
    ["LOCAL_TEST_ROBLOX_CLIENTID", "ROBLOX_CLIENTID"],
    ["LOCAL_TEST_ROBLOX_CLIENTSECRET", "ROBLOX_CLIENTSECRET"],
    ["LOCAL_TEST_ROBLOX_SECRET", "ROBLOX_CLIENTSECRET"],
    ["LOCAL_TEST_GUILD_HOME", "GUILD_HOME"],
    ["LOCAL_TEST_GUILD_STAFF", "GUILD_STAFF"],
    ["LOCAL_TEST_GUILD_DEVELOPMENT", "GUILD_DEVELOPMENT"],
    ["LOCAL_TEST_GUILD_PRIMARY", "VINDEVS_GUILD_PRIMARY"],
    ["LOCAL_TEST_GUILD_PRIMARY", "VINDEVS_MAIN_SERVER_ID"],
    ["LOCAL_TEST_GUILD_SMARTYDEVS", "VINDEVS_GUILD_SMARTYDEVS"],
    ["LOCAL_TEST_GUILD_STUDIOLINK", "VINDEVS_GUILD_STUDIOLINK"],
    ["LOCAL_TEST_SUPERUSER_IDS", "VINDEVS_SUPERUSER_IDS"],
    ["LOCAL_TEST_STAFF_API_URL", "STUDIOLINK_STAFF_API_URL"],
    ["LOCAL_TEST_STAFF_API_KEY", "STUDIOLINK_STAFF_API_KEY"],
    ["LOCAL_TEST_MONGODB_URI", "MONGODB_URI"],
    // Roblox OAuth redirect base, lets local dev use a real domain (e.g. https://vindevs.xyz)
    // so Roblox accepts the redirect_uri while the server itself runs on 127.x.x.x.
    ["LOCAL_TEST_ROBLOX_REDIRECT_BASE", "ROBLOX_OAUTH_REDIRECT_BASE"],
];

for (const [localKey, runtimeKey] of localTestMappings) {
    const value = process.env[localKey]?.trim();
    if (value) {
        process.env[runtimeKey] = value;
    }
}

if (process.env.LOCAL_TEST_CLIENTID && !process.env.LOCAL_TEST_OAUTH_CLIENTID) {
    process.env.DISCORD_OAUTH_CLIENTID = process.env.LOCAL_TEST_CLIENTID;
}

const port =
    process.env.LOCAL_PORT ||
    explicitPort ||
    process.env.LOCAL_TEST_PORT ||
    "3100";
const enableDiscord =
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_DISCORD ?? "") ||
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_TEST_DISCORD_BOOT ?? "") ||
    process.argv.includes("--discord") ||
    process.argv.includes("--discord-minimal") ||
    process.argv.includes("--discord-full");
const fullDiscord =
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_DISCORD_FULL ?? "") ||
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_TEST_DISCORD_FULL ?? "") ||
    process.argv.includes("--discord-full");
const minimalDiscord =
    enableDiscord &&
    !fullDiscord &&
    (/^(1|true|yes|on)$/i.test(process.env.LOCAL_DISCORD_MINIMAL ?? "") ||
        process.argv.includes("--discord-minimal") ||
        process.argv.includes("--discord") ||
        /^(1|true|yes|on)$/i.test(process.env.LOCAL_DISCORD ?? "") ||
        /^(1|true|yes|on)$/i.test(process.env.LOCAL_TEST_DISCORD_BOOT ?? ""));
const replacePort =
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_REPLACE_PORT ?? "") ||
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_TEST_REPLACE_PORT ?? "") ||
    process.argv.includes("--replace-port");
const localLazyRoutePreloadPaths =
    process.env.LOCAL_LAZY_ROUTE_PRELOAD_PATHS ??
    process.env.LOCAL_TEST_LAZY_ROUTE_PRELOAD_PATHS ??
    "";
const localLazyRoutePreloadDelayMs =
    process.env.LOCAL_LAZY_ROUTE_PRELOAD_DELAY_MS ??
    process.env.LOCAL_TEST_LAZY_ROUTE_PRELOAD_DELAY_MS ??
    "100";

const localVindbRoot = path.join(rootDir, "data", "localhost-vindb");
const localBaseUrl = `http://127.0.0.1:${port}` || `https://vindevs.xyz`;

const getPortListenerPids = () => {
    try {
        return execFileSync("lsof", [
            "-tiTCP:" + port,
            "-sTCP:LISTEN",
        ], {
            encoding: "utf8",
        })
            .split(/\s+/)
            .map((pid) => Number.parseInt(pid, 10))
            .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
    } catch {
        return [];
    }
};

const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const resolveRuntimeBin = (name) => {
    const extension = process.platform === "win32" ? ".cmd" : "";
    const candidates = [
        path.join(rootDir, "node_modules", ".bin", `${name}${extension}`),
        path.join(process.env.HOME ?? "", ".bun", "bin", `${name}${extension}`),
        path.join("/opt/homebrew/bin", `${name}${extension}`),
        path.join("/usr/local/bin", `${name}${extension}`),
    ];

    return candidates.find((candidate) => candidate && existsSync(candidate)) ?? name;
};

const waitForPortToClear = async () => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 5000) {
        if (getPortListenerPids().length === 0) return true;
        await sleep(100);
    }
    return false;
};

const portListenerPids = getPortListenerPids();
if (portListenerPids.length) {
    if (!replacePort) {
        console.error(
            `[local] Port ${port} is already in use by PID(s): ${portListenerPids.join(", ")}. Stop the old local server, use LOCAL_TEST_PORT, or run with --replace-port.`
        );
        process.exit(1);
    }

    console.warn(
        `[local] Replacing existing listener(s) on port ${port}: ${portListenerPids.join(", ")}`
    );
    for (const pid of portListenerPids) {
        try {
            process.kill(pid, "SIGTERM");
        } catch {}
    }

    if (!(await waitForPortToClear())) {
        console.warn(`[local] Port ${port} did not clear after SIGTERM; sending SIGKILL.`);
        for (const pid of getPortListenerPids()) {
            try {
                process.kill(pid, "SIGKILL");
            } catch {}
        }
        if (!(await waitForPortToClear())) {
            console.error(`[local] Port ${port} did not clear after SIGKILL.`);
            process.exit(1);
        }
    }
}

// Roblox OAuth requires a registered domain, 127.x.x.x is rejected.
// If LOCAL_TEST_ROBLOX_REDIRECT_BASE wasn't set explicitly, fall back to the
// production API_BASEURL from .env before it gets overwritten with the local URL.
if (!process.env.ROBLOX_OAUTH_REDIRECT_BASE) {
    const prodApiUrl = process.env.API_BASEURL?.trim();
    if (prodApiUrl && !/127\.|localhost/i.test(prodApiUrl)) {
        process.env.ROBLOX_OAUTH_REDIRECT_BASE = prodApiUrl;
    }
}

Object.assign(process.env, {
    NODE_ENV: "development",
    PORT: port,
    API_BASEPORT: port,
    API_BASEURL: localBaseUrl,
    WEB_BASEURL: localBaseUrl,
    DISCORD_OAUTH_REDIRECT_URI: `${localBaseUrl}/auth/callback`,
    VINDB_FORCE_LOCAL_ONLY: "1",
    VINDB_STORAGE_DIR: localVindbRoot,
    VINDB_BACKUP_DIR: path.join(localVindbRoot, "backups"),
    VINDB_LAZY_LOAD_MODE: "1",
    STARTUP_CONNECTIVITY_DEGRADED: "1",
    STARTUP_HEARTBEAT_ENABLED: "1",
    STARTUP_WARMUP_TIMEOUT_MS: "1500",
    STARTUP_SKIP_VINDB_PRELOAD: "1",
    STARTUP_SKIP_VINDB_BACKGROUND_WARMUP:
        process.env.STARTUP_SKIP_VINDB_BACKGROUND_WARMUP ??
        process.env.LOCAL_SKIP_VINDB_BACKGROUND_WARMUP ??
        process.env.LOCAL_TEST_SKIP_VINDB_BACKGROUND_WARMUP ??
        "1",
    STARTUP_DISABLE_SECURITY_MIDDLEWARE: "0",
    LAZY_ROUTE_PRELOAD_PATHS: localLazyRoutePreloadPaths,
    LAZY_ROUTE_PRELOAD_DELAY_MS: localLazyRoutePreloadDelayMs,
    LOCAL_TEST_DISABLE_AUTH:
        process.env.LOCAL_TEST_DISABLE_AUTH ?? "1",
    PROFILE_SYNC_ON_READY: "0",
    STUDIOLINK_STAFF_API_URL: process.env.STUDIOLINK_STAFF_API_URL ?? "",
    STUDIOLINK_STAFF_API_KEY: process.env.STUDIOLINK_STAFF_API_KEY ?? "",
    STAFF_LINK_API_URL: process.env.STAFF_LINK_API_URL ?? "",
    STAFF_LINK_API_KEY: process.env.STAFF_LINK_API_KEY ?? "",
    DISCORD_INTERACTION_ACK_WATCHDOG_MS:
        process.env.DISCORD_INTERACTION_ACK_WATCHDOG_MS ?? "1500",
    DISCORD_INTERACTION_FALLBACK_DISPATCH_MS:
        process.env.DISCORD_INTERACTION_FALLBACK_DISPATCH_MS ?? "2000",
});

if (!enableDiscord) {
    process.env.STARTUP_DISABLE_DISCORD_BOOT = "1";
}

if (minimalDiscord) {
    process.env.STARTUP_DISCORD_MINIMAL = "1";
}

fs.mkdirSync(localVindbRoot, { recursive: true });
process.chdir(rootDir);

console.log(
    [
        `[local] Starting AstralBot SaaS at ${localBaseUrl}`,
        `[local] VinDB root: ${localVindbRoot}`,
        `[local] Local test env: ${loadedLocalTestEnv ? ".env.localtest loaded" : "not found"}`,
        `[local] Discord boot: ${enableDiscord ? (minimalDiscord ? "minimal (local default, no slash commands; use --discord-full for full Sapphire boot)" : "full Sapphire commands/listeners") : "disabled"}`,
        enableDiscord
            ? "[local] Using LOCAL_TEST_* overrides where provided. Make sure this is a dev bot or the hosted bot is stopped."
            : "[local] Re-run with --discord for minimal gateway boot, or --discord-full to test slash commands.",
    ].join("\n")
);

if (traceImports) {
    const traceJiti = createJiti(import.meta.url, {
        alias: {
            "@": path.join(rootDir, "src"),
            "@utils": path.join(rootDir, "src", "utils"),
            "@services": path.join(rootDir, "src", "services"),
            "@env": path.join(rootDir, "src", "utils", "env.ts"),
        },
        moduleCache: true,
        interopDefault: true,
    });
    const modules = [
        "./src/Configuration.ts",
        "./src/utils/logger.ts",
        "./src/utils/prisma.ts",
        "./src/utils/lazyFileRouter.ts",
        "express",
        "node:path",
        "compression",
        "./src/services/DebugService/index.ts",
        "./src/middleware/pageCategory.ts",
        "./src/services/AuthService/sessionStore.ts",
        "./src/services/ProfileService/Alts/modules/FindAltAccounts.ts",
        "./src/services/GuildService/index.ts",
        "./src/middleware/security.ts",
        "./src/services/ExperienceService/catalog.ts",
        "./src/services/StaffService/permissions.ts",
        "./src/services/StaffService/definitions.ts",
        "./src/utils/textFilter.ts",
        "./src/utils/streamlineIcons.ts",
        "./src/utils/pageCategory.ts",
        "./src/utils/requestContext.ts",
        "./src/utils/render-focusmode.ts",
        "./src/utils/render.ts",
        "./src/services/PartnerGuildService.ts",
        "./src/services/PromotionService/queries.ts",
        "./src/services/PromotedGamesService/index.ts",
        "./src/services/FeaturePreferenceService/index.ts",
        "./src/services/MarketplaceInsightsService/index.ts",
        "./src/services/GuildVisibilityService.ts",
        "@sapphire/framework",
        "./src/routes/index.ts",
    ];

    for (const specifier of modules) {
        const startedAt = Date.now();
        console.log(`[trace] importing ${specifier}`);
        await traceJiti.import(
            specifier.startsWith(".") ? path.join(rootDir, specifier) : specifier
        );
        console.log(`[trace] imported ${specifier} in ${Date.now() - startedAt}ms`);
    }
    process.exit(0);
}

const useJiti = /^(1|true|yes|on)$/i.test(process.env.LOCAL_USE_JITI ?? "");
const useTsx = /^(1|true|yes|on)$/i.test(process.env.LOCAL_USE_TSX ?? "");

if (!useJiti) {
    const runtimeCommand = resolveRuntimeBin(useTsx ? "tsx" : "bun");
    const runtimeArgs = useTsx ? ["src/index.ts"] : ["."];
    superviseChild({
        tag: "[local]",
        rootDir,
        command: runtimeCommand,
        args: runtimeArgs,
        mode: "localhost",
    });
} else {
    const jiti = createJiti(import.meta.url, {
        alias: {
            "@": path.join(rootDir, "src"),
            "@utils": path.join(rootDir, "src", "utils"),
            "@services": path.join(rootDir, "src", "services"),
            "@env": path.join(rootDir, "src", "utils", "env.ts"),
        },
        moduleCache: true,
        interopDefault: true,
    });

    await jiti.import(path.join(rootDir, "src", "index.ts"));
}
