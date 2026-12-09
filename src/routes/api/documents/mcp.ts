import type { Request, Response } from "express";
import { handleMcpList, handleMcpAdd } from "./_mcp";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";

/** MCP installer for the staff Documents product, staff-gated (any
 *  department or superuser), mirrors the workspace surface. */

const authorize = async (userId: string) => {
    const access = await resolveStaffAccessSnapshot(userId);
    return access.isSuperuser || access.departments.length > 0;
};

export async function GET(req: Request, res: Response) {
    return handleMcpList(req, res, { authorize });
}

export async function POST(req: Request, res: Response) {
    return handleMcpAdd(req, res, { authorize });
}
