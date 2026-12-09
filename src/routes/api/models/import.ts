import type { Request, Response } from "express";
import {
    storeModelFile,
    ModelStorageError,
    getAllowedModelExtensions,
    getMaxModelFileBytes,
} from "@/services/ModelService/storage";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { signMediaPath } from "@/services/MediaService/signedUrls";

const STANDARD_FREE_UPLOAD_BYTES = 10 * 1024 * 1024;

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

const readRequestBuffer = async (
    req: Request,
    maxBytes: number,
    tooLargeMessage: string,
): Promise<Buffer> => {
    const declaredLength = Number(req.headers["content-length"] ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await drainRequest(req);
        throw new ModelStorageError(tooLargeMessage, 413);
    }

    if (req.body && Buffer.isBuffer(req.body)) {
        if (req.body.length > maxBytes) {
            throw new ModelStorageError(tooLargeMessage, 413);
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
            throw new ModelStorageError(tooLargeMessage, 413);
        }
        chunks.push(part);
    }
    return Buffer.concat(chunks);
};

const resolveFilename = (req: Request) => {
    const queryName =
        typeof req.query.filename === "string" ? req.query.filename : null;
    if (queryName) return queryName;

    const headerName = req.headers["x-model-original-name"];
    if (Array.isArray(headerName)) {
        return headerName[0];
    }
    if (typeof headerName === "string") {
        return headerName;
    }

    return null;
};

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
        : getMaxModelFileBytes();
    const tooLargeMessage = isStandardScope
        ? "3D models over 10 MB require 500 MB Storage Pro or an external model link."
        : "Model exceeds 25 MB limit.";

    try {
        const fileName = resolveFilename(req);
        if (!fileName) {
            return res.status(400).json({
                success: false,
                error: "Missing filename. Provide ?filename=... or X-Model-Original-Name header.",
            });
        }

        const buffer = await readRequestBuffer(req, maxBytes, tooLargeMessage);
        const stored = await storeModelFile({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });

        const publicPath = stored.publicPath;
        const signedUrl = publicPath.startsWith("/api/media/")
            ? signMediaPath(publicPath)
            : publicPath;

        return res.json({
            success: true,
            file: {
                id: stored.id,
                url: signedUrl,
                path: publicPath,
                fileName: stored.fileName,
                originalName: stored.originalName,
                size: stored.size,
                mimeType: stored.mimeType,
            },
        });
    } catch (error) {
        if (error instanceof ModelStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
                limits: {
                    maxBytes,
                    allowedExtensions: getAllowedModelExtensions(),
                },
            });
        }

        console.error("Model import failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process model upload.",
        });
    }
}
