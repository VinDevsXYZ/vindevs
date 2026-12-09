import type { Express, Request } from "express";
import { installInputProtectionMiddleware } from "./inputProtection";
import { getClientIp } from "@/community/request";
export type RouteRateLimitVerdict = {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
};
export type RouteRateLimiter = {
    check: (req: Request) => RouteRateLimitVerdict;
    checkKey: (key: string) => RouteRateLimitVerdict;
};
export const createRouteRateLimiter = ({
    windowMs,
    max,
}: {
    windowMs: number;
    max: number;
}): RouteRateLimiter => {
    if (!(windowMs > 0 && max > 0))
        throw new Error("Rate limits must be positive.");
    const buckets = new Map<string, { count: number; reset: number }>();
    const sweep = setInterval(
        () => {
            const now = Date.now();
            for (const [key, value] of buckets)
                if (value.reset <= now) buckets.delete(key);
        },
        Math.max(windowMs, 60_000),
    );
    sweep.unref();
    const checkKey = (key: string) => {
        const now = Date.now();
        let bucket = buckets.get(key);
        if (!bucket || bucket.reset <= now) {
            bucket = { count: 0, reset: now + windowMs };
            buckets.set(key, bucket);
        }
        bucket.count++;
        return {
            allowed: bucket.count <= max,
            remaining: Math.max(0, max - bucket.count),
            retryAfterSeconds: Math.max(
                1,
                Math.ceil((bucket.reset - now) / 1000),
            ),
        };
    };
    return { checkKey, check: (req) => checkKey(getClientIp(req)) };
};
/** Baseline HTTP protection. Authentication and CSRF remain in core route handlers. */
export const installSecurityMiddleware = (app: Express) => {
    const proxy = process.env.TRUST_PROXY_HOPS;
    app.set(
        "trust proxy",
        proxy && /^\d+$/.test(proxy) ? Number(proxy) : false,
    );
    app.disable("x-powered-by");
    installInputProtectionMiddleware(app);
    const budget = createRouteRateLimiter({ windowMs: 60_000, max: 120 });
    app.use((req, res, next) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "SAMEORIGIN");
        res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
        res.setHeader(
            "Content-Security-Policy",
            "object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
        );
        if (req.secure)
            res.setHeader(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            );
        const verdict = budget.check(req);
        if (!verdict.allowed) {
            res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
            res.status(429).json({
                error: "Too many requests. Try again shortly.",
            });
            return;
        }
        if (/(^|\/)\.(env|git)(\/|\.|$)/i.test(req.path)) {
            res.sendStatus(404);
            return;
        }
        next();
    });
};
