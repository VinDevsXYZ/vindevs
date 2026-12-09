import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { listDocsSharedToWorkspace } from "@/services/WorkspaceDocService/living";

/** Living Documents, bidirectional surfacing, workspace side.
 *
 *  GET ?w=<caseId>[&taskId=…] → documents their owners shared into the
 *  workspace, with status + recent decision titles; docs that explicitly
 *  link the given task are flagged and float first. Used by the task
 *  drawer's "Documents" section. Case membership required, the same gate
 *  as every other case surface. */
export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = typeof req.query.w === "string" ? req.query.w : "";
    if (!caseId) {
        return res
            .status(400)
            .json({ success: false, error: "w (workspace id) is required." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (access.status !== 200 || !access.roles) {
        return res.status(access.status).json({
            success: false,
            error: access.error ?? "No workspace access.",
        });
    }

    const taskId = typeof req.query.taskId === "string" ? req.query.taskId : null;
    const docs = await listDocsSharedToWorkspace(caseId, { taskId });
    return res.json({
        success: true,
        docs: docs.map((d) => ({
            id: d.id,
            title: d.title,
            icon: d.icon,
            status: d.status,
            linked: d.linked,
            decisions: d.decisions,
            updatedAt: new Date(d.updatedAt).toISOString(),
        })),
    });
}
