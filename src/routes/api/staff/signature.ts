import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchModeratorSignature, upsertModeratorSignature } from "@/services/ModerationInterventionService";
import {
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

const MAX_SIGNATURE_SIZE = 1_000_000; // 1MB

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const hasSignatureAccess = hasAnyDepartmentOf(access, [
        "moderation",
        "administration",
    ]);
    if (!hasSignatureAccess) {
        return res.status(403).json({
            success: false,
            error: "Moderation or Administration access required.",
        });
    }

    const signature = await fetchModeratorSignature(session.user.id);
    if (!signature) {
        return res.json({ success: true, signature: null });
    }

    return res.json({
        success: true,
        signature: {
            id: signature.id,
            imageData: signature.imageData,
            updatedAt: signature.updatedAt,
        },
    });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const hasSignatureAccess = hasAnyDepartmentOf(access, [
        "moderation",
        "administration",
    ]);
    if (!hasSignatureAccess) {
        return res.status(403).json({
            success: false,
            error: "Moderation or Administration access required.",
        });
    }

    const imageData = req.body?.imageData;
    if (typeof imageData !== "string" || !imageData.startsWith("data:image")) {
        return res.status(400).json({
            success: false,
            error: "Invalid signature payload. Expecting data URL.",
        });
    }

    if (imageData.length > MAX_SIGNATURE_SIZE) {
        return res.status(400).json({
            success: false,
            error: "Signature is too large. Please draw a smaller signature.",
        });
    }

    const signature = await upsertModeratorSignature({
        moderatorId: session.user.id,
        imageData,
    });

    return res.json({
        success: true,
        signature: {
            id: signature.id,
            imageData: signature.imageData,
            updatedAt: signature.updatedAt,
        },
    });
}
