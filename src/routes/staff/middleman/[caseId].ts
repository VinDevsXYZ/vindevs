import type { Request, Response } from "express";

export async function GET(req: Request, res: Response) {
    const caseId = typeof req.params.caseId === "string" ? req.params.caseId : "";
    return res.redirect(301, caseId ? `/cases/${encodeURIComponent(caseId)}` : "/staff/cases/robux");
}

