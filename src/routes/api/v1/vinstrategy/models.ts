import type { Request, Response } from "express";
import { requireVinStrategyReadAccess } from "@/services/VinStrategyApiService/access";
import {
    listVinStrategyModels,
    VINSTRATEGY_READ_OPERATIONS,
} from "@/services/VinStrategyApiService/policy";

export function GET(req: Request, res: Response) {
    const principal = requireVinStrategyReadAccess(req, res);
    if (!principal) return;

    const models = listVinStrategyModels();
    return res.json({
        success: true,
        readOnly: true,
        keyId: principal.keyId,
        supportedOperations: VINSTRATEGY_READ_OPERATIONS,
        count: models.length,
        models,
    });
}
