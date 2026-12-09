import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getUserAiProvider,
    setUserAiProvider,
} from "@/services/FeaturePreferenceService";
import {
    clearUserAiProviderCache,
    listConfiguredAiProviders,
} from "@/services/AiAssistService";

const normalizeProvider = (
    value: unknown
): { ok: true; provider: string | null } | { ok: false } => {
    if (value === null || value === undefined || value === "") {
        return { ok: true, provider: null };
    }
    if (typeof value !== "string") return { ok: false };
    const configured = listConfiguredAiProviders().some(
        (entry) => entry.key === value
    );
    return configured ? { ok: true, provider: value } : { ok: false };
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const provider = await getUserAiProvider(session.user.id);
        return res.json({
            success: true,
            provider,
            providers: listConfiguredAiProviders(),
        });
    } catch (error) {
        console.error("Failed to load AI provider preference:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load preference.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const normalized = normalizeProvider(req.body?.provider);
    if (!normalized.ok) {
        return res.status(400).json({
            success: false,
            error: "provider must be null or a configured provider key.",
        });
    }

    try {
        const updated = await setUserAiProvider(
            session.user.id,
            normalized.provider
        );
        clearUserAiProviderCache(session.user.id);
        return res.json({
            success: true,
            provider: updated.aiProvider,
        });
    } catch (error) {
        console.error("Failed to save AI provider preference:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to save preference.",
        });
    }
}
