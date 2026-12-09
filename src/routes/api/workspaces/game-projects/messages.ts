import type { Request, Response } from "express";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    createGameProjectMessage,
    gameProjectForOwner,
    listGameProjectMessages,
} from "@/services/GameWorkspace";

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "private, no-store");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res
            .status(401)
            .json({ error: "Sign in to read project chat." });
    const projectId =
        typeof req.query.projectId === "string" ? req.query.projectId : "";
    const project = projectId
        ? await gameProjectForOwner(session.user.id, projectId)
        : null;
    if (!project)
        return res.status(404).json({ error: "Game project not found." });
    return res.json({
        messages: await listGameProjectMessages(project.id),
    });
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "private, no-store");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res
            .status(401)
            .json({ error: "Sign in to send a project message." });
    if (!verifySessionMutationRequest(req, session.id))
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    const projectId =
        typeof req.body?.projectId === "string" ? req.body.projectId : "";
    const authorName =
        session.user.globalName || session.user.username || "Developer";
    const result = await createGameProjectMessage(
        session.user.id,
        projectId,
        authorName,
        req.body?.body,
    );
    return res
        .status("error" in result ? (result.status ?? 400) : 201)
        .json(result);
}
