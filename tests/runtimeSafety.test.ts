import { describe, expect, test } from "bun:test";
import { assertProductionRuntimeSafety } from "../src/utils/runtimeSafety";
const configured = {
    NODE_ENV: "production",
    WEB_SESSION_SECRET: "fixture-production-session-key",
};
describe("production runtime safety", () => {
    test("requires a configured session key", () => {
        expect(() =>
            assertProductionRuntimeSafety({ NODE_ENV: "production" }),
        ).toThrow("WEB_SESSION_SECRET");
        expect(() =>
            assertProductionRuntimeSafety({
                ...configured,
                WEB_SESSION_SECRET: "inert-secret",
            }),
        ).toThrow("WEB_SESSION_SECRET");
    });
    test.each(["1", "true", "yes", "on", " TRUE "])(
        "rejects local auth bypass %s",
        (value) => {
            expect(() =>
                assertProductionRuntimeSafety({
                    ...configured,
                    LOCAL_TEST_DISABLE_AUTH: value,
                }),
            ).toThrow("LOCAL_TEST_DISABLE_AUTH");
        },
    );
    test("rejects a disabled production security middleware", () =>
        expect(() =>
            assertProductionRuntimeSafety({
                ...configured,
                STARTUP_DISABLE_SECURITY_MIDDLEWARE: "1",
            }),
        ).toThrow("STARTUP_DISABLE_SECURITY_MIDDLEWARE"));
    test("accepts normal production configuration and local development", () => {
        expect(() => assertProductionRuntimeSafety(configured)).not.toThrow();
        expect(() =>
            assertProductionRuntimeSafety({
                NODE_ENV: "development",
                LOCAL_TEST_DISABLE_AUTH: "1",
            }),
        ).not.toThrow();
    });
});
