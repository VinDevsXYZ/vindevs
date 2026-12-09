import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import {
    AssetStorageError,
    getAllowedAssetPreviewExtensions,
    getAssetPreviewLimitBytes,
    storeAssetPreviewImage,
} from "@/services/AssetMarketplaceService/storage";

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
    const queryName = typeof req.query.filename === "string" ? req.query.filename : "";
    const headerName = req.headers["x-banner-original-name"];
    const rawName =
        queryName ||
        (Array.isArray(headerName) ? headerName[0] : typeof headerName === "string" ? headerName : "");
    if (rawName) return rawName;

    const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    const extension = IMAGE_CONTENT_TYPES.get(contentType) ?? ".png";
    return `profile-banner${extension}`;
};

const isImageUpload = (req: Request) => {
    const action = typeof req.query.action === "string" ? req.query.action : req.body?.action;
    const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    return action === "upload" || IMAGE_CONTENT_TYPES.has(contentType);
};

const normalizeBannerUrl = (value: unknown) => {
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

type BannerCandidate = {
    url: string;
    source: "portfolio-thumbnail" | "portfolio-media" | "portfolio-layout";
};

const extractCustomLayoutImageUrls = (customLayout: unknown): string[] => {
    const nodes = (customLayout as { nodes?: unknown })?.nodes;
    if (!Array.isArray(nodes)) return [];
    return nodes
        .map((node) => {
            const entry = node as { type?: unknown; url?: unknown };
            const type = typeof entry.type === "string" ? entry.type.toLowerCase() : "";
            return type === "image" && typeof entry.url === "string" ? entry.url : "";
        })
        .filter(Boolean);
};

const resolvePortfolioBannerCandidate = (
    portfolio: {
        thumbnailUrl?: string | null;
        customLayout?: unknown;
        media?: Array<{ mediaType: string; url: string }>;
    } | null
): BannerCandidate | null => {
    const candidates: BannerCandidate[] = [];
    if (portfolio?.thumbnailUrl) {
        candidates.push({
            url: portfolio.thumbnailUrl,
            source: "portfolio-thumbnail",
        });
    }
    const imageMedia = portfolio?.media?.find((item) => item.mediaType === "IMAGE");
    if (imageMedia?.url) {
        candidates.push({ url: imageMedia.url, source: "portfolio-media" });
    }
    for (const url of extractCustomLayoutImageUrls(portfolio?.customLayout)) {
        candidates.push({ url, source: "portfolio-layout" });
    }

    for (const candidate of candidates) {
        const normalized = normalizeBannerUrl(candidate.url);
        if (normalized && isImageLikeUrl(normalized)) {
            return { ...candidate, url: normalized };
        }
    }
    return null;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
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
                    error: "Banner uploaded, but no public image URL was created.",
                });
            }

            await Prisma.userProfile.upsert({
                where: { discordId: session.user.id },
                create: {
                    discordId: session.user.id,
                    profileBannerUrl: uploadedUrl,
                },
                update: {
                    profileBannerUrl: uploadedUrl,
                },
            });

            return res.json({
                success: true,
                bannerUrl: uploadedUrl,
                source: "upload",
                file: {
                    id: stored.id,
                    fileName: stored.fileName,
                    originalName: stored.originalName,
                    size: stored.size,
                    mimeType: stored.mimeType,
                },
            });
        }

        const action = typeof req.body?.action === "string" ? req.body.action : "set";
        const portfolio = await Prisma.portfolio.findFirst({
            where: { discordId: session.user.id },
            orderBy: [{ isPublic: "desc" }, { updatedAt: "desc" }],
            include: { media: { orderBy: { order: "asc" }, take: 12 } },
        }).catch(() => null);
        const portfolioBanner = resolvePortfolioBannerCandidate(portfolio);

        const requestedUrl =
            action === "fetch"
                ? portfolioBanner?.url ?? null
                : normalizeBannerUrl(req.body?.bannerUrl);

        if (!requestedUrl || !isImageLikeUrl(requestedUrl)) {
            return res.status(400).json({
                success: false,
                error:
                    action === "fetch"
                        ? "No usable image was found in your portfolio thumbnail, gallery, or custom layout."
                        : "Enter a direct image URL or upload an image file.",
            });
        }

        await Prisma.userProfile.upsert({
            where: { discordId: session.user.id },
            create: {
                discordId: session.user.id,
                profileBannerUrl: requestedUrl,
            },
            update: {
                profileBannerUrl: requestedUrl,
            },
        });

        return res.json({
            success: true,
            bannerUrl: requestedUrl,
            source: action === "fetch" ? portfolioBanner?.source ?? "portfolio" : "link",
        });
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

        console.error("Failed to update profile banner:", error);
        return res.status(500).json({ success: false, error: "Failed to update profile banner." });
    }
}
