import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { addDocumentComment, listDocumentComments } from "@/services/DocumentService";
import { sanitizeUserText } from "@/utils/textFilter";

const extractMentions = (value: string) => {
    const mentions: string[] = [];
    value
        .split(" ")
        .map((token) => token.replace("<", "").replace(">", "").replace("@", "").trim())
        .filter(Boolean)
        .forEach((token) => {
            if (token.length < 6 || token.length > 20) return;
            if ([...token].every((char) => char >= "0" && char <= "9")) {
                mentions.push(token);
            }
        });
    return Array.from(new Set(mentions)).slice(0, 10);
};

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
        const { comments } = await listDocumentComments(documentId, session.user.id);
        return res.json({ success: true, comments });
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
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }
    const body =
        typeof req.body?.body === "string" ? sanitizeUserText(req.body.body) : "";
    if (!body || body.length < 3) {
        return res.status(400).json({ success: false, error: "Comment is too short." });
    }
    if (body.length > 2000) {
        return res.status(400).json({ success: false, error: "Comment is too long." });
    }
    try {
        const comment = await addDocumentComment({
            documentId,
            userId: session.user.id,
            body,
            mentions: extractMentions(body),
        });
        return res.json({ success: true, comment });
    } catch (error) {
        return res.status(403).json({
            success: false,
            error: error instanceof Error ? error.message : "Access denied.",
        });
    }
}
