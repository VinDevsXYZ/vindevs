import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    createClaimCode,
    getClaimCodeCatalog,
    listClaimCodesForSuperuser,
    updateClaimCodeForSuperuser,
} from "@/services/ClaimCodeService";
import { isSuperuser } from "@/services/ExperienceService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }
    if (!isSuperuser(session.user.id)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can view claim codes.",
        });
    }

    try {
        const codes = await listClaimCodesForSuperuser(session.user.id);
        return res.json({
            success: true,
            codes,
            decorations: getClaimCodeCatalog(),
        });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Unable to list claim codes.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }
    if (!isSuperuser(session.user.id)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can create claim codes.",
        });
    }

    try {
        const code = await createClaimCode(session.user.id, req.body ?? {});
        return res.json({
            success: true,
            code,
        });
    } catch (error: any) {
        const message = error?.message ?? "Unable to create claim code.";
        const status = String(message).toLowerCase().includes("superuser") ? 403 : 400;
        return res.status(status).json({
            success: false,
            error: message,
        });
    }
}

export async function PATCH(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }
    if (!isSuperuser(session.user.id)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can update claim codes.",
        });
    }

    try {
        const code = await updateClaimCodeForSuperuser(
            session.user.id,
            req.body?.code,
            req.body ?? {}
        );
        return res.json({ success: true, code });
    } catch (error: any) {
        const message = error?.message ?? "Unable to update claim code.";
        const status = String(message).toLowerCase().includes("not found") ? 404 : 400;
        return res.status(status).json({ success: false, error: message });
    }
}
