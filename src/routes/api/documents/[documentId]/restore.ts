import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { restoreDeletedDocument } from "@/services/DocumentService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }

    try {
        const document = await restoreDeletedDocument(documentId, session.user.id);
        return res.json({ success: true, document });
    } catch (error) {
        console.error("Document restore failed:", error);
        const message = error instanceof Error ? error.message : "Failed to restore document.";
        const isAccessError = message.includes("Manage access");
        const isMissing = message.includes("not found");
        return res.status(isAccessError ? 403 : isMissing ? 404 : 500).json({
            success: false,
            error: message,
        });
    }
}
