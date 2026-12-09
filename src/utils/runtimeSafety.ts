/** Reject development authentication and protection bypasses in production. */
export function assertProductionRuntimeSafety(
    environment: Record<string, string | undefined> = process.env,
) {
    if (environment.NODE_ENV !== "production") return;
    const enabled = (value?: string) =>
        /^(1|true|yes|on)$/i.test(value?.trim() ?? "");
    const unsafe = [
        "LOCAL_TEST_DISABLE_AUTH",
        "STARTUP_DISABLE_SECURITY_MIDDLEWARE",
    ].filter((key) => enabled(environment[key]));
    if (unsafe.length)
        throw new Error(
            `Unsafe production configuration: ${unsafe.join(", ")}. Disable local diagnostic bypasses before starting production.`,
        );
    const secret = environment.WEB_SESSION_SECRET?.trim();
    if (!secret || secret === "inert-secret")
        throw new Error(
            "WEB_SESSION_SECRET must be configured before production startup.",
        );
}
