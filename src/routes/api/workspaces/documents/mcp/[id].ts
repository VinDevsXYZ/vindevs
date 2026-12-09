import type { Request, Response } from "express";
import {
    handleMcpPatch,
    handleMcpDelete,
} from "@/routes/api/documents/_mcp";

/** Toggle / refresh / remove a single MCP server (workspace surface). */

export async function PATCH(req: Request, res: Response) {
    return handleMcpPatch(req, res);
}

export async function DELETE(req: Request, res: Response) {
    return handleMcpDelete(req, res);
}
