import type { Request, Response } from "express";
import Configuration from "@/Configuration";
import path from "path";
import fs from "fs";
import { promisify } from "util";
import { pipeline } from "stream";
import { createHash } from "crypto";

const streamPipeline = promisify(pipeline);

const getMimeType = (file: string) => {
    const ext = path.extname(file).toLowerCase();
    switch (ext) {
        case ".glb":
            return "model/gltf-binary";
        case ".gltf":
            return "model/gltf+json";
        case ".fbx":
            return "application/octet-stream";
        case ".obj":
            return "model/obj";
        case ".mtl":
            return "text/plain";
        default:
            return "application/octet-stream";
    }
};

const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const MAX_CONTENT_LENGTH = 25 * 1024 * 1024; // 25 MB safeguard
const CACHE_DIR = path.resolve("data/models/cache");

const ensureCacheDir = async () => {
    await fs.promises.mkdir(CACHE_DIR, { recursive: true });
};

export async function GET(req: Request, res: Response) {
    try {
        const src = req.query.src;
        if (!src || typeof src !== "string") {
            return res.status(400).json({
                success: false,
                error: "Missing src parameter.",
            });
        }

        const decoded = decodeURIComponent(src);
        let url: URL;
        try {
            url = new URL(decoded);
        } catch {
            return res.status(400).json({
                success: false,
                error: "Invalid URL.",
            });
        }

        if (!ALLOWED_HOSTS.has(url.hostname)) {
            return res.status(403).json({
                success: false,
                error: "Host not permitted.",
            });
        }

        const headers: Record<string, string> = {
            "User-Agent": "VinDevs-Portfolio-Proxy/1.0",
        };

        await ensureCacheDir();
        const hash = createHash("sha1").update(url.toString()).digest("hex");
        const ext = path.extname(url.pathname) || "";
        const cachedName = `${hash}${ext}`;
        const cachedPath = path.join(CACHE_DIR, cachedName);

        const streamLocalFile = async () => {
            res.setHeader("access-control-allow-origin", "*");
            res.setHeader("cache-control", "public, max-age=604800");
            res.setHeader("content-disposition", "inline");
            const mimeType = getMimeType(cachedPath);
            res.setHeader("content-type", mimeType);
            await streamPipeline(fs.createReadStream(cachedPath), res);
        };

        if (fs.existsSync(cachedPath)) {
            return await streamLocalFile();
        }

        const botToken = Configuration.discordApp.bot.clientToken;
        if (botToken && url.hostname.endsWith("discordapp.com")) {
            headers["Authorization"] = `Bot ${botToken}`;
        }

        const upstream = await fetch(url.toString(), {
            headers,
        });

        if (!upstream.ok || !upstream.body) {
            return res.status(upstream.status).json({
                success: false,
                error: `Upstream request failed with status ${upstream.status}.`,
            });
        }

        const chunks: Buffer[] = [];
        let totalSize = 0;
        const reader = upstream.body.getReader();
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            totalSize += chunk.length;
            if (totalSize > MAX_CONTENT_LENGTH) {
                reader.cancel();
                return res.status(413).json({
                    success: false,
                    error: "Asset exceeds maximum supported size.",
                });
            }
            chunks.push(chunk);
        }

        const buffer = Buffer.concat(chunks);
        await fs.promises.writeFile(cachedPath, buffer);

        res.setHeader("access-control-allow-origin", "*");
        res.setHeader("cache-control", "public, max-age=604800");
        res.setHeader("content-disposition", "inline");
        const upstreamType = upstream.headers.get("content-type");
        res.setHeader("content-type", upstreamType ?? getMimeType(cachedPath));
        res.send(buffer);
    } catch (error) {
        console.error("Model proxy failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to fetch remote asset.",
        });
    }
}
