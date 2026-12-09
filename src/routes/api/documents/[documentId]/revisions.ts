import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { listDocumentRevisions, restoreDocumentRevision } from "@/services/DocumentService";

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
        const { revisions } = await listDocumentRevisions(documentId, session.user.id);
        return res.json({ success: true, revisions });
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
    const revisionId =
        typeof req.body?.revisionId === "string" ? req.body.revisionId.trim() : "";
    if (!documentId || !revisionId) {
        return res
            .status(400)
            .json({ success: false, error: "Document ID and revision ID required." });
    }
    try {
        const document = await restoreDocumentRevision({
            documentId,
            revisionId,
            userId: session.user.id,
        });
        return res.json({ success: true, document });
    } catch (error) {
        return res.status(403).json({
            success: false,
            error: error instanceof Error ? error.message : "Restore failed.",
        });
    }
}
