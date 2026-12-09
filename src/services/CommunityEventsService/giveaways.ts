/**
 * Giveaways.
 *
 * A sponsor contributes a prize, a Senior validates it, Management launches it,
 * and the website draws the winner. No staff member picks the winner and no
 * staff member handles the prize, which is the entire point: the two places a
 * community prize draw goes wrong are "who chose" and "did it ever arrive".
 *
 * Fairness is verifiable rather than promised. The draw seed is committed when
 * the giveaway launches, the hash is published before a single entry exists,
 * and revealed when the winner is drawn, so anyone can recompute the result
 * from the published entry list and check it lands on the same person.
 *
 * Entry never costs anything. Where a draw is restricted to premium members, a
 * free alternate route stays open, because a prize drawn by chance that only
 * paying members can enter stops being a giveaway in the eyes of the law.
 */

import crypto from "node:crypto";
import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { createUserNotification } from "@/services/UserNotificationService";
import { encryptToken } from "@/services/AuthService/tokenCrypto";
import {
    assertCapability,
    assertCe,
    ceCanReview,
    type CeAccess,
} from "./access";
import {
    CE_GIVEAWAY_RULES,
    prizeDefinition,
    type CeEntryRequirement,
    type CePrizeKind,
} from "./definitions";
import { writeCeAudit } from "./audit";
import { awardPrize } from "./prizes";
import { postCeAnnouncement } from "./announce";
import { resolveMembership } from "./membership";

// --------------------------------------------------------------------------
// Draw fairness primitives
// --------------------------------------------------------------------------

const DRAW_KEY_SALT = "vindevs:ce-giveaway-draw:v1";

const drawKey = () => {
    const secret = process.env.WEB_SESSION_SECRET;
    if (!secret) {
        throw new Error("Cannot derive the CE draw key: WEB_SESSION_SECRET is not set.");
    }
    return crypto.scryptSync(secret, DRAW_KEY_SALT, 32);
};

/**
 * The seed is derived, not stored. Deriving it means there is no window where a
 * stored seed could be read and the outcome predicted, and the commitment
 * published at launch still pins it: any other seed fails the hash check.
 */
const seedFor = (giveawayId: string) =>
    crypto.createHmac("sha256", drawKey()).update(`ce-giveaway:${giveawayId}`).digest("hex");

const commitmentFor = (seed: string) =>
    crypto.createHash("sha256").update(seed).digest("hex");

/** A stable fingerprint of the entry list, published alongside the result. */
export const entriesFingerprint = (userIds: string[]) =>
    crypto.createHash("sha256").update([...userIds].sort().join(",")).digest("hex");

/**
 * Maps (seed, entry list, round) onto one index. Redraws advance the round
 * rather than reusing the seed, so a re-draw is as verifiable as the first
 * draw and cannot be steered by whoever triggers it.
 */
export const drawIndex = (seed: string, fingerprint: string, round: number, size: number) => {
    if (size <= 0) return -1;
    const digest = crypto
        .createHmac("sha256", seed)
        .update(`${fingerprint}:${round}`)
        .digest();
    // 6 bytes keeps the value inside a safe integer while leaving the modulo
    // bias far below one entry in any realistic draw.
    const value = digest.readUIntBE(0, 6);
    return value % size;
};

export const verifyDraw = (input: {
    seed: string;
    commitment: string;
    fingerprint: string;
    round: number;
    entryUserIds: string[];
}) => {
    const commitmentOk = commitmentFor(input.seed) === input.commitment;
    const index = drawIndex(input.seed, input.fingerprint, input.round, input.entryUserIds.length);
    return {
        commitmentOk,
        index,
        winnerId: index >= 0 ? [...input.entryUserIds].sort()[index] ?? null : null,
    };
};

// --------------------------------------------------------------------------
// Rules
// --------------------------------------------------------------------------

const clean = (value: unknown, max: number) =>
    sanitizeUserText(String(value ?? "")).slice(0, max);

const slugify = (value: string) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 50) || "giveaway";

const uniqueGiveawaySlug = async (name: string) => {
    const base = slugify(name);
    for (let attempt = 0; attempt < 25; attempt += 1) {
        const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
        const clash = await Prisma.ceGiveaway.findUnique({
            where: { slug: candidate },
            select: { id: true },
        });
        if (!clash) return candidate;
    }
    return `${base}-${Date.now().toString(36)}`;
};

export type CeGiveawayRuleIssue = { rule: string; detail: string };

/**
 * Every rule from the guidebook, checked in one place. Returns issues rather
 * than throwing so the review screen can show a sponsor everything that is
 * wrong at once instead of one problem per round-trip.
 */
export const checkGiveawayRules = (input: {
    prizeName: string;
    prizeKind: CePrizeKind;
    prizeValueUsd: number;
    proofUrl?: string | null;
    hasEscrowCode: boolean;
}): CeGiveawayRuleIssue[] => {
    const issues: CeGiveawayRuleIssue[] = [];
    const definition = prizeDefinition(input.prizeKind);

    const nitroExempt =
        input.prizeKind === "NITRO" &&
        input.prizeValueUsd >= CE_GIVEAWAY_RULES.nitroBasicExemptionUsd;

    if (input.prizeValueUsd < CE_GIVEAWAY_RULES.minimumValueUsd && !nitroExempt) {
        issues.push({
            rule: "Minimum value",
            detail: `Prizes must be worth at least $${CE_GIVEAWAY_RULES.minimumValueUsd}. Nitro Basic at $${CE_GIVEAWAY_RULES.nitroBasicExemptionUsd} is the only standing exemption; anything else needs a management override.`,
        });
    }

    if (CE_GIVEAWAY_RULES.rejectedPrizePatterns.some((pattern) => pattern.test(input.prizeName))) {
        issues.push({
            rule: "Tangible prize",
            detail: "Services and undecided prizes are not accepted. The prize has to be something that can actually be handed over.",
        });
    }

    if (!input.proofUrl) {
        issues.push({
            rule: "Proof of ownership",
            detail: "Upload proof that the sponsor holds the prize before this can be approved.",
        });
    }

    if (definition.escrowed && !input.hasEscrowCode) {
        issues.push({
            rule: "Escrow",
            detail: "Digital prizes are escrowed on the website at submission. Attach the code so nobody has to chase the sponsor after the draw.",
        });
    }

    if (/robux/i.test(input.prizeName) && input.prizeKind !== "ROBUX_GIFTCARD") {
        issues.push({
            rule: "Robux form",
            detail: "Robux prizes must be gift cards, never a direct transfer.",
        });
    }

    return issues;
};

const assertSponsorCadence = async (sponsorId: string, ignoreId?: string) => {
    const recent = await Prisma.ceGiveaway.findMany({
        where: {
            sponsorId,
            status: { in: ["LIVE", "DRAWING", "AWAITING_ACKNOWLEDGEMENT", "APPROVED"] },
        },
        orderBy: { createdAt: "desc" },
        take: 10,
    });

    const others = recent.filter((row) => row.id !== ignoreId);
    const overlapping = others.find((row) => row.status === "LIVE" || row.status === "DRAWING");
    assertCe(
        !overlapping,
        "This sponsor already has a giveaway running. Overlapping giveaways from one sponsor are not allowed.",
        409,
        "CE_SPONSOR_OVERLAP",
    );

    const cooldownMs = CE_GIVEAWAY_RULES.sponsorCooldownHours * 60 * 60 * 1000;
    const tooSoon = others.find(
        (row) => row.launchedAt && Date.now() - row.launchedAt.getTime() < cooldownMs,
    );
    assertCe(
        !tooSoon,
        `This sponsor launched a giveaway less than ${CE_GIVEAWAY_RULES.sponsorCooldownHours} hours ago.`,
        409,
        "CE_SPONSOR_COOLDOWN",
    );
};

// --------------------------------------------------------------------------
// Submitting
// --------------------------------------------------------------------------

export const submitGiveawayRequest = async (
    sponsorId: string,
    input: {
        prizeName: string;
        prizeKind: CePrizeKind;
        prizeValueUsd: number;
        prizeDetail?: string;
        proofUrl?: string | null;
        proofNote?: string;
        /** Digital prizes only; encrypted before it is written anywhere. */
        escrowCode?: string | null;
        entryRequirement?: CeEntryRequirement;
        durationHours?: number;
        discordChannelId?: string | null;
    },
) => {
    const prizeName = clean(input.prizeName, 120);
    assertCe(prizeName.length >= 3, "Name the prize.", 400);

    const valueUsd = Number(input.prizeValueUsd);
    assertCe(Number.isFinite(valueUsd) && valueUsd >= 0, "Give the prize a USD value.", 400);

    const definition = prizeDefinition(input.prizeKind);
    const escrowCode = input.escrowCode?.trim() || null;

    const issues = checkGiveawayRules({
        prizeName,
        prizeKind: input.prizeKind,
        prizeValueUsd: valueUsd,
        proofUrl: input.proofUrl,
        hasEscrowCode: Boolean(escrowCode),
    });

    // A submission with problems is still accepted, the sponsor needs to see
    // the review notes, but the blocking ones are surfaced immediately.
    const blocking = issues.filter((issue) => issue.rule === "Minimum value" || issue.rule === "Tangible prize");
    assertCe(
        blocking.length === 0,
        blocking.map((issue) => issue.detail).join(" "),
        400,
        "CE_GIVEAWAY_RULE",
    );

    const giveaway = await Prisma.ceGiveaway.create({
        data: {
            slug: await uniqueGiveawaySlug(prizeName),
            sponsorId,
            prizeName,
            prizeKind: input.prizeKind,
            prizeValueUsd: valueUsd,
            prizeDetail: input.prizeDetail ? clean(input.prizeDetail, 500) : null,
            proofUrl: input.proofUrl?.trim() || null,
            proofNote: input.proofNote ? clean(input.proofNote, 300) : null,
            escrowCipher: definition.escrowed && escrowCode ? encryptToken(escrowCode) : null,
            escrowFingerprint: escrowCode
                ? crypto.createHash("sha256").update(escrowCode).digest("hex").slice(0, 16)
                : null,
            entryRequirement: input.entryRequirement ?? "VERIFIED",
            durationHours: Math.min(Math.max(Math.trunc(input.durationHours ?? 48), 1), 720),
            discordChannelId: input.discordChannelId?.trim() || null,
            status: "SUBMITTED",
        },
    });

    await Prisma.ceRequest.create({
        data: {
            kind: "GIVEAWAY_APPROVAL",
            title: `Giveaway: ${prizeName}`,
            body: input.prizeDetail ? clean(input.prizeDetail, 500) : "",
            giveawayId: giveaway.id,
            requestedBy: sponsorId,
            payloadJson: { prizeKind: input.prizeKind, prizeValueUsd: valueUsd } as never,
        },
    });

    await writeCeAudit({
        actorId: sponsorId,
        action: "giveaway.submitted",
        entityType: "giveaway",
        entityId: giveaway.id,
        summary: `Submitted "${prizeName}" ($${valueUsd})`,
        data: { prizeKind: input.prizeKind, openIssues: issues.length },
    });

    return { giveaway, issues };
};

// --------------------------------------------------------------------------
// Review and launch
// --------------------------------------------------------------------------

export const reviewGiveaway = async (
    access: CeAccess,
    giveawayId: string,
    input: { approve: boolean; note: string },
) => {
    assertCe(
        ceCanReview(access, "launch_giveaway"),
        "Reviewing giveaways is a CE Senior action.",
        403,
    );

    const giveaway = await requireGiveaway(giveawayId);
    assertCe(
        ["SUBMITTED", "UNDER_REVIEW", "CHANGES_REQUESTED"].includes(giveaway.status),
        "This giveaway has already moved past review.",
        409,
    );

    if (input.approve) {
        const issues = checkGiveawayRules({
            prizeName: giveaway.prizeName,
            prizeKind: giveaway.prizeKind as CePrizeKind,
            prizeValueUsd: giveaway.prizeValueUsd,
            proofUrl: giveaway.proofUrl,
            hasEscrowCode: Boolean(giveaway.escrowCipher),
        });
        assertCe(
            issues.length === 0,
            `Cannot approve while rules are unmet: ${issues.map((issue) => issue.detail).join(" ")}`,
            409,
            "CE_GIVEAWAY_RULE",
        );
    }

    const updated = await Prisma.ceGiveaway.update({
        where: { id: giveawayId },
        data: {
            status: input.approve ? "APPROVED" : "CHANGES_REQUESTED",
            reviewedBy: access.userId,
            reviewedAt: new Date(),
            reviewNote: clean(input.note, 1000),
        },
    });

    await Prisma.ceRequest.updateMany({
        where: { giveawayId, status: { in: ["PENDING", "REVIEWED"] } },
        data: {
            status: input.approve ? "REVIEWED" : "CHANGES_REQUESTED",
            reviewedBy: access.userId,
            reviewedAt: new Date(),
            reviewNote: clean(input.note, 1000),
        },
    });

    await createUserNotification({
        userId: giveaway.sponsorId,
        kind: "CE_REQUEST_DECIDED",
        title: input.approve ? "Your giveaway passed review" : "Your giveaway needs changes",
        body: clean(input.note, 300) || (input.approve ? "It is queued for launch." : "See the review notes."),
        targetHref: `/giveaways/${giveaway.slug}`,
    }).catch(() => null);

    await writeCeAudit({
        actorId: access.userId,
        action: input.approve ? "giveaway.reviewed" : "giveaway.changes_requested",
        entityType: "giveaway",
        entityId: giveawayId,
        summary: `${input.approve ? "Approved for launch" : "Flagged"}: ${giveaway.prizeName}`,
    });

    return updated;
};

export const launchGiveaway = async (
    access: CeAccess,
    giveawayId: string,
    input: {
        durationHours?: number;
        entryRequirement?: CeEntryRequirement;
        discordChannelId?: string | null;
        announcementMarkdown?: string | null;
    },
) => {
    assertCapability(access, "launch_giveaway", "Only CE Management can launch a giveaway.");

    const giveaway = await requireGiveaway(giveawayId);
    assertCe(
        giveaway.status === "APPROVED" || giveaway.status === "UNDER_REVIEW",
        "This giveaway has not been reviewed yet.",
        409,
        "CE_GIVEAWAY_NOT_REVIEWED",
    );

    const issues = checkGiveawayRules({
        prizeName: giveaway.prizeName,
        prizeKind: giveaway.prizeKind as CePrizeKind,
        prizeValueUsd: giveaway.prizeValueUsd,
        proofUrl: giveaway.proofUrl,
        hasEscrowCode: Boolean(giveaway.escrowCipher),
    });
    assertCe(issues.length === 0, issues.map((issue) => issue.detail).join(" "), 409, "CE_GIVEAWAY_RULE");

    await assertSponsorCadence(giveaway.sponsorId, giveaway.id);

    const durationHours = Math.min(
        Math.max(Math.trunc(input.durationHours ?? giveaway.durationHours), 1),
        720,
    );
    const startAt = new Date();
    const endAt = new Date(startAt.getTime() + durationHours * 60 * 60 * 1000);
    const entryRequirement = input.entryRequirement ?? (giveaway.entryRequirement as CeEntryRequirement);

    // Committed before the first entry exists. Publishing the hash up front is
    // what makes the reveal afterwards worth anything.
    const commitment = commitmentFor(seedFor(giveaway.id));

    const updated = await Prisma.ceGiveaway.update({
        where: { id: giveawayId },
        data: {
            status: "LIVE",
            startAt,
            endAt,
            durationHours,
            entryRequirement,
            // A premium-only draw always keeps the no-cost route open.
            freeEntryAvailable: true,
            discordChannelId: input.discordChannelId?.trim() || giveaway.discordChannelId,
            seedCommitment: commitment,
            launchedBy: access.userId,
            launchedAt: startAt,
        },
    });

    await Prisma.ceRequest.updateMany({
        where: { giveawayId, status: { in: ["PENDING", "REVIEWED"] } },
        data: {
            status: "APPROVED",
            decidedBy: access.userId,
            decidedAt: new Date(),
            decisionNote: "Launched.",
        },
    });

    const announcement =
        input.announcementMarkdown?.trim() ||
        `**Giveaway: ${giveaway.prizeName}**\nEntry is free and takes one click on the website. Ends <t:${Math.floor(
            endAt.getTime() / 1000,
        )}:R>.`;

    await postCeAnnouncement({
        channelId: updated.discordChannelId,
        markdown: announcement,
        linkPath: `/giveaways/${updated.slug}`,
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "giveaway.launched",
        entityType: "giveaway",
        entityId: giveawayId,
        summary: `Launched "${giveaway.prizeName}" for ${durationHours}h`,
        data: { entryRequirement, seedCommitment: commitment, endAt: endAt.toISOString() },
    });

    return updated;
};

export const cancelGiveaway = async (access: CeAccess, giveawayId: string, reason: string) => {
    assertCapability(access, "launch_giveaway", "Only CE Management can cancel a giveaway.");
    const giveaway = await requireGiveaway(giveawayId);
    assertCe(giveaway.status !== "ENDED", "This giveaway has already finished.", 409);

    const updated = await Prisma.ceGiveaway.update({
        where: { id: giveawayId },
        data: { status: "CANCELLED", reviewNote: clean(reason, 500) },
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "giveaway.cancelled",
        entityType: "giveaway",
        entityId: giveawayId,
        summary: `Cancelled "${giveaway.prizeName}": ${clean(reason, 200)}`,
    });

    return updated;
};

// --------------------------------------------------------------------------
// Entering
// --------------------------------------------------------------------------

export type CeEntryEligibility = {
    canEnter: boolean;
    reason: string | null;
    /** True when the member qualifies only through the free alternate route. */
    viaFreeEntry: boolean;
};

export const resolveEntryEligibility = async (
    userId: string | null,
    giveaway: { status: string; endAt: Date | null; entryRequirement: string; freeEntryAvailable: boolean; sponsorId: string },
): Promise<CeEntryEligibility> => {
    if (giveaway.status !== "LIVE") {
        return { canEnter: false, reason: "This giveaway is not open.", viaFreeEntry: false };
    }
    if (giveaway.endAt && giveaway.endAt.getTime() <= Date.now()) {
        return { canEnter: false, reason: "This giveaway has closed.", viaFreeEntry: false };
    }
    if (!userId) {
        return { canEnter: false, reason: "Sign in to enter.", viaFreeEntry: false };
    }
    if (userId === giveaway.sponsorId) {
        return { canEnter: false, reason: "Sponsors cannot enter their own giveaway.", viaFreeEntry: false };
    }

    const membership = await resolveMembership(userId);

    if (giveaway.entryRequirement === "OPEN") {
        return { canEnter: true, reason: null, viaFreeEntry: false };
    }

    if (!membership.isVerified) {
        return {
            canEnter: false,
            reason: "Link your Roblox account to enter.",
            viaFreeEntry: false,
        };
    }

    if (giveaway.entryRequirement === "PREMIUM" && !membership.isPremium) {
        // The free route. Premium members get in through the ordinary door;
        // everyone else gets in through this one, at no cost and with the same
        // odds. Entry is never something anyone has to pay for.
        return {
            canEnter: giveaway.freeEntryAvailable,
            reason: giveaway.freeEntryAvailable ? null : "This draw is limited to premium members.",
            viaFreeEntry: giveaway.freeEntryAvailable,
        };
    }

    return { canEnter: true, reason: null, viaFreeEntry: false };
};

export const enterGiveaway = async (userId: string, giveawayId: string) => {
    const giveaway = await requireGiveaway(giveawayId);
    const eligibility = await resolveEntryEligibility(userId, giveaway);
    assertCe(eligibility.canEnter, eligibility.reason ?? "You cannot enter this giveaway.", 403, "CE_ENTRY_DENIED");

    const existing = await Prisma.ceGiveawayEntry.findUnique({
        where: { giveawayId_userId: { giveawayId, userId } },
    });
    assertCe(!existing, "You are already entered.", 409, "CE_ALREADY_ENTERED");

    await Prisma.ceGiveawayEntry.create({
        data: {
            giveawayId,
            userId,
            source: eligibility.viaFreeEntry ? "AMOE" : "WEB",
            consentAt: new Date(),
        },
    });

    const entryCount = await Prisma.ceGiveawayEntry.count({ where: { giveawayId } });
    await Prisma.ceGiveaway.update({ where: { id: giveawayId }, data: { entryCount } });

    return { entered: true, entryCount };
};

/** Withdrawing removes the entry outright; nothing is kept to remember them by. */
export const withdrawEntry = async (userId: string, giveawayId: string) => {
    const giveaway = await requireGiveaway(giveawayId);
    assertCe(giveaway.status === "LIVE", "This giveaway has already been drawn.", 409);

    await Prisma.ceGiveawayEntry
        .delete({ where: { giveawayId_userId: { giveawayId, userId } } })
        .catch(() => null);

    const entryCount = await Prisma.ceGiveawayEntry.count({ where: { giveawayId } });
    await Prisma.ceGiveaway.update({ where: { id: giveawayId }, data: { entryCount } });
    return { entryCount };
};

export const hasEntered = async (userId: string, giveawayId: string) =>
    Boolean(
        await Prisma.ceGiveawayEntry.findUnique({
            where: { giveawayId_userId: { giveawayId, userId } },
        }),
    );

// --------------------------------------------------------------------------
// Drawing
// --------------------------------------------------------------------------

const drawOnce = async (giveawayId: string, round: number, excluded: string[]) => {
    const entries = await Prisma.ceGiveawayEntry.findMany({
        where: { giveawayId },
        select: { userId: true },
    });

    const pool = entries.map((row) => row.userId).filter((id) => !excluded.includes(id));
    if (!pool.length) return { winnerId: null, fingerprint: entriesFingerprint([]), index: -1, pool: 0 };

    const seed = seedFor(giveawayId);
    const fingerprint = entriesFingerprint(pool);
    const index = drawIndex(seed, fingerprint, round, pool.length);

    return { winnerId: [...pool].sort()[index] ?? null, fingerprint, index, pool: pool.length, seed };
};

/**
 * Closes a live giveaway and selects the winner. Safe to call more than once,
 * a giveaway that is already drawn is returned untouched, which matters because
 * both the sweeper and a management click can land at the same second.
 */
export const drawGiveaway = async (giveawayId: string, actorId = "system:ce-scheduler") => {
    const giveaway = await requireGiveaway(giveawayId);
    if (giveaway.drawnAt) return giveaway;
    assertCe(giveaway.status === "LIVE", "Only a live giveaway can be drawn.", 409);

    const result = await drawOnce(giveawayId, 0, []);
    const seed = seedFor(giveawayId);

    if (!result.winnerId) {
        const ended = await Prisma.ceGiveaway.update({
            where: { id: giveawayId },
            data: { status: "ENDED", drawnAt: new Date(), seedRevealed: seed },
        });
        await writeCeAudit({
            actorId,
            action: "giveaway.drawn_empty",
            entityType: "giveaway",
            entityId: giveawayId,
            summary: `"${giveaway.prizeName}" ended with no valid entries`,
        });
        return ended;
    }

    const ackDeadline = new Date(
        Date.now() + CE_GIVEAWAY_RULES.winnerAcknowledgementHours * 60 * 60 * 1000,
    );

    const updated = await Prisma.ceGiveaway.update({
        where: { id: giveawayId },
        data: {
            status: "AWAITING_ACKNOWLEDGEMENT",
            drawnAt: new Date(),
            seedRevealed: seed,
            winnerId: result.winnerId,
            winnerAckDeadline: ackDeadline,
        },
    });

    await createUserNotification({
        userId: result.winnerId,
        kind: "CE_GIVEAWAY_WON",
        title: `You won: ${giveaway.prizeName}`,
        body: `Claim it within ${CE_GIVEAWAY_RULES.winnerAcknowledgementHours} hours or it is re-drawn.`,
        targetHref: `/giveaways/${giveaway.slug}`,
        dm: true,
    }).catch(() => null);

    await postCeAnnouncement({
        channelId: giveaway.discordChannelId,
        markdown: `The draw for **${giveaway.prizeName}** is done.\nCongratulations <@${result.winnerId}>. Claim it on the website within ${CE_GIVEAWAY_RULES.winnerAcknowledgementHours} hours.`,
        linkPath: `/giveaways/${giveaway.slug}`,
    });

    await writeCeAudit({
        actorId,
        action: "giveaway.drawn",
        entityType: "giveaway",
        entityId: giveawayId,
        summary: `Drew ${result.winnerId} from ${result.pool} entries`,
        data: {
            round: 0,
            index: result.index,
            fingerprint: result.fingerprint,
            seedCommitment: giveaway.seedCommitment,
        },
    });

    return updated;
};

/** Winner never claimed it: the next name comes out of the same verifiable draw. */
export const redrawGiveaway = async (giveawayId: string, actorId = "system:ce-scheduler") => {
    const giveaway = await requireGiveaway(giveawayId);
    assertCe(
        giveaway.status === "AWAITING_ACKNOWLEDGEMENT",
        "This giveaway is not waiting on a winner.",
        409,
    );

    const excluded = [...giveaway.previousWinnerIds, giveaway.winnerId].filter(
        (id): id is string => Boolean(id),
    );
    const round = giveaway.redrawCount + 1;
    const result = await drawOnce(giveawayId, round, excluded);

    if (!result.winnerId) {
        const ended = await Prisma.ceGiveaway.update({
            where: { id: giveawayId },
            data: {
                status: "ENDED",
                previousWinnerIds: excluded,
                winnerId: null,
                redrawCount: round,
            },
        });
        await writeCeAudit({
            actorId,
            action: "giveaway.redraw_exhausted",
            entityType: "giveaway",
            entityId: giveawayId,
            summary: `"${giveaway.prizeName}" ran out of eligible entries after ${round} draw(s)`,
        });
        return ended;
    }

    const updated = await Prisma.ceGiveaway.update({
        where: { id: giveawayId },
        data: {
            previousWinnerIds: excluded,
            winnerId: result.winnerId,
            redrawCount: round,
            winnerAckDeadline: new Date(
                Date.now() + CE_GIVEAWAY_RULES.winnerAcknowledgementHours * 60 * 60 * 1000,
            ),
        },
    });

    await createUserNotification({
        userId: result.winnerId,
        kind: "CE_GIVEAWAY_REDRAWN",
        title: `You won: ${giveaway.prizeName}`,
        body: `The previous winner did not claim in time. Claim within ${CE_GIVEAWAY_RULES.winnerAcknowledgementHours} hours.`,
        targetHref: `/giveaways/${giveaway.slug}`,
        dm: true,
    }).catch(() => null);

    await writeCeAudit({
        actorId,
        action: "giveaway.redrawn",
        entityType: "giveaway",
        entityId: giveawayId,
        summary: `Re-drew ${result.winnerId} (round ${round})`,
        data: { round, index: result.index, fingerprint: result.fingerprint },
    });

    return updated;
};

/**
 * The winner claiming their prize is what releases it. Escrowed codes go to the
 * inbox, currency lands on the balance, and anything physical becomes a tracked
 * task, the same ledger every event prize goes through.
 */
export const acknowledgePrize = async (userId: string, giveawayId: string) => {
    const giveaway = await requireGiveaway(giveawayId);
    assertCe(giveaway.winnerId === userId, "You are not the winner of this giveaway.", 403);
    assertCe(
        giveaway.status === "AWAITING_ACKNOWLEDGEMENT",
        "This prize has already been released.",
        409,
    );

    const award = await awardPrize({
        sourceType: "GIVEAWAY",
        giveawayId,
        userId,
        prizeKind: giveaway.prizeKind as CePrizeKind,
        amount: giveaway.prizeKind === "VINYLS" || giveaway.prizeKind === "VINTOKENS"
            ? Math.round(giveaway.prizeValueUsd)
            : null,
        valueUsd: giveaway.prizeValueUsd,
        label: giveaway.prizeName,
        targetHref: `/giveaways/${giveaway.slug}`,
        escrowCipher: giveaway.escrowCipher,
        actorId: userId,
    });

    const updated = await Prisma.ceGiveaway.update({
        where: { id: giveawayId },
        data: {
            status: "ENDED",
            winnerAckAt: new Date(),
            deliveredAt: award.status === "DELIVERED" ? new Date() : null,
            escrowReleasedAt: giveaway.escrowCipher ? new Date() : null,
        },
    });

    await writeCeAudit({
        actorId: userId,
        action: "giveaway.acknowledged",
        entityType: "giveaway",
        entityId: giveawayId,
        summary: `Winner claimed "${giveaway.prizeName}" (${award.status.toLowerCase()})`,
    });

    return { giveaway: updated, award };
};

// --------------------------------------------------------------------------
// Reading + maintenance
// --------------------------------------------------------------------------

export const getGiveaway = async (giveawayId: string) =>
    Prisma.ceGiveaway.findUnique({ where: { id: giveawayId } });

export const getGiveawayBySlug = async (slug: string) =>
    Prisma.ceGiveaway.findUnique({ where: { slug } });

export const requireGiveaway = async (giveawayId: string) => {
    const giveaway = await getGiveaway(giveawayId);
    assertCe(giveaway, "Giveaway not found.", 404, "CE_GIVEAWAY_NOT_FOUND");
    return giveaway!;
};

export const listGiveaways = async (filter: { status?: string[]; sponsorId?: string; limit?: number } = {}) => {
    const where: Record<string, unknown> = {};
    if (filter.status?.length) where.status = { in: filter.status };
    if (filter.sponsorId) where.sponsorId = filter.sponsorId;

    return Prisma.ceGiveaway.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        take: Math.min(Math.max(filter.limit ?? 60, 1), 200),
    });
};

export const listEntries = async (giveawayId: string) =>
    Prisma.ceGiveawayEntry.findMany({
        where: { giveawayId },
        orderBy: { createdAt: "asc" },
        take: 5000,
    });

/**
 * Draws whatever is due and re-draws whatever went unclaimed. Runs on the same
 * cadence as the event scheduler.
 */
export const runGiveawayMaintenance = async (now = new Date()) => {
    const due = await Prisma.ceGiveaway.findMany({
        where: { status: "LIVE", endAt: { lte: now } },
        take: 25,
    });
    for (const giveaway of due) {
        await drawGiveaway(giveaway.id).catch((error) =>
            console.warn("[ce] giveaway draw failed", giveaway.id, error),
        );
    }

    const expired = await Prisma.ceGiveaway.findMany({
        where: { status: "AWAITING_ACKNOWLEDGEMENT", winnerAckDeadline: { lte: now } },
        take: 25,
    });
    for (const giveaway of expired) {
        await redrawGiveaway(giveaway.id).catch((error) =>
            console.warn("[ce] giveaway redraw failed", giveaway.id, error),
        );
    }

    return { drawn: due.length, redrawn: expired.length };
};

/** Verification payload for the public "how was this drawn" panel. */
export const buildDrawProof = async (giveawayId: string) => {
    const giveaway = await requireGiveaway(giveawayId);
    if (!giveaway.drawnAt || !giveaway.seedRevealed) {
        return {
            drawn: false,
            commitment: giveaway.seedCommitment,
            algorithm: giveaway.drawAlgorithm,
        };
    }

    const entries = await Prisma.ceGiveawayEntry.findMany({
        where: { giveawayId },
        select: { userId: true },
    });
    const excluded = giveaway.previousWinnerIds;
    const pool = entries.map((row) => row.userId).filter((id) => !excluded.includes(id));

    const proof = verifyDraw({
        seed: giveaway.seedRevealed,
        commitment: giveaway.seedCommitment ?? "",
        fingerprint: entriesFingerprint(pool),
        round: giveaway.redrawCount,
        entryUserIds: pool,
    });

    return {
        drawn: true,
        algorithm: giveaway.drawAlgorithm,
        commitment: giveaway.seedCommitment,
        seed: giveaway.seedRevealed,
        fingerprint: entriesFingerprint(pool),
        round: giveaway.redrawCount,
        entryCount: pool.length,
        // A draw with nobody in it has nothing to verify. Saying the seed
        // "reproduces the recorded winner" when both sides are null would be a
        // fairness claim that is technically true and practically meaningless.
        hadEntries: pool.length > 0,
        commitmentOk: proof.commitmentOk,
        matchesRecordedWinner: pool.length > 0 ? proof.winnerId === giveaway.winnerId : null,
    };
};
