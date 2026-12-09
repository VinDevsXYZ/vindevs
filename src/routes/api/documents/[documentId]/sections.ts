import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    createDocumentSection,
    listDocumentSections,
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

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }
    try {
        const { sections } = await listDocumentSections(documentId, session.user.id);
        return res.json({ success: true, sections });
    } catch (error) {
        return res.status(403).json({
            success: false,
            error: error instanceof Error ? error.message : "Access denied.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }
    const title =
        typeof req.body?.title === "string" ? sanitizeUserText(req.body.title) : "";
    const content =
        typeof req.body?.content === "string" ? sanitizeUserText(req.body.content) : "";
    const visibility =
        req.body?.visibility === "Restricted" ? "Restricted" : "All";
    const allowedUserIds = normalizeUserIds(req.body?.allowedUsers);
    const allowedDepartments = Array.isArray(req.body?.allowedDepartments)
        ? req.body.allowedDepartments.map((item: unknown) => String(item).trim())
        : typeof req.body?.allowedDepartments === "string"
        ? req.body.allowedDepartments
              .split(",")
              .map((item: string) => item.trim())
        : [];

    if (!title || !content) {
        return res.status(400).json({
            success: false,
            error: "Section title and content are required.",
        });
    }

    try {
        const section = await createDocumentSection({
            documentId,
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
