import type { Request, Response } from "express";

export function GET(_req: Request, res: Response) {
    return res.redirect(302, "/workspaces");
}
