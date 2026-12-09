import type { Request, Response } from "express";

export async function GET(req: Request, res: Response) {
    const query = req.originalUrl.includes("?")
        ? req.originalUrl.slice(req.originalUrl.indexOf("?"))
        : "";
    return res.redirect(301, `/api/vingrowth/export${query}`);
}
