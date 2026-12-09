import type { Request, Response } from "express";
import ms from "ms";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { canManagePublicKnowledge } from "@/services/PublicKnowledgeService";
import { createModerationNote } from "@/services/ModerationNoteService";
import { createUserNotification } from "@/services/UserNotificationService";
import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";

const parseDuration = (value: unknown, fallback: string) => {
    const raw = typeof value === "string" && value.trim() ? value.trim() : fallback;
    if (/^(perm|permanent)$/i.test(raw)) return ms("3650d");
    const parsed = ms(raw as ms.StringValue);
    return parsed && Number.isFinite(parsed) ? parsed : null;
};

const readTargetId = (req: Request) =>
    String(
        req.params.userId ??
            req.params.id ??
            Object.values(req.params ?? {})[0] ??
            req.path.split("/").filter(Boolean).at(-2) ??
            ""
    ).trim();

// Persisted via the PublicHelpModeration model delegate (NOT $runCommandRaw):
// in VinDB local-only mode raw Mongo commands are silently skipped, which used
// to make mutes/bans report success while persisting nothing.
const writeHelpModeration = async (
    targetId: string,
    values: Record<string, unknown>,
    clear = false
) => {
    const data = clear
        ? {
              muteUntil: null,
              muteReason: null,
              muteById: null,
              banUntil: null,
              banReason: null,
              banById: null,
          }
        : values;
    await (Prisma as any).publicHelpModeration.upsert({
        where: { targetId },
        update: data,
        create: { targetId, ...data },
    });
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    if (!(await canManagePublicKnowledge(session.user.id))) {
        return res.status(403).json({ success: false, error: "Moderator access required." });
    }

    const targetId = readTargetId(req);
    if (!targetId) return res.status(400).json({ success: false, error: "Missing user id." });
    if (targetId === session.user.id) {
        return res.status(400).json({ success: false, error: "You cannot moderate yourself." });
    }
    if (canManageVinDevsStaff(targetId)) {
        return res.status(403).json({ success: false, error: "Superusers cannot be moderated." });
    }

    const action = String(req.body?.action ?? "").trim().toLowerCase();
    const reason = sanitizeUserText(String(req.body?.reason ?? "")).slice(0, 500);
    if (!["warn", "mute", "ban", "clear"].includes(action)) {
        return res.status(400).json({ success: false, error: "Select warn, mute, ban, or clear." });
    }
    if (action !== "clear" && reason.length < 3) {
        return res.status(400).json({ success: false, error: "Add a reason for this action." });
    }

    await Prisma.userProfile.upsert({
        where: { discordId: targetId },
        update: {},
        create: { discordId: targetId },
    });

    if (action === "warn") {
        await createModerationNote({
            targetId,
            authorId: session.user.id,
            content: `[Help warning] ${reason}`,
        });
        await createUserNotification({
            userId: targetId,
            actorId: session.user.id,
            kind: "HELP_WARN",
            title: "Help forum warning",
            body: `A moderator warned your account. Reason: ${reason}`,
            targetHref: "/help",
            dm: true,
        });
        return res.json({ success: true, action, message: "Warning recorded." });
    }

    if (action === "clear") {
        await writeHelpModeration(targetId, {}, true);
        await createModerationNote({
            targetId,
            authorId: session.user.id,
            content: "[Help moderation cleared]",
        });
        await createUserNotification({
            userId: targetId,
            actorId: session.user.id,
            kind: "HELP_CLEAR",
            title: "Help forum moderation cleared",
            body: "A moderator cleared your Help & Community restrictions.",
            targetHref: "/help",
            dm: true,
        });
        return res.json({ success: true, action, message: "Forum restrictions cleared." });
    }

    const durationMs = parseDuration(req.body?.duration, action === "ban" ? "30d" : "12h");
    if (!durationMs || durationMs < ms("5m")) {
        return res.status(400).json({
            success: false,
            error: "Use a duration of at least 5 minutes, like 12h, 7d, or permanent.",
        });
    }
    const until = new Date(Date.now() + durationMs);
    const isBan = action === "ban";

    await writeHelpModeration(
        targetId,
        isBan
            ? {
                  banUntil: until,
                  banReason: reason,
                  banById: session.user.id,
              }
            : {
                  muteUntil: until,
                  muteReason: reason,
                  muteById: session.user.id,
              }
    );
    await createModerationNote({
        targetId,
        authorId: session.user.id,
        content: `[Help ${action}] Until ${until.toISOString()}. ${reason}`,
    });
    await createUserNotification({
        userId: targetId,
        actorId: session.user.id,
        kind: isBan ? "HELP_BAN" : "HELP_MUTE",
        title: isBan ? "Help forum ban" : "Help forum mute",
        body: `A moderator ${isBan ? "banned" : "muted"} you from Help & Community until ${until.toLocaleString()}. Reason: ${reason}`,
        targetHref: "/help",
        dm: true,
    });

    return res.json({
        success: true,
        action,
        until,
        message: isBan ? "Forum ban applied." : "Forum mute applied.",
    });
}
