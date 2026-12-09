import type { Request, Response } from "express";

export async function GET(_req: Request, res: Response) {
    return res.redirect(301, "/staff/cases/robux");
}

