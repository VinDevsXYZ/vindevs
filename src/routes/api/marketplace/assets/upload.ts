import type { Request, Response } from "express";
import {
    AssetStorageError,
    deleteOwnedAssetUpload,
    storeAssetFileStream,
} from "@/services/AssetMarketplaceService/storage";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";

const resolveFilename = (req: Request) => {
    const queryName =
        typeof req.query.filename === "string" ? req.query.filename : null;
    if (queryName) return queryName;

    const headerName = req.headers["x-asset-original-name"];
    if (Array.isArray(headerName)) {
        return headerName[0];
    }
    if (typeof headerName === "string") {
        return headerName;
    }

    return null;
};

const resolveContentLength = (req: Request) => {
    const header = req.headers["content-length"];
    const raw = Array.isArray(header) ? header[0] : header;
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
};

const resolveDeclaredSize = (req: Request) => {
    const header = req.headers["x-asset-size"];
    const raw = Array.isArray(header) ? header[0] : header;
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    try {
        const fileName = resolveFilename(req);
        if (!fileName) {
            return res.status(400).json({
                success: false,
                error: "Missing filename. Provide ?filename=... or X-Asset-Original-Name header.",
            });
        }

        const stored = await storeAssetFileStream({
            userId: session.user.id,
            stream: req,
            originalName: fileName,
            contentLength: resolveContentLength(req) ?? resolveDeclaredSize(req),
        });

        return res.json({
            success: true,
            file: {
                id: stored.id,
                fileName: stored.fileName,
                originalName: stored.originalName,
                size: stored.size,
                mimeType: stored.mimeType,
                storagePath: stored.storagePath,
                oversizeUnits: stored.oversizeUnits,
                oversizeFeeUsd: stored.oversizeFeeUsd,
            },
        });
    } catch (error) {
        if (error instanceof AssetStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
            });
        }

        console.error("Asset file upload failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process asset upload.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;
    const storagePath =
        typeof req.body?.storagePath === "string" ? req.body.storagePath : "";
    const referenced = storagePath
        ? await Prisma.assetFile.count({ where: { storagePath } })
        : 0;
    if (referenced > 0) {
        return res.status(409).json({
            success: false,
            error: "This upload belongs to a saved listing and cannot be removed here.",
        });
    }
    try {
        await deleteOwnedAssetUpload({ userId: session.user.id, storagePath });
        return res.json({ success: true });
    } catch (error) {
        if (error instanceof AssetStorageError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        return res.status(500).json({ success: false, error: "Failed to remove upload." });
    }
}
