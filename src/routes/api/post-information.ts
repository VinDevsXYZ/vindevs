import type { Request, Response } from "express";
import {
    authenticateExternalRequest,
    fetchExternalPostInformation,
} from "@/services/ExternalBotIntegrationService";

export async function GET(req: Request, res: Response) {
    const auth = await authenticateExternalRequest(req);
    if (!auth.ok) {
        return res.status(auth.status).json({
            success: false,
            error: auth.error,
        });
    }

    try {
        const payload = await fetchExternalPostInformation({
            integration: auth.integration,
            query: req.query as Record<string, unknown>,
        });
        return res.json(payload);
    } catch (error: any) {
        const status =
            typeof error?.status === "number" && error.status >= 400
                ? error.status
                : 500;
        console.error("Failed to fetch external post information:", error);
        return res.status(status).json({
            success: false,
            error: error?.message ?? "Failed to fetch post information.",
        });
    }
}
