import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    purchaseDecoration,
    setActiveDecoration,
} from "@/services/ExperienceService";

const VALID_SCOPES = new Set(["portfolio", "marketplace"]);

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const action = typeof req.body?.action === "string" ? req.body.action : "";
    const decorationId =
        typeof req.body?.decorationId === "string" ? req.body.decorationId : null;

    try {
        let experience;

        if (action === "purchase") {
            if (!decorationId) {
                return res.status(400).json({
                    success: false,
                    error: "Missing style overlay id.",
                });
            }
            experience = await purchaseDecoration(session.user.id, decorationId);
        } else if (action === "activate") {
            const scope =
                typeof req.body?.scope === "string" && VALID_SCOPES.has(req.body.scope)
                    ? (req.body.scope as "portfolio" | "marketplace")
                    : null;
            if (!scope) {
                return res.status(400).json({
                    success: false,
                    error: "Provide a valid scope to activate a style overlay.",
                });
            }
            experience = await setActiveDecoration(
                session.user.id,
                scope,
                decorationId
            );
        } else {
            return res.status(400).json({
                success: false,
                error: "Unsupported style overlay action.",
            });
        }

        return res.json({
            success: true,
            experience,
        });
    } catch (error: any) {
        const message =
            error?.message ?? "Unable to update style overlay preferences.";
        return res.status(400).json({
            success: false,
            error: message,
        });
    }
}
