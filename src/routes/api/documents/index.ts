import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    listAccessibleDocuments,
    createDocument,
} from "@/services/DocumentService";
import { sanitizeOptionalText, sanitizeUserText, sanitizeTextList } from "@/utils/textFilter";
import { STAFF_DEPARTMENT_KEYS } from "@/services/StaffService/definitions";

const getDepartmentLabel = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : null;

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

    const { documents, access } = await listAccessibleDocuments(session.user.id);
    return res.json({
        success: true,
        documents,
        access: {
            isSuperuser: access.isSuperuser,
            departments: access.departments,
        },
    });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const department = typeof req.body?.department === "string" ? req.body.department : "";
    if (!STAFF_DEPARTMENT_KEYS.includes(department as any)) {
        return res
            .status(400)
            .json({ success: false, error: "Select a valid department for this document." });
    }

    const title =
        typeof req.body?.title === "string" ? sanitizeUserText(req.body.title.trim()).slice(0, 160) : "";
    const summary =
        typeof req.body?.summary === "string"
            ? sanitizeUserText(req.body.summary.trim()).slice(0, 320)
            : "";
    const content =
        typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const changeSummary = sanitizeOptionalText(
        typeof req.body?.changeSummary === "string" ? req.body.changeSummary : null
    );
    const status: (typeof DOCUMENT_STATUSES)[number] =
        typeof req.body?.status === "string" && DOCUMENT_STATUSES.includes(req.body.status as any)
            ? (req.body.status as (typeof DOCUMENT_STATUSES)[number])
            : "Active";
    const confidentiality: (typeof DOCUMENT_CONFIDENTIALITY)[number] =
        typeof req.body?.confidentiality === "string" &&
        DOCUMENT_CONFIDENTIALITY.includes(req.body.confidentiality as any)
            ? (req.body.confidentiality as (typeof DOCUMENT_CONFIDENTIALITY)[number])
            : "Internal";
    const audience = sanitizeOptionalText(
        typeof req.body?.audience === "string" ? req.body.audience : null
    );
    const tags = normalizeTags(req.body?.tags);
    const coverUrl = normalizeUrl(req.body?.coverUrl);
    const icon = normalizeIcon(req.body?.icon);
    const contentFormat = req.body?.contentFormat === "text" ? "text" : "html";
    // Document Worlds block payload; service validates size + JSON shape.
    const blocksJson = typeof req.body?.blocksJson === "string" ? req.body.blocksJson : null;
    // Document Worlds identity; service validates against the shared allowlists.
    const docType = typeof req.body?.docType === "string" ? req.body.docType : null;
    const atmosphere = typeof req.body?.atmosphere === "string" ? req.body.atmosphere : null;
    const template = sanitizeOptionalText(
        typeof req.body?.template === "string" ? req.body.template : null
    );
    const lastReviewedAt =
        typeof req.body?.lastReviewedAt === "string" && req.body.lastReviewedAt.trim()
            ? new Date(req.body.lastReviewedAt)
            : null;
    if (!title) {
        return res.status(400).json({ success: false, error: "Provide a document title." });
    }
    // Document Worlds creates arrive with a block payload whose linear HTML
    // projection can legitimately be tiny (fresh doc); only hold legacy
    // composer submissions to the 20-character floor.
    if (content.length < 20 && !blocksJson) {
        return res.status(400).json({
            success: false,
            error: "Document content must be at least 20 characters.",
        });
    }

    try {
        const document = await createDocument({
            department: department as typeof STAFF_DEPARTMENT_KEYS[number],
            departmentLabel: getDepartmentLabel(req.body?.departmentLabel),
            title,
            summary,
            content,
            contentFormat,
            blocksJson,
            docType,
            atmosphere,
            icon,
            status,
            confidentiality,
            audience,
            tags,
            coverUrl,
            template,
            lastReviewedAt:
                lastReviewedAt && !Number.isNaN(lastReviewedAt.getTime())
                    ? lastReviewedAt
                    : null,
            changeSummary,
            createdById: session.user.id,
        });
        return res.json({ success: true, document });
    } catch (error) {
        console.error("Document creation failed:", error);
        const message = error instanceof Error ? error.message : "Failed to create document.";
        const isAccessError =
            message.includes("Department head") ||
            message.includes("Department staff") ||
            message.includes("administration access") ||
            message.includes("Write access");
        return res.status(isAccessError ? 403 : 500).json({
            success: false,
            error: message,
        });
    }
}
