import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getUserExperimentalFeaturesEnabled,
    setUserExperimentalFeaturesEnabled,
} from "@/services/FeaturePreferenceService";

const normalizeEnabled = (value: unknown): boolean | null => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
        if (value === "true") return true;
        if (value === "false") return false;
    }
    return null;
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
        const enabled = await getUserExperimentalFeaturesEnabled(session.user.id);
        return res.json({
            success: true,
            enabled,
        });
    } catch (error) {
        console.error("Failed to load experimental preference:", error);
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

    const enabled = normalizeEnabled(req.body?.enabled);
    if (enabled === null) {
        return res.status(400).json({
            success: false,
            error: "enabled must be true or false.",
        });
    }

    try {
        const updated = await setUserExperimentalFeaturesEnabled(
            session.user.id,
            enabled
        );
        return res.json({
            success: true,
            enabled: updated.experimentalEnabled,
        });
    } catch (error) {
        console.error("Failed to save experimental preference:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to save preference.",
        });
    }
}
