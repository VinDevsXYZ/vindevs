import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    decodeMiddlemanMessageContent,
    encodeMiddlemanMessageContent,
    type MiddlemanModelPin,
} from "@/services/MiddlemanService/messagePayload";

const MAX_PINS = 200;

const resolveSessionDisplayName = (
    session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>,
) =>
    session.user.globalName ||
    session.user.username ||
    `User ${session.user.id.slice(0, 6)}`;

const clampCoord = (value: unknown) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.max(-100000, Math.min(100000, n));
};

/**
 * GET ?messageId=<id> -> the current pins for a modelReview message. Used by case-3d.js to poll so
 * one participant's pins appear for the others without a full page reload.
 */
export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    const messageId =
        typeof req.query.messageId === "string" ? req.query.messageId.trim() : "";
    if (!caseId || !messageId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing caseId or messageId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res
            .status(access.status)
            .json({ success: false, error: access.error });
    }
    const message = await Prisma.middlemanMessage.findFirst({
        where: { id: messageId, caseId },
    });
    if (!message) {
        return res
            .status(404)
            .json({ success: false, error: "Message not found." });
    }
    const payload = decodeMiddlemanMessageContent(message.content);
    if (!payload.modelReview) {
        return res
            .status(400)
            .json({ success: false, error: "Message has no 3D review." });
    }
    return res.json({ success: true, pins: payload.modelReview.pins });
}

/**
 * POST { messageId, action, ... } -> add / toggle / remove an annotation pin on a modelReview
 * message, then re-emit the whole modelReview block (pins live in the message JSON, no DB migration).
 *   add:    { action:"add", pin:{ x,y,z, status:"issue"|"approved", label } }
 *   update: { action:"update", pinId, status:"issue"|"approved" }
 *   remove: { action:"remove", pinId }
 * Any participant may add or toggle. Removal is limited to the pin's author or the assigned
 * dispute staff / admin so one party can't silently erase the other's flagged issues.
 */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res
            .status(access.status)
            .json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "chat");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const {
        messageId,
        action,
        pin: pinInput,
        pinId,
        status,
    } = (req.body ?? {}) as {
        messageId?: unknown;
        action?: unknown;
        pin?: unknown;
        pinId?: unknown;
        status?: unknown;
    };
    const resolvedMessageId =
        (typeof messageId === "string" ? messageId.trim() : "") ||
        (typeof req.query.messageId === "string"
            ? req.query.messageId.trim()
            : "");
    const resolvedAction = typeof action === "string" ? action.trim() : "";
    if (!resolvedMessageId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing messageId." });
    }
    if (!["add", "update", "remove"].includes(resolvedAction)) {
        return res.status(400).json({ success: false, error: "Unknown action." });
    }

    const message = await Prisma.middlemanMessage.findFirst({
        where: { id: resolvedMessageId, caseId },
    });
    if (!message) {
        return res
            .status(404)
            .json({ success: false, error: "Message not found." });
    }
    const payload = decodeMiddlemanMessageContent(message.content);
    if (!payload.modelReview) {
        return res
            .status(400)
            .json({ success: false, error: "Message has no 3D review block." });
    }

    let pins: MiddlemanModelPin[] = [...payload.modelReview.pins];

    if (resolvedAction === "add") {
        if (pins.length >= MAX_PINS) {
            return res.status(400).json({
                success: false,
                error: `A model can hold at most ${MAX_PINS} pins.`,
            });
        }
        const record = (pinInput ?? {}) as Record<string, unknown>;
        const x = clampCoord(record.x);
        const y = clampCoord(record.y);
        const z = clampCoord(record.z);
        if (x === null || y === null || z === null) {
            return res
                .status(400)
                .json({ success: false, error: "Pin needs numeric x, y, z." });
        }
        const pinStatus: "issue" | "approved" =
            record.status === "approved" ? "approved" : "issue";
        const pinKind: "dot" | "area" =
            record.kind === "area" ? "area" : "dot";
        const radiusRaw = Number(record.radius);
        const pinRadius = Number.isFinite(radiusRaw)
            ? Math.max(0, Math.min(100000, radiusRaw))
            : 0;
        const label =
            typeof record.label === "string"
                ? record.label.trim().slice(0, 280)
                : "";
        pins.push({
            id: `pin_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
            x,
            y,
            z,
            status: pinStatus,
            kind: pinKind,
            radius: pinRadius,
            label: label || null,
            authorId: session.user.id,
            authorName: resolveSessionDisplayName(session),
            createdAt: new Date().toISOString(),
        });
    } else if (resolvedAction === "update") {
        const resolvedPinId = typeof pinId === "string" ? pinId.trim() : "";
        const nextStatus: "issue" | "approved" =
            status === "approved" ? "approved" : "issue";
        let found = false;
        pins = pins.map((pin) => {
            if (pin.id !== resolvedPinId) return pin;
            found = true;
            return { ...pin, status: nextStatus };
        });
        if (!found) {
            return res
                .status(404)
                .json({ success: false, error: "Pin not found." });
        }
    } else {
        // remove
        const resolvedPinId = typeof pinId === "string" ? pinId.trim() : "";
        const target = pins.find((pin) => pin.id === resolvedPinId);
        if (!target) {
            return res
                .status(404)
                .json({ success: false, error: "Pin not found." });
        }
        const canRemove =
            target.authorId === session.user.id || access.roles.isAdmin;
        if (!canRemove) {
            return res.status(403).json({
                success: false,
                error: "Only the pin's author or dispute staff can remove it.",
            });
        }
        pins = pins.filter((pin) => pin.id !== resolvedPinId);
    }

    const storedContent = encodeMiddlemanMessageContent({
        text: payload.text,
        attachments: payload.attachments,
        replyTo: payload.replyTo,
        paymentCard: payload.paymentCard,
        docEmbed: payload.docEmbed,
        modelReview: { ...payload.modelReview, pins },
        concept: payload.concept,
        source: payload.source,
        discordMessageId: payload.discordMessageId,
    });
    await Prisma.middlemanMessage.update({
        where: { id: message.id },
        data: { content: storedContent },
    });

    // Re-decode so the response reflects the persisted, normalized pin set.
    const persisted = decodeMiddlemanMessageContent(storedContent);
    return res.json({
        success: true,
        pins: persisted.modelReview?.pins ?? [],
    });
}
