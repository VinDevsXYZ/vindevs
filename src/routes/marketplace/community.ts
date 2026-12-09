import type { Request, Response } from "express";
import { handleMarketplaceGet } from "./index";

// C2C, the community, open for all. Renders the marketplace feed pre-filtered
// to peer-to-peer (community) listings via the shared handler.
export async function GET(req: Request, res: Response) {
    return handleMarketplaceGet(req, res, "community");
}
