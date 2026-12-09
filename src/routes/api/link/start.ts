import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { CreateAuthSession } from "@/services/ProfileService/Link/modules/CreateAuthSession";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const result = await CreateAuthSession(session.user.id, {
            context: "web",
        });
        if (!result?.authLink) {
            throw new Error("Failed to create verification session.");
        }

        return res.json({
            success: true,
            authLink: result.authLink,
            stateId: result.databaseEntry?.stateId ?? null,
        });
    } catch (error) {
        console.error("Failed to start verification session:", error);
        return res.status(500).json({
            success: false,
            error: "Unable to start verification session. Please try again shortly.",
        });
    }
}
