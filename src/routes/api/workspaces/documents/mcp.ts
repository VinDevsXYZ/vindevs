import type { Request, Response } from "express";
import { handleMcpList, handleMcpAdd } from "@/routes/api/documents/_mcp";

/** MCP installer for the workspace document editor, any signed-in owner
 *  manages their own list. Shared handler lives in api/documents/_mcp.ts. */

export async function GET(req: Request, res: Response) {
    return handleMcpList(req, res);
}

export async function POST(req: Request, res: Response) {
    return handleMcpAdd(req, res);
}
