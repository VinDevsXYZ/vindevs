import type { Request, Response } from "express";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
    storeDocumentFile,
    ModelStorageError,
    getAllowedDocumentExtensions,
    getMaxDocumentFileBytes,
} from "@/services/ModelService/storage";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { sanitizeDocumentHtml } from "@/utils/htmlSanitizer";
import { renderUserMarkdown } from "@/utils/markdown";
import * as mammoth from "mammoth";

const execFileAsync = promisify(execFile);
const TEXT_EXTENSIONS = new Set([".txt", ".csv", ".lua", ".rbxlx", ".rbxmx"]);

const readBuffer = async (req: Request): Promise<Buffer> => {
    if (req.body && Buffer.isBuffer(req.body)) {
        return req.body;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks);
};

const resolveFilename = (req: Request) => {
    const queryName = typeof req.query.filename === "string" ? req.query.filename : null;
    if (queryName) return queryName;

    const headerName = req.headers["x-document-original-name"];
    if (Array.isArray(headerName)) {
        return headerName[0];
    }
    if (typeof headerName === "string") {
        return headerName;
    }

    return null;
};

const normalizeImportedText = (value: string) =>
    value
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(/\n{4,}/g, "\n\n\n")
        .trim();

const extractPdfText = async (buffer: Buffer) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "vindevs-doc-import-"));
    const pdfPath = path.join(tmpDir, "import.pdf");
    try {
        await fs.writeFile(pdfPath, buffer);
        const { stdout } = await execFileAsync(
            "pdftotext",
            ["-layout", "-enc", "UTF-8", pdfPath, "-"],
            { maxBuffer: 8 * 1024 * 1024 }
        );
        return normalizeImportedText(stdout);
    } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
    }
};

const decodeRtfHex = (value: string) =>
    value.replace(/\\'([0-9a-fA-F]{2})/g, (_match, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16))
    );

const extractRtfText = (buffer: Buffer) => {
    const raw = decodeRtfHex(buffer.toString("utf8"));
    const text = raw
        .replace(/\\par[d]?/g, "\n")
        .replace(/\\line/g, "\n")
        .replace(/\\tab/g, "\t")
        .replace(/\\[a-zA-Z]+-?\d* ?/g, "")
        .replace(/[{}]/g, "")
        .replace(/[ \t]+\n/g, "\n");
    return normalizeImportedText(text);
};

const extractJsonText = (buffer: Buffer) => {
    const raw = buffer.toString("utf8");
    try {
        return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
        return normalizeImportedText(raw);
    }
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    try {
        const fileName = resolveFilename(req);
        if (!fileName) {
            return res.status(400).json({
                success: false,
                error: "Missing filename. Provide ?filename=... or X-Document-Original-Name header.",
            });
        }

        const buffer = await readBuffer(req);
        const extension = path.extname(fileName).toLowerCase();
        let content: string | null = null;
        let contentFormat: "html" | "text" | null = null;
        let importWarning: string | null = null;

        if (extension === ".docx") {
            const result = await mammoth.convertToHtml({ buffer });
            // Sanitize before the client injects this into a contenteditable.
            content = sanitizeDocumentHtml(result.value || "");
            contentFormat = "html";
            if (result.messages.length) {
                importWarning = result.messages
                    .map((message) => message.message)
                    .filter(Boolean)
                    .slice(0, 3)
                    .join(" ");
            }
        } else if (extension === ".pdf") {
            try {
                content = await extractPdfText(buffer);
                contentFormat = "text";
            } catch (error) {
                console.warn("PDF text extraction failed:", error);
                importWarning =
                    "PDF uploaded, but text extraction is unavailable on this server.";
            }
        } else if (extension === ".rtf") {
            content = extractRtfText(buffer);
            contentFormat = "text";
        } else if (extension === ".json") {
            content = extractJsonText(buffer);
            contentFormat = "text";
        } else if (extension === ".md" || extension === ".markdown") {
            const markdown = normalizeImportedText(buffer.toString("utf-8"));
            // renderUserMarkdown is the canonical escape-first converter; its
            // output still runs through the document sanitizer before the
            // client injects it into a contenteditable.
            content = markdown
                ? sanitizeDocumentHtml(renderUserMarkdown(markdown))
                : null;
            contentFormat = "html";
        } else if (TEXT_EXTENSIONS.has(extension)) {
            content = normalizeImportedText(buffer.toString("utf-8"));
            contentFormat = "text";
        } else if ([".doc", ".ppt", ".pptx"].includes(extension)) {
            importWarning =
                "File uploaded. Convert this format to DOCX, PDF, TXT, or RTF to import editable text.";
        }

        if (contentFormat && !content) {
            importWarning =
                importWarning ||
                "File uploaded, but no selectable text was found to import.";
        }

        const stored = await storeDocumentFile({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });
        const signedUrl = stored.publicPath.startsWith("/api/media/documents")
            ? signMediaPath(stored.publicPath)
            : stored.publicPath;

        return res.json({
            success: true,
            file: {
                id: stored.id,
                url: signedUrl,
                path: stored.publicPath,
                fileName: stored.fileName,
                originalName: stored.originalName,
                size: stored.size,
                mimeType: stored.mimeType,
                content,
                contentFormat,
                importWarning,
            },
        });
    } catch (error) {
        if (error instanceof ModelStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
                limits: {
                    maxBytes: getMaxDocumentFileBytes(),
                    allowedExtensions: getAllowedDocumentExtensions(),
                },
            });
        }

        console.error("Document import failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process document upload.",
        });
    }
}
