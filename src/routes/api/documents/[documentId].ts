import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getDocumentForUser,
    softDeleteDocument,
    updateDocument,
} from "@/services/DocumentService";
import { sanitizeOptionalText, sanitizeUserText, sanitizeTextList } from "@/utils/textFilter";

const DOCUMENT_STATUSES = ["Draft", "Active", "Archived"] as const;
const DOCUMENT_CONFIDENTIALITY = ["Internal", "Restricted", "Public"] as const;

const normalizeUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return null;
    // coverUrl is rendered into `background-image:url('…')`; reject quotes,
    // parens, angle brackets, whitespace and backslash so it cannot break out
    // of the inline style (entity-encoding revives quotes in a style attr).
    if (/['"()<>\s\\]/.test(trimmed)) return null;
    return trimmed;
};

const normalizeTags = (input: unknown) => {
    if (Array.isArray(input)) {
        return sanitizeTextList(input.map((value) => String(value))).slice(0, 8);
    }
    if (typeof input === "string") {
        return sanitizeTextList(input.split(",").map((value) => value.trim())).slice(0, 8);
    }
    return [];
};

const normalizeIcon = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Icons are short glyphs (emoji); never markup.
    return trimmed.replace(/[<>"'&]/g, "").slice(0, 8) || null;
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
        const result = await getDocumentForUser(documentId, session.user.id);
        if (!result) {
            return res.status(404).json({ success: false, error: "Document not found." });
        }
        return res.json({
            success: true,
            document: result.document,
            capabilities: {
                level: result.capabilities.level,
                canRead: result.capabilities.canRead,
                canComment: result.capabilities.canComment,
                canEdit: result.capabilities.canEdit,
                canManage: result.capabilities.canManage,
            },
            deleted: Boolean(result.document.deletedAt),
        });
    } catch (error) {
        console.error("Document fetch failed:", error);
        return res.status(500).json({ success: false, error: "Failed to load document." });
    }
}

export async function PUT(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }

    const updates: {
        title?: string;
        summary?: string;
        content?: string;
        contentFormat?: string;
        blocksJson?: string;
        docType?: string | null;
        atmosphere?: string | null;
        status?: (typeof DOCUMENT_STATUSES)[number];
        confidentiality?: (typeof DOCUMENT_CONFIDENTIALITY)[number];
        audience?: string | null;
        tags?: string[];
        coverUrl?: string | null;
        template?: string | null;
        icon?: string | null;
        pinned?: boolean;
        lastReviewedAt?: Date | null;
        changeSummary?: string | null;
    } = {};
    if (typeof req.body?.title === "string") {
        const safeTitle = sanitizeUserText(req.body.title.trim()).slice(0, 160);
        if (safeTitle) updates.title = safeTitle;
    }
    if (typeof req.body?.summary === "string") {
        updates.summary = sanitizeUserText(req.body.summary.trim()).slice(0, 320);
    }
    if (typeof req.body?.content === "string") {
        updates.content = req.body.content.trim();
    }
    if (req.body?.contentFormat === "html" || req.body?.contentFormat === "text") {
        updates.contentFormat = req.body.contentFormat;
    }
    // Document Worlds engine saves send { content, blocksJson } together;
    // service validates size + JSON shape and ignores invalid payloads.
    if (typeof req.body?.blocksJson === "string") {
        updates.blocksJson = req.body.blocksJson;
    }
    // Document Worlds identity; service validates against the shared
    // allowlists (invalid values clear the field rather than failing).
    if (typeof req.body?.docType === "string" || req.body?.docType === null) {
        updates.docType = req.body.docType;
    }
    if (
        typeof req.body?.atmosphere === "string" ||
        req.body?.atmosphere === null
    ) {
        updates.atmosphere = req.body.atmosphere;
    }
    if (typeof req.body?.changeSummary === "string") {
        updates.changeSummary = sanitizeOptionalText(req.body.changeSummary);
    }
    if (typeof req.body?.status === "string" && DOCUMENT_STATUSES.includes(req.body.status as any)) {
        updates.status = req.body.status as (typeof DOCUMENT_STATUSES)[number];
    }
    if (
        typeof req.body?.confidentiality === "string" &&
        DOCUMENT_CONFIDENTIALITY.includes(req.body.confidentiality as any)
    ) {
        updates.confidentiality = req.body.confidentiality as (typeof DOCUMENT_CONFIDENTIALITY)[number];
    }
    if (typeof req.body?.audience === "string") {
        updates.audience = sanitizeOptionalText(req.body.audience);
    }
    if (req.body?.tags) {
        updates.tags = normalizeTags(req.body.tags);
    }
    if (req.body?.coverUrl !== undefined) {
        updates.coverUrl = normalizeUrl(req.body.coverUrl);
    }
    if (typeof req.body?.template === "string") {
        updates.template = sanitizeOptionalText(req.body.template);
    }
    if (req.body?.icon !== undefined) {
        updates.icon = normalizeIcon(req.body.icon);
    }
    if (typeof req.body?.pinned === "boolean") {
        updates.pinned = req.body.pinned;
    }
    if (typeof req.body?.lastReviewedAt === "string" && req.body.lastReviewedAt.trim()) {
        const parsed = new Date(req.body.lastReviewedAt);
        updates.lastReviewedAt = Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    if (
        !updates.title &&
        !updates.summary &&
        !updates.content &&
        !updates.status &&
        !updates.confidentiality &&
        updates.contentFormat === undefined &&
        updates.blocksJson === undefined &&
        updates.docType === undefined &&
        updates.atmosphere === undefined &&
        updates.audience === undefined &&
        updates.tags === undefined &&
        updates.coverUrl === undefined &&
        updates.template === undefined &&
        updates.icon === undefined &&
        updates.pinned === undefined &&
        updates.lastReviewedAt === undefined &&
        updates.changeSummary === undefined
    ) {
        return res
            .status(400)
            .json({ success: false, error: "Provide at least one field to update." });
    }

    try {
        const document = await updateDocument(documentId, session.user.id, updates);
        return res.json({ success: true, document });
    } catch (error) {
        console.error("Document update failed:", error);
        const message = error instanceof Error ? error.message : "Failed to update document.";
        const isAccessError =
            message.includes("Write access") ||
            message.includes("Manage access") ||
            message.includes("access required");
        return res.status(isAccessError ? 403 : 500).json({
            success: false,
            error: message,
        });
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

    try {
        await softDeleteDocument(documentId, session.user.id);
        return res.json({ success: true });
    } catch (error) {
        console.error("Document delete failed:", error);
        const message = error instanceof Error ? error.message : "Failed to delete document.";
        const isAccessError = message.includes("Manage access");
        const isMissing = message.includes("not found");
        return res.status(isAccessError ? 403 : isMissing ? 404 : 500).json({
            success: false,
            error: message,
        });
    }
}
