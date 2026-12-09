import path from "path";
import fs from "fs/promises";
import { customAlphabet } from "nanoid";
import {
    buildR2Key,
    isR2Configured,
    putR2Object,
} from "@/services/StorageService/r2";
import { getMediaStoragePath } from "@/services/StorageService/mediaPaths";

const MODEL_EXTENSIONS = new Map<string, string>([
    [".glb", "model/gltf-binary"],
    [".gltf", "model/gltf+json"],
    [".fbx", "application/octet-stream"],
    [".obj", "model/obj"],
    [".mtl", "text/plain"],
    [".bin", "application/octet-stream"],
    [".stl", "model/stl"],
    [".ply", "application/octet-stream"],
]);

const DOCUMENT_EXTENSIONS = new Map<string, string>([
    [".pdf", "application/pdf"],
    [".doc", "application/msword"],
    [
        ".docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    [".ppt", "application/vnd.ms-powerpoint"],
    [
        ".pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    [".txt", "text/plain"],
    [".md", "text/markdown"],
    [".markdown", "text/markdown"],
    [".rtf", "application/rtf"],
    [".zip", "application/zip"],
    [".rar", "application/vnd.rar"],
    [".7z", "application/x-7z-compressed"],
    [".json", "application/json"],
    [".csv", "text/csv"],
    [".lua", "text/plain"],
    [".rbxl", "application/octet-stream"],
    [".rbxlx", "application/xml"],
    [".rbxm", "application/octet-stream"],
    [".rbxmx", "application/xml"],
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".webp", "image/webp"],
    [".gif", "image/gif"],
    // Protected Deal deliverables: source-file formats developers hand over.
    [".blend", "application/octet-stream"],
    [".psd", "image/vnd.adobe.photoshop"],
    [".ai", "application/postscript"],
]);

const AUDIO_EXTENSIONS = new Map<string, string>([
    [".mp3", "audio/mpeg"],
    [".wav", "audio/wav"],
    [".ogg", "audio/ogg"],
    [".oga", "audio/ogg"],
    [".webm", "audio/webm"],
    [".weba", "audio/webm"],
    [".m4a", "audio/mp4"],
    [".aac", "audio/aac"],
    [".flac", "audio/flac"],
]);

const MAX_MODEL_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_DOCUMENT_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_AUDIO_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MODELS_ROOT = getMediaStoragePath("models");
const DOCUMENTS_ROOT = getMediaStoragePath("documents");
const AUDIO_ROOT = getMediaStoragePath("audio");
const MODELS_PREFIX = "models";
const DOCUMENTS_PREFIX = "documents";
const AUDIO_PREFIX = "audio";
const generateId = customAlphabet(
    "1234567890This one is my favorite - Gumighijklmnopqrstuvwxyz",
    18,
);

export class ModelStorageError extends Error {
    status: number;

    constructor(message: string, status = 400) {
        super(message);
        this.name = "ModelStorageError";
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
    (fileName ?? "model")
        .replace(/[^a-zA-Z0-9.\-_]+/g, "-")
        .replace(/-+/g, "-")
        .slice(0, 64);

export interface StoreModelOptions {
    userId: string;
    buffer: Buffer;
    originalName?: string;
}

export interface StoredPortfolioFile {
    id: string;
    fileName: string;
    originalName: string;
    size: number;
    mimeType: string;
    absolutePath: string;
    relativePath: string;
    publicPath: string;
}

const getPublicPath = (base: string, userId: string, fileName: string) =>
    `/${base}/${encodeURIComponent(userId)}/${encodeURIComponent(fileName)}`;

export const getModelPublicPath = (userId: string, fileName: string) =>
    isR2Configured()
        ? getPublicPath("api/media/models", userId, fileName)
        : getPublicPath("media/models", userId, fileName);

export const getDocumentPublicPath = (userId: string, fileName: string) =>
    isR2Configured()
        ? getPublicPath("api/media/documents", userId, fileName)
        : getPublicPath("media/documents", userId, fileName);

export const getAudioPublicPath = (userId: string, fileName: string) =>
    isR2Configured()
        ? getPublicPath("api/media/audio", userId, fileName)
        : getPublicPath("media/audio", userId, fileName);

export const getModelMimeType = (fileName: string) => {
    const ext = normalizeExtension(fileName);
    return MODEL_EXTENSIONS.get(ext) ?? "application/octet-stream";
};

export const getDocumentMimeType = (fileName: string) => {
    const ext = normalizeExtension(fileName);
    return DOCUMENT_EXTENSIONS.get(ext) ?? "application/octet-stream";
};

export const getAudioMimeType = (fileName: string) => {
    const ext = normalizeExtension(fileName);
    return AUDIO_EXTENSIONS.get(ext) ?? "audio/mpeg";
};

export const storeModelFile = async ({
    userId,
    buffer,
    originalName,
}: StoreModelOptions): Promise<StoredPortfolioFile> => {
    if (!userId) {
        throw new ModelStorageError("User identifier missing.", 401);
    }

    if (!buffer?.length) {
        throw new ModelStorageError("No file data received.");
    }

    if (buffer.length > MAX_MODEL_FILE_BYTES) {
        throw new ModelStorageError("Model exceeds 25 MB limit.");
    }

    const safeOriginal = sanitizeFileName(originalName);
    const ext = normalizeExtension(safeOriginal);

    if (!ext) {
        throw new ModelStorageError(
            "Missing file extension. Supported: .glb, .gltf, .fbx, .obj, .mtl, .bin, .stl, .ply.",
        );
    }

    const mimeType = MODEL_EXTENSIONS.get(ext) ?? "application/octet-stream";

    if (!MODEL_EXTENSIONS.has(ext)) {
        throw new ModelStorageError(
            "Unsupported model format. Supported: .glb, .gltf, .fbx, .obj, .mtl, .bin, .stl, .ply.",
        );
    }

    const fileId = generateId();
    const fileName = `${fileId}${ext}`;

    if (isR2Configured()) {
        const key = buildR2Key(MODELS_PREFIX, userId, fileName);
        await putR2Object({
            key,
            body: buffer,
            contentType: mimeType,
            cacheControl: "public, max-age=604800",
        });
        const location = `r2://${key}`;
        return {
            id: fileId,
            fileName,
            originalName: safeOriginal,
            size: buffer.length,
            mimeType,
            absolutePath: location,
            relativePath: location,
            publicPath: getModelPublicPath(userId, fileName),
        };
    }

    const userDir = await ensureDirectory(MODELS_ROOT, userId);
    const absolutePath = path.join(userDir, fileName);

    await fs.writeFile(absolutePath, buffer);

    const relativePath = path
        .relative(path.resolve("."), absolutePath)
        .replace(/\\/g, "/");

    return {
        id: fileId,
        fileName,
        originalName: safeOriginal,
        size: buffer.length,
        mimeType,
        absolutePath,
        relativePath,
        publicPath: getModelPublicPath(userId, fileName),
    };
};

export const storeDocumentFile = async ({
    userId,
    buffer,
    originalName,
}: StoreModelOptions): Promise<StoredPortfolioFile> => {
    if (!userId) {
        throw new ModelStorageError("User identifier missing.", 401);
    }

    if (!buffer?.length) {
        throw new ModelStorageError("No file data received.");
    }

    if (buffer.length > MAX_DOCUMENT_FILE_BYTES) {
        throw new ModelStorageError("Document exceeds 20 MB limit.");
    }

    const safeOriginal = sanitizeFileName(originalName ?? "document");
    const ext = normalizeExtension(safeOriginal);
    const supportedExtensions = Array.from(DOCUMENT_EXTENSIONS.keys()).join(
        ", ",
    );

    if (!ext) {
        throw new ModelStorageError(
            `Missing file extension. Supported: ${supportedExtensions}.`,
        );
    }

    if (!DOCUMENT_EXTENSIONS.has(ext)) {
        throw new ModelStorageError(
            `Unsupported document format. Supported: ${supportedExtensions}.`,
        );
    }

    const mimeType = DOCUMENT_EXTENSIONS.get(ext) ?? "application/octet-stream";
    const fileId = generateId();
    const fileName = `${fileId}${ext}`;

    if (isR2Configured()) {
        const key = buildR2Key(DOCUMENTS_PREFIX, userId, fileName);
        await putR2Object({
            key,
            body: buffer,
            contentType: mimeType,
            cacheControl: "private, max-age=0",
        });
        const location = `r2://${key}`;
        return {
            id: fileId,
            fileName,
            originalName: safeOriginal,
            size: buffer.length,
            mimeType,
            absolutePath: location,
            relativePath: location,
            publicPath: getDocumentPublicPath(userId, fileName),
        };
    }
    const userDir = await ensureDirectory(DOCUMENTS_ROOT, userId);
    const absolutePath = path.join(userDir, fileName);

    await fs.writeFile(absolutePath, buffer);

    const relativePath = path
        .relative(path.resolve("."), absolutePath)
        .replace(/\\/g, "/");

    return {
        id: fileId,
        fileName,
        originalName: safeOriginal,
        size: buffer.length,
        mimeType,
        absolutePath,
        relativePath,
        publicPath: getDocumentPublicPath(userId, fileName),
    };
};

export const storeAudioFile = async ({
    userId,
    buffer,
    originalName,
}: StoreModelOptions): Promise<StoredPortfolioFile> => {
    if (!userId) {
        throw new ModelStorageError("User identifier missing.", 401);
    }

    if (!buffer?.length) {
        throw new ModelStorageError("No file data received.");
    }

    if (buffer.length > MAX_AUDIO_FILE_BYTES) {
        throw new ModelStorageError("Audio exceeds 25 MB limit.");
    }

    const safeOriginal = sanitizeFileName(originalName ?? "audio");
    const ext = normalizeExtension(safeOriginal);

    if (!ext) {
        throw new ModelStorageError(
            "Missing file extension. Supported: .mp3, .wav, .ogg, .oga, .webm, .weba, .m4a, .aac, .flac.",
        );
    }

    if (!AUDIO_EXTENSIONS.has(ext)) {
        throw new ModelStorageError(
            "Unsupported audio format. Supported: .mp3, .wav, .ogg, .oga, .webm, .weba, .m4a, .aac, .flac.",
        );
    }

    const mimeType = AUDIO_EXTENSIONS.get(ext) ?? "audio/mpeg";
    const fileId = generateId();
    const fileName = `${fileId}${ext}`;

    if (isR2Configured()) {
        const key = buildR2Key(AUDIO_PREFIX, userId, fileName);
        await putR2Object({
            key,
            body: buffer,
            contentType: mimeType,
            cacheControl: "public, max-age=604800",
        });
        const location = `r2://${key}`;
        return {
            id: fileId,
            fileName,
            originalName: safeOriginal,
            size: buffer.length,
            mimeType,
            absolutePath: location,
            relativePath: location,
            publicPath: getAudioPublicPath(userId, fileName),
        };
    }

    const userDir = await ensureDirectory(AUDIO_ROOT, userId);
    const absolutePath = path.join(userDir, fileName);

    await fs.writeFile(absolutePath, buffer);

    const relativePath = path
        .relative(path.resolve("."), absolutePath)
        .replace(/\\/g, "/");

    return {
        id: fileId,
        fileName,
        originalName: safeOriginal,
        size: buffer.length,
        mimeType,
        absolutePath,
        relativePath,
        publicPath: getAudioPublicPath(userId, fileName),
    };
};

export const getAllowedModelExtensions = () =>
    Array.from(MODEL_EXTENSIONS.keys());
export const getMaxModelFileBytes = () => MAX_MODEL_FILE_BYTES;
export const getAllowedDocumentExtensions = () =>
    Array.from(DOCUMENT_EXTENSIONS.keys());
export const getMaxDocumentFileBytes = () => MAX_DOCUMENT_FILE_BYTES;
export const getAllowedAudioExtensions = () =>
    Array.from(AUDIO_EXTENSIONS.keys());
export const getMaxAudioFileBytes = () => MAX_AUDIO_FILE_BYTES;
