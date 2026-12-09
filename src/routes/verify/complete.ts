import type { Request, Response } from "express";

export async function GET(req: Request, res: Response) {
    const status =
        typeof req.query?.status === "string" ? req.query.status.trim() : "";
    const redirectStatus = status ? `?status=${encodeURIComponent(status)}` : "";
    return res.redirect(`/verify${redirectStatus}`);
}
