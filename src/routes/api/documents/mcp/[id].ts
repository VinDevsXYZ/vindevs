import type { Request, Response } from "express";
import { handleMcpPatch, handleMcpDelete } from "../_mcp";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";

/** Toggle / refresh / remove a single MCP server (staff surface). */

const authorize = async (userId: string) => {
    const access = await resolveStaffAccessSnapshot(userId);
    return access.isSuperuser || access.departments.length > 0;
};

export async function PATCH(req: Request, res: Response) {
    return handleMcpPatch(req, res, { authorize });
}

export async function DELETE(req: Request, res: Response) {
    return handleMcpDelete(req, res, { authorize });
}
