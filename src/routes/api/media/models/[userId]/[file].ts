import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { pipeline } from "stream";
import { promisify } from "util";
import {
    buildR2Key,
    getR2Object,
    isR2Configured,
} from "@/services/StorageService/r2";
import { getModelMimeType } from "@/services/ModelService/storage";
import { verifyMediaSignature } from "@/services/MediaService/signedUrls";
import { getMediaStoragePath } from "@/services/StorageService/mediaPaths";

const streamPipeline = promisify(pipeline);
const MODELS_ROOT = getMediaStoragePath("models");
const LEGACY_MODELS_ROOT = path.resolve("data/models/uploads");
const MODELS_PREFIX = "models";

const getQueryValue = (value: unknown) =>
    Array.isArray(value) ? value[0] : value;

const setStreamHeaders = (
    res: Response,
    contentType: string,
    cacheControl?: string
) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("cache-control", cacheControl ?? "public, max-age=604800");
    res.setHeader("content-disposition", "inline");
    res.setHeader("content-type", contentType);
};

export async function GET(req: Request, res: Response) {
    const userId = req.params.userId;
    const fileName = req.params.file;
    if (!userId || !fileName) {
        return res.status(404).send("Not found.");
    }

    const signature = getQueryValue(req.query.signature);
    const expires = getQueryValue(req.query.expires);
    if (
        typeof signature !== "string" ||
        typeof expires !== "string" ||
        !verifyMediaSignature(req.path, expires, signature)
    ) {
        return res.status(403).send("Access denied.");
    }

    try {
        if (isR2Configured()) {
            const key = buildR2Key(MODELS_PREFIX, userId, fileName);
            const object = await getR2Object(key);
            const contentType = object.contentType ?? getModelMimeType(fileName);
            setStreamHeaders(res, contentType, object.cacheControl);
            await streamPipeline(object.stream, res);
            return;
        }

        const primaryPath = path.join(MODELS_ROOT, userId, fileName);
        const localPath = fs.existsSync(primaryPath)
            ? primaryPath
            : path.join(LEGACY_MODELS_ROOT, userId, fileName);
        if (!fs.existsSync(localPath)) {
            return res.status(404).send("Not found.");
        }
        const contentType = getModelMimeType(fileName);
        setStreamHeaders(res, contentType);
        await streamPipeline(fs.createReadStream(localPath), res);
    } catch (error) {
        console.error("Model stream failed:", error);
        return res.status(500).send("Failed to stream model.");
    }
}
