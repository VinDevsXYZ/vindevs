import path from "path";
import fs from "fs/promises";
import { createReadStream, createWriteStream } from "fs";
import { Transform } from "stream";
import { pipeline } from "stream/promises";
import { customAlphabet } from "nanoid";
import {
    buildR2Key,
    deleteR2Object,
    isR2Configured,
    putR2Object,
    putR2Stream,
} from "@/services/StorageService/r2";
import { getMediaStoragePath } from "@/services/StorageService/mediaPaths";

const ASSET_FILE_EXTENSIONS = new Map<string, string>([
    [".rbxm", "application/octet-stream"],
    [".rbxl", "application/octet-stream"],
    [".zip", "application/zip"],
    [".glb", "model/gltf-binary"],
    [".gltf", "model/gltf+json"],
    [".fbx", "application/octet-stream"],
    [".obj", "model/obj"],
    [".mtl", "text/plain"],
    [".bin", "application/octet-stream"],
]);

const ASSET_PREVIEW_EXTENSIONS = new Map<string, string>([
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".webp", "image/webp"],
    [".gif", "image/gif"],
]);

const ASSET_BASE_BYTES = 500 * 1024 * 1024;
const ASSET_HARD_LIMIT_BYTES = 2 * 1024 * 1024 * 1024;
const ASSET_PREVIEW_LIMIT_BYTES = 12 * 1024 * 1024;
const ASSET_OVERSIZE_FEE_USD = 2.99;

const ASSET_FILES_ROOT = getMediaStoragePath("assets", "files");
const ASSET_PREVIEWS_ROOT = getMediaStoragePath("assets", "previews");
const ASSET_TEMP_ROOT = getMediaStoragePath("tmp", "assets");
const ASSET_FILES_PREFIX = "assets/files";
const ASSET_PREVIEW_PREFIX = "assets/previews";
const ASSET_BUFFER_UPLOAD_MAX_BYTES = 32 * 1024 * 1024;

const generateId = customAlphabet(
    "1234567890This one is my favorite - Gumighijklmnopqrstuvwxyz",
    18
);

export class AssetStorageError extends Error {
    status: number;

    constructor(message: string, status = 400) {
        super(message);
        this.name = "AssetStorageError";
        this.status = status;
    }
}

const ensureDirectory = async (root: string, userId: string) => {
    const userDir = path.join(root, userId);
    await fs.mkdir(userDir, { recursive: true });
    return userDir;
};

const normalizeExtension = (fileName: string | null | undefined) => {
    const ext = path.extname(fileName ?? "").toLowerCase();
    return ext || "";
};

const sanitizeFileName = (fileName: string | null | undefined) =>
    (fileName ?? "asset")
        .replace(/[^a-zA-Z0-9.\-_]+/g, "-")
        .replace(/-+/g, "-")
        .slice(0, 64);

const detectImageMimeType = (buffer: Buffer) => {
    if (
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        )
    ) {
        return "image/png";
    }
    if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
        return "image/jpeg";
    }
    if (
        buffer.length >= 6 &&
        (buffer.subarray(0, 6).toString("ascii") === "GIF87a" ||
            buffer.subarray(0, 6).toString("ascii") === "GIF89a")
    ) {
        return "image/gif";
    }
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }
    return null;
};

export const getAssetOversizeFee = (size: number) => {
    const units = Math.max(0, Math.ceil(size / ASSET_BASE_BYTES) - 1);
    const fee = units > 0 ? Number((units * ASSET_OVERSIZE_FEE_USD).toFixed(2)) : 0;
    return { units, fee };
};

export interface StoredAssetFile {
    id: string;
    fileName: string;
    originalName: string;
    size: number;
    mimeType: string;
    storagePath: string;
    previewUrl?: string | null;
    oversizeUnits: number;
    oversizeFeeUsd: number;
}

export interface StoreAssetStreamOptions {
    userId: string;
    stream: NodeJS.ReadableStream;
    originalName?: string;
    contentLength?: number | null;
}

export interface StoreAssetPreviewOptions {
    userId: string;
    buffer: Buffer;
    originalName?: string;
}

export const getAssetPreviewPublicPath = (userId: string, fileName: string) =>
    `/api/media/assets/previews/${encodeURIComponent(userId)}/${encodeURIComponent(fileName)}`;

export const getAssetPreviewMimeType = (fileName: string) => {
    const ext = normalizeExtension(fileName);
    return ASSET_PREVIEW_EXTENSIONS.get(ext) ?? "image/png";
};

export const storeAssetFileStream = async ({
    userId,
    stream,
    originalName,
    contentLength,
}: StoreAssetStreamOptions): Promise<StoredAssetFile> => {
    if (!userId) {
        throw new AssetStorageError("User identifier missing.", 401);
    }

    const safeOriginal = sanitizeFileName(originalName);
    const ext = normalizeExtension(safeOriginal);
    if (!ext) {
        throw new AssetStorageError(
            "Missing file extension. Supported: .rbxm, .rbxl, .zip, .glb, .gltf, .fbx, .obj."
        );
    }
    if (!ASSET_FILE_EXTENSIONS.has(ext)) {
        throw new AssetStorageError(
            "Unsupported asset file type. Supported: .rbxm, .rbxl, .zip, .glb, .gltf, .fbx, .obj."
        );
    }

    if (typeof contentLength === "number" && contentLength > ASSET_HARD_LIMIT_BYTES) {
        throw new AssetStorageError("Asset exceeds 2 GB hard limit.", 413);
    }
    if (typeof contentLength === "number" && contentLength <= 0) {
        throw new AssetStorageError("Asset files cannot be empty.");
    }

    const mimeType = ASSET_FILE_EXTENSIONS.get(ext) ?? "application/octet-stream";
    const fileId = generateId();
    const fileName = `${fileId}${ext}`;
    let bytes = 0;
    let sizeLocked = false;
    const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            if (!sizeLocked) {
                bytes += chunk.length;
                if (bytes > ASSET_HARD_LIMIT_BYTES) {
                    sizeLocked = true;
                    callback(new AssetStorageError("Asset exceeds 2 GB hard limit.", 413));
                    return;
                }
            }
            callback(null, chunk);
        },
    });

    if (isR2Configured()) {
        const tempDir = await ensureDirectory(ASSET_TEMP_ROOT, userId);
        const tempPath = path.join(tempDir, fileName);
        try {
            await pipeline(stream, counter, createWriteStream(tempPath));

            const finalSize = bytes;
            if (finalSize <= 0) {
                throw new AssetStorageError("Asset files cannot be empty.");
            }
            const key = buildR2Key(ASSET_FILES_PREFIX, userId, fileName);
            if (finalSize <= ASSET_BUFFER_UPLOAD_MAX_BYTES) {
                const buffer = await fs.readFile(tempPath);
                await putR2Object({
                    key,
                    body: buffer,
                    contentType: mimeType,
                    cacheControl: "private, max-age=0",
                });
            } else {
                await putR2Stream({
                    key,
                    body: createReadStream(tempPath),
                    contentType: mimeType,
                    cacheControl: "private, max-age=0",
                    contentLength: finalSize,
                });
            }

            await fs.unlink(tempPath);

            const oversize = getAssetOversizeFee(finalSize);
            return {
                id: fileId,
                fileName,
                originalName: safeOriginal,
                size: finalSize,
                mimeType,
                storagePath: `r2://${key}`,
                oversizeUnits: oversize.units,
                oversizeFeeUsd: oversize.fee,
            };
        } catch (error) {
            try {
                await fs.unlink(tempPath);
            } catch {
                // ignore cleanup failures
            }
            throw error;
        }
    }

    const userDir = await ensureDirectory(ASSET_FILES_ROOT, userId);
    const absolutePath = path.join(userDir, fileName);
    await pipeline(stream, counter, createWriteStream(absolutePath));

    const finalSize = bytes;
    if (finalSize <= 0) {
        throw new AssetStorageError("Asset files cannot be empty.");
    }
    const oversize = getAssetOversizeFee(finalSize);
    return {
        id: fileId,
        fileName,
        originalName: safeOriginal,
        size: finalSize,
        mimeType,
        storagePath: absolutePath,
        oversizeUnits: oversize.units,
        oversizeFeeUsd: oversize.fee,
    };
};

export const storeAssetPreviewImage = async ({
    userId,
    buffer,
    originalName,
}: StoreAssetPreviewOptions): Promise<StoredAssetFile> => {
    if (!userId) {
        throw new AssetStorageError("User identifier missing.", 401);
    }
    if (!buffer?.length) {
        throw new AssetStorageError("No file data received.");
    }
    if (buffer.length > ASSET_PREVIEW_LIMIT_BYTES) {
        throw new AssetStorageError("Preview image exceeds 12 MB limit.");
    }

    const safeOriginal = sanitizeFileName(originalName ?? "preview");
    const ext = normalizeExtension(safeOriginal);
    if (!ext) {
        throw new AssetStorageError(
            "Missing file extension. Supported: .png, .jpg, .jpeg, .webp, .gif."
        );
    }
    if (!ASSET_PREVIEW_EXTENSIONS.has(ext)) {
        throw new AssetStorageError(
            "Unsupported preview format. Supported: .png, .jpg, .jpeg, .webp, .gif."
        );
    }

    const mimeType = ASSET_PREVIEW_EXTENSIONS.get(ext) ?? "image/png";
    const detectedMimeType = detectImageMimeType(buffer);
    if (!detectedMimeType || detectedMimeType !== mimeType) {
        throw new AssetStorageError(
            "File contents do not match the selected image format."
        );
    }
    const fileId = generateId();
    const fileName = `${fileId}${ext}`;

    if (isR2Configured()) {
        const key = buildR2Key(ASSET_PREVIEW_PREFIX, userId, fileName);
        await putR2Object({
            key,
            body: buffer,
            contentType: mimeType,
            cacheControl: "public, max-age=604800",
        });
        return {
            id: fileId,
            fileName,
            originalName: safeOriginal,
            size: buffer.length,
            mimeType,
            storagePath: `r2://${key}`,
            previewUrl: getAssetPreviewPublicPath(userId, fileName),
            oversizeUnits: 0,
            oversizeFeeUsd: 0,
        };
    }

    const userDir = await ensureDirectory(ASSET_PREVIEWS_ROOT, userId);
    const absolutePath = path.join(userDir, fileName);
    await fs.writeFile(absolutePath, buffer);

    return {
        id: fileId,
        fileName,
        originalName: safeOriginal,
        size: buffer.length,
        mimeType,
        storagePath: absolutePath,
        previewUrl: getAssetPreviewPublicPath(userId, fileName),
        oversizeUnits: 0,
        oversizeFeeUsd: 0,
    };
};

export const getAllowedAssetFileExtensions = () =>
    Array.from(ASSET_FILE_EXTENSIONS.keys());
export const getAllowedAssetPreviewExtensions = () =>
    Array.from(ASSET_PREVIEW_EXTENSIONS.keys());
export const getAssetBaseSizeBytes = () => ASSET_BASE_BYTES;
export const getAssetPreviewLimitBytes = () => ASSET_PREVIEW_LIMIT_BYTES;

export const deleteOwnedAssetUpload = async ({
    userId,
    storagePath,
    publicPath,
}: {
    userId: string;
    storagePath?: string | null;
    publicPath?: string | null;
}) => {
    const encodedUserId = encodeURIComponent(userId);
    const previewPrefix = `/api/media/assets/previews/${encodedUserId}/`;
    let resolvedStoragePath = storagePath?.trim() || "";

    if (!resolvedStoragePath && publicPath?.startsWith(previewPrefix)) {
        const fileName = decodeURIComponent(publicPath.slice(previewPrefix.length).split("?")[0]);
        resolvedStoragePath = isR2Configured()
            ? `r2://${buildR2Key(ASSET_PREVIEW_PREFIX, userId, fileName)}`
            : path.join(ASSET_PREVIEWS_ROOT, userId, fileName);
    }

    if (resolvedStoragePath.startsWith("r2://")) {
        const key = resolvedStoragePath.slice(5);
        const allowedPrefixes = [
            buildR2Key(ASSET_FILES_PREFIX, userId),
            buildR2Key(ASSET_PREVIEW_PREFIX, userId),
        ];
        if (!allowedPrefixes.some((prefix) => key.startsWith(`${prefix}/`))) {
            throw new AssetStorageError("Upload does not belong to this account.", 403);
        }
        await deleteR2Object(key);
        return true;
    }

    if (!resolvedStoragePath) {
        throw new AssetStorageError("Missing upload reference.");
    }
    const candidate = path.resolve(resolvedStoragePath);
    const allowedRoots = [
        path.resolve(ASSET_FILES_ROOT, userId),
        path.resolve(ASSET_PREVIEWS_ROOT, userId),
    ];
    if (!allowedRoots.some((root) => candidate.startsWith(`${root}${path.sep}`))) {
        throw new AssetStorageError("Upload does not belong to this account.", 403);
    }
    await fs.unlink(candidate).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
    });
    return true;
};
