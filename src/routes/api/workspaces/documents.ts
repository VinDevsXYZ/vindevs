import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    createWorkspaceDocument,
    listWorkspaceDocuments,
    normalizeDocWorldPayload,
    saveWorkspaceDocumentWorld,
    updateWorkspaceDocument,
    type WorkspaceDocumentRecord,
} from "@/services/WorkspaceDocService";

const serialize = (doc: WorkspaceDocumentRecord) => ({
    id: doc.id,
    title: doc.title,
    icon: doc.icon,
    coverUrl: doc.coverUrl,
    summary: doc.summary,
    updatedAt: new Date(doc.updatedAt).toISOString(),
    docType: doc.docType ?? null,
    atmosphere: doc.atmosphere ?? null,
    pinned: Boolean(doc.pinnedAt),
});

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    try {
        const docs = await listWorkspaceDocuments(session.user.id);
        return res.json({
            success: true,
            docs: docs.map((doc) => ({
                id: doc.id,
                title: doc.title,
                icon: doc.icon,
                summary: doc.summary,
                docType: doc.docType ?? null,
                atmosphere: doc.atmosphere ?? null,
                pinned: Boolean(doc.pinnedAt),
                workspaceId: doc.workspaceId,
                updatedAt: new Date(doc.updatedAt).toISOString(),
            })),
        });
    } catch (error) {
        console.error("Workspace document list failed:", error);
        return res
            .status(500)
            .json({ success: false, error: "Could not load documents." });
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    // VinDB ids can contain spaces (including a trailing one), never trim.
    const id = typeof req.body?.id === "string" ? req.body.id : "";
    const title =
        typeof req.body?.title === "string" ? req.body.title : undefined;
    const content =
        typeof req.body?.content === "string" ? req.body.content : undefined;
    const icon =
        typeof req.body?.icon === "string"
            ? req.body.icon.slice(0, 8)
            : undefined;
    const coverUrl =
        req.body?.coverUrl === null
            ? null
            : typeof req.body?.coverUrl === "string"
              ? req.body.coverUrl
              : undefined;
    const workspaceId =
        typeof req.body?.workspaceId === "string"
            ? req.body.workspaceId
            : null;
    const parentId =
        typeof req.body?.parentId === "string" ? req.body.parentId : null;
    const docType =
        typeof req.body?.docType === "string" ? req.body.docType : undefined;
    const atmosphere =
        req.body?.atmosphere === null
            ? null
            : typeof req.body?.atmosphere === "string"
              ? req.body.atmosphere
              : undefined;
    const pinned =
        typeof req.body?.pinned === "boolean" ? req.body.pinned : undefined;
    const world = req.body?.world;

    // Any Document Worlds field routes through the world save path (the
    // legacy content path stays byte-compatible for old callers).
    const isWorldSave =
        world !== undefined ||
        docType !== undefined ||
        atmosphere !== undefined ||
        pinned !== undefined;

    try {
        // Living Documents: a workspaceId links a document into a case room
        // and, once the owner shares it, exposes it to that case's members.
        // Only a member of the case may create a doc there, otherwise an
        // outsider could plant content into a workspace they don't belong to.
        // (workspaceId is only ever set at creation; the save paths never
        // move an existing doc between workspaces, so validating new docs
        // closes the hole.)
        if (!id && workspaceId) {
            const { resolveMiddlemanCaseAccess } = await import(
                "@/services/MiddlemanService/access"
            );
            const caseAccess = await resolveMiddlemanCaseAccess(
                workspaceId,
                session.user.id
            );
            if (
                caseAccess.status !== 200 ||
                !caseAccess.roles ||
                (!caseAccess.roles.isParticipant &&
                    !caseAccess.roles.isAdmin)
            ) {
                return res.status(403).json({
                    success: false,
                    error: "You are not a member of that workspace.",
                });
            }
        }

        if (isWorldSave) {
            if (world !== undefined && !normalizeDocWorldPayload(world)) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid document payload.",
                });
            }
            // Living Documents sharing: a non-owner with edit access saves
            // on behalf of the owner (the row's ownerId never changes).
            // Pinning stays owner-only, it is hub state, not content.
            let effectiveOwnerId = session.user.id;
            let effectivePinned = pinned;
            if (id) {
                const { resolveWorkspaceDocAccess } = await import(
                    "@/services/WorkspaceDocService/living"
                );
                const access = await resolveWorkspaceDocAccess(
                    id,
                    session.user.id
                );
                if (!access || !access.caps.canRead) {
                    return res.status(404).json({
                        success: false,
                        error: "Document not found.",
                    });
                }
                if (!access.caps.canEdit) {
                    return res.status(403).json({
                        success: false,
                        error: "You do not have edit access to this document.",
                    });
                }
                if (!access.caps.isOwner) {
                    effectiveOwnerId = access.doc.ownerId;
                    effectivePinned = undefined;
                    const { notifyDocActivity } = await import(
                        "@/services/WorkspaceDocService/living"
                    );
                    notifyDocActivity({
                        ownerId: access.doc.ownerId,
                        actorId: session.user.id,
                        actorName:
                            session.user.globalName ||
                            session.user.username ||
                            "A collaborator",
                        docId: access.doc.id,
                        docTitle: access.doc.title,
                        what: "edited",
                    });
                }
            }
            const saved = await saveWorkspaceDocumentWorld({
                id: id || undefined,
                ownerId: effectiveOwnerId,
                title,
                icon,
                coverUrl,
                workspaceId,
                docType,
                atmosphere,
                pinned: effectivePinned,
                world,
            });
            if (!saved) {
                return res
                    .status(404)
                    .json({ success: false, error: "Document not found." });
            }
            return res.json({ success: true, doc: serialize(saved) });
        }

        if (id) {
            const updated = await updateWorkspaceDocument({
                id,
                ownerId: session.user.id,
                title,
                content,
                icon,
                coverUrl,
            });
            if (!updated) {
                return res
                    .status(404)
                    .json({ success: false, error: "Document not found." });
            }
            return res.json({ success: true, doc: serialize(updated) });
        }

        const created = await createWorkspaceDocument({
            ownerId: session.user.id,
            title,
            content,
            icon,
            coverUrl: coverUrl ?? null,
            workspaceId,
            parentId,
        });
        return res.json({ success: true, doc: serialize(created) });
    } catch (error) {
        console.error("Workspace document save failed:", error);
        return res
            .status(500)
            .json({ success: false, error: "Could not save document." });
    }
}
