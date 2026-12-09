import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    DOCUMENT_PERMISSION_LEVELS,
    grantDocumentPermission,
    revokeDocumentPermission,
    type DocumentPermissionLevel,
} from "@/services/DocumentService";

const normalizeTargetId = (value: unknown) => {
    if (typeof value !== "string") return null;
    const digits = value.trim().split("").filter((char) => char >= "0" && char <= "9").join("");
    return digits.length >= 15 ? digits : null;
};

const normalizeAccessLevel = (
    value: unknown,
    canEdit: boolean
): DocumentPermissionLevel => {
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (DOCUMENT_PERMISSION_LEVELS.includes(normalized as DocumentPermissionLevel)) {
            return normalized as DocumentPermissionLevel;
        }
    }
    return canEdit ? "edit" : "view";
};

const normalizeExpiresAt = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }

    const targetId = normalizeTargetId(req.body?.targetId);
    if (!targetId) {
        return res.status(400).json({ success: false, error: "Provide a valid Discord ID." });
    }

    const canEdit =
        req.body?.canEdit === true ||
        req.body?.canEdit === "true" ||
        req.body?.canEdit === 1;
    const accessLevel = normalizeAccessLevel(req.body?.accessLevel, canEdit);
    const expiresAt = normalizeExpiresAt(req.body?.expiresAt);

    try {
        const permission = await grantDocumentPermission({
            documentId,
            granterId: session.user.id,
            targetId,
            accessLevel,
            expiresAt,
        });
        return res.json({ success: true, permission });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to update permissions.";
        const status = message.toLowerCase().includes("access") ? 403 : 500;
        return res.status(status).json({ success: false, error: message });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }

    const targetId = normalizeTargetId(req.body?.targetId ?? req.query.targetId);
    if (!targetId) {
        return res.status(400).json({ success: false, error: "Provide a valid Discord ID." });
    }

    try {
        await revokeDocumentPermission({
            documentId,
            granterId: session.user.id,
            targetId,
        });
        return res.json({ success: true });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to revoke permission.";
        const status = message.toLowerCase().includes("access") ? 403 : 500;
        return res.status(status).json({ success: false, error: message });
    }
}
