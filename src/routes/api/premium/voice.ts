import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import {
    upsertPremiumVoiceRoom,
    removePremiumVoiceRoom,
    getPremiumVoiceRoom,
    PremiumAccessError,
    normalizePremiumVoiceVisibility,
    resolvePremiumVoiceAccess,
} from "@/services/PremiumService";

const toStringArray = (value: unknown): string[] =>
    Array.isArray(value)
        ? value
              .map((item) => (typeof item === "string" ? item.trim() : ""))
              .filter((v) => v.length > 0)
        : [];

const resolveStatusCode = (error: unknown, fallback: number) =>
    error instanceof PremiumAccessError ? 403 : fallback;

const resolveRoomContext = async (
    sessionUserId: string,
    roomId?: string,
    guildId?: string
) => {
    const record = roomId
        ? await Prisma.premiumVoiceRoom.findFirst({ where: { id: roomId } })
        : guildId
          ? await Prisma.premiumVoiceRoom.findFirst({
                where: { ownerId: sessionUserId, guildId },
            })
          : await Prisma.premiumVoiceRoom.findFirst({
                where: { ownerId: sessionUserId },
            });
    if (!record) {
        return { record: null, access: null };
    }
    const access = resolvePremiumVoiceAccess(record, sessionUserId);
    if (!access.isOwner && !access.isController) {
        throw new Error("Room access denied.");
    }
    if (!access.canAccess && !access.isOwner) {
        throw new Error("Room access denied.");
    }
    return { record, access };
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    try {
        const roomId = typeof req.query.roomId === "string" ? req.query.roomId : undefined;
        const guildId =
            typeof req.query.guildId === "string" ? req.query.guildId : undefined;
        if (roomId || guildId) {
            const { record, access } = await resolveRoomContext(
                session.user.id,
                roomId,
                guildId
            );
            if (!record) {
                return res.json({ success: true, room: null, access: null });
            }
            const room = await getPremiumVoiceRoom(record.ownerId, record.guildId);
            return res.json({ success: true, room, access });
        }
        const room = await getPremiumVoiceRoom(session.user.id);
        return res.json({
            success: true,
            room,
            access: room
                ? { isOwner: true, isController: false, canAccess: true }
                : null,
        });
    } catch (error: any) {
        return res.status(resolveStatusCode(error, 400)).json({
            success: false,
            error: error?.message ?? "Failed to fetch voice room.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const {
        roomId,
        guildId,
        name,
        userLimit,
        whitelist,
        blacklist,
        controllers,
        bitrate,
        visibility,
    } = req.body ?? {};

    try {
        if (roomId) {
            const { record, access } = await resolveRoomContext(
                session.user.id,
                roomId
            );
            if (!record || !access) {
                return res
                    .status(404)
                    .json({ success: false, error: "Voice room not found." });
            }

            if (!access.isOwner) {
                if (
                    whitelist !== undefined ||
                    blacklist !== undefined ||
                    controllers !== undefined ||
                    bitrate !== undefined
                ) {
                    return res.status(403).json({
                        success: false,
                        error: "Only the room owner can edit access lists or bitrate.",
                    });
                }
            }

            const room = await upsertPremiumVoiceRoom(record.ownerId, record.guildId, {
                name: typeof name === "string" ? name : undefined,
                userLimit: Number(userLimit),
                whitelist: access.isOwner ? toStringArray(whitelist) : undefined,
                blacklist: access.isOwner ? toStringArray(blacklist) : undefined,
                controllers: access.isOwner ? toStringArray(controllers) : undefined,
                bitrate: access.isOwner ? Number(bitrate) : undefined,
                visibility:
                    typeof visibility === "string"
                        ? normalizePremiumVoiceVisibility(visibility)
                        : undefined,
            });

            return res.json({
                success: true,
                room,
                access,
            });
        }

        if (typeof guildId !== "string" || !guildId.length) {
            return res.status(400).json({
                success: false,
                error: "Select a hosting guild for the room.",
            });
        }

        const room = await upsertPremiumVoiceRoom(session.user.id, guildId, {
            name: typeof name === "string" ? name : undefined,
            userLimit: Number(userLimit),
            whitelist: toStringArray(whitelist),
            blacklist: toStringArray(blacklist),
            controllers: toStringArray(controllers),
            bitrate: Number(bitrate),
            visibility:
                typeof visibility === "string"
                    ? normalizePremiumVoiceVisibility(visibility)
                    : undefined,
        });

        return res.json({
            success: true,
            room,
            access: { isOwner: true, isController: false, canAccess: true },
        });
    } catch (error: any) {
        return res.status(resolveStatusCode(error, 400)).json({
            success: false,
            error: error?.message ?? "Failed to configure voice room.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : undefined;
    const guildId = typeof req.body?.guildId === "string" ? req.body.guildId : undefined;
    const channelId = typeof req.body?.channelId === "string" ? req.body.channelId : undefined;

    try {
        if (roomId) {
            const { record, access } = await resolveRoomContext(
                session.user.id,
                roomId
            );
            if (!record || !access) {
                return res
                    .status(404)
                    .json({ success: false, error: "Voice room not found." });
            }
            if (!access.isOwner) {
                return res.status(403).json({
                    success: false,
                    error: "Only the room owner can archive this room.",
                });
            }
            await removePremiumVoiceRoom(record.ownerId, record.channelId, record.guildId);
            return res.json({ success: true });
        }

        if (!guildId) {
            return res.status(400).json({
                success: false,
                error: "Select a hosting guild for the room.",
            });
        }

        await removePremiumVoiceRoom(session.user.id, channelId, guildId);
        return res.json({ success: true });
    } catch (error: any) {
        return res.status(resolveStatusCode(error, 400)).json({
            success: false,
            error: error?.message ?? "Failed to remove voice room.",
        });
    }
}
