import type { Request, Response } from "express";
import {
    createTesterReport,
    isTesterProgramMode,
    resolveTesterAgreement,
} from "@/services/TesterProgramService";

export async function POST(req: Request, res: Response) {
    if (!isTesterProgramMode()) {
        return res.status(404).json({ success: false, error: "not_found" });
    }
    try {
        const agreement = await resolveTesterAgreement(req);
        if (!agreement) {
            return res.status(401).json({
                success: false,
                error: "Accept the tester agreement before submitting a report.",
            });
        }
        const report = await createTesterReport(agreement, req.body ?? {});
        res.setHeader("Cache-Control", "no-store, private");
        return res.status(201).json({
            success: true,
            report: { id: report.id, submittedAt: report.submittedAt },
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Unable to submit the report.",
        });
    }
}
