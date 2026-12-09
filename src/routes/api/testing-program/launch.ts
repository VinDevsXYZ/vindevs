import type { Request, Response } from "express";
import {
    configureTesterScenario,
    isTesterProgramMode,
    resolveTesterScenarioStartPath,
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
                error: "Accept the tester agreement before launching a scenario.",
            });
        }
        const scenario = await configureTesterScenario(req.body ?? {});
        const next = resolveTesterScenarioStartPath(
            scenario.profile,
            scenario.premium,
        );
        const query = new URLSearchParams({ profile: scenario.profile, next });
        res.setHeader("Cache-Control", "no-store, private");
        return res.status(200).json({
            success: true,
            redirectTo: `/__local-test/switch?${query.toString()}`,
            scenario,
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Unable to launch the scenario.",
        });
    }
}
