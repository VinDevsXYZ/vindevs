/**
 * Prize distribution.
 *
 * One ledger for everything owed to a winner. The failure this replaces is
 * specific: a staff member confirms a result, means to hand the prize over, and
 * forgets. So Vinyls and VinTokens move the instant a result is confirmed,
 * escrowed codes go straight to the winner's inbox, and the only prizes that
 * still need a person are the ones that physically cannot be automated, those
 * stay open as tracked tasks rather than quietly evaporating.
 */

import { Prisma } from "@/utils/prisma";
import { createUserNotification } from "@/services/UserNotificationService";
import { decryptToken } from "@/services/AuthService/tokenCrypto";
import { prizeDefinition, type CeAwardChannel, type CePrizeKind } from "./definitions";
import { writeCeAudit } from "./audit";
import { assertCe, type CeAccess } from "./access";

export type CeAwardInput = {
    sourceType: "EVENT" | "GIVEAWAY";
    eventId?: string | null;
    giveawayId?: string | null;
    userId: string;
    prizeKind: CePrizeKind;
    amount?: number | null;
    valueUsd?: number | null;
    placement?: number | null;
    /** Title used in the winner's inbox. */
    label: string;
    targetHref: string;
    /** Encrypted code for escrowed prizes; decrypted only at delivery. */
    escrowCipher?: string | null;
    actorId: string;
};

const awardKey = (input: CeAwardInput) =>
    [
        input.sourceType,
        input.eventId ?? input.giveawayId ?? "unknown",
        input.userId,
        input.placement ?? 0,
    ].join(":");

const creditBalance = async (
    userId: string,
    field: "vinylsBalance" | "vinTokensBalance",
    amount: number,
) => {
    await Prisma.userProfile.upsert({
        where: { discordId: userId },
        create: { discordId: userId, [field]: amount },
        update: { [field]: { increment: amount } },
    });
};

// --------------------------------------------------------------------------
// Delivery
// --------------------------------------------------------------------------

const deliverBalance = async (award: { userId: string; prizeKind: string; amount: number | null }) => {
    const amount = Math.max(0, Math.trunc(award.amount ?? 0));
    if (amount <= 0) {
        return { ok: false, error: "No amount was set on this prize." };
    }
    await creditBalance(
        award.userId,
        award.prizeKind === "VINTOKENS" ? "vinTokensBalance" : "vinylsBalance",
        amount,
    );
    return { ok: true, error: null };
};

const deliverCode = async (
    input: CeAwardInput,
): Promise<{ ok: boolean; error: string | null; notificationId: string | null }> => {
    if (!input.escrowCipher) {
        return { ok: false, error: "No escrowed code is attached to this prize.", notificationId: null };
    }

    let code: string;
    try {
        code = decryptToken(input.escrowCipher);
    } catch {
        return { ok: false, error: "The escrowed code could not be decrypted.", notificationId: null };
    }
    if (!code) {
        return { ok: false, error: "The escrowed code was empty.", notificationId: null };
    }

    // Deliberately not DM'd. The site inbox is an authenticated surface; a
    // Discord DM is a copy of the code sitting in a third-party system forever.
    const notification = await createUserNotification({
        userId: input.userId,
        kind: "CE_PRIZE_DELIVERED",
        title: `Your prize: ${input.label}`,
        body: `Your code is ${code}. It is shown here and nowhere else, so redeem it before it expires.`,
        targetHref: input.targetHref,
        metadata: { ceAward: true, prizeKind: input.prizeKind },
        dm: false,
    });

    return { ok: true, error: null, notificationId: notification?.id ?? null };
};

const openManualTask = async (input: CeAwardInput) => {
    const notification = await createUserNotification({
        userId: input.userId,
        kind: "CE_PRIZE_PENDING",
        title: `You won: ${input.label}`,
        body: "A CE staff member will be in touch to arrange delivery. This stays on their task list until it is confirmed.",
        targetHref: input.targetHref,
        dm: true,
    });
    return notification?.id ?? null;
};

/**
 * Creates the ledger row and attempts delivery in one call. The idempotency key
 * is what makes it safe to call from a trigger, a manual confirm and a retry,
 * the second caller finds the existing row and returns it untouched.
 */
export const awardPrize = async (input: CeAwardInput) => {
    const definition = prizeDefinition(input.prizeKind);
    const idempotencyKey = awardKey(input);

    const existing = await Prisma.cePrizeAward.findUnique({ where: { idempotencyKey } });
    if (existing && existing.status !== "FAILED") return existing;

    const base = {
        sourceType: input.sourceType,
        eventId: input.eventId ?? null,
        giveawayId: input.giveawayId ?? null,
        userId: input.userId,
        prizeKind: input.prizeKind,
        amount: input.amount ?? null,
        valueUsd: input.valueUsd ?? null,
        placement: input.placement ?? null,
        channel: definition.channel as CeAwardChannel,
    };

    const award =
        existing ??
        (await Prisma.cePrizeAward.create({
            data: { ...base, idempotencyKey, status: "PENDING" },
        }));

    let status: "DELIVERED" | "MANUAL_TASK" | "FAILED" = "FAILED";
    let failureReason: string | null = null;
    let notificationId: string | null = null;

    if (definition.channel === "BALANCE_CREDIT") {
        const result = await deliverBalance({
            userId: input.userId,
            prizeKind: input.prizeKind,
            amount: input.amount ?? null,
        });
        status = result.ok ? "DELIVERED" : "FAILED";
        failureReason = result.error;
        if (result.ok) {
            const notification = await createUserNotification({
                userId: input.userId,
                kind: "CE_PRIZE_DELIVERED",
                title: `Your prize: ${input.label}`,
                body: `${input.amount} ${definition.label} have been added to your balance.`,
                targetHref: input.targetHref,
                dm: true,
            });
            notificationId = notification?.id ?? null;
        }
    } else if (definition.channel === "INBOX_CODE") {
        const result = await deliverCode(input);
        status = result.ok ? "DELIVERED" : "FAILED";
        failureReason = result.error;
        notificationId = result.notificationId;
    } else {
        notificationId = await openManualTask(input);
        status = "MANUAL_TASK";
    }

    const updated = await Prisma.cePrizeAward.update({
        where: { id: award.id },
        data: {
            status,
            failureReason,
            notificationId,
            deliveredAt: status === "DELIVERED" ? new Date() : null,
        },
    });

    await writeCeAudit({
        actorId: input.actorId,
        action: "award.created",
        entityType: "award",
        entityId: updated.id,
        summary: `${input.label} → ${input.userId} (${status.toLowerCase().replace("_", " ")})`,
        data: {
            channel: definition.channel,
            prizeKind: input.prizeKind,
            amount: input.amount ?? null,
        },
    });

    return updated;
};

/** Closes a manual prize once a staff member confirms it actually arrived. */
export const markAwardDelivered = async (
    access: CeAccess,
    awardId: string,
    note: string,
) => {
    const award = await Prisma.cePrizeAward.findUnique({ where: { id: awardId } });
    assertCe(award, "Prize record not found.", 404, "CE_AWARD_NOT_FOUND");
    assertCe(
        award!.status === "MANUAL_TASK" || award!.status === "FAILED",
        "This prize was already delivered automatically.",
        409,
    );

    const updated = await Prisma.cePrizeAward.update({
        where: { id: awardId },
        data: {
            status: "DELIVERED",
            deliveredAt: new Date(),
            deliveredBy: access.userId,
            taskNote: note.slice(0, 500),
            failureReason: null,
        },
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "award.delivered",
        entityType: "award",
        entityId: awardId,
        summary: `Confirmed delivery of ${award!.prizeKind} to ${award!.userId}`,
    });

    return updated;
};

/** Retries a delivery that failed for a transient reason. */
export const retryAward = async (access: CeAccess, awardId: string, escrowCipher?: string | null) => {
    const award = await Prisma.cePrizeAward.findUnique({ where: { id: awardId } });
    assertCe(award, "Prize record not found.", 404, "CE_AWARD_NOT_FOUND");
    assertCe(award!.status === "FAILED", "This prize is not in a failed state.", 409);

    return awardPrize({
        sourceType: award!.sourceType as "EVENT" | "GIVEAWAY",
        eventId: award!.eventId,
        giveawayId: award!.giveawayId,
        userId: award!.userId,
        prizeKind: award!.prizeKind as CePrizeKind,
        amount: award!.amount,
        valueUsd: award!.valueUsd,
        placement: award!.placement,
        label: `${award!.prizeKind} prize`,
        targetHref: award!.eventId ? `/staff/events/${award!.eventId}` : "/giveaways",
        escrowCipher: escrowCipher ?? null,
        actorId: access.userId,
    });
};

export const listAwards = async (filter: {
    eventId?: string;
    giveawayId?: string;
    userId?: string;
    status?: string[];
    limit?: number;
}) => {
    const where: Record<string, unknown> = {};
    if (filter.eventId) where.eventId = filter.eventId;
    if (filter.giveawayId) where.giveawayId = filter.giveawayId;
    if (filter.userId) where.userId = filter.userId;
    if (filter.status?.length) where.status = { in: filter.status };

    return Prisma.cePrizeAward.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(filter.limit ?? 100, 1), 300),
    });
};

/** Everything still waiting on a human, for the staff dashboard. */
export const listOpenPrizeTasks = async () =>
    Prisma.cePrizeAward.findMany({
        where: { status: { in: ["MANUAL_TASK", "FAILED"] } },
        orderBy: { createdAt: "asc" },
        take: 100,
    });
