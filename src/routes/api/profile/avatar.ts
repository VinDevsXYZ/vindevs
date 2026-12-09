import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import {
    AssetStorageError,
    getAllowedAssetPreviewExtensions,
    getAssetPreviewLimitBytes,
    storeAssetPreviewImage,
} from "@/services/AssetMarketplaceService/storage";

// Profile picture endpoint, mirrors /api/profile/banner (upload + link paths)
// but writes UserProfile.profileAvatarUrl. Deliberately has NO portfolio-fetch
// path: the profile picture is its own surface, separate from the portfolio
// and from the Discord avatar (which remains the default until one is set).

const IMAGE_CONTENT_TYPES = new Map<string, string>([
    ["image/png", ".png"],
    ["image/jpeg", ".jpg"],
    ["image/jpg", ".jpg"],
    ["image/webp", ".webp"],
    ["image/gif", ".gif"],
]);

const readRequestBuffer = async (req: Request): Promise<Buffer> => {
    if (req.body && Buffer.isBuffer(req.body)) {
        return req.body;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks);
};

const resolveUploadName = (req: Request) => {
    const queryName =
        typeof req.query.filename === "string" ? req.query.filename : "";
    const headerName = req.headers["x-banner-original-name"];
    const rawName =
        queryName ||
        (Array.isArray(headerName)
            ? headerName[0]
            : typeof headerName === "string"
              ? headerName
              : "");
    if (rawName) return rawName;

    const contentType = String(req.headers["content-type"] ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
    const extension = IMAGE_CONTENT_TYPES.get(contentType) ?? ".png";
    return `profile-avatar${extension}`;
};

const isImageUpload = (req: Request) => {
    const action =
        typeof req.query.action === "string" ? req.query.action : req.body?.action;
    const contentType = String(req.headers["content-type"] ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
    return action === "upload" || IMAGE_CONTENT_TYPES.has(contentType);
};

const normalizeAvatarUrl = (value: unknown) => {
    const raw = typeof value === "string" ? value.trim().slice(0, 700) : "";
    if (!raw) return null;
    if (raw.startsWith("/api/media/") || raw.startsWith("/assets/")) return raw;
    try {
        const url = new URL(raw);
        if (url.protocol !== "https:" && url.protocol !== "http:") return null;
        return url.toString();
    } catch {
        return null;
    }
};

const isImageLikeUrl = (value: string | null) => {
    if (!value) return false;
    const clean = value.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
    if (clean.startsWith("/api/media/assets/previews/")) return true;
    if (clean.startsWith("/assets/")) return true;
    return /\.(png|jpe?g|webp|gif|avif)$/i.test(clean);
};

const persistAvatarUrl = async (userId: string, avatarUrl: string) =>
    Prisma.userProfile.upsert({
        where: { discordId: userId },
        create: { discordId: userId, profileAvatarUrl: avatarUrl },
        update: { profileAvatarUrl: avatarUrl },
    });

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    try {
        if (isImageUpload(req)) {
            const buffer = await readRequestBuffer(req);
            const stored = await storeAssetPreviewImage({
                userId: session.user.id,
                buffer,
                originalName: resolveUploadName(req),
            });
            const uploadedUrl = stored.previewUrl ?? "";
            if (!uploadedUrl) {
                return res.status(500).json({
                    success: false,
                    error: "Picture uploaded, but no public image URL was created.",
                });
            }
            await persistAvatarUrl(session.user.id, uploadedUrl);
            return res.json({
                success: true,
                avatarUrl: uploadedUrl,
                source: "upload",
            });
        }

        // Clearing restores the Discord avatar default.
        const action =
            typeof req.body?.action === "string" ? req.body.action : "";
        if (action === "clear" || req.body?.avatarUrl === "") {
            await Prisma.userProfile.upsert({
                where: { discordId: session.user.id },
                create: { discordId: session.user.id, profileAvatarUrl: null },
                update: { profileAvatarUrl: null },
            });
            return res.json({ success: true, avatarUrl: null, source: "clear" });
        }

        const requestedUrl = normalizeAvatarUrl(req.body?.avatarUrl);
        if (!requestedUrl || !isImageLikeUrl(requestedUrl)) {
            return res.status(400).json({
                success: false,
                error: "Enter a direct image URL or upload an image file.",
            });
        }
        await persistAvatarUrl(session.user.id, requestedUrl);
        return res.json({ success: true, avatarUrl: requestedUrl, source: "link" });
    } catch (error) {
        if (error instanceof AssetStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
                limits: {
                    maxBytes: getAssetPreviewLimitBytes(),
                    allowedExtensions: getAllowedAssetPreviewExtensions(),
                },
            });
        }
        console.error("Failed to update profile picture:", error);
        return res
            .status(500)
            .json({ success: false, error: "Failed to update profile picture." });
    }
}
