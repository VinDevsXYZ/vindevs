import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveWorkspaceDocAccess } from "@/services/WorkspaceDocService/living";
import {
    analyzeWorkspaceDocument,
    listDocSuggestions,
    serializeDocSuggestion,
} from "@/services/DocSuggestionService";

/** Living Documents, suggestion listing + the analyze trigger.
 *
 *  GET  ?docId=…  → pending suggestions for a doc the caller can read.
 *  POST {docId}   → run the AI structure extraction and persist a fresh
 *                   pending set. Suggest access required; heavier limits
 *                   than chat-Astral because extraction reads the whole doc
 *                   (4 runs / 5 min / user, one in flight per doc). AI off
 *                   → 503 {reason:"not_configured"} and the UI stays quiet.
 */

const RATE_MAX = 4;
const RATE_WINDOW_MS = 5 * 60_000;
const analyzeStamps = new Map<string, number[]>();
const inFlightDocs = new Set<string>();

const allowAnalyze = (userId: string) => {
    const now = Date.now();
    const stamps = (analyzeStamps.get(userId) ?? []).filter(
        (t) => now - t < RATE_WINDOW_MS
    );
    if (stamps.length >= RATE_MAX) {
        analyzeStamps.set(userId, stamps);
        return false;
    }
    stamps.push(now);
    analyzeStamps.set(userId, stamps);
    return true;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const docId = typeof req.query.docId === "string" ? req.query.docId : "";
    if (!docId) {
        return res
            .status(400)
            .json({ success: false, error: "docId is required." });
    }
    const access = await resolveWorkspaceDocAccess(docId, session.user.id);
    if (!access || !access.caps.canRead) {
        return res
            .status(404)
            .json({ success: false, error: "Document not found." });
    }
    const rows = await listDocSuggestions(docId, {
        statuses: ["pending", "approved"],
    });
    return res.json({
        success: true,
        suggestions: rows.map(serializeDocSuggestion),
    });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const docId = typeof body.docId === "string" ? body.docId : "";
    if (!docId) {
        return res
            .status(400)
            .json({ success: false, error: "docId is required." });
    }

    const access = await resolveWorkspaceDocAccess(docId, session.user.id);
    if (!access || !access.caps.canRead) {
        return res
            .status(404)
            .json({ success: false, error: "Document not found." });
    }
    if (!access.caps.canSuggest) {
        return res.status(403).json({
            success: false,
            error: "You do not have suggest access to this document.",
        });
    }

    if (!allowAnalyze(session.user.id)) {
        return res.status(429).json({
            success: false,
            error: "Astral is catching up, try again in a few minutes.",
        });
    }
    if (inFlightDocs.has(docId)) {
        return res.status(409).json({
            success: false,
            error: "An analysis is already running for this document.",
        });
    }

    inFlightDocs.add(docId);
    try {
        const result = await analyzeWorkspaceDocument({
            doc: access.doc,
            living: access.living,
            createdById: session.user.id,
        });
        if (!result.ok) {
            if (result.reason === "not_configured") {
                return res.status(503).json({
                    success: false,
                    reason: "not_configured",
                    error: "AI is not configured on this server.",
                });
            }
            if (result.reason === "empty_doc") {
                return res.status(400).json({
                    success: false,
                    reason: "empty_doc",
                    error: "Write a little more first, there is not enough text to analyze.",
                });
            }
            return res.status(502).json({
                success: false,
                reason: "ai_failed",
                error: "Astral could not analyze the document. Try again.",
            });
        }
        return res.json({ success: true, suggestions: result.suggestions });
    } finally {
        inFlightDocs.delete(docId);
    }
}
