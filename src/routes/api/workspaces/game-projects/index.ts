import type { Request, Response } from "express";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { createGameProject } from "@/services/GameWorkspace";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "private, no-store");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res
            .status(401)
            .json({ error: "Sign in to create a game project." });
    if (!verifySessionMutationRequest(req, session.id))
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    const result = await createGameProject(session.user.id, req.body ?? {});
    return res
        .status("error" in result ? (result.status ?? 400) : 201)
        .json(result);
}
