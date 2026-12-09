import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveWorkspaceDocAccess } from "@/services/WorkspaceDocService/living";
import { resolveDocSuggestion } from "@/services/DocSuggestionService";

/** Living Documents, approve/dismiss a single suggestion.
 *
 *  POST {docId, action: "approve" | "dismiss" | "applied" | "failed"}.
 *  Approval APPLIES the suggestion (envelope merge / task / milestone via
 *  the normal gated services); add_blocks returns blocks for the client to
 *  insert, confirmed afterwards with action:"applied". */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const suggestionId =
        typeof req.params.id === "string" ? req.params.id : "";
    const body = (req.body ?? {}) as Record<string, unknown>;
    const docId = typeof body.docId === "string" ? body.docId : "";
    const action = typeof body.action === "string" ? body.action : "";
    if (!suggestionId || !docId) {
        return res
            .status(400)
            .json({ success: false, error: "docId and id are required." });
    }
    if (!["approve", "dismiss", "applied", "failed"].includes(action)) {
        return res
            .status(400)
            .json({ success: false, error: "Unknown action." });
    }

    const access = await resolveWorkspaceDocAccess(docId, session.user.id);
    if (!access || !access.caps.canRead) {
        return res
            .status(404)
            .json({ success: false, error: "Document not found." });
    }

    const result = await resolveDocSuggestion({
        suggestionId,
        docId,
        action: action as "approve" | "dismiss" | "applied" | "failed",
        actor: {
            id: session.user.id,
            name:
                session.user.globalName || session.user.username || "Unknown",
        },
        canSuggest: access.caps.canSuggest,
        canApprove: access.caps.canApprove,
    });
    if (!result.ok) {
        return res
            .status(result.status)
            .json({ success: false, error: result.error });
    }
    return res.json({ success: true, ...result });
}
