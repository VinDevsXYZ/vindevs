import type { Request, Response } from "express";
import { pipeline } from "stream";
import { promisify } from "util";
import {
    buildR2Key,
    getR2Object,
    isR2Configured,
} from "@/services/StorageService/r2";

const streamPipeline = promisify(pipeline);
const AVATAR_PREFIX = "avatars";

const setStreamHeaders = (
    res: Response,
    contentType?: string,
    cacheControl?: string
) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("cache-control", cacheControl ?? "public, max-age=31536000, immutable");
    res.setHeader("content-disposition", "inline");
    if (contentType) {
        res.setHeader("content-type", contentType);
    }
};

export async function GET(req: Request, res: Response) {
    const userId = req.params.userId;
    const fileName = req.params.file;
    if (!userId || !fileName || !isR2Configured()) {
        return res.status(404).send("Not found.");
    }

    try {
        const key = buildR2Key(AVATAR_PREFIX, userId, fileName);
        const object = await getR2Object(key);
        setStreamHeaders(res, object.contentType, object.cacheControl);
        await streamPipeline(object.stream, res);
    } catch (error) {
        console.error("Avatar stream failed:", error);
        return res.status(404).send("Not found.");
    }
}

