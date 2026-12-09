import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    ModelStorageError,
    getAllowedDocumentExtensions,
    getMaxDocumentFileBytes,
    storeDocumentFile,
} from "@/services/ModelService/storage";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import { MIDDLEMAN_MAX_UPLOAD_BYTES } from "@/services/MiddlemanService/policy";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";

const resolveHeaderValue = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;

const resolveFileName = (req: Request) => {
    const queryName = typeof req.query.filename === "string" ? req.query.filename.trim() : "";
    if (queryName) return queryName;
    const headerName = resolveHeaderValue(req.headers["x-middleman-filename"]);
    if (typeof headerName === "string" && headerName.trim()) {
        return headerName.trim();
    }
    return "";
};

const readBuffer = async (req: Request) => {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
        const part = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += part.length;
        if (total > MIDDLEMAN_MAX_UPLOAD_BYTES) {
            throw new ModelStorageError(
                `File exceeds ${(MIDDLEMAN_MAX_UPLOAD_BYTES / (1024 * 1024)).toFixed(0)} MB upload limit.`,
                413
            );
        }
        chunks.push(part);
    }
    if (total === 0) {
        throw new ModelStorageError("No file data received.");
    }
    return Buffer.concat(chunks);
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });
    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return res.status(404).json({
            success: false,
            error: "Case not found.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const member = await fetchDiscordMember(session.user.id, caseRecord.guildId);
    const memberRoleIds = member
        ? member.roles.cache.map((role) => role.id)
        : [];
    const access = await resolveStaffAccessSnapshot(session.user.id, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasGuildAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");
    const isDeveloper = caseRecord.developerId === session.user.id;

    if (
        !isSuperuser &&
        !hasGuildAccess &&
        !isDeveloper
    ) {
        return res.status(403).json({
            success: false,
            error: "You are not allowed to upload files for this case.",
        });
    }

    if (!isSuperuser && !hasGuildAccess && !isDeveloper) {
        return res.status(403).json({
            success: false,
            error: "Only the developer can upload delivery files in this room.",
        });
    }

    {
        const dealBlockReason = dealActionBlockReason(caseRecord, "files");
        if (dealBlockReason && !isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const uploaderRole = isDeveloper ? "DEVELOPER" : "MIDDLEMAN";
    const uploaderLabel = isDeveloper ? "developer" : "dispute staff";

    const requestContentType =
        resolveHeaderValue(req.headers["content-type"]) ?? "application/octet-stream";
    const isJsonRequest = requestContentType
        .toLowerCase()
        .includes("application/json");

    if (isJsonRequest) {
        const externalUrl =
            typeof req.body?.externalUrl === "string"
                ? req.body.externalUrl.trim()
                : "";
        const label =
            typeof req.body?.label === "string" ? req.body.label.trim() : "";
        if (!externalUrl || !/^https?:\/\//i.test(externalUrl)) {
            return res.status(400).json({
                success: false,
                error: "Provide a valid external URL (https://...).",
            });
        }
        let hostname = "External delivery link";
        try {
            hostname = new URL(externalUrl).hostname || hostname;
        } catch {
            return res.status(400).json({
                success: false,
                error: "External URL is invalid.",
            });
        }
        const fileName = (label || hostname).slice(0, 96);
        const fileRecord = await Prisma.middlemanFile.create({
            data: {
                caseId,
                uploaderRole,
                fileName,
                fileType: "external/link",
                fileSize: 0,
                storagePath: externalUrl,
            },
        });

        const caseMessage = [
            `Validation link attached by ${uploaderLabel}: ${fileName}`,
            `URL: ${externalUrl}`,
            "VinDevs will validate this external delivery source before payment release.",
        ].join("\n");

        await Prisma.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: uploaderRole,
                content: caseMessage,
            },
        });

        await broadcastMiddlemanMessage({
            caseRecord,
            authorId: session.user.id,
            authorRole: uploaderRole,
            content: caseMessage,
        });

        return res.json({
            success: true,
            file: {
                id: fileRecord.id,
                fileName: fileRecord.fileName,
                fileType: fileRecord.fileType,
                fileSize: fileRecord.fileSize,
                uploadedAt: fileRecord.uploadedAt.toISOString(),
                uploaderRole: fileRecord.uploaderRole,
                url: externalUrl,
                isExternal: true,
            },
        });
    }

    const fileName = resolveFileName(req);
    if (!fileName) {
        return res.status(400).json({
            success: false,
            error: "Missing filename. Provide ?filename=... or X-Middleman-Filename header.",
        });
    }

    try {
        const buffer = await readBuffer(req);
        const stored = await storeDocumentFile({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });

        const fileRecord = await Prisma.middlemanFile.create({
            data: {
                caseId,
                uploaderRole,
                fileName: stored.originalName,
                fileType: stored.mimeType ?? requestContentType,
                fileSize: stored.size,
                storagePath: stored.publicPath,
            },
        });

        const caseMessage = [
            `Delivery file uploaded by ${uploaderLabel}: ${stored.originalName}`,
            `Size: ${(stored.size / 1024).toFixed(1)} KB`,
            "VinDevs will review this attachment before marking delivery complete.",
        ].join("\n");

        await Prisma.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: uploaderRole,
                content: caseMessage,
            },
        });

        await broadcastMiddlemanMessage({
            caseRecord,
            authorId: session.user.id,
            authorRole: uploaderRole,
            content: caseMessage,
        });

        return res.json({
            success: true,
            file: {
                id: fileRecord.id,
                fileName: fileRecord.fileName,
                fileType: fileRecord.fileType,
                fileSize: fileRecord.fileSize,
                uploadedAt: fileRecord.uploadedAt.toISOString(),
                uploaderRole: fileRecord.uploaderRole,
                url: fileRecord.storagePath.startsWith("/api/media/documents")
                    ? signMediaPath(fileRecord.storagePath, 60 * 60 * 24 * 7)
                    : fileRecord.storagePath,
                isExternal: false,
            },
        });
    } catch (error) {
        if (error instanceof ModelStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
                limits: {
                    maxBytes: Math.min(getMaxDocumentFileBytes(), MIDDLEMAN_MAX_UPLOAD_BYTES),
                    allowedExtensions: getAllowedDocumentExtensions(),
                },
            });
        }
        console.error("Failed to upload middleman file:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to upload the delivery file.",
        });
    }
}
