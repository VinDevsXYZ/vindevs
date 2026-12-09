import type { Request, Response } from "express";

export async function GET(_: Request, res: Response) {
    return res.redirect(302, "/activities");
}
