import path from "path";
import { customAlphabet } from "nanoid";
import { User } from "discord.js";
import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import {
    buildR2Key,
    isR2Configured,
    putR2Object,
} from "@/services/StorageService/r2";

const AVATAR_PREFIX = "avatars";
const MAX_AVATAR_BYTES = 8 * 1024 * 1024;
const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const IMAGE_TYPES = new Map<string, string>([
    ["image/png", ".png"],
    ["image/jpeg", ".jpg"],
    ["image/jpg", ".jpg"],
    ["image/webp", ".webp"],
    ["image/gif", ".gif"],
]);

const generateId = customAlphabet("1234567890abcdefghijklmnopqrstuvwxyz", 18);

const toAbsoluteUrl = (value: string) => {
    const base = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    if (/^https?:\/\//i.test(value)) return value;
    return `${base}${value.startsWith("/") ? "" : "/"}${value}`;
};

const buildAvatarPublicPath = (userId: string, fileName: string) =>
    `/api/media/avatars/${encodeURIComponent(userId)}/${encodeURIComponent(fileName)}`;

const resolveExtension = (url: URL, contentType: string | null) => {
    const ext = path.extname(url.pathname || "").toLowerCase();
    if (ext && Array.from(IMAGE_TYPES.values()).includes(ext)) return ext;
    const mime = contentType ? contentType.split(";")[0]!.trim() : "";
    return IMAGE_TYPES.get(mime) ?? null;
};

const persistAvatarUrl = async (userId: string, avatarUrl: string) => {
    if (!isR2Configured()) return avatarUrl;

    let parsed: URL;
    try {
        parsed = new URL(avatarUrl);
    } catch {
        return avatarUrl;
    }

    if (!ALLOWED_HOSTS.has(parsed.hostname)) return avatarUrl;

    const response = await fetch(parsed.toString(), {
        headers: { "User-Agent": "VinDevs-Avatar-Snapshot/1.0" },
    });
    if (!response.ok) return avatarUrl;

    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_AVATAR_BYTES) {
        return avatarUrl;
    }

    const contentType = response.headers.get("content-type");
    const ext = resolveExtension(parsed, contentType);
    if (!ext) return avatarUrl;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_AVATAR_BYTES) return avatarUrl;

    const fileName = `${generateId()}${ext}`;
    const key = buildR2Key(AVATAR_PREFIX, userId, fileName);
    await putR2Object({
        key,
        body: buffer,
        contentType: contentType ?? undefined,
        cacheControl: "public, max-age=31536000, immutable",
    });

    return toAbsoluteUrl(buildAvatarPublicPath(userId, fileName));
};

export const captureUserIdentitySnapshot = async (user: User) => {
    const avatarUrl = user.displayAvatarURL({
        extension: "png",
        size: 256,
        forceStatic: false,
    });
    const hostedAvatarUrl = await persistAvatarUrl(user.id, avatarUrl).catch(
        () => avatarUrl
    );

    return Prisma.userIdentitySnapshot.create({
        data: {
            userId: user.id,
            username: user.username,
            avatarUrl: hostedAvatarUrl,
        },
    });
};

export const findIdentitySnapshotNear = async (
    userId: string,
    timestampMs: number
) => {
    const upperBound = new Date(timestampMs + 5 * 60 * 1000);
    return Prisma.userIdentitySnapshot.findFirst({
        where: {
            userId,
            capturedAt: { lte: upperBound },
        },
        orderBy: { capturedAt: "desc" },
    });
};

