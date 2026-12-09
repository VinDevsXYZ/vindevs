import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    listWorkspaceDocs,
    normalizeWorkspaceDocKind as normalizeKind,
    serializeWorkspaceDoc,
} from "@/services/MiddlemanService/workspaceDocs";

const resolveEditorAccess = async (req: Request, res: Response) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ success: false, error: "Authentication required." });
        return null;
    }
    const caseId = typeof req.params.caseId === "string" ? req.params.caseId : "";
    if (!caseId) {
        res.status(400).json({ success: false, error: "Missing caseId." });
        return null;
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        res.status(access.status).json({ success: false, error: access.error });
        return null;
    }
    return { session, caseId, access };
};

export async function GET(req: Request, res: Response) {
    const context = await resolveEditorAccess(req, res);
    if (!context) return;
    const docs = await listWorkspaceDocs(context.caseId);
    return res.json({ success: true, docs: docs.map(serializeWorkspaceDoc) });
}

export async function POST(req: Request, res: Response) {
    const context = await resolveEditorAccess(req, res);
    if (!context) return;
    {
        const dealBlockReason = dealActionBlockReason(context.access.caseRecord, "tasks");
        if (dealBlockReason && !context.access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }
    const { session, caseId, access } = context;
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can edit workspace docs.",
        });
    }

    const title =
        typeof req.body?.title === "string"
            ? req.body.title.trim().replace(/\s+/g, " ").slice(0, 160)
            : "";
    if (!title) {
        return res.status(400).json({ success: false, error: "A document title is required." });
    }
    const body =
        typeof req.body?.body === "string" ? req.body.body.slice(0, 60_000) : "";
    const kind = normalizeKind(req.body?.kind);
    const docId = typeof req.body?.id === "string" ? req.body.id.trim() : "";

    if (docId) {
        const existing = await Prisma.middlemanWorkspaceDoc.findFirst({
            where: { id: docId, caseId },
        });
        if (!existing) {
            return res.status(404).json({ success: false, error: "Document not found." });
        }
        const updated = await Prisma.middlemanWorkspaceDoc.update({
            where: { id: existing.id },
            data: { title, body, kind, updatedBy: session.user.id },
        });
        return res.json({ success: true, doc: serializeWorkspaceDoc(updated) });
    }

    const created = await Prisma.middlemanWorkspaceDoc.create({
        data: { caseId, title, body, kind, updatedBy: session.user.id },
    });
    return res.json({ success: true, doc: serializeWorkspaceDoc(created) });
}

export async function DELETE(req: Request, res: Response) {
    const context = await resolveEditorAccess(req, res);
    if (!context) return;
    {
        const dealBlockReason = dealActionBlockReason(context.access.caseRecord, "tasks");
        if (dealBlockReason && !context.access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }
    const { caseId, access } = context;
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can delete workspace docs.",
        });
    }

    const docId =
        typeof req.body?.id === "string"
            ? req.body.id.trim()
            : typeof req.query?.id === "string"
              ? req.query.id.trim()
              : "";
    if (!docId) {
        return res.status(400).json({ success: false, error: "A document id is required." });
    }
    const existing = await Prisma.middlemanWorkspaceDoc.findFirst({
        where: { id: docId, caseId },
    });
    if (!existing) {
        return res.status(404).json({ success: false, error: "Document not found." });
    }
    await Prisma.middlemanWorkspaceDoc.delete({ where: { id: existing.id } });
    return res.json({ success: true, id: docId });
}
