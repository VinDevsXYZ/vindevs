import type { Request, Response } from "express";
import { handleDocAstral } from "@/routes/api/documents/_astral";
import { getWorkspaceDocument } from "@/services/WorkspaceDocService";

/** Astral for the workspace document editor. Shared handler lives in
 *  api/documents/_astral.ts; this route only supplies the owner-scoped
 *  title lookup (docId is only ever used for prompt context). */

export async function POST(req: Request, res: Response) {
    return handleDocAstral(req, res, {
        resolveTitle: async (docId, userId) => {
            const doc = await getWorkspaceDocument(docId, userId).catch(
                () => null
            );
            return doc ? doc.title : "";
        },
    });
}
