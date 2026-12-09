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
    getMaxModelFileBytes,
    ModelStorageError,
    storeAudioFile,
    storeDocumentFile,
    storeModelFile,
} from "@/services/ModelService/storage";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import type { MiddlemanMessageAttachment } from "@/services/MiddlemanService/messagePayload";

// Non-model attachments (docs, images, audio) keep the tighter 8 MB cap; 3D models get the
// ModelService cap (25 MB) so a valid .glb isn't clipped mid-stream before validation.
const MAX_MESSAGE_ATTACHMENT_BYTES = 8 * 1024 * 1024;

const resolveHeaderValue = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;

const resolveFileName = (req: Request) => {
    const queryName =
        typeof req.query.filename === "string" ? req.query.filename.trim() : "";
    if (queryName) return queryName;
    const headerName = resolveHeaderValue(req.headers["x-middleman-filename"]);
    if (typeof headerName === "string" && headerName.trim()) {
        return headerName.trim();
    }
    return "";
};

const resolveContentType = (req: Request) => {
    const raw = resolveHeaderValue(req.headers["content-type"]);
    return typeof raw === "string"
        ? raw.split(";")[0].trim().toLowerCase()
        : "";
};

const isAudioUpload = (fileName: string, contentType: string) =>
    contentType.startsWith("audio/") ||
    /\.(mp3|ogg|oga|wav|m4a|aac|flac|weba|webm)$/i.test(fileName);

const isModelUpload = (fileName: string, contentType: string) =>
    contentType.startsWith("model/") ||
    contentType === "model/gltf-binary" ||
    /\.(glb|gltf|obj|stl|ply|fbx)$/i.test(fileName);

const readBuffer = async (req: Request, maxBytes: number) => {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
        const part = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += part.length;
        if (total > maxBytes) {
            throw new ModelStorageError(
                `Attachment exceeds ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`,
                413,
            );
        }
        chunks.push(part);
    }
    if (total === 0) {
        throw new ModelStorageError("No file data received.");
    }
    return Buffer.concat(chunks);
};

const resolveAccess = async (caseId: string, userId: string) => {
    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });
    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return {
            status: 404,
            error: "Case not found.",
            caseRecord: null,
        } as const;
    }

    const isSuperuser = canManageVinDevsStaff(userId);
    const member = await fetchDiscordMember(userId, caseRecord.guildId);
    const memberRoleIds = member
        ? member.roles.cache.map((role) => role.id)
        : [];
    const access = await resolveStaffAccessSnapshot(userId, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasGuildAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");
    const isParticipant =
        caseRecord.developerId === userId ||
        caseRecord.clientId === userId ||
        caseRecord.requesterId === userId ||
        caseRecord.assignedMiddlemanId === userId;

    if (!isSuperuser && !hasGuildAccess && !isParticipant) {
        return {
            status: 403,
            error: "You are not allowed to attach files to this case.",
            caseRecord: null,
        } as const;
    }

    return {
        status: 200,
        caseRecord,
    } as const;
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

    const access = await resolveAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({
            success: false,
            error: access.error,
        });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "chat");
        if (dealBlockReason && !canManageVinDevsStaff(session.user.id)) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const fileName = resolveFileName(req);
    if (!fileName) {
        return res.status(400).json({
            success: false,
            error: "Missing filename. Provide ?filename=... or X-Middleman-Filename header.",
        });
    }

    try {
        const contentType = resolveContentType(req);
        const asModel = isModelUpload(fileName, contentType);
        const asAudio = !asModel && isAudioUpload(fileName, contentType);
        const buffer = await readBuffer(
            req,
            asModel ? getMaxModelFileBytes() : MAX_MESSAGE_ATTACHMENT_BYTES,
        );
        const store = asModel
            ? storeModelFile
            : asAudio
              ? storeAudioFile
              : storeDocumentFile;
        const stored = await store({
            userId: session.user.id,
            buffer,
            originalName: fileName,
        });

        const attachment: MiddlemanMessageAttachment = {
            storagePath: stored.publicPath,
            url: stored.publicPath.startsWith("/api/media/")
                ? signMediaPath(stored.publicPath, 60 * 60 * 24 * 7)
                : stored.publicPath,
            name: stored.originalName,
            mimeType: stored.mimeType ?? "application/octet-stream",
            size: stored.size,
            kind: asModel
                ? "model"
                : stored.mimeType?.startsWith("image/") ||
                    /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(
                        stored.originalName ?? "",
                    )
                  ? "image"
                  : stored.mimeType?.startsWith("video/")
                    ? "video"
                    : stored.mimeType?.startsWith("audio/") ||
                        /\.(mp3|ogg|oga|wav|m4a|aac|flac|weba|webm)$/i.test(
                            stored.originalName ?? "",
                        )
                      ? "audio"
                      : "file",
        };

        return res.json({
            success: true,
            attachment,
        });
    } catch (error) {
        if (error instanceof ModelStorageError) {
            return res.status(error.status).json({
                success: false,
                error: error.message,
            });
        }
        console.error("Failed to upload middleman message attachment:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to upload attachment.",
        });
    }
}
