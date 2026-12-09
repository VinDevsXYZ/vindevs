import type { Request, Response } from "express";
import {
    AssetStorageError,
    deleteOwnedAssetUpload,
    getAllowedAssetPreviewExtensions,
    getAssetPreviewLimitBytes,
    storeAssetPreviewImage,
} from "@/services/AssetMarketplaceService/storage";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { checkImageBufferSafety } from "@/services/FeedService/nudityCheck";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { isOwnedMediaReferenceInUse } from "@/services/MediaService/references";

const STANDARD_FREE_UPLOAD_BYTES = 10 * 1024 * 1024;

const resolveFilename = (req: Request) => {
    const queryName =
        typeof req.query.filename === "string" ? req.query.filename : null;
    if (queryName) return queryName;

    const headerName = req.headers["x-image-original-name"];
    return Array.isArray(headerName) ? headerName[0] : headerName ?? null;
};

const drainRequest = (req: Request) =>
    new Promise<void>((resolve) => {
        if (req.complete || req.readableEnded) {
            resolve();
            return;
        }
        const timer = setTimeout(finish, 1500);
        function finish() {
            clearTimeout(timer);
            req.off("end", finish);
            req.off("close", finish);
            req.off("error", finish);
            resolve();
        }
        req.on("end", finish);
        req.on("close", finish);
        req.on("error", finish);
        req.resume();
    });

const readRequestBuffer = async (req: Request, maxBytes: number, tooLargeMessage: string) => {
    const declaredLength = Number(req.headers["content-length"] ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await drainRequest(req);
        throw new AssetStorageError(tooLargeMessage, 413);
    }

    if (req.body && Buffer.isBuffer(req.body)) {
        if (req.body.length > maxBytes) {
            throw new AssetStorageError(tooLargeMessage, 413);
        }
        return req.body;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
        const part = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += part.length;
        if (total > maxBytes) {
            await drainRequest(req);
            throw new AssetStorageError(tooLargeMessage, 413);
        }
        chunks.push(part);
    }
    return Buffer.concat(chunks);
};

function guessImageMimeType(fileName: string, headerType?: string): string {
    if (headerType?.startsWith("image/")) return headerType;
    const lower = fileName.toLowerCase();
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".gif")) return "image/gif";
    return "image/png";
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const isStandardScope = req.query.scope === "standard";
    const maxBytes = isStandardScope
        ? STANDARD_FREE_UPLOAD_BYTES
        : getAssetPreviewLimitBytes();
    const tooLargeMessage = isStandardScope
        ? "Photos over 10 MB require 500 MB Storage Pro or an external image link."
        : "Image exceeds 12 MB limit.";

    try {
        const fileName = resolveFilename(req);
        if (!fileName) {
            return res.status(400).json({
                success: false,
                error: "Missing filename. Provide ?filename=... or X-Image-Original-Name header.",
            });
        }

        const buffer = await readRequestBuffer(req, maxBytes, tooLargeMessage);
        if (isStandardScope) {
            const safety = await checkImageBufferSafety(
                buffer,
                guessImageMimeType(fileName, req.headers["content-type"]),
            );
            if ("error" in safety) {
                return res.status(400).json({
                    success: false,
                    error: safety.error,
                });
            }
        }

        const stored = await storeAssetPreviewImage({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });
        const path = stored.previewUrl ?? "";
        if (!path) {
            throw new Error("Image storage did not return a public path.");
        }

        return res.json({
            success: true,
            file: {
                id: stored.id,
                url: path.startsWith("/api/media/") ? signMediaPath(path) : path,
                path,
                fileName: stored.fileName,
                originalName: stored.originalName,
                size: stored.size,
                mimeType: stored.mimeType,
            },
        });
    } catch (error) {
        if (error instanceof AssetStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
                limits: {
                    maxBytes,
                    allowedExtensions: getAllowedAssetPreviewExtensions(),
                },
            });
        }

        console.error("Image import failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process image upload.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const publicPath =
        typeof req.body?.path === "string" ? req.body.path : req.body?.url;
    if (
        typeof publicPath === "string" &&
        (await isOwnedMediaReferenceInUse(session.user.id, publicPath))
    ) {
        return res.status(409).json({
            success: false,
            error: "This image is used by saved content and cannot be removed here.",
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
        return res.status(500).json({ success: false, error: "Failed to remove image." });
    }
}
