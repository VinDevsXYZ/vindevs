import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    loadVerificationGuide,
    saveVerificationGuide,
} from "@/services/VerificationGuideService";
import {
    hasAnyDepartmentLeader,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { canManageVinDevsStaff } from "@/services/GuildService";

const ensureAccess = async (userId: string) => {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId);
    return access ? hasAnyDepartmentLeader(access) : false;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    if (!(await ensureAccess(session.user.id))) {
        return res
            .status(403)
            .json({ success: false, error: "Department leader access required." });
    }

    const config = await loadVerificationGuide();
    return res.json({ success: true, config });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    if (!(await ensureAccess(session.user.id))) {
        return res
            .status(403)
            .json({ success: false, error: "Department leader access required." });
    }

    const payload = req.body ?? {};
    const updated = await saveVerificationGuide({
        title: payload.title,
        body: payload.body,
        footer: payload.footer,
        onboardingTitle: payload.onboardingTitle,
        onboardingDescription: payload.onboardingDescription,
        onboardingTermsLabel: payload.onboardingTermsLabel,
        onboardingTermsUrl: payload.onboardingTermsUrl,
        onboardingTermsRequired:
            typeof payload.onboardingTermsRequired === "boolean"
                ? payload.onboardingTermsRequired
                : undefined,
        creatorPath:
            payload.creatorPath && typeof payload.creatorPath === "object"
                ? payload.creatorPath
                : undefined,
        buyerPath:
            payload.buyerPath && typeof payload.buyerPath === "object"
                ? payload.buyerPath
                : undefined,
        bothPath:
            payload.bothPath && typeof payload.bothPath === "object"
                ? payload.bothPath
                : undefined,
        updatedBy: session.user.id,
    });

    return res.json({ success: true, config: updated });
}
