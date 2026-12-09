import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    loadAdmissionsConfig,
    saveAdmissionsConfig,
    isAdmissionsLeader,
} from "@/services/AdmissionsService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const hasAccess = await isAdmissionsLeader(session.user.id);
    if (!hasAccess) {
        return res
            .status(403)
            .json({ success: false, error: "Admissions leader access required." });
    }

    const config = await loadAdmissionsConfig();
    return res.json({ success: true, config });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const hasAccess = await isAdmissionsLeader(session.user.id);
    if (!hasAccess) {
        return res
            .status(403)
            .json({ success: false, error: "Admissions leader access required." });
    }

    const payload = req.body ?? {};
    const updated = await saveAdmissionsConfig({
        bulletin: payload.bulletin,
        codeExampleCount: payload.codeExampleCount,
        modelExampleCount: payload.modelExampleCount,
        generalExampleCount: payload.generalExampleCount,
        allowedLinkHosts: payload.allowedLinkHosts,
        allowedImageHosts: payload.allowedImageHosts,
        allowedVideoHosts: payload.allowedVideoHosts,
        allowedModelHosts: payload.allowedModelHosts,
        requireEnsurers: payload.requireEnsurers,
        updatedBy: session.user.id,
    });

    return res.json({ success: true, config: updated });
}
