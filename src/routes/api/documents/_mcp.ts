import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { AstralMcpService } from "@/services/AstralMcpService";

/**
 * Shared MCP-installer handlers for both the staff (/api/documents/mcp) and
 * workspace (/api/workspaces/documents/mcp) surfaces. Owner-scoped; CSRF is
 * enforced globally by the authenticated-mutation guard, so these only need
 * to resolve the session and (optionally) authorize.
 */

export type McpRouteOptions = {
    authorize?: (userId: string) => Promise<boolean>;
};

const requireUser = async (
    req: Request,
    res: Response,
    options?: McpRouteOptions
): Promise<string | null> => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
        return null;
    }
    if (options?.authorize && !(await options.authorize(session.user.id))) {
        res.status(403).json({ success: false, error: "Access required." });
        return null;
    }
    return session.user.id;
};

const failMessage = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;

export async function handleMcpList(
    req: Request,
    res: Response,
    options?: McpRouteOptions
) {
    const userId = await requireUser(req, res, options);
    if (!userId) return;
    const servers = await AstralMcpService.listServers(userId);
    return res.json({ success: true, servers });
}

export async function handleMcpAdd(
    req: Request,
    res: Response,
    options?: McpRouteOptions
) {
    const userId = await requireUser(req, res, options);
    if (!userId) return;
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    const name = typeof req.body?.name === "string" ? req.body.name : "";
    const token = typeof req.body?.token === "string" ? req.body.token : "";
    if (!url) {
        return res
            .status(400)
            .json({ success: false, error: "A server URL is required." });
    }
    try {
        const server = await AstralMcpService.addServer(userId, {
            name,
            url,
            token,
        });
        return res.json({ success: true, server });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: failMessage(err, "Could not add that server."),
        });
    }
}

export async function handleMcpPatch(
    req: Request,
    res: Response,
    options?: McpRouteOptions
) {
    const userId = await requireUser(req, res, options);
    if (!userId) return;
    const id = String(req.params?.id || "");
    if (!id) {
        return res
            .status(400)
            .json({ success: false, error: "Missing server id." });
    }
    try {
        const server =
            req.body?.action === "refresh"
                ? await AstralMcpService.refreshServer(id, userId)
                : await AstralMcpService.setEnabled(
                      id,
                      userId,
                      !!req.body?.enabled
                  );
        if (!server) {
            return res
                .status(404)
                .json({ success: false, error: "Server not found." });
        }
        return res.json({ success: true, server });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: failMessage(err, "Could not update that server."),
        });
    }
}

export async function handleMcpDelete(
    req: Request,
    res: Response,
    options?: McpRouteOptions
) {
    const userId = await requireUser(req, res, options);
    if (!userId) return;
    const id = String(req.params?.id || "");
    if (!id) {
        return res
            .status(400)
            .json({ success: false, error: "Missing server id." });
    }
    await AstralMcpService.removeServer(id, userId);
    return res.json({ success: true });
}
