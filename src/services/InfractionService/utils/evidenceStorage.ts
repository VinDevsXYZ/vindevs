import path from "path";
import { customAlphabet } from "nanoid";
import Configuration from "@/Configuration";
import {
    buildR2Key,
    isR2Configured,
    putR2Object,
} from "@/services/StorageService/r2";

const EVIDENCE_PREFIX = "infractions";
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

const IMAGE_TYPES = new Map<string, string>([
    ["image/png", ".png"],
    ["image/jpeg", ".jpg"],
    ["image/jpg", ".jpg"],
    ["image/webp", ".webp"],
    ["image/gif", ".gif"],
]);

const generateId = customAlphabet(
    "1234567890This one is my favorite - Gumighijklmnopqrstuvwxyz",
    18
);

const toAbsoluteUrl = (value: string) => {
    const base = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    if (value.startsWith("http://") || value.startsWith("https://")) {
        return value;
    }
    return `${base}${value.startsWith("/") ? "" : "/"}${value}`;
};

const isHostedEvidence = (value: string) => {
    const base = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    return (
        value.startsWith("/api/media/evidence/") ||
        value.startsWith(`${base}/api/media/evidence/`)
    );
};

const resolveExtension = (url: URL, contentType: string | null) => {
    const ext = path.extname(url.pathname || "").toLowerCase();
    if (ext && Array.from(IMAGE_TYPES.values()).includes(ext)) {
        return ext;
    }
    const mime = contentType ? contentType.split(";")[0].trim() : "";
    return IMAGE_TYPES.get(mime) ?? null;
};

const buildEvidencePublicPath = (infractionId: string, fileName: string) =>
    `/api/media/evidence/${encodeURIComponent(infractionId)}/${encodeURIComponent(fileName)}`;

const storeEvidenceFromUrl = async (infractionId: string, url: string) => {
    if (!isR2Configured()) {
        return url;
    }
    if (isHostedEvidence(url)) {
        return url;
    }

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return url;
    }

    if (!ALLOWED_HOSTS.has(parsed.hostname)) {
        return url;
    }

    const response = await fetch(parsed.toString(), {
        headers: { "User-Agent": "VinDevs-Evidence-Proxy/1.0" },
    });

    if (!response.ok) {
        return url;
    }

    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_EVIDENCE_BYTES) {
        return url;
    }

    const contentType = response.headers.get("content-type");
    const ext = resolveExtension(parsed, contentType);
    if (!ext) {
        return url;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_EVIDENCE_BYTES) {
        return url;
    }

    const fileName = `${generateId()}${ext}`;
    const key = buildR2Key(EVIDENCE_PREFIX, infractionId, fileName);

    await putR2Object({
        key,
        body: buffer,
        contentType: contentType ?? undefined,
        cacheControl: "public, max-age=604800",
    });

    return toAbsoluteUrl(buildEvidencePublicPath(infractionId, fileName));
};

export const persistInfractionEvidenceAttachments = async ({
    infractionId,
    attachments,
}: {
    infractionId: string;
    attachments: string[];
}) => {
    if (!attachments?.length) return [];
    if (!isR2Configured()) return attachments;

    const results = await Promise.allSettled(
        attachments.map((attachment) =>
            storeEvidenceFromUrl(infractionId, attachment)
        )
    );

    return results.map((result, index) => {
        if (result.status === "fulfilled" && result.value) {
            return result.value;
        }
        return attachments[index];
    });
};
