import type { Express, ErrorRequestHandler } from "express";
export const installInputProtectionMiddleware = (app: Express) => {
    app.use((req, res, next) => {
        let nodes = 0;
        const visit = (value: unknown, depth: number): boolean => {
            if (++nodes > 10_000 || depth > 12) return false;
            if (!value || typeof value !== "object") return true;
            if (Array.isArray(value) && value.length > 1000) return false;
            return Object.entries(value).every(
                ([key, item]) =>
                    !["__proto__", "constructor", "prototype"].includes(key) &&
                    key.length <= 256 &&
                    visit(item, depth + 1),
            );
        };
        if (!visit(req.body, 0)) {
            res.status(400).json({ error: "Invalid structured input." });
            return;
        }
        next();
    });
};
export const structuredInputErrorHandler: ErrorRequestHandler = (
    error,
    _req,
    res,
    next,
) => {
    if (error instanceof SyntaxError) {
        res.status(400).json({ error: "Invalid JSON." });
        return;
    }
    next(error);
};
