import type { Request, Response } from "express";
import { requireVinStrategyReadAccess } from "@/services/VinStrategyApiService/access";
import { executeVinStrategyReadQuery } from "@/services/VinStrategyApiService";
import { VinStrategyQueryError } from "@/services/VinStrategyApiService/policy";

export async function POST(req: Request, res: Response) {
    const principal = requireVinStrategyReadAccess(req, res);
    if (!principal) return;

    try {
        const execution = await executeVinStrategyReadQuery(req.body);
        return res.json({
            success: true,
            readOnly: true,
            keyId: principal.keyId,
            ...execution,
        });
    } catch (error) {
        if (error instanceof VinStrategyQueryError) {
            return res.status(error.status).json({
                success: false,
                readOnly: true,
                error: error.message,
            });
        }

        const message =
            error instanceof Error
                ? error.message
                : "VinStrategy read query failed.";
        return res.status(400).json({
            success: false,
            readOnly: true,
            error: message,
        });
    }
}
