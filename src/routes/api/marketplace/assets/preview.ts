import type { Request, Response } from "express";
import {
    AssetStorageError,
    deleteOwnedAssetUpload,
    storeAssetPreviewImage,
    getAllowedAssetPreviewExtensions,
    getAssetPreviewLimitBytes,
} from "@/services/AssetMarketplaceService/storage";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { isOwnedMediaReferenceInUse } from "@/services/MediaService/references";
import { signMediaPath } from "@/services/MediaService/signedUrls";

const readRequestBuffer = async (req: Request): Promise<Buffer> => {
    if (req.body && Buffer.isBuffer(req.body)) {
        return req.body;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
        if (typeof chunk === "string") {
            chunks.push(Buffer.from(chunk));
        } else {
            chunks.push(chunk);
        }
    }
    return Buffer.concat(chunks);
};

const resolveFilename = (req: Request) => {
    const queryName =
        typeof req.query.filename === "string" ? req.query.filename : null;
    if (queryName) return queryName;

    const headerName = req.headers["x-asset-preview-name"];
    if (Array.isArray(headerName)) {
        return headerName[0];
    }
    if (typeof headerName === "string") {
        return headerName;
    }

    return null;
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    try {
        const fileName = resolveFilename(req);
        if (!fileName) {
            return res.status(400).json({
                success: false,
                error: "Missing filename. Provide ?filename=... or X-Asset-Preview-Name header.",
                limits: {
                    allowedExtensions: getAllowedAssetPreviewExtensions(),
                    baseBytes: getAssetPreviewLimitBytes(),
                },
            });
        }

        const buffer = await readRequestBuffer(req);
        const stored = await storeAssetPreviewImage({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });
        if (!stored.previewUrl) {
            throw new Error("Preview storage did not return a public path.");
        }

        return res.json({
            success: true,
            file: {
                id: stored.id,
                fileName: stored.fileName,
                originalName: stored.originalName,
                size: stored.size,
                mimeType: stored.mimeType,
                url: signMediaPath(stored.previewUrl),
                path: stored.previewUrl,
            },
        });
    } catch (error) {
        if (error instanceof AssetStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
                limits: {
                    allowedExtensions: getAllowedAssetPreviewExtensions(),
                    baseBytes: getAssetPreviewLimitBytes(),
                },
            });
        }

        console.error("Asset preview upload failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process asset preview upload.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;
    const publicPath =
        typeof req.body?.path === "string" ? req.body.path : req.body?.url;
    if (
        typeof publicPath === "string" &&
        (await isOwnedMediaReferenceInUse(session.user.id, publicPath))
    ) {
        return res.status(409).json({
            success: false,
            error: "This preview is used by saved content and cannot be removed here.",
        });
    }
    try {
        await deleteOwnedAssetUpload({
            userId: session.user.id,
            publicPath,
        });
        return res.json({ success: true });
    } catch (error) {
        if (error instanceof AssetStorageError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        return res.status(500).json({ success: false, error: "Failed to remove preview." });
    }
}
