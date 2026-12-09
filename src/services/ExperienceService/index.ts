import Configuration from "@/Configuration";
import type { UserProfile } from "@/../generated/prisma";
import { Prisma } from "@utils/prisma";
import { fetchUserProfile } from "@/services/secondProfileService";
import {
    filterPremiumInventory,
    resolvePremiumState,
} from "@/services/PremiumService";
import {
    DECORATION_CATALOG,
    HYPE_MODE_NAME,
    HYPE_UNLOCK_COST,
    type DecorationPack,
} from "./catalog";

const DEFAULT_SUPERUSER_ID = Configuration.discordApp.superusers[0] ?? "";
const VINYLS_TO_VINTOKEN_RATE = 10;
const superuserIds = new Set(
    [DEFAULT_SUPERUSER_ID, ...Configuration.discordApp.superusers].filter(
        (value): value is string => typeof value === "string" && value.length > 0
    )
);

const normalizeInventory = (input: unknown): string[] =>
    Array.isArray(input)
        ? input
              .map((item) => (typeof item === "string" ? item.trim() : ""))
              .filter(Boolean)
        : [];

const findDecoration = (id: string): DecorationPack | undefined =>
    DECORATION_CATALOG.find((item) => item.id === id);

export const isSuperuser = (userId: string | null | undefined) =>
    typeof userId === "string" && superuserIds.has(userId);

export const getExperienceSnapshot = async (
    userId: string,
    options?: { profile?: UserProfile | null }
) => {
    // Reuse a caller-preloaded row only when it already carries the migrated
    // token balance; otherwise fetchUserProfile handles create + migration.
    const preloaded = options?.profile;
    const profile =
        preloaded &&
        typeof (preloaded as { vinTokensBalance?: number }).vinTokensBalance ===
            "number"
            ? preloaded
            : await fetchUserProfile(userId);
    const premiumState = resolvePremiumState(profile);
    const premiumActive = premiumState.active;
    const hypeUnlockedAt =
        (profile as { hypeModeUnlockedAt?: Date | null }).hypeModeUnlockedAt ??
        null;
    const hypeUnlocked = Boolean(hypeUnlockedAt);
    const hypeEnabled =
        Boolean((profile as { hypeModeEnabled?: boolean }).hypeModeEnabled) &&
        hypeUnlocked;
    const inventory = normalizeInventory(
        (profile as { decorationInventory?: string[] }).decorationInventory
    );
    const allowedCatalog = filterPremiumInventory(DECORATION_CATALOG, premiumActive);
    const allowedIds = new Set(allowedCatalog.map((item) => item.id));
    const sanitizedInventory = inventory;

    const resolveActiveDecoration = (value: string | null | undefined) =>
        value && allowedIds.has(value) ? value : null;
    const activePortfolioDecoration = resolveActiveDecoration(
        (profile as { activePortfolioDecoration?: string | null })
            .activePortfolioDecoration ?? null
    );
    const activeMarketplaceDecoration = resolveActiveDecoration(
        (profile as { activeMarketplaceDecoration?: string | null })
            .activeMarketplaceDecoration ?? null
    );

    return {
        vinTokens:
            (profile as { vinTokensBalance?: number }).vinTokensBalance ??
            profile.vinylsBalance ??
            0,
        vinyls: profile.vinylsBalance ?? 0,
        premium: {
            ...premiumState,
            price: Configuration.premium.monthlyPriceUsd,
        },
        hype: {
            name: HYPE_MODE_NAME,
            enabled: hypeEnabled,
            unlocked: hypeUnlocked,
            unlockedAt: hypeUnlockedAt,
            cost: HYPE_UNLOCK_COST,
        },
        decorations: {
            inventory: sanitizedInventory,
            activePortfolio: activePortfolioDecoration,
            activeMarketplace: activeMarketplaceDecoration,
            catalog: allowedCatalog,
        },
        superuser: isSuperuser(userId),
    };
};

export const unlockHypeMode = async (userId: string) => {
    const profile = await fetchUserProfile(userId);
    const alreadyUnlocked = Boolean(
        (profile as { hypeModeUnlockedAt?: Date | null }).hypeModeUnlockedAt
    );

    if (!alreadyUnlocked) {
        const balance =
            (profile as { vinTokensBalance?: number }).vinTokensBalance ??
            profile.vinylsBalance ??
            0;
        if (balance < HYPE_UNLOCK_COST) {
            throw new Error(
                `${HYPE_MODE_NAME} costs ${HYPE_UNLOCK_COST} VinTokens. You only have ${balance}.`
            );
        }

        await Prisma.userProfile.update({
            where: { discordId: userId },
            data: {
                vinTokensBalance: balance - HYPE_UNLOCK_COST,
                hypeModeEnabled: true,
                hypeModeUnlockedAt: new Date(),
            },
        });
    } else {
        await Prisma.userProfile.update({
            where: { discordId: userId },
            data: {
                hypeModeEnabled: true,
                hypeModeUnlockedAt:
                    (profile as { hypeModeUnlockedAt?: Date | null }).hypeModeUnlockedAt ??
                    new Date(),
            },
        });
    }

    return getExperienceSnapshot(userId);
};

export const setHypeModeEnabled = async (userId: string, enabled: boolean) => {
    const profile = await fetchUserProfile(userId);
    const unlockedAt = (profile as { hypeModeUnlockedAt?: Date | null })
        .hypeModeUnlockedAt;
    if (!unlockedAt) {
        throw new Error(`Unlock ${HYPE_MODE_NAME} with VinTokens before enabling it.`);
    }

    await Prisma.userProfile.update({
        where: { discordId: userId },
        data: {
            hypeModeEnabled: enabled,
        },
    });

    return getExperienceSnapshot(userId);
};

export const purchaseDecoration = async (userId: string, decorationId: string) => {
    const decoration = findDecoration(decorationId);
    if (!decoration) {
        throw new Error("Style overlay not found.");
    }

    const profile = await fetchUserProfile(userId);
    const premiumState = resolvePremiumState(profile);
    if (decoration.requiresPremium && !premiumState.active) {
        throw new Error("Premium subscription required for this style overlay.");
    }
    const inventory = normalizeInventory(
        (profile as { decorationInventory?: string[] }).decorationInventory
    );
    if (inventory.includes(decoration.id)) {
        return getExperienceSnapshot(userId);
    }

    const balance =
        (profile as { vinTokensBalance?: number }).vinTokensBalance ??
        profile.vinylsBalance ??
        0;
    if (balance < decoration.price) {
        throw new Error(
            `${decoration.label} costs ${decoration.price} VinTokens. You only have ${balance}.`
        );
    }

    const updatedInventory = [...inventory, decoration.id];
    const data: Record<string, any> = {
        vinTokensBalance: balance - decoration.price,
        decorationInventory: updatedInventory,
    };

    if (!(profile as { activePortfolioDecoration?: string | null }).activePortfolioDecoration) {
        data.activePortfolioDecoration = decoration.id;
    }
    if (
        !(profile as { activeMarketplaceDecoration?: string | null }).activeMarketplaceDecoration
    ) {
        data.activeMarketplaceDecoration = decoration.id;
    }

    await Prisma.userProfile.update({
        where: { discordId: userId },
        data,
    });

    return getExperienceSnapshot(userId);
};

export const setActiveDecoration = async (
    userId: string,
    scope: "portfolio" | "marketplace",
    decorationId: string | null
) => {
    const profile = await fetchUserProfile(userId);
    const premiumState = resolvePremiumState(profile);
    const inventory = normalizeInventory(
        (profile as { decorationInventory?: string[] }).decorationInventory
    );

    if (decorationId && !inventory.includes(decorationId)) {
        throw new Error("You have not purchased that style overlay yet.");
    }

    if (decorationId) {
        const decoration = findDecoration(decorationId);
        if (decoration?.requiresPremium && !premiumState.active) {
            throw new Error("Premium subscription required for this style overlay.");
        }
    }

    const data =
        scope === "portfolio"
            ? { activePortfolioDecoration: decorationId }
            : { activeMarketplaceDecoration: decorationId };

    await Prisma.userProfile.update({
        where: { discordId: userId },
        data,
    });

    return getExperienceSnapshot(userId);
};

export const adjustVinTokens = async (
    actorId: string,
    targetUserId: string,
    delta: number
) => {
    if (!isSuperuser(actorId)) {
        throw new Error("Only superusers can adjust VinTokens.");
    }
    if (!Number.isFinite(delta) || delta === 0) {
        throw new Error("Delta must be a non-zero number.");
    }

    const profile = await fetchUserProfile(targetUserId);
    const balance =
        (profile as { vinTokensBalance?: number }).vinTokensBalance ??
        profile.vinylsBalance ??
        0;
    const nextBalance = Math.max(0, balance + Math.trunc(delta));

    const updated = await Prisma.userProfile.update({
        where: { discordId: targetUserId },
        data: {
            vinTokensBalance: nextBalance,
        },
    });

    return {
        vinTokens:
            (updated as { vinTokensBalance?: number }).vinTokensBalance ??
            updated.vinylsBalance ??
            0,
    };
};

export const creditVinTokens = async (userId: string, amount: number) => {
    const delta = Math.trunc(amount);
    if (!Number.isFinite(delta) || delta <= 0) {
        throw new Error("Credit amount must be a positive number.");
    }
    const existing = await Prisma.userProfile.findUnique({
        where: { discordId: userId },
    });
    const hasTokens =
        typeof (existing as { vinTokensBalance?: number })?.vinTokensBalance === "number";
    const legacyBalance =
        typeof (existing as { vinylsBalance?: number })?.vinylsBalance === "number"
            ? (existing as { vinylsBalance?: number })?.vinylsBalance ?? 0
            : 0;
    const currentBalance = hasTokens
        ? (existing as { vinTokensBalance?: number })?.vinTokensBalance ?? 0
        : legacyBalance;
    const nextBalance = Math.max(0, currentBalance + delta);

    const updated = await Prisma.userProfile.upsert({
        where: { discordId: userId },
        create: {
            discordId: userId,
            vinTokensBalance: nextBalance,
            vinylsBalance: hasTokens ? legacyBalance : 0,
        },
        update: {
            vinTokensBalance: nextBalance,
            ...(hasTokens ? {} : { vinylsBalance: 0 }),
        },
    });

    return {
        vinTokens:
            (updated as { vinTokensBalance?: number }).vinTokensBalance ??
            updated.vinylsBalance ??
            0,
    };
};

export const convertVinylsToVinTokens = async (
    userId: string,
    vinylsAmount: number
) => {
    const requested = Math.trunc(vinylsAmount);
    if (!Number.isFinite(requested) || requested <= 0) {
        throw new Error("Provide a positive Vinyls amount to convert.");
    }

    const profile = await fetchUserProfile(userId);
    const vinylsBalance = profile.vinylsBalance ?? 0;
    const tokensToAdd = Math.floor(requested / VINYLS_TO_VINTOKEN_RATE);
    if (tokensToAdd <= 0) {
        throw new Error(
            `You need at least ${VINYLS_TO_VINTOKEN_RATE} Vinyls to convert into VinTokens.`
        );
    }

    const vinylsToSpend = tokensToAdd * VINYLS_TO_VINTOKEN_RATE;
    if (vinylsBalance < vinylsToSpend) {
        throw new Error("You do not have enough Vinyls to convert.");
    }

    const currentTokens =
        typeof (profile as { vinTokensBalance?: number }).vinTokensBalance === "number"
            ? (profile as { vinTokensBalance?: number }).vinTokensBalance!
            : 0;
    const updated = await Prisma.userProfile.update({
        where: { discordId: userId },
        data: {
            vinylsBalance: vinylsBalance - vinylsToSpend,
            vinTokensBalance: currentTokens + tokensToAdd,
        },
    });

    return {
        vinyls: updated.vinylsBalance ?? 0,
        vinTokens:
            (updated as { vinTokensBalance?: number }).vinTokensBalance ??
            updated.vinylsBalance ??
            0,
        vinylsSpent: vinylsToSpend,
        vinTokensAdded: tokensToAdd,
    };
};

export const getDecorationConfig = (id: string) =>
    DECORATION_CATALOG.find((item) => item.id === id);

export {
    DECORATION_CATALOG,
    HYPE_MODE_NAME,
    HYPE_UNLOCK_COST,
    HYPE_WIFI_WARNING,
    PORTFOLIO_ASSET_LIBRARY,
    resolvePortfolioAsset,
} from "./catalog";
export type {
    DesignPackProfile,
    PortfolioAssetItem,
    PortfolioScaffoldNode,
} from "./catalog";

export const VINTOKEN_EXCHANGE_RATE = VINYLS_TO_VINTOKEN_RATE;
