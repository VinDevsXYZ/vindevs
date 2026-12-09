import { beforeAll, describe, expect, it } from "bun:test";
import {
    createCsrfToken,
    isSameOriginSessionMutation,
    verifyCsrfToken,
    verifySessionMutationRequest,
} from "./csrf";

beforeAll(() => {
    process.env.WEB_SESSION_SECRET ??= "test-session-secret-for-csrf";
    process.env.WEB_BASEURL = "https://vindevs.example";
    process.env.API_BASEURL = "https://vindevs.example";
});

const request = (input: {
    origin?: string;
    referer?: string;
    token?: string;
    bodyToken?: string;
}) =>
    ({
        protocol: "https",
        headers: {
            ...(input.origin ? { origin: input.origin } : {}),
            ...(input.referer ? { referer: input.referer } : {}),
            ...(input.token ? { "x-csrf-token": input.token } : {}),
        },
        body: input.bodyToken ? { _csrf: input.bodyToken } : {},
    }) as never;

describe("csrf tokens", () => {
    it("round-trips a token for the matching session", () => {
        const token = createCsrfToken("session_a", 1_000);
        expect(verifyCsrfToken("session_a", token, 1_500)).toBe(true);
    });

    it("rejects tokens for another session", () => {
        const token = createCsrfToken("session_a", 1_000);
        expect(verifyCsrfToken("session_b", token, 1_500)).toBe(false);
    });

    it("rejects expired and tampered tokens", () => {
        const token = createCsrfToken("session_a", 1_000);
        expect(verifyCsrfToken("session_a", token, 3_700_001)).toBe(false);
        expect(
            verifyCsrfToken(
                "session_a",
                token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"),
                1_500
            )
        ).toBe(false);
    });
});

describe("session mutation verification", () => {
    it("accepts a valid token from a cross-origin-shaped request", () => {
        const token = createCsrfToken("session_a");
        expect(
            verifySessionMutationRequest(
                request({ origin: "https://attacker.example", token }),
                "session_a"
            )
        ).toBe(true);
    });

    it("accepts same-origin origin or referer", () => {
        expect(
            isSameOriginSessionMutation(
                request({ origin: "https://vindevs.example" })
            )
        ).toBe(true);
        expect(
            isSameOriginSessionMutation(
                request({ referer: "https://vindevs.example/staff" })
            )
        ).toBe(true);
    });

    it("rejects missing token with cross-origin origin", () => {
        expect(
            verifySessionMutationRequest(
                request({ origin: "https://attacker.example" }),
                "session_a"
            )
        ).toBe(false);
    });
});
