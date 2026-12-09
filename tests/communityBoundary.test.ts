import { describe, expect, test } from "bun:test";
import type { Express, RequestHandler, Request, Response } from "express";
import { installInputProtectionMiddleware } from "../src/middleware/inputProtection";
import { createRouteRateLimiter } from "../src/middleware/security";
import { getClientIp } from "../src/community/request";
import { unavailable } from "../src/community/availability";

function inspect(body: unknown) {
    let middleware: RequestHandler | undefined;
    const app = {
        use(handler: RequestHandler) {
            middleware = handler;
        },
    } as unknown as Express;
    installInputProtectionMiddleware(app);
    let status = 200,
        forwarded = false;
    const response = {
        status(code: number) {
            status = code;
            return this;
        },
        json() {
            return this;
        },
    } as unknown as Response;
    middleware!({ body } as Request, response, () => {
        forwarded = true;
    });
    return { status, forwarded };
}
describe("Community protection boundary", () => {
    test("accepts ordinary task data and rejects prototype-polluting keys", () => {
        expect(
            inspect({ title: "Build a menu", steps: ["Design", "Review"] }),
        ).toEqual({ status: 200, forwarded: true });
        expect(inspect(JSON.parse('{"__proto__":{"admin":true}}'))).toEqual({
            status: 400,
            forwarded: false,
        });
        expect(
            inspect({ constructor: { prototype: { admin: true } } }),
        ).toEqual({ status: 400, forwarded: false });
    });
    test("bounds structured input depth and array size", () => {
        let body: object = {};
        for (let i = 0; i < 15; i++) body = { nested: body };
        expect(inspect(body).status).toBe(400);
        expect(
            inspect({ items: Array.from({ length: 1001 }, () => 0) }).status,
        ).toBe(400);
    });
    test("enforces route budgets independently per caller", () => {
        const limiter = createRouteRateLimiter({ windowMs: 60000, max: 2 });
        expect(limiter.checkKey("one").allowed).toBe(true);
        expect(limiter.checkKey("one").allowed).toBe(true);
        expect(limiter.checkKey("one").allowed).toBe(false);
        expect(limiter.checkKey("two").allowed).toBe(true);
    });
    test("does not trust arbitrary forwarded headers as the client IP", () => {
        const request = {
            ip: "127.0.0.1",
            headers: { "x-forwarded-for": "attacker-supplied" },
        } as unknown as Request;
        expect(getClientIp(request)).toBe("127.0.0.1");
    });
    test("unavailable managed operations fail explicitly", () => {
        try {
            unavailable("Managed feature");
        } catch (error) {
            expect(error).toMatchObject({
                status: 501,
                code: "FEATURE_UNAVAILABLE",
            });
            return;
        }
        throw new Error("Expected an unavailable-feature error");
    });
});
