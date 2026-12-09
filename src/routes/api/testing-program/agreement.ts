import type { Request, Response } from "express";
import {
    TESTER_PROGRAM_AGREEMENT_COOKIE,
    createTesterAgreement,
    isTesterProgramMode,
    testerAgreementCookieOptions,
} from "@/services/TesterProgramService";

export async function POST(req: Request, res: Response) {
    if (!isTesterProgramMode()) {
        return res.status(404).json({ success: false, error: "not_found" });
    }
    try {
        const agreement = await createTesterAgreement(req.body ?? {});
        res.cookie(
            TESTER_PROGRAM_AGREEMENT_COOKIE,
            agreement.id,
            testerAgreementCookieOptions(req),
        );
        res.setHeader("Cache-Control", "no-store, private");
        return res.status(201).json({
            success: true,
            agreement: {
                name: agreement.name,
                acceptedAt: agreement.acceptedAt,
                version: agreement.agreementVersion,
            },
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Unable to record the agreement.",
        });
    }
}
