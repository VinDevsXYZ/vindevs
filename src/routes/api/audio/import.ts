import type { Request, Response } from "express";
import path from "node:path";
import {
    storeAudioFile,
    ModelStorageError,
    getAllowedAudioExtensions,
    getMaxAudioFileBytes,
} from "@/services/ModelService/storage";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { signMediaPath } from "@/services/MediaService/signedUrls";

const readBuffer = async (req: Request): Promise<Buffer> => {
    if (req.body && Buffer.isBuffer(req.body)) {
        return req.body;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks);
};

const resolveFilename = (req: Request) => {
    const queryName = typeof req.query.filename === "string" ? req.query.filename : null;
    if (queryName) return queryName;

    const headerName = req.headers["x-audio-original-name"];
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
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    try {
        const fileName = resolveFilename(req);
        if (!fileName) {
            return res.status(400).json({
                success: false,
                error: "Missing filename. Provide ?filename=... or X-Audio-Original-Name header.",
            });
        }

        const buffer = await readBuffer(req);
        const extension = path.extname(fileName).toLowerCase();
        if (!extension) {
            return res.status(400).json({
                success: false,
                error: "Missing audio extension.",
            });
        }

        const stored = await storeAudioFile({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });
        const signedUrl = stored.publicPath.startsWith("/api/media/audio")
            ? signMediaPath(stored.publicPath)
            : stored.publicPath;

        return res.json({
            success: true,
            file: {
                id: stored.id,
                url: signedUrl,
                path: stored.publicPath,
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
                    maxBytes: getMaxAudioFileBytes(),
                    allowedExtensions: getAllowedAudioExtensions(),
                },
            });
        }

        console.error("Audio import failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process audio upload.",
        });
    }
}
