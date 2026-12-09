import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    createMilestone,
    listMilestones,
    serializeMilestone,
} from "@/services/MiddlemanService/milestones";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    const milestones = await listMilestones(caseId);
    return res.json({ success: true, milestones: milestones.map(serializeMilestone) });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "milestones");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res
            .status(403)
            .json({ success: false, error: "Only the deal parties can add milestones." });
    }

    const { title, description, amountUsd, amountRobux, dueAt, isFinalDelivery } =
        req.body ?? {};
    const cleanTitle = typeof title === "string" ? title.trim() : "";
    if (!cleanTitle) {
        return res.status(400).json({ success: false, error: "A milestone title is required." });
    }
    const parsedDue = typeof dueAt === "string" && dueAt.trim() ? new Date(dueAt) : null;

    const milestone = await createMilestone(caseId, {
        title: cleanTitle,
        description: typeof description === "string" ? description : null,
        amountUsd: amountUsd != null && amountUsd !== "" ? Number(amountUsd) : null,
        amountRobux: amountRobux != null && amountRobux !== "" ? Number(amountRobux) : null,
        dueAt: parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null,
        isFinalDelivery:
            isFinalDelivery === true ||
            isFinalDelivery === "true" ||
            isFinalDelivery === "on" ||
            isFinalDelivery === 1,
    });

    return res.json({ success: true, milestone: serializeMilestone(milestone) });
}
