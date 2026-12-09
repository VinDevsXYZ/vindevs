import type { Request, Response } from "express";

// The legacy "My Cases / My deals" list has been retired in favour of the
// Workspaces OS. The individual deal room (/cases/[caseId]) is unchanged, this
// only redirects the list surface. Kept as a route (not deleted) so existing
// bookmarks and back-links don't 404.
export async function GET(_req: Request, res: Response) {
    return res.redirect(302, "/workspaces");
}
