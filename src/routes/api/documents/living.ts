import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { updateDocumentLiving } from "@/services/DocumentService";

/** Living Documents envelope endpoint for the staff Documents product.
 *  Mirrors /api/workspaces/documents/living; capability checks live in the
 *  service (canEdit), errors containing "access" map to 403 per the staff
 *  docs convention. */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const documentId =
        typeof body.docId === "string" ? body.docId.trim() : "";
    if (!documentId) {
        return res
            .status(400)
            .json({ success: false, error: "docId is required." });
    }
    if (!("living" in body)) {
        return res
            .status(400)
            .json({ success: false, error: "living is required." });
    }
    try {
        const living = await updateDocumentLiving({
            documentId,
            userId: session.user.id,
            actor: {
                id: session.user.id,
                name:
                    session.user.globalName ||
                    session.user.username ||
                    "Unknown",
            },
            living: body.living ?? null,
        });
        return res.json({ success: true, living });
    } catch (error) {
        const message =
            error instanceof Error ? error.message : "Update failed.";
        const lowered = message.toLowerCase();
        const status = lowered.includes("access")
            ? 403
            : lowered.includes("not found")
              ? 404
              : lowered.includes("invalid")
                ? 400
                : 500;
        return res.status(status).json({ success: false, error: message });
    }
}
