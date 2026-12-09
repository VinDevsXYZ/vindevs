import type { Request, Response } from "express";
import { requireVinStrategyReadAccess } from "@/services/VinStrategyApiService/access";
import {
    VINSTRATEGY_DEFAULT_PAGE_SIZE,
    VINSTRATEGY_MAX_PAGE_SIZE,
    VINSTRATEGY_READ_OPERATIONS,
} from "@/services/VinStrategyApiService/policy";

export function GET(req: Request, res: Response) {
    const principal = requireVinStrategyReadAccess(req, res);
    if (!principal) return;

    return res.json({
        success: true,
        service: "VinStrategy Read API",
        version: "v1",
        readOnly: true,
        scope: principal.scope,
        keyId: principal.keyId,
        dataBoundary: "VinDB live models available to the superuser viewer",
        authentication: {
            preferred: "Authorization: Bearer <api-key>",
            alternate: "X-API-Key: <api-key>",
        },
        endpoints: {
            catalog: "/api/v1/vinstrategy/models",
            query: "/api/v1/vinstrategy/query",
        },
        supportedOperations: VINSTRATEGY_READ_OPERATIONS,
        pagination: {
            defaultTake: VINSTRATEGY_DEFAULT_PAGE_SIZE,
            maximumTake: VINSTRATEGY_MAX_PAGE_SIZE,
            use: "Pass args.skip and args.take to page through findMany results.",
        },
    });
}
