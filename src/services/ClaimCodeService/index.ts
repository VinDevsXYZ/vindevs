import { customAlphabet } from "nanoid";
import { Prisma } from "@/utils/prisma";
import {
    DECORATION_CATALOG,
    getExperienceSnapshot,
    isSuperuser,
} from "@/services/ExperienceService";

const generateCodeSuffix = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 10);
const generateRedemptionId = customAlphabet(
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    24
);
const MAX_TITLE_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_DECORATIONS_PER_CODE = 12;
const MAX_CLAIM_CODE_LENGTH = 40;
const MAX_ADMIN_LOGS = 200;
const GLOBAL_REDEMPTION_LOCK = "00:claim-redemption-global";

const CATALOG_BY_ID = new Map(DECORATION_CATALOG.map((item) => [item.id, item]));
const redemptionLocks = new Map<string, Promise<void>>();

export class ClaimCodeError extends Error {
    constructor(
        message: string,
        public readonly errorCode:
            | "INVALID_CODE"
            | "INACTIVE_CODE"
            | "EXPIRED_CODE"
            | "FULLY_REDEEMED"
            | "ALREADY_REDEEMED"
            | "REDEMPTION_FAILED",
        public readonly status: number
    ) {
        super(message);
        this.name = "ClaimCodeError";
    }
}

const normalizeCode = (value: string) =>
    value
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "-")
        .replace(/[^A-Z0-9_-]/g, "")
        .slice(0, MAX_CLAIM_CODE_LENGTH);

const normalizeText = (value: unknown, limit: number) =>
    typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";

const normalizePositiveInt = (value: unknown) => {
    const parsed =
        typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
    if (!Number.isFinite(parsed)) return null;
    const next = Math.trunc(parsed);
    return next > 0 ? next : null;
};

const normalizeNonNegativeInt = (value: unknown) => {
    const parsed =
        typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.trunc(parsed));
};

const parseExpiresAt = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) {
        throw new Error("Expiration date is invalid.");
    }
    if (parsed.getTime() <= Date.now()) {
        throw new Error("Expiration date must be in the future.");
    }
    return parsed;
};

const normalizeDecorationIds = (value: unknown) => {
    const rawItems = Array.isArray(value)
        ? value
        : typeof value === "string"
          ? value.split(/[,\s]+/)
          : [];
    const ids = Array.from(
        new Set(
            rawItems
                .map((item) => (typeof item === "string" ? item.trim() : ""))
                .filter(Boolean)
        )
    );

    if (ids.length > MAX_DECORATIONS_PER_CODE) {
        throw new Error(`A claim code can grant up to ${MAX_DECORATIONS_PER_CODE} decorations.`);
    }

    const unknown = ids.filter((id) => !CATALOG_BY_ID.has(id));
    if (unknown.length) {
        throw new Error(`Unknown decoration id: ${unknown.join(", ")}.`);
    }

    return ids;
};

const isUniqueConstraintError = (error: unknown) => {
    const record = error as { code?: unknown; message?: unknown };
    return (
        String(record?.code ?? "") === "P2002" ||
        String(record?.message ?? "").includes("Unique constraint") ||
        String(record?.message ?? "").includes("E11000")
    );
};

const withRedemptionLocks = async <T>(keys: string[], task: () => Promise<T>) => {
    const sortedKeys = Array.from(new Set(keys)).sort();
    const releases: Array<() => void> = [];

    for (const key of sortedKeys) {
        const previous = redemptionLocks.get(key) ?? Promise.resolve();
        let release = () => {};
        const current = new Promise<void>((resolve) => {
            release = resolve;
        });
        const queued = previous.then(() => current);
        redemptionLocks.set(key, queued);
        await previous;
        releases.push(() => {
            release();
            if (redemptionLocks.get(key) === queued) {
                redemptionLocks.delete(key);
            }
        });
    }

    try {
        return await task();
    } finally {
        releases.reverse().forEach((release) => release());
    }
};

const writeAttemptLog = async (input: {
    codeId?: string | null;
    code: string;
    userId: string;
    outcome: "SUCCESS" | "FAILED";
    reason?: string | null;
    redemptionId?: string | null;
}) => {
    try {
        await withRedemptionLocks([GLOBAL_REDEMPTION_LOCK], () =>
            Prisma.claimCodeRedemptionLog.create({
                data: {
                    codeId: input.codeId ?? null,
                    code: input.code,
                    userId: input.userId,
                    outcome: input.outcome,
                    reason: input.reason ?? null,
                    redemptionId: input.redemptionId ?? null,
                },
            })
        );
    } catch (error) {
        console.error("Failed to write claim-code redemption log:", error);
    }
};

const assertRedeemable = (
    claimCode: {
        active: boolean;
        expiresAt: Date | null;
        maxRedemptions: number | null;
        claimedCount: number;
    },
    now: Date
) => {
    if (!claimCode.active) {
        throw new ClaimCodeError("This claim code is no longer active.", "INACTIVE_CODE", 410);
    }
    if (claimCode.expiresAt && claimCode.expiresAt.getTime() <= now.getTime()) {
        throw new ClaimCodeError("This claim code has expired.", "EXPIRED_CODE", 410);
    }
    if (
        typeof claimCode.maxRedemptions === "number" &&
        claimCode.claimedCount >= claimCode.maxRedemptions
    ) {
        throw new ClaimCodeError(
            "This claim code has already been fully redeemed.",
            "FULLY_REDEEMED",
            409
        );
    }
};

export type CreateClaimCodeInput = {
    code?: unknown;
    title?: unknown;
    description?: unknown;
    vinTokens?: unknown;
    decorationIds?: unknown;
    maxRedemptions?: unknown;
    expiresAt?: unknown;
    active?: unknown;
    allowRepeatRedemptions?: unknown;
};

export const listClaimCodesForSuperuser = async (actorId: string) => {
    if (!isSuperuser(actorId)) {
        throw new Error("Only superusers can view claim codes.");
    }

    return Prisma.claimCode.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
    });
};

export const listClaimCodeRedemptionLogsForSuperuser = async (
    actorId: string,
    limit = 100
) => {
    if (!isSuperuser(actorId)) {
        throw new Error("Only superusers can view claim-code logs.");
    }

    return Prisma.claimCodeRedemptionLog.findMany({
        orderBy: { createdAt: "desc" },
        take: Math.min(MAX_ADMIN_LOGS, Math.max(1, Math.trunc(limit) || 100)),
    });
};

export const createClaimCode = async (
    actorId: string,
    input: CreateClaimCodeInput
) => {
    if (!isSuperuser(actorId)) {
        throw new Error("Only superusers can create claim codes.");
    }

    const requestedCode =
        typeof input.code === "string" ? normalizeCode(input.code) : "";
    const code = requestedCode || `VIN-${generateCodeSuffix()}`;
    if (code.length < 4) {
        throw new Error("Claim code must be at least 4 characters.");
    }

    const title = normalizeText(input.title, MAX_TITLE_LENGTH) || "Free prize";
    const description = normalizeText(input.description, MAX_DESCRIPTION_LENGTH) || null;
    const vinTokens = normalizeNonNegativeInt(input.vinTokens);
    const decorationIds = normalizeDecorationIds(input.decorationIds);
    const maxRedemptions = normalizePositiveInt(input.maxRedemptions);
    const expiresAt = parseExpiresAt(input.expiresAt);

    if (vinTokens <= 0 && decorationIds.length === 0) {
        throw new Error("Add at least one reward: VinTokens or decorations.");
    }

    try {
        return await withRedemptionLocks([GLOBAL_REDEMPTION_LOCK], () =>
            Prisma.claimCode.create({
                data: {
                    code,
                    title,
                    description,
                    vinTokens,
                    decorationIds,
                    maxRedemptions,
                    active: input.active !== false,
                    allowRepeatRedemptions: input.allowRepeatRedemptions === true,
                    expiresAt,
                    createdById: actorId,
                },
            })
        );
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            throw new Error("That claim code already exists.");
        }
        throw error;
    }
};

export const updateClaimCodeForSuperuser = async (
    actorId: string,
    rawCode: unknown,
    input: { active?: unknown; allowRepeatRedemptions?: unknown }
) => {
    if (!isSuperuser(actorId)) {
        throw new Error("Only superusers can update claim codes.");
    }

    const code = typeof rawCode === "string" ? normalizeCode(rawCode) : "";
    if (!code) throw new Error("Claim code is required.");

    const data: { active?: boolean; allowRepeatRedemptions?: boolean } = {};
    if (typeof input.active === "boolean") data.active = input.active;
    if (typeof input.allowRepeatRedemptions === "boolean") {
        data.allowRepeatRedemptions = input.allowRepeatRedemptions;
    }
    if (!Object.keys(data).length) throw new Error("No claim-code changes supplied.");

    return withRedemptionLocks([GLOBAL_REDEMPTION_LOCK], () =>
        Prisma.claimCode.update({
            where: { code },
            data,
        })
    );
};

export const redeemClaimCode = async (userId: string, rawCode: unknown) => {
    const code = typeof rawCode === "string" ? normalizeCode(rawCode) : "";
    if (!code) {
        const error = new ClaimCodeError("Enter a claim code.", "INVALID_CODE", 400);
        await writeAttemptLog({
            code,
            userId,
            outcome: "FAILED",
            reason: error.message,
        });
        throw error;
    }

    let knownCodeId: string | null = null;

    try {
        const redemption = await withRedemptionLocks(
            [GLOBAL_REDEMPTION_LOCK, `code:${code}`, `user:${userId}`],
            () =>
                Prisma.$transaction(async (tx: any) => {
                    const now = new Date();
                    const claimCode = await tx.claimCode.findUnique({
                        where: { code },
                    });

                    if (!claimCode) {
                        throw new ClaimCodeError("Claim code not found.", "INVALID_CODE", 404);
                    }
                    knownCodeId = claimCode.id;
                    assertRedeemable(claimCode, now);

                    if (!claimCode.allowRepeatRedemptions) {
                        const existing = await tx.claimCodeRedemption.findFirst({
                            where: {
                                userId,
                                OR: [
                                    { codeId: claimCode.id },
                                    { codeId: claimCode.code },
                                    { code: claimCode.code },
                                ],
                            },
                        });
                        if (existing) {
                            throw new ClaimCodeError(
                                "You already redeemed this claim code.",
                                "ALREADY_REDEEMED",
                                409
                            );
                        }
                    }

                    const reservationWhere: Record<string, unknown> = {
                        id: claimCode.id,
                        active: true,
                        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                    };
                    if (typeof claimCode.maxRedemptions === "number") {
                        reservationWhere.claimedCount = { lt: claimCode.maxRedemptions };
                    }
                    const reserved = await tx.claimCode.updateMany({
                        where: reservationWhere,
                        data: { claimedCount: { increment: 1 } },
                    });
                    if (reserved.count !== 1) {
                        const current = await tx.claimCode.findUnique({
                            where: { id: claimCode.id },
                        });
                        if (current) assertRedeemable(current, now);
                        throw new ClaimCodeError(
                            "This claim code could not be reserved.",
                            "REDEMPTION_FAILED",
                            409
                        );
                    }

                    const profile = await tx.userProfile.findUnique({
                        where: { discordId: userId },
                    });
                    const currentInventory = Array.isArray(profile?.decorationInventory)
                        ? profile.decorationInventory.filter(
                              (item: unknown): item is string =>
                                  typeof item === "string" && Boolean(item)
                          )
                        : [];
                    const rewardDecorations = claimCode.decorationIds.filter((id: string) =>
                        CATALOG_BY_ID.has(id)
                    );
                    const newDecorations = rewardDecorations.filter(
                        (id: string) => !currentInventory.includes(id)
                    );
                    const firstDecoration = rewardDecorations[0] ?? null;
                    const updateData: Record<string, unknown> = {
                        vinTokensBalance: { increment: Math.max(0, claimCode.vinTokens) },
                    };
                    if (newDecorations.length) {
                        updateData.decorationInventory = { push: newDecorations };
                    }
                    if (!profile?.activePortfolioDecoration && firstDecoration) {
                        updateData.activePortfolioDecoration = firstDecoration;
                    }
                    if (!profile?.activeMarketplaceDecoration && firstDecoration) {
                        updateData.activeMarketplaceDecoration = firstDecoration;
                    }

                    const updatedProfile = await tx.userProfile.upsert({
                        where: { discordId: userId },
                        create: {
                            discordId: userId,
                            vinylsBalance: 0,
                            vinTokensBalance: Math.max(0, claimCode.vinTokens),
                            decorationInventory: newDecorations,
                            activePortfolioDecoration: firstDecoration,
                            activeMarketplaceDecoration: firstDecoration,
                        },
                        update: updateData,
                    });

                    const redemptionId = claimCode.allowRepeatRedemptions
                        ? generateRedemptionId()
                        : `${claimCode.id}:${userId}`;
                    let created;
                    try {
                        created = await tx.claimCodeRedemption.create({
                            data: {
                                id: redemptionId,
                                codeId: claimCode.id,
                                code: claimCode.code,
                                userId,
                                vinTokens: claimCode.vinTokens,
                                decorationIds: rewardDecorations,
                                redeemedAt: now,
                            },
                        });
                    } catch (error) {
                        if (isUniqueConstraintError(error)) {
                            throw new ClaimCodeError(
                                "You already redeemed this claim code.",
                                "ALREADY_REDEEMED",
                                409
                            );
                        }
                        throw error;
                    }

                    await tx.claimCodeRedemptionLog.create({
                        data: {
                            codeId: claimCode.id,
                            code: claimCode.code,
                            userId,
                            outcome: "SUCCESS",
                            redemptionId: created.id,
                        },
                    });

                    return { claimCode, redemption: created, updatedProfile };
                })
        );

        const experience = await getExperienceSnapshot(userId).catch(() => null);
        const decorations = redemption.redemption.decorationIds
            .map((id: string) => CATALOG_BY_ID.get(id))
            .filter((item: unknown): item is NonNullable<typeof item> => Boolean(item));

        return {
            code: redemption.claimCode.code,
            title: redemption.claimCode.title,
            vinTokens: redemption.redemption.vinTokens,
            decorations,
            experience: experience ?? {
                vinTokens: redemption.updatedProfile.vinTokensBalance,
                decorations: {
                    inventory: redemption.updatedProfile.decorationInventory,
                },
            },
        };
    } catch (error) {
        const logReason =
            error instanceof Error
                ? error.message
                : "Unknown claim-code redemption failure.";
        const claimError =
            error instanceof ClaimCodeError
                ? error
                : new ClaimCodeError(
                      "Unable to redeem claim code. Please try again.",
                      "REDEMPTION_FAILED",
                      500
                  );
        await writeAttemptLog({
            codeId: knownCodeId,
            code,
            userId,
            outcome: "FAILED",
            reason: logReason,
        });
        throw claimError;
    }
};

export const getClaimCodeCatalog = () =>
    DECORATION_CATALOG.map((item) => ({
        id: item.id,
        label: item.label,
        rarity: item.rarity ?? (item.requiresPremium ? "epic" : "common"),
        requiresPremium: item.requiresPremium === true,
    }));
