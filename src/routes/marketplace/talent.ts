import type { Request, Response } from "express";
import { handleMarketplaceGet } from "./index";

// B2C, businesses hiring freelancers. Renders the marketplace feed pre-filtered
// to the Talent segment via the shared handler.
export async function GET(req: Request, res: Response) {
    return handleMarketplaceGet(req, res, "talent");
}
