/**
 * /bookmark, retired.
 *
 * Saved listings moved to /shortlist, which reads the saved set as a segment
 * (price band, verification mix, reply speed) rather than listing them. The
 * redirect is permanent-in-intent but sent as 302 so the path can be reused if
 * the product ever splits "saved" from "shortlisted" again.
 */
import type { Request, Response } from "express";

export async function GET(req: Request, res: Response) {
    const queryIndex = req.url.indexOf("?");
    const query = queryIndex >= 0 ? req.url.slice(queryIndex) : "";
    return res.redirect(302, `/shortlist${query}`);
}
