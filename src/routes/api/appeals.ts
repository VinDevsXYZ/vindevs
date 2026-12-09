import type { Request, Response } from "express";
import axios from "axios";

import Configuration from "@/Configuration";
import { getClientIp } from "@/community/request";
import {
    extractVisitorFingerprint,
    findBan,
    recordAppeal,
} from "@/community/bans";
import { findGlobalBan, getRequestRegion } from "@/community/bans";
import { logMessage } from "@utils/logger";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import { buildAppealAcceptUrl } from "@/community/bans";
import {
    createAppeal,
    normalizeAppealActionType,
} from "@/services/AppealService";
import { createRouteRateLimiter } from "@/middleware/security";

const APPEALS_URL = "https://www.vindevs.xyz/appeals";

// Anonymous endpoint that fans out to a Discord webhook - keep a tight
// per-IP budget on top of the global limiter.
const appealSubmissionLimiter = createRouteRateLimiter({
    windowMs: 10 * 60_000,
    max: 3,
});

const normalize = (value: unknown, max = 1200) => {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
};

export async function POST(req: Request, res: Response) {
    const submissionBudget = appealSubmissionLimiter.check(req);
    if (!submissionBudget.allowed) {
        res.setHeader("Retry-After", String(submissionBudget.retryAfterSeconds));
        return res.status(429).json({
            success: false,
            error: "Too many appeal submissions from this connection. Please wait before trying again.",
        });
    }

    const message = normalize(req.body?.message, 2400);
    const contact = normalize(req.body?.contact, 200);
    const targetId = normalize(req.body?.targetId, 120);
    const requestedReferenceId = normalize(req.body?.referenceId, 120);

    if (!message.length) {
        return res
            .status(400)
            .json({ success: false, error: "Appeal message is required." });
    }

    const webhookUrl = Configuration.security.webhookUrl;
    const ip = getClientIp(req);
    const fingerprint = extractVisitorFingerprint(req, ip);
    const ban = await findBan(ip, fingerprint.deviceId, fingerprint.userAgent, {
        enforceableOnly: true,
    });
    const session = resolveSessionFromRequest(req);
    let robloxIds: string[] = [];
    if (session?.user?.id) {
        const profile = await Prisma.userProfile.findUnique({
            where: { discordId: session.user.id },
            select: { robloxId: true, previousRobloxIds: true },
        });
        if (profile?.robloxId) robloxIds.push(profile.robloxId);
        if (Array.isArray(profile?.previousRobloxIds)) {
            robloxIds = robloxIds.concat(profile.previousRobloxIds);
        }
    }
    const region = getRequestRegion(req);
    const globalBanMatch = await findGlobalBan({
        discordId: session?.user?.id ?? null,
        robloxIds,
        ip,
        userAgent: fingerprint.userAgent,
        region,
    });

    if (globalBanMatch && globalBanMatch.ban.appealable === false) {
        return res.status(403).json({
            success: false,
            error: "This ban is marked as not appealable.",
            banId: globalBanMatch.ban.id,
        });
    }

    const actionType =
        normalizeAppealActionType(req.body?.actionType) ??
        (globalBanMatch || ban ? "security" : "moderation");

    const appealRecord =
        actionType === "security"
            ? await recordAppeal({
                  ip,
                  deviceId: fingerprint.deviceId,
                  userAgent: fingerprint.userAgent,
                  message,
                  contact,
              })
            : {};

    const queueAppeal = await createAppeal({
        actionType,
        actionSubtype:
            actionType === "security"
                ? globalBanMatch
                    ? "global_ban"
                    : "vinsec_ban"
                : null,
        referenceId:
            requestedReferenceId ||
            globalBanMatch?.ban.id ||
            ban?.id ||
            appealRecord.appeal?.id ||
            null,
        targetId: targetId || session?.user?.id || null,
        guildId: null,
        submittedById: session?.user?.id ?? null,
        contact,
        message,
        metadata: {
            localSecurityAppealId: appealRecord.appeal?.id ?? null,
            localSecurityBanId: ban?.id ?? null,
            globalBanId: globalBanMatch?.ban.id ?? null,
            ipPseudonym: appealRecord.appeal?.ip ?? null,
            userAgentPseudonym: appealRecord.appeal?.userAgentHash ?? null,
            deviceId: fingerprint.deviceId ?? null,
        },
    });

    const embedFields = [
        { name: "IP (pseudonym)", value: appealRecord.appeal?.ip ?? "unknown", inline: true },
        fingerprint.deviceId
            ? { name: "Device", value: fingerprint.deviceId, inline: true }
            : null,
        appealRecord.appeal?.userAgentHash
            ? { name: "User Agent (pseudonym)", value: appealRecord.appeal?.userAgentHash, inline: true }
            : null,
        ban?.id
            ? { name: "VinSec Ban ID", value: ban.id, inline: true }
            : null,
        appealRecord.appeal?.id
            ? { name: "Appeal ID", value: appealRecord.appeal.id, inline: true }
            : null,
        globalBanMatch?.ban.id
            ? { name: "Global Ban ID", value: globalBanMatch.ban.id, inline: true }
            : null,
        { name: "Queue Appeal ID", value: queueAppeal.id, inline: true },
        { name: "Action Type", value: actionType, inline: true },
        requestedReferenceId
            ? { name: "Reference", value: requestedReferenceId, inline: true }
            : null,
        targetId ? { name: "Target", value: targetId, inline: true } : null,
        contact
            ? { name: "Contact", value: contact, inline: false }
            : null,
        { name: "Appeal", value: message, inline: false },
        { name: "Appeal link", value: APPEALS_URL, inline: false },
    ].filter(Boolean) as Array<{ name: string; value: string; inline?: boolean }>;
    const acceptAppealUrl =
        appealRecord.appeal?.id && ban?.id
            ? buildAppealAcceptUrl({
                  appealId: appealRecord.appeal.id,
                  banId: ban.id,
              })
            : null;
    const webhookComponents = acceptAppealUrl
        ? [
              {
                  type: 1,
                  components: [
                      {
                          type: 2,
                          style: 5,
                          label: "Accept Appeal",
                          url: acceptAppealUrl,
                      },
                      {
                          type: 2,
                          style: 5,
                          label: "Open Appeal Page",
                          url: APPEALS_URL,
                      },
                  ],
              },
          ]
        : [
              {
                  type: 1,
                  components: [
                      {
                          type: 2,
                          style: 5,
                          label: "Open Appeal Page",
                          url: APPEALS_URL,
                      },
                  ],
              },
          ];

    if (webhookUrl) {
        try {
            await axios.post(
                webhookUrl,
                {
                    username: "VinSec",
                    content: `${actionType === "security" ? "VinSec" : "Action"} appeal submitted for review.`,
                    embeds: [
                        {
                            title:
                                actionType === "security"
                                    ? "VinSec appeal received"
                                    : actionType === "scam"
                                      ? "Scam action appeal received"
                                      : "Moderation appeal received",
                            description: ban
                                ? "A blocked visitor submitted an appeal for manual review."
                                : "An appeal was received for staff review.",
                            color: 0xf97316,
                            fields: embedFields,
                            timestamp: new Date().toISOString(),
                        },
                    ],
                    components: webhookComponents,
                    allowed_mentions: { parse: [] },
                },
                { timeout: 5000 }
            );
        } catch (error) {
            logMessage(
                `VinSec appeal webhook failed: ${
                    error instanceof Error ? error.message : String(error)
                }`,
                "error"
            );
        }
    }

    logMessage(
        `${actionType} appeal received from ${appealRecord.appeal?.ip ?? session?.user?.id ?? "unknown"}${
            ban?.id ? ` (security ban ${ban.id})` : globalBanMatch?.ban.id ? ` (global ban ${globalBanMatch.ban.id})` : requestedReferenceId ? ` (reference ${requestedReferenceId})` : ""
        }.`,
        "security"
    );

    return res.json({
        success: true,
        appealId: queueAppeal.id,
        securityAppealId: appealRecord.appeal?.id ?? null,
        banId: ban?.id ?? null,
        globalBanId: globalBanMatch?.ban.id ?? null,
    });
}
