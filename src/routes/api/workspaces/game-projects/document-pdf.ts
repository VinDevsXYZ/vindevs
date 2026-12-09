import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { gameProjectForOwner, readGameProject } from "@/services/GameWorkspace";
import { renderVinDevsDealPdf } from "@/services/PdfBrandingService";

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "private, no-store");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
    }

    const projectId =
        typeof req.query.projectId === "string"
            ? req.query.projectId.trim()
            : "";
    const escrowId =
        typeof req.query.escrowId === "string" ? req.query.escrowId.trim() : "";
    const kind =
        req.query.kind === "invoice" ? "invoice" : ("contract" as const);
    const forceDownload = req.query.download === "1";

    if (!projectId || !escrowId) {
        return res.status(400).json({
            ok: false,
            error: "Missing projectId or escrowId.",
        });
    }

    const project = await gameProjectForOwner(session.user.id, projectId);
    if (!project) {
        return res.status(404).json({ ok: false, error: "Game project not found." });
    }

    const data = await readGameProject(project.id);
    const escrowTask = (data.hub.escrowTasks ?? []).find(
        (item) => item.id === escrowId,
    );
    if (!escrowTask) {
        return res.status(404).json({
            ok: false,
            error: "Credit allocation / contract record not found.",
        });
    }

    try {
        const buffer = await renderVinDevsDealPdf({
            kind,
            projectName: project.name,
            escrowTask,
        });
        const safeSlug = escrowTask.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20);
        const filename = `VinDevs-${kind}-${safeSlug || "document"}.pdf`;
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
            "Content-Disposition",
            `${forceDownload ? "attachment" : "inline"}; filename="${filename}"`,
        );
        return res.send(buffer);
    } catch (error) {
        console.error("Failed to render VinDevs PDF:", error);
        return res.status(500).json({
            ok: false,
            error: "Could not render PDF document.",
        });
    }
}
