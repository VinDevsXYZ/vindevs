import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { superviseChild } from "./lib/startup-doctor.mjs";

const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);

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

const loadedEnvFile = loadEnvFile(path.join(rootDir, ".env"));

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

const asBool = (value) => /^(1|true|yes|on)$/i.test(value?.trim() ?? "");
const enableDiscord =
    asBool(process.env.GLOBAL_DISCORD ?? "") ||
    asBool(process.env.GLOBALHOST_DISCORD ?? "") ||
    process.argv.includes("--discord");
const minimalDiscord =
    asBool(process.env.GLOBAL_DISCORD_MINIMAL ?? "") ||
    asBool(process.env.GLOBALHOST_DISCORD_MINIMAL ?? "") ||
    process.argv.includes("--discord-minimal");

const port = process.env.PORT || process.env.API_BASEPORT || "3000";
const explicitStorageRoot = process.env.VINDB_STORAGE_DIR?.trim() || "";
const explicitCacheDir = process.env.VINDB_CACHE_DIR?.trim() || "";
const explicitMediaDir = process.env.MEDIA_STORAGE_DIR?.trim() || "";
const explicitBackupDir = process.env.VINDB_BACKUP_DIR?.trim() || "";
let storageRoot = explicitStorageRoot || "/var/lib/astralbot/vindb";
const publicBaseUrl =
    process.env.GLOBAL_BASEURL?.trim() ||
    process.env.WEB_BASEURL?.trim() ||
    process.env.API_BASEURL?.trim() ||
    "https://vindevs.xyz";

process.env.NODE_ENV ||= "production";
process.env.PORT ||= port;
process.env.API_BASEPORT ||= port;
process.env.API_BASEURL ||= publicBaseUrl;
process.env.WEB_BASEURL ||= publicBaseUrl;
process.env.VINDB_FORCE_LOCAL_ONLY = "1";
process.env.VINDB_STORAGE_DIR ||= storageRoot;
process.env.VINDB_CACHE_DIR ||= explicitCacheDir || path.join(storageRoot, "cache");
process.env.MEDIA_STORAGE_DIR ||=
    explicitMediaDir || path.join(path.dirname(storageRoot), "media");
process.env.VINDB_BACKUP_DIR ||=
    explicitBackupDir || path.join(storageRoot, "backups");
process.env.STARTUP_CONNECTIVITY_DEGRADED = "1";
process.env.STARTUP_HEARTBEAT_ENABLED = "1";
process.env.STARTUP_WARMUP_TIMEOUT_MS = "1500";
process.env.STARTUP_SKIP_VINDB_PRELOAD = "1";
process.env.VINDB_LAZY_LOAD_MODE = "1";
process.env.LAZY_ROUTE_PRELOAD_PATHS ||=
    "/,/marketplace,/staff/setup,/login/start";
process.env.LAZY_ROUTE_PRELOAD_DELAY_MS ||= "250";
process.env.PROFILE_SYNC_ON_READY ??= "0";
process.env.DISCORD_INTERACTION_ACK_WATCHDOG_MS ??= "1500";
process.env.DISCORD_INTERACTION_FALLBACK_DISPATCH_MS ??= "2000";

if (!process.env.DISCORD_OAUTH_REDIRECT_URI) {
    process.env.DISCORD_OAUTH_REDIRECT_URI = `${publicBaseUrl.replace(/\/+$/, "")}/auth/callback`;
}

if (!enableDiscord) {
    process.env.STARTUP_DISABLE_DISCORD_BOOT = "1";
} else {
    delete process.env.STARTUP_DISABLE_DISCORD_BOOT;
}

if (minimalDiscord) {
    process.env.STARTUP_DISCORD_MINIMAL = "1";
}

try {
    fs.mkdirSync(storageRoot, { recursive: true });
} catch (error) {
    if (!explicitStorageRoot && error?.code === "EACCES") {
        storageRoot = path.join(rootDir, "data", "globalhost-vindb");
        process.env.VINDB_STORAGE_DIR = storageRoot;
        if (!explicitCacheDir) {
            process.env.VINDB_CACHE_DIR = path.join(storageRoot, "cache");
        }
        if (!explicitMediaDir) {
            process.env.MEDIA_STORAGE_DIR = path.join(
                path.dirname(storageRoot),
                "media",
            );
        }
        if (!explicitBackupDir) {
            process.env.VINDB_BACKUP_DIR = path.join(storageRoot, "backups");
        }
        fs.mkdirSync(storageRoot, { recursive: true });
    } else {
        throw error;
    }
}
fs.mkdirSync(process.env.VINDB_CACHE_DIR, { recursive: true });
fs.mkdirSync(process.env.VINDB_BACKUP_DIR, { recursive: true });
process.chdir(rootDir);

console.log(
    [
        `[global] Starting AstralBot SaaS at ${publicBaseUrl} (port ${port})`,
        `[global] VinDB root: ${storageRoot}`,
        `[global] VinDB cache: ${process.env.VINDB_CACHE_DIR}`,
        `[global] Env source: platform/runtime environment${loadedEnvFile ? " + .env fallback" : ""}`,
        `[global] Discord boot: ${enableDiscord ? (minimalDiscord ? "minimal (no slash commands)" : "enabled") : "disabled"}`,
        "[global] Startup profile: production env, VinDB primary mode, no accelerator, fast startup, no boot-time VinDB full preload.",
    ].join("\n"),
);

const runtimeCommand = resolveRuntimeBin("bun");
superviseChild({
    tag: "[global]",
    rootDir,
    command: runtimeCommand,
    args: ["."],
    mode: "globalhost",
});
