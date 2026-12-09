import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    resolveMiddlemanCaseAccess,
    type MiddlemanCaseRoles,
} from "@/services/MiddlemanService/access";
import { dealActionBlockReason, isDealCase } from "@/services/MiddlemanService/dealFlow";
import {
    MILESTONE_STATUS_LABELS,
    transitionMilestone,
    type MiddlemanMilestoneStatus,
} from "@/services/MiddlemanService/milestones";

const VALID_STATUSES: MiddlemanMilestoneStatus[] = [
    "PENDING",
    "FUNDED",
    "SUBMITTED",
    "IN_REVIEW",
    "RELEASED",
    "CANCELLED",
];

// Who may move a milestone INTO a given status.
const roleMayTransitionTo = (
    to: MiddlemanMilestoneStatus,
    roles: MiddlemanCaseRoles
) => {
    if (roles.isAdmin) return true;
    switch (to) {
        case "FUNDED":
        case "RELEASED":
            return roles.isClient;
        case "SUBMITTED":
        case "IN_REVIEW":
            return roles.isDeveloper;
        default:
            return false; // CANCELLED / PENDING are admin-only
    }
};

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
    // Protected Deal cases: milestone escrow states are display-only planning,
    // money moves through the deal flow (funding at agreement, auto-release
    // after protection). Blocking FUNDED/RELEASED prevents misleading records.
    if (isDealCase(access.caseRecord)) {
        const target = String(req.body?.status ?? "").toUpperCase();
        if (target === "FUNDED" || target === "RELEASED") {
            return res.status(409).json({
                success: false,
                error: "Escrow on protected deals is handled automatically, milestones here are planning only.",
            });
        }
    }

    const { milestoneId, status } = req.body ?? {};
    const targetId = typeof milestoneId === "string" ? milestoneId.trim() : "";
    const targetStatus = typeof status === "string" ? status.trim().toUpperCase() : "";
    if (!targetId || !VALID_STATUSES.includes(targetStatus as MiddlemanMilestoneStatus)) {
        return res.status(400).json({ success: false, error: "Invalid milestone or status." });
    }
    const nextStatus = targetStatus as MiddlemanMilestoneStatus;

    if (!roleMayTransitionTo(nextStatus, access.roles)) {
        return res.status(403).json({
            success: false,
            error: `Your role cannot move a milestone to ${MILESTONE_STATUS_LABELS[nextStatus]}.`,
        });
    }

    const result = await transitionMilestone(targetId, caseId, nextStatus);
    if (!result.ok) {
        return res.status(400).json({ success: false, error: result.error });
    }

    return res.json({
        success: true,
        milestone: {
            id: result.milestone.id,
            status: result.milestone.status,
            statusLabel: MILESTONE_STATUS_LABELS[nextStatus],
        },
    });
}
