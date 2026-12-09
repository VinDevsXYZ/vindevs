#!/usr/bin/env bash
set -uo pipefail

log() {
    echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] $*"
}

as_bool() {
    case "${1:-}" in
        1|true|TRUE|yes|YES|on|ON) return 0 ;;
        *) return 1 ;;
    esac
}

STORAGE_PATHS=()

add_storage_path() {
    local candidate="${1:-}"
    [ -z "$candidate" ] && return

    case "$candidate" in
        /|/app|/var|/var/lib)
            log "Refusing to manage unsafe storage path: $candidate"
            return
            ;;
    esac

    STORAGE_PATHS+=("$candidate")
}

ensure_storage_permissions() {
    STORAGE_PATHS=()
    add_storage_path "$VINDB_STORAGE_DIR"
    add_storage_path "$VINDB_BACKUP_DIR"
    add_storage_path "$MEDIA_STORAGE_DIR"
    add_storage_path "$VINDB_CACHE_DIR"
    add_storage_path "$(dirname "$VINDB_STORAGE_DIR")/cache"

    for storage_path in "${STORAGE_PATHS[@]}"; do
        if ! mkdir -p "$storage_path"; then
            log "Failed to create required storage path: $storage_path"
            exit 1
        fi

        local write_probe="${storage_path%/}/.astralbot-write-test-$$"
        if ! { : >"$write_probe"; } 2>/dev/null; then
            log "Storage path is not writable by $(id -un): $storage_path"
            exit 1
        fi
        rm -f "$write_probe"
    done

    if [ "$(id -u)" -eq 0 ]; then
        if ! chown -R bun:bun "${STORAGE_PATHS[@]}"; then
            log "Failed to set storage ownership for the Bun runtime user."
            exit 1
        fi
    fi
}

drop_privileges_if_needed() {
    if [ "$(id -u)" -ne 0 ] || [ "${ASTRALBOT_ENTRYPOINT_AS_BUN:-0}" = "1" ]; then
        return
    fi

    if ! command -v gosu >/dev/null 2>&1; then
        log "gosu is required to drop container privileges but was not found."
        exit 1
    fi

    export ASTRALBOT_ENTRYPOINT_AS_BUN=1
    log "Storage ownership is ready. Re-executing as the non-root Bun user."
    exec gosu bun "$0" "$@"
}

REQUESTED_GLOBALHOST_STARTUP=0
for startup_arg in "$@"; do
    if [ "$startup_arg" = "scripts/start-globalhost.mjs" ] || [ "$startup_arg" = "./scripts/start-globalhost.mjs" ]; then
        REQUESTED_GLOBALHOST_STARTUP=1
        break
    fi
done
if [ "${1:-}" = "bun" ] && { [ "${2:-}" = "run" ] || [ "${2:-}" = "start" ]; } && [ "${3:-start}" = "start" ]; then
    REQUESTED_GLOBALHOST_STARTUP=1
fi

if [ "$REQUESTED_GLOBALHOST_STARTUP" -eq 1 ]; then
    export VINDB_FORCE_LOCAL_ONLY=1
fi

PRISMA_SKIP_GENERATE="${PRISMA_SKIP_GENERATE:-0}"
PRISMA_SKIP_DB_PUSH="${PRISMA_SKIP_DB_PUSH:-1}"
PRISMA_DB_PUSH_REQUIRED="${PRISMA_DB_PUSH_REQUIRED:-0}"
PRISMA_DB_PUSH_RETRIES="${PRISMA_DB_PUSH_RETRIES:-4}"
PRISMA_DB_PUSH_RETRY_DELAY="${PRISMA_DB_PUSH_RETRY_DELAY:-5}"
PRISMA_SKIP_DB_PUSH_ON_DNS_FAILURE="${PRISMA_SKIP_DB_PUSH_ON_DNS_FAILURE:-1}"
PRISMA_SKIP_DB_PUSH_ON_CONNECTIVITY_FAILURE="${PRISMA_SKIP_DB_PUSH_ON_CONNECTIVITY_FAILURE:-1}"
PRISMA_CONNECTIVITY_PREFLIGHT_TIMEOUT_MS="${PRISMA_CONNECTIVITY_PREFLIGHT_TIMEOUT_MS:-5000}"
PRISMA_DNS_PREFLIGHT_LOG="${PRISMA_DNS_PREFLIGHT_LOG:-/tmp/prisma-dns-preflight.log}"
PRISMA_CONNECTIVITY_PREFLIGHT_LOG="${PRISMA_CONNECTIVITY_PREFLIGHT_LOG:-/tmp/prisma-connectivity-preflight.log}"
STARTUP_CONNECTIVITY_DEGRADED_WAS_SET=0
STARTUP_HEARTBEAT_ENABLED_WAS_SET=0
STARTUP_WARMUP_TIMEOUT_MS_WAS_SET=0
STARTUP_DISABLE_SECURITY_MIDDLEWARE_WAS_SET=0
[ -n "${STARTUP_CONNECTIVITY_DEGRADED+x}" ] && STARTUP_CONNECTIVITY_DEGRADED_WAS_SET=1
[ -n "${STARTUP_HEARTBEAT_ENABLED+x}" ] && STARTUP_HEARTBEAT_ENABLED_WAS_SET=1
[ -n "${STARTUP_WARMUP_TIMEOUT_MS+x}" ] && STARTUP_WARMUP_TIMEOUT_MS_WAS_SET=1
[ -n "${STARTUP_DISABLE_SECURITY_MIDDLEWARE+x}" ] && STARTUP_DISABLE_SECURITY_MIDDLEWARE_WAS_SET=1

STARTUP_CONNECTIVITY_DEGRADED="${STARTUP_CONNECTIVITY_DEGRADED:-0}"
STARTUP_HEARTBEAT_ENABLED="${STARTUP_HEARTBEAT_ENABLED:-0}"
DEGRADED_WEB_FALLBACK_ENABLED="${DEGRADED_WEB_FALLBACK_ENABLED:-0}"
STARTUP_DISCORD_MINIMAL="${STARTUP_DISCORD_MINIMAL:-0}"
STARTUP_DISABLE_SECURITY_MIDDLEWARE="${STARTUP_DISABLE_SECURITY_MIDDLEWARE:-0}"
VINDB_FORCE_LOCAL_ONLY="${VINDB_FORCE_LOCAL_ONLY:-0}"
APP_PID=""
FALLBACK_WEB_PID=""

if [ -z "${VINDB_STORAGE_DIR:-}" ]; then
    if [ "${NODE_ENV:-production}" = "production" ]; then
        VINDB_STORAGE_DIR="/var/lib/astralbot/vindb"
    else
        VINDB_STORAGE_DIR="/app/data/fallback-db"
    fi
fi
export VINDB_STORAGE_DIR

if [ -z "${MEDIA_STORAGE_DIR:-}" ]; then
    if [ "${NODE_ENV:-production}" = "production" ]; then
        MEDIA_STORAGE_DIR="/var/lib/astralbot/media"
    else
        MEDIA_STORAGE_DIR="/app/data/media"
    fi
fi
export MEDIA_STORAGE_DIR

if [ -z "${VINDB_BACKUP_DIR:-}" ]; then
    VINDB_BACKUP_DIR="${VINDB_STORAGE_DIR%/}/backups"
fi
export VINDB_BACKUP_DIR

if [ -z "${VINDB_CACHE_DIR:-}" ]; then
    VINDB_CACHE_DIR="${VINDB_STORAGE_DIR%/}/cache"
fi
export VINDB_CACHE_DIR

ensure_storage_permissions
drop_privileges_if_needed "$@"

log "VinDB storage root: $VINDB_STORAGE_DIR"
log "VinDB backup dir: $VINDB_BACKUP_DIR"
log "VinDB cache root: $VINDB_CACHE_DIR"
log "Media storage root: $MEDIA_STORAGE_DIR"
if as_bool "$VINDB_FORCE_LOCAL_ONLY"; then
    [ "$STARTUP_CONNECTIVITY_DEGRADED_WAS_SET" -eq 0 ] && STARTUP_CONNECTIVITY_DEGRADED=1
    [ "$STARTUP_HEARTBEAT_ENABLED_WAS_SET" -eq 0 ] && STARTUP_HEARTBEAT_ENABLED=1
    [ "$STARTUP_WARMUP_TIMEOUT_MS_WAS_SET" -eq 0 ] && STARTUP_WARMUP_TIMEOUT_MS=1500
    log "VinDB primary mode requested. External database preflight and Prisma db push will be skipped; reads are served in-process."
    PRISMA_SKIP_DB_PUSH=1
    # PrismaClient validates the URI format at construction even though VinDB
    # intercepts all queries. Provide a stub so MONGODB_URI is not required.
    if [ -z "${MONGODB_URI:-}" ]; then
        export MONGODB_URI="mongodb://127.0.0.1:27017/vindb-local-only-stub"
        log "MONGODB_URI not set; using Prisma-compatible stub URI while VinDB serves as primary storage."
    fi
fi
export STARTUP_CONNECTIVITY_DEGRADED
export STARTUP_HEARTBEAT_ENABLED
export STARTUP_WARMUP_TIMEOUT_MS
export STARTUP_DISABLE_SECURITY_MIDDLEWARE
if [ "${NODE_ENV:-production}" = "production" ]; then
    log "Mount a persistent volume to $(dirname "$VINDB_STORAGE_DIR") to keep VinDB across container recreation."
fi

cleanup() {
    if [ -n "$APP_PID" ] && kill -0 "$APP_PID" 2>/dev/null; then
        kill "$APP_PID" 2>/dev/null || true
    fi
    if [ -n "$FALLBACK_WEB_PID" ] && kill -0 "$FALLBACK_WEB_PID" 2>/dev/null; then
        kill "$FALLBACK_WEB_PID" 2>/dev/null || true
        wait "$FALLBACK_WEB_PID" 2>/dev/null || true
    fi
}

trap cleanup EXIT INT TERM

start_degraded_web_fallback() {
    if ! as_bool "$STARTUP_CONNECTIVITY_DEGRADED"; then
        return
    fi
    if ! as_bool "$DEGRADED_WEB_FALLBACK_ENABLED"; then
        return
    fi

    export FALLBACK_WEB_PORT="${FALLBACK_WEB_PORT:-8000}"
    log "Starting degraded web fallback on 0.0.0.0:${FALLBACK_WEB_PORT}..."
    bun ./src/webFallback.ts &
    FALLBACK_WEB_PID=$!
}

run_prisma_db_push() {
    local push_ok=0
    local attempt=1

    while [ "$attempt" -le "$PRISMA_DB_PUSH_RETRIES" ]; do
        if bunx prisma db push; then
            push_ok=1
            break
        fi
        if [ "$attempt" -lt "$PRISMA_DB_PUSH_RETRIES" ]; then
            log "Prisma db push failed (attempt $attempt/$PRISMA_DB_PUSH_RETRIES). Retrying in ${PRISMA_DB_PUSH_RETRY_DELAY}s..."
            sleep "$PRISMA_DB_PUSH_RETRY_DELAY"
        fi
        attempt=$((attempt + 1))
    done

    if [ "$push_ok" -ne 1 ]; then
        log "Prisma db push failed after $PRISMA_DB_PUSH_RETRIES attempt(s)."
        return 1
    fi
    return 0
}

mongodb_dns_preflight() {
    rm -f "$PRISMA_DNS_PREFLIGHT_LOG"
    bun -e '
import { promises as dns } from "node:dns";

const uri = process.env.MONGODB_URI ?? "";

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

if (!uri) {
  fail("MONGODB_URI is missing.");
}

let parsed;
try {
  parsed = new URL(uri);
} catch {
  fail("MONGODB_URI is not a valid URI.");
}

if (parsed.protocol === "mongodb+srv:") {
  const host = parsed.hostname;
  const srvName = `_mongodb._tcp.${host}`;
  let srvRecords;

  try {
    srvRecords = await dns.resolveSrv(srvName);
  } catch (error) {
    fail(`SRV lookup failed for ${srvName}: ${error.code ?? error.message}`);
  }

  if (!srvRecords.length) {
    fail(`SRV lookup returned no records for ${srvName}.`);
  }

  for (const record of srvRecords) {
    try {
      await dns.lookup(record.name);
    } catch (error) {
      fail(`Host lookup failed for ${record.name}: ${error.code ?? error.message}`);
    }
  }

  process.exit(0);
}

const authority = uri.split("://").slice(1).join("://").split("/")[0] ?? "";
const hosts = authority
  .split(",")
  .map((part) => part.trim())
  .filter(Boolean)
  .map((part) => part.includes("@") ? part.split("@").pop() ?? "" : part)
  .map((part) => part.split(":")[0])
  .filter(Boolean);

if (!hosts.length) {
  fail("No external database hosts found in URI.");
}

for (const host of hosts) {
  try {
    await dns.lookup(host);
  } catch (error) {
    fail(`Host lookup failed for ${host}: ${error.code ?? error.message}`);
  }
}

process.exit(0);
' >"$PRISMA_DNS_PREFLIGHT_LOG" 2>&1
}

mongodb_connectivity_preflight() {
    rm -f "$PRISMA_CONNECTIVITY_PREFLIGHT_LOG"
    bun -e '
import { promises as dns } from "node:dns";
import net from "node:net";

const uri = process.env.MONGODB_URI ?? "";
const timeoutMs = Number(process.env.PRISMA_CONNECTIVITY_PREFLIGHT_TIMEOUT_MS ?? "5000");

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

const parseHosts = async () => {
  if (!uri) fail("MONGODB_URI is missing.");

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    fail("MONGODB_URI is not a valid URI.");
  }

  if (parsed.protocol === "mongodb+srv:") {
    const srvName = `_mongodb._tcp.${parsed.hostname}`;
    let srvRecords;
    try {
      srvRecords = await dns.resolveSrv(srvName);
    } catch (error) {
      fail(`SRV lookup failed for ${srvName}: ${error.code ?? error.message}`);
    }

    if (!srvRecords.length) {
      fail(`SRV lookup returned no records for ${srvName}.`);
    }

    return srvRecords.map((record) => ({
      host: record.name,
      port: record.port || 27017,
    }));
  }

  const authority = uri.split("://").slice(1).join("://").split("/")[0] ?? "";
  const hosts = authority
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.includes("@") ? part.split("@").pop() ?? "" : part)
    .map((part) => {
      const [host, port] = part.split(":");
      return {
        host: host ?? "",
        port: Number(port || "27017"),
      };
    })
    .filter((entry) => entry.host);

  if (!hosts.length) {
    fail("No external database hosts found in URI.");
  }

  return hosts;
};

const canConnect = ({ host, port }) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;

    const finish = (ok, reason = "") => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, host, port, reason });
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false, "timed out"));
    socket.once("error", (error) => finish(false, error.code ?? error.message));
  });

const hosts = await parseHosts();
const results = await Promise.all(hosts.map(canConnect));
const reachable = results.filter((result) => result.ok);

if (reachable.length > 0) {
  for (const result of reachable) {
    console.log(`External database connectivity preflight succeeded for ${result.host}:${result.port}.`);
  }
  process.exit(0);
}

for (const result of results) {
  console.error(`Connectivity failed for ${result.host}:${result.port}: ${result.reason || "unknown error"}`);
}
fail("External database connectivity preflight could not reach any configured host.");
' >"$PRISMA_CONNECTIVITY_PREFLIGHT_LOG" 2>&1
}

if ! as_bool "$PRISMA_SKIP_GENERATE"; then
    log "Generating Prisma client..."
    if ! bunx prisma generate; then
        log "Prisma generate failed."
        if as_bool "$PRISMA_DB_PUSH_REQUIRED"; then
            exit 1
        fi
        log "Continuing startup without blocking on Prisma generate."
    fi
else
    log "Skipping Prisma generate (PRISMA_SKIP_GENERATE=$PRISMA_SKIP_GENERATE)."
fi

if ! as_bool "$PRISMA_SKIP_DB_PUSH"; then
    log "Applying Prisma schema to database..."
    should_run_db_push=1

    if as_bool "$PRISMA_SKIP_DB_PUSH_ON_DNS_FAILURE"; then
        if ! mongodb_dns_preflight; then
            should_run_db_push=0
            STARTUP_CONNECTIVITY_DEGRADED=1
            log "Skipping Prisma db push because external database DNS preflight failed."
            if [ -s "$PRISMA_DNS_PREFLIGHT_LOG" ]; then
                while IFS= read -r preflight_line; do
                    log "DNS preflight: $preflight_line"
                done <"$PRISMA_DNS_PREFLIGHT_LOG"
            fi
            if as_bool "$PRISMA_DB_PUSH_REQUIRED"; then
                exit 1
            fi
            log "Continuing startup to avoid crash-loop. Set PRISMA_SKIP_DB_PUSH_ON_DNS_FAILURE=0 to force attempts."
        fi
    fi

    if [ "$should_run_db_push" -eq 1 ] && as_bool "$PRISMA_SKIP_DB_PUSH_ON_CONNECTIVITY_FAILURE"; then
        if ! mongodb_connectivity_preflight; then
            should_run_db_push=0
            STARTUP_CONNECTIVITY_DEGRADED=1
            log "Skipping Prisma db push because external database connectivity preflight failed."
            if [ -s "$PRISMA_CONNECTIVITY_PREFLIGHT_LOG" ]; then
                while IFS= read -r preflight_line; do
                    log "Connectivity preflight: $preflight_line"
                done <"$PRISMA_CONNECTIVITY_PREFLIGHT_LOG"
            fi
            if as_bool "$PRISMA_DB_PUSH_REQUIRED"; then
                exit 1
            fi
            log "Continuing startup to avoid crash-loop. Set PRISMA_SKIP_DB_PUSH_ON_CONNECTIVITY_FAILURE=0 to force attempts."
        fi
    fi

    if [ "$should_run_db_push" -eq 1 ]; then
        if ! run_prisma_db_push; then
            STARTUP_CONNECTIVITY_DEGRADED=1
            if as_bool "$PRISMA_DB_PUSH_REQUIRED"; then
                exit 1
            fi
            log "Continuing startup to avoid crash-loop. Set PRISMA_DB_PUSH_REQUIRED=1 to force hard failure."
        fi
    fi
else
    log "Skipping Prisma db push (PRISMA_SKIP_DB_PUSH=$PRISMA_SKIP_DB_PUSH)."
fi

export STARTUP_CONNECTIVITY_DEGRADED
if as_bool "$STARTUP_CONNECTIVITY_DEGRADED"; then
    log "Startup connectivity degraded mode enabled."
    export HTTP_PORTS="${HTTP_PORTS:-3000}"
fi

export STARTUP_DISCORD_MINIMAL
if as_bool "$STARTUP_DISCORD_MINIMAL"; then
    log "Discord boot mode: minimal (commands + handlers loaded without Sapphire store scanner)."
else
    log "Discord boot mode: full Sapphire."
fi
export VINDB_FORCE_LOCAL_ONLY
start_degraded_web_fallback

log "Starting application..."
"$@" &
APP_PID=$!
wait "$APP_PID"
APP_STATUS=$?
exit "$APP_STATUS"
