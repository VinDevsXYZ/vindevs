import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { updateWorkspaceDocLiving } from "@/services/WorkspaceDocService/living";

/** Living Documents, persist the structured envelope for a workspace doc.
 *
 *  Separate from the world autosave on purpose: the envelope is
 *  server-authoritative (decision stamps, permission subtree) and applying
 *  a suggestion server-side must never race a stale client block save.
 *  CSRF is covered by the global authenticated-mutation middleware. */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    // VinDB ids can contain spaces, never trim.
    const docId = typeof body.docId === "string" ? body.docId : "";
    if (!docId) {
        return res
            .status(400)
            .json({ success: false, error: "docId is required." });
    }
    if (!("living" in body)) {
        return res
            .status(400)
            .json({ success: false, error: "living is required." });
    }

    const result = await updateWorkspaceDocLiving({
        docId,
        userId: session.user.id,
        actorName:
            session.user.globalName || session.user.username || "Unknown",
        living: body.living ?? null,
    });
    if (!result.ok) {
        return res
            .status(result.status)
            .json({ success: false, error: result.error });
    }
    return res.json({ success: true, living: result.living });
}
