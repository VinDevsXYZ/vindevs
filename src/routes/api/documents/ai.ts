import type { Request, Response } from "express";
import { handleDocAstral } from "./_astral";
import { getDocumentForUser } from "@/services/DocumentService";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";

/** Astral for the staff Documents product. Same shared handler as the
 *  workspace editor, gated to staff (any department or superuser) with a
 *  permission-checked title lookup. */

export async function POST(req: Request, res: Response) {
    return handleDocAstral(req, res, {
        authorize: async (userId) => {
            const access = await resolveStaffAccessSnapshot(userId);
            return access.isSuperuser || access.departments.length > 0;
        },
        resolveTitle: async (docId, userId) => {
            const result = await getDocumentForUser(docId, userId).catch(
                () => null
            );
            return result ? result.document.title : "";
        },
    });
}
