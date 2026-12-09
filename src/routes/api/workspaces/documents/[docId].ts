import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { archiveWorkspaceDocument } from "@/services/WorkspaceDocService";

export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const docId = typeof req.params.docId === "string" ? req.params.docId : "";
    if (!docId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing document id." });
    }
    const archived = await archiveWorkspaceDocument(docId, session.user.id);
    if (!archived) {
        return res
            .status(404)
            .json({ success: false, error: "Document not found." });
    }
    return res.json({ success: true });
}
