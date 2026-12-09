import type { Request, Response } from "express";
import { handleMarketplaceGet } from "./index";

// B2B, businesses hiring studios. Renders the marketplace feed pre-filtered to
// the Studios segment via the shared handler.
export async function GET(req: Request, res: Response) {
    return handleMarketplaceGet(req, res, "studios");
}
