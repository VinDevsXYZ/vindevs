import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    broadcastMiddlemanMessage,
    resolveMiddlemanAuthorRole,
} from "@/services/MiddlemanService/messaging";
import {
    decodeMiddlemanMessageContent,
    encodeMiddlemanMessageContent,
    resolveMiddlemanDisplayText,
    resolveMiddlemanReplyExcerpt,
} from "@/services/MiddlemanService/messagePayload";
import {
    getWorkspaceDocument,
    listWorkspaceDocuments,
    normalizeDocWorldPayload,
    renderBlocksHtml,
    sanitizeDocumentHtml,
    type DocWorldPayload,
} from "@/services/WorkspaceDocService";
import {
    deriveMiddlemanWorkflowPhase,
    MIDDLEMAN_PHASE_LABELS,
    MIDDLEMAN_PHASE_TONES,
} from "@/services/MiddlemanService/flow";

const FULL_DOC_TOKEN = "__full__";

const resolveSessionDisplayName = (
    session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>,
) =>
    session.user.globalName ||
    session.user.username ||
    `User ${session.user.id.slice(0, 6)}`;

const resolveSessionAvatarUrl = (
    session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>,
) =>
    session.user.avatar
        ? `https://cdn.discordapp.com/avatars/${session.user.id}/${session.user.avatar}.png`
        : null;

const stripToText = (html: string) =>
    html
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&#39;/gi, "'")
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, " ")
        .trim();

const parseWorld = (blocksJson: string | null): DocWorldPayload | null => {
    if (!blocksJson) return null;
    try {
        return normalizeDocWorldPayload(JSON.parse(blocksJson));
    } catch {
        return null;
    }
};

/**
 * GET  ?docId=<id>  -> that doc's block list (for the range picker)
 * GET  (no docId)   -> the viewer's own documents (for the doc picker)
 * Only the viewer's OWN documents are importable (getWorkspaceDocument enforces ownership); a case
 * has multiple participants, so we never expose another participant's docs.
 */
export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res
            .status(access.status)
            .json({ success: false, error: access.error });
    }

    const docId = typeof req.query.docId === "string" ? req.query.docId : "";
    if (docId) {
        const doc = await getWorkspaceDocument(docId, session.user.id);
        if (!doc) {
            return res.status(404).json({
                success: false,
                error: "Document not found or not owned by you.",
            });
        }
        const world = parseWorld(doc.blocksJson);
        const blocks = world
            ? [...world.blocks]
                  .sort((a, b) => a.order - b.order)
                  .map((block) => ({
                      id: block.id,
                      type: block.type,
                      preview:
                          stripToText(block.html).slice(0, 160) ||
                          (block.type === "divider" ? "— divider," : block.type),
                  }))
            : [];
        return res.json({
            success: true,
            doc: { id: doc.id, title: doc.title, icon: doc.icon ?? null },
            hasBlocks: blocks.length > 0,
            blocks,
        });
    }

    const docs = await listWorkspaceDocuments(session.user.id);
    return res.json({
        success: true,
        docs: docs.slice(0, 200).map((doc) => ({
            id: doc.id,
            title: doc.title,
            icon: doc.icon ?? null,
            summary: doc.summary ?? null,
            updatedAt:
                doc.updatedAt instanceof Date
                    ? doc.updatedAt.toISOString()
                    : String(doc.updatedAt ?? ""),
        })),
    });
}

/**
 * POST { docId, blockIds?: string[] } -> snapshot the selected block range (or the whole doc) into
 * an immutable, server-sanitized docEmbed message. The snapshot HTML is produced HERE via
 * renderBlocksHtml (which runs sanitizeDocumentHtml) so untrusted HTML never reaches the client
 * feed from the request body.
 */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res
            .status(access.status)
            .json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "chat");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const { docId, blockIds } = (req.body ?? {}) as {
        docId?: unknown;
        blockIds?: unknown;
    };
    const resolvedDocId = typeof docId === "string" ? docId.trim() : "";
    if (!resolvedDocId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing document id." });
    }
    const requestedBlockIds = Array.isArray(blockIds)
        ? blockIds
              .filter((id): id is string => typeof id === "string")
              .map((id) => id.trim())
              .filter(Boolean)
        : [];

    const doc = await getWorkspaceDocument(resolvedDocId, session.user.id);
    if (!doc) {
        return res.status(404).json({
            success: false,
            error: "Document not found or not owned by you.",
        });
    }

    const world = parseWorld(doc.blocksJson);
    const wantsFull =
        requestedBlockIds.length === 0 ||
        requestedBlockIds.includes(FULL_DOC_TOKEN);

    let snapshotHtml = "";
    let selectedIds: string[] = [];
    let selectedCount = 0;

    if (world && world.blocks.length > 0) {
        const ordered = [...world.blocks].sort((a, b) => a.order - b.order);
        const subset = wantsFull
            ? ordered
            : ordered.filter((block) => requestedBlockIds.includes(block.id));
        if (subset.length === 0) {
            return res.status(400).json({
                success: false,
                error: "None of the selected blocks were found in the document.",
            });
        }
        snapshotHtml = renderBlocksHtml({ ...world, blocks: subset });
        selectedIds = subset.map((block) => block.id);
        selectedCount = subset.length;
    } else {
        // Legacy / block-less doc: the whole sanitized content is the only unit.
        snapshotHtml = sanitizeDocumentHtml(doc.content);
        selectedCount = 1;
    }

    if (!snapshotHtml || !stripToText(snapshotHtml)) {
        return res.status(400).json({
            success: false,
            error: "The selected document content is empty.",
        });
    }

    const authorRole = resolveMiddlemanAuthorRole(
        access.caseRecord,
        session.user.id,
    );
    const storedContent = encodeMiddlemanMessageContent({
        source: "WEB",
        docEmbed: {
            docId: doc.id,
            title: doc.title,
            icon: doc.icon ?? null,
            blockIds: selectedIds,
            blockCount: selectedCount,
            snapshotHtml,
            sourceHref: `/workspaces/documents/${doc.id}`,
        },
    });
    const storedPayload = decodeMiddlemanMessageContent(storedContent);
    if (!storedPayload.docEmbed) {
        return res.status(400).json({
            success: false,
            error: "Could not build the document embed.",
        });
    }

    const created = await Prisma.middlemanMessage.create({
        data: {
            caseId,
            authorId: session.user.id,
            authorRole,
            content: storedContent,
        },
    });

    const displayText = resolveMiddlemanDisplayText(storedPayload);
    broadcastMiddlemanMessage({
        caseRecord: access.caseRecord,
        authorId: session.user.id,
        authorRole,
        content: displayText,
        attachments: [],
        replyTo: null,
        messageId: created.id,
    }).catch((error) => {
        console.error("Failed to bridge doc-import message to Discord:", error);
    });

    const workflowPhase = deriveMiddlemanWorkflowPhase(access.caseRecord);
    return res.json({
        success: true,
        id: created.id,
        text: "",
        content: displayText,
        excerpt: resolveMiddlemanReplyExcerpt(storedPayload),
        attachments: [],
        paymentCard: null,
        docEmbed: storedPayload.docEmbed,
        modelReview: null,
        concept: null,
        replyTo: null,
        reactions: [],
        createdAt: created.createdAt.toISOString(),
        authorRole,
        authorId: created.authorId,
        authorName: resolveSessionDisplayName(session),
        authorAvatarUrl: resolveSessionAvatarUrl(session),
        flowStage: workflowPhase,
        flowStageLabel: MIDDLEMAN_PHASE_LABELS[workflowPhase] ?? workflowPhase,
        flowStageTone: MIDDLEMAN_PHASE_TONES[workflowPhase] ?? "info",
    });
}
