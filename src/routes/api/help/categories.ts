import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canManagePublicKnowledge,
    createPublicKnowledgeCategory,
    getPublicKnowledgeHub,
} from "@/services/PublicKnowledgeService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    const hub = await getPublicKnowledgeHub();
    const canManage = session ? await canManagePublicKnowledge(session.user.id) : false;
    return res.json({ success: true, categories: hub.categories, canManage });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const code = Number(req.body?.code);
    const name = String(req.body?.name ?? "").trim();
    const slug = String(req.body?.slug ?? name).trim();
    const description = String(req.body?.description ?? "").trim();
    if (name.length < 3 || name.length > 80) {
        return res.status(400).json({ success: false, error: "Use a category name from 3 to 80 characters." });
    }

    try {
        const category = await createPublicKnowledgeCategory({
            code,
            name,
            slug,
            description: description || null,
            createdById: session.user.id,
        });
        return res.status(201).json({ success: true, category });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to create category.";
        const status = message.includes("Moderator access") ? 403 : 400;
        return res.status(status).json({ success: false, error: message });
    }
}
