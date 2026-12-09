import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
    shouldBypassRobloxVerification,
    localTestAccessTokenForProfile,
} from "../src/services/AuthService/localTestProfiles";

// The bypass keys off process.env, read at call time. Snapshot + restore so
// these cases never leak environment state into the rest of the suite.
const ENV_KEYS = ["NODE_ENV", "LOCAL_TEST_DISABLE_AUTH"] as const;
const saved: Record<string, string | undefined> = {};

const enableTestingMode = () => {
    process.env.NODE_ENV = "development";
    process.env.LOCAL_TEST_DISABLE_AUTH = "1";
};

const sessionWith = (accessToken: string | null) => ({ accessToken });

beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
});

afterEach(() => {
    for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
});

describe("shouldBypassRobloxVerification", () => {
    test("bypasses for EVERY testing profile, not just superuser", () => {
        enableTestingMode();
        for (const key of ["superuser", "creator", "buyer", "both", "staff"] as const) {
            const token = localTestAccessTokenForProfile({
                key,
                departments: [],
                rank: "base",
            });
            expect(shouldBypassRobloxVerification(sessionWith(token))).toBe(true);
        }
    });

    test("does not bypass a real (non-test) session token in testing mode", () => {
        enableTestingMode();
        expect(
            shouldBypassRobloxVerification(sessionWith("discord-oauth-access-token")),
        ).toBe(false);
    });

    test("does not bypass when there is no session", () => {
        enableTestingMode();
        expect(shouldBypassRobloxVerification(null)).toBe(false);
        expect(shouldBypassRobloxVerification(undefined)).toBe(false);
        expect(shouldBypassRobloxVerification(sessionWith(null))).toBe(false);
    });

    test("never bypasses outside testing mode, even with a local-test token", () => {
        process.env.NODE_ENV = "production";
        process.env.LOCAL_TEST_DISABLE_AUTH = "1";
        expect(
            shouldBypassRobloxVerification(sessionWith("local-test-access")),
        ).toBe(false);
    });

    test("never bypasses when LOCAL_TEST_DISABLE_AUTH is off", () => {
        process.env.NODE_ENV = "development";
        delete process.env.LOCAL_TEST_DISABLE_AUTH;
        expect(
            shouldBypassRobloxVerification(sessionWith("local-test-access")),
        ).toBe(false);
    });
});
