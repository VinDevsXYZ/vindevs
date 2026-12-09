import type { Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    PUBLIC_HELP_FREE_IMAGE_LIMIT_BYTES,
    PUBLIC_HELP_PREMIUM_IMAGE_LIMIT_BYTES,
} from "@/services/PublicKnowledgeService";
import { isPremiumActive } from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";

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
        const buffer = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk);
        total += buffer.length;
        if (total > maxBytes) {
            throw new Error("too_large");
        }
        chunks.push(buffer);
    }
    return Buffer.concat(chunks);
};

const resolveFileName = (req: Request) => {
    const header = req.headers["x-help-image-name"];
    const raw = Array.isArray(header) ? header[0] : header;
    return String(raw ?? "image").replace(/[^\w.\- ]+/g, "").trim().slice(0, 120) || "image";
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to attach images." });
    }

    const premiumProfile = await Prisma.userProfile.findUnique({
        where: { discordId: session.user.id },
        select: { premiumAccess: true, premiumTier: true, premiumExpiresAt: true },
    }).catch(() => null);
    const premiumActive = isPremiumActive(premiumProfile);
    const maxBytes = premiumActive
        ? PUBLIC_HELP_PREMIUM_IMAGE_LIMIT_BYTES
        : PUBLIC_HELP_FREE_IMAGE_LIMIT_BYTES;

    const mimeType = String(req.headers["content-type"] ?? "").split(";")[0].toLowerCase();
    const extension = MIME_EXTENSIONS[mimeType];
    if (!extension) {
        return res.status(400).json({
            success: false,
            error: "Attach PNG, JPG, GIF, WebP, or AVIF images.",
        });
    }

    try {
        const buffer = await readLimitedBuffer(req, maxBytes);
        if (!buffer.length) {
            return res.status(400).json({ success: false, error: "Image file is empty." });
        }

        const originalName = resolveFileName(req);
        const uploadId = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`;
        const safeUserId = session.user.id.replace(/[^\w-]/g, "");
        const directory = path.resolve("public/uploads/help", safeUserId);
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(path.join(directory, uploadId), buffer);

        const url = `/uploads/help/${encodeURIComponent(safeUserId)}/${encodeURIComponent(uploadId)}`;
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
                freeMaxBytes: PUBLIC_HELP_FREE_IMAGE_LIMIT_BYTES,
                premiumMaxBytes: PUBLIC_HELP_PREMIUM_IMAGE_LIMIT_BYTES,
                premiumActive,
            },
        });
    } catch (error) {
        if (error instanceof Error && error.message === "too_large") {
            return res.status(413).json({
                success: false,
                error: premiumActive
                    ? "Images must be 15 MB or smaller."
                    : "Images over 5 MB need Premium.",
                limits: {
                    freeMaxBytes: PUBLIC_HELP_FREE_IMAGE_LIMIT_BYTES,
                    premiumMaxBytes: PUBLIC_HELP_PREMIUM_IMAGE_LIMIT_BYTES,
                    premiumActive,
                },
            });
        }
        return res.status(500).json({ success: false, error: "Unable to upload image." });
    }
}
