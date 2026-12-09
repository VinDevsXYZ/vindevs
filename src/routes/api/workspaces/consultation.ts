import type { Request, Response } from "express";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { bookVinDevsConsultation } from "@/services/GameWorkspace";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ error: "Sign in to book a consultation." });
    }
    if (!verifySessionMutationRequest(req, session.id)) {
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    }

    const result = await bookVinDevsConsultation({
        ownerId: session.user.id,
        ownerName: session.user.globalName || session.user.username || "Founder",
        projectId:
            typeof req.body?.projectId === "string" ? req.body.projectId : undefined,
        projectName:
            typeof req.body?.projectName === "string"
                ? req.body.projectName
                : undefined,
        focus: typeof req.body?.focus === "string" ? req.body.focus : "",
        nature: typeof req.body?.nature === "string" ? req.body.nature : "",
    });

    if ("error" in result) {
        return res.status(result.status ?? 400).json({ error: result.error });
    }

    return res.json(result);
}
