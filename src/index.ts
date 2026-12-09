// Entry bootstrap.
//
// The only job of this file is to guarantee that ANY failure while loading
// or starting the application, including syntax errors, missing modules,
// or import-time throws anywhere in the app graph, is captured, pinpointed
// with file:line + code frame, AI-diagnosed, and never silently fatal.
//
// It must import nothing beyond the StartupSentinel (which itself only uses
// node builtins), so no application bug can ever break the bootstrap itself.
// The real application lives in ./main and is loaded dynamically: a dynamic
// import rejects on module-evaluation errors instead of killing the process.

import {
    installStartupSentinel,
    captureStartupError,
    startRescueServer,
} from "@/services/StartupSentinelService";

installStartupSentinel();

const asBool = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

const boot = async () => {
    try {
        const { startApp } = await import("./main");
        await startApp();
    } catch (error) {
        captureStartupError("app bootstrap (module load)", error, {
            critical: true,
        });
        // Keep the port answering with health + diagnostics instead of
        // leaving a dead socket while the failure is being looked at.
        startRescueServer();

        if (asBool(process.env.STARTUP_RESCUE_HOLD_FOREVER)) {
            console.error(
                "[STARTUP SENTINEL] Rescue mode: holding the process alive indefinitely (STARTUP_RESCUE_HOLD_FOREVER).",
            );
            return;
        }

        const configuredHold = Number.parseInt(
            process.env.STARTUP_RESCUE_HOLD_MS ?? "",
            10,
        );
        const holdMs =
            Number.isInteger(configuredHold) && configuredHold > 0
                ? configuredHold
                : 90_000;
        console.error(
            `[STARTUP SENTINEL] Rescue mode: serving diagnostics for ${Math.round(
                holdMs / 1000,
            )}s, then exiting so the supervisor can retry with a clean module cache.`,
        );
        setTimeout(() => process.exit(1), holdMs);
    }
};

void boot();
