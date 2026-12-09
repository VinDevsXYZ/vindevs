import {
    gameProjectForOwner,
    saveGameSnapshot,
} from "@/services/GameWorkspace";
import type { Request, Response } from "express";
import { createRouteRateLimiter } from "@/middleware/security";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    parseGameImports,
    readGameOperations,
} from "@/services/GameOperations";

const reads = createRouteRateLimiter({ windowMs: 60_000, max: 5 });

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res
            .status(401)
            .json({ error: "Sign in to import game readings." });
    if (!verifySessionMutationRequest(req, session.id)) {
        return res
            .status(403)
            .json({ error: "Refresh the page and try importing again." });
    }
    const games = parseGameImports(req.body?.games);
    if (typeof games === "string")
        return res.status(400).json({ error: games });

    const rate = reads.checkKey(session.user.id);
    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res
            .status(429)
            .json({ error: "Too many imports. Wait a minute and try again." });
    }

    const projectId =
        typeof req.body?.projectId === "string" ? req.body.projectId : "";
    const project = projectId
        ? await gameProjectForOwner(session.user.id, projectId)
        : null;
    if (projectId && !project)
        return res.status(404).json({ error: "Game project not found." });
    const reading = await readGameOperations(games);
    if (project) {
        const own = reading.games[0];
        if (!own || !("universeId" in own))
            return res
                .status(422)
                .json({
                    error: "Load your public game before saving a comparison.",
                });
        if (project.universeId && own.universeId !== project.universeId)
            return res
                .status(422)
                .json({
                    error: "Choose a project for this Roblox experience.",
                });
        await saveGameSnapshot(project.id, games, reading);
    }
    return res.json(reading);
}
