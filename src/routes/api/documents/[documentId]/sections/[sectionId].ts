import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    deleteDocumentSection,
    updateDocumentSection,
} from "@/services/DocumentService";
import { sanitizeUserText } from "@/utils/textFilter";

const normalizeUserIds = (value: unknown) => {
    if (Array.isArray(value)) {
        return value
            .map((item) => String(item).trim())
            .filter((item) => item.length >= 6 && item.length <= 20);
    }
    if (typeof value === "string") {
        return value
            .split(",")
            .map((item) => item.trim())
            .filter((item) => item.length >= 6 && item.length <= 20);
    }
    return [];
};

export async function PUT(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const documentId = String(req.params.documentId ?? "").trim();
    const sectionId = String(req.params.sectionId ?? "").trim();
    if (!documentId || !sectionId) {
        return res.status(400).json({ success: false, error: "Missing identifiers." });
    }
    const title =
        typeof req.body?.title === "string" ? sanitizeUserText(req.body.title) : undefined;
    const content =
        typeof req.body?.content === "string" ? sanitizeUserText(req.body.content) : undefined;
    const visibility =
        req.body?.visibility === "Restricted" || req.body?.visibility === "All"
            ? req.body.visibility
            : undefined;
    const allowedUserIds =
        req.body?.allowedUsers !== undefined ? normalizeUserIds(req.body.allowedUsers) : undefined;
    const allowedDepartments =
        req.body?.allowedDepartments !== undefined
            ? Array.isArray(req.body.allowedDepartments)
                ? req.body.allowedDepartments.map((item: unknown) =>
                      String(item).trim()
                  )
                : typeof req.body.allowedDepartments === "string"
                ? req.body.allowedDepartments
                      .split(",")
                      .map((item: string) => item.trim())
                : []
            : undefined;

    try {
        const section = await updateDocumentSection({
            documentId,
            sectionId,
            userId: session.user.id,
            title,
            content,
            visibility,
            allowedUserIds,
            allowedDepartments,
        });
        return res.json({ success: true, section });
    } catch (error) {
        return res.status(403).json({
            success: false,
            error: error instanceof Error ? error.message : "Access denied.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const documentId = String(req.params.documentId ?? "").trim();
    const sectionId = String(req.params.sectionId ?? "").trim();
    if (!documentId || !sectionId) {
        return res.status(400).json({ success: false, error: "Missing identifiers." });
    }
    try {
        await deleteDocumentSection({
            documentId,
            sectionId,
            userId: session.user.id,
        });
        return res.json({ success: true });
    } catch (error) {
        return res.status(403).json({
            success: false,
            error: error instanceof Error ? error.message : "Access denied.",
        });
    }
}
