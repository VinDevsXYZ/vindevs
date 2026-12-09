import type { Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIME_EXTENSIONS: Record<string, string> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/avif": ".avif",
};

const readLimitedBuffer = async (req: Request, maxBytes: number) => {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
        const buffer =
            typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk);
        total += buffer.length;
        if (total > maxBytes) {
            throw new Error("too_large");
        }
        chunks.push(buffer);
    }
    return Buffer.concat(chunks);
};

const resolveFileName = (req: Request) => {
    const header = req.headers["x-community-image-name"];
    const raw = Array.isArray(header) ? header[0] : header;
    return (
        String(raw ?? "community-improvement")
            .replace(/[^\w.\- ]+/g, "")
            .trim()
            .slice(0, 120) || "community-improvement"
    );
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Sign in to attach screenshots.",
        });
    }

    const mimeType = String(req.headers["content-type"] ?? "")
        .split(";")[0]
        .toLowerCase();
    const extension = MIME_EXTENSIONS[mimeType];
    if (!extension) {
        return res.status(400).json({
            success: false,
            error: "Attach PNG, JPG, GIF, WebP, or AVIF images.",
        });
    }

    try {
        const buffer = await readLimitedBuffer(req, MAX_IMAGE_BYTES);
        if (!buffer.length) {
            return res.status(400).json({
                success: false,
                error: "Image file is empty.",
            });
        }

        const originalName = resolveFileName(req);
        const uploadId = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`;
        const safeUserId = session.user.id.replace(/[^\w-]/g, "");
        const directory = path.resolve(
            "public/uploads/community-improvements",
            safeUserId
        );
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(path.join(directory, uploadId), buffer);

        const url = `/uploads/community-improvements/${encodeURIComponent(
            safeUserId
        )}/${encodeURIComponent(uploadId)}`;
        return res.json({
            success: true,
            attachment: {
                kind: "image",
                url,
                name: originalName,
                mimeType,
                size: buffer.length,
            },
            limits: {
                maxBytes: MAX_IMAGE_BYTES,
            },
        });
    } catch (error) {
        if (error instanceof Error && error.message === "too_large") {
            return res.status(413).json({
                success: false,
                error: "Screenshots must be 8 MB or smaller.",
                limits: { maxBytes: MAX_IMAGE_BYTES },
            });
        }
        return res.status(500).json({
            success: false,
            error: "Unable to upload screenshot.",
        });
    }
}
