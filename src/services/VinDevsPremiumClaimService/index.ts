import { Prisma } from "@/utils/prisma";
import {
    resolvePremiumState,
    syncPremiumRole,
} from "@/services/PremiumService";
import { addCalendarMonths } from "./calendar";

export { addCalendarMonths } from "./calendar";

const CLAIM_MONTHS = 3;
const CLAIM_PROVIDER = "vindevs";
const CLAIM_TYPE = "premium_member_claim";

type PremiumProfile = {
    premiumAccess?: boolean | null;
    premiumTier?: string | null;
    premiumExpiresAt?: Date | string | null;
    premiumSubscribedAt?: Date | string | null;
};

const toDate = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
};

const isDuplicateClaimError = (error: unknown) => {
    const candidate = error as { code?: unknown; message?: unknown };
    const message = String(candidate?.message ?? "");
    return String(candidate?.code ?? "") === "P2002" || message.includes("E11000");
};

export type VinDevsPremiumClaimResult =
    | {
          status: "claimed";
          claimedAt: Date;
          benefitStartsAt: Date;
          expiresAt: Date | null;
      }
    | {
          status: "already_claimed";
          claimedAt: Date | null;
          expiresAt: Date | null;
      };

const readExistingClaim = async (userId: string) => {
    const record = await Prisma.paymentTransaction.findUnique({
        where: { providerId: `${CLAIM_TYPE}:${userId}` },
        select: {
            createdAt: true,
            metadata: true,
        },
    });
    const metadata =
        record?.metadata && typeof record.metadata === "object"
            ? (record.metadata as Record<string, unknown>)
            : null;
    return {
        claimedAt: toDate(record?.createdAt),
        expiresAt: toDate(metadata?.expiresAt as string | undefined),
    };
};

export const claimVinDevsMemberPremium = async ({
    userId,
    guildId,
    now = new Date(),
}: {
    userId: string;
    guildId: string;
    now?: Date;
}): Promise<VinDevsPremiumClaimResult> => {
    try {
        const claim = await Prisma.$transaction(async (tx: any) => {
            const profile = (await tx.userProfile.findUnique({
                where: { discordId: userId },
                select: {
                    premiumAccess: true,
                    premiumTier: true,
                    premiumExpiresAt: true,
                    premiumSubscribedAt: true,
                },
            })) as PremiumProfile | null;

            const currentState = resolvePremiumState(profile);
            const currentExpiry = toDate(profile?.premiumExpiresAt);
            const hasLifetimePremium = currentState.active && !currentExpiry;
            const benefitStartsAt =
                currentState.active && currentExpiry && currentExpiry > now
                    ? currentExpiry
                    : now;
            const expiresAt = hasLifetimePremium
                ? null
                : addCalendarMonths(benefitStartsAt, CLAIM_MONTHS);

            if (!hasLifetimePremium) {
                await tx.userProfile.upsert({
                    where: { discordId: userId },
                    create: {
                        discordId: userId,
                        premiumAccess: true,
                        premiumTier: "premium",
                        premiumSubscribedAt: now,
                        premiumExpiresAt: expiresAt,
                    },
                    update: {
                        premiumAccess: true,
                        premiumTier: "premium",
                        premiumSubscribedAt: now,
                        premiumExpiresAt: expiresAt,
                    },
                });
            }

            await tx.paymentTransaction.create({
                data: {
                    provider: CLAIM_PROVIDER,
                    providerId: `${CLAIM_TYPE}:${userId}`,
                    userId,
                    type: CLAIM_TYPE,
                    status: "complete",
                    metadata: {
                        guildId,
                        monthsGranted: CLAIM_MONTHS,
                        claimedAt: now.toISOString(),
                        benefitStartsAt: benefitStartsAt.toISOString(),
                        expiresAt: expiresAt?.toISOString() ?? null,
                        previousPremiumExpiresAt:
                            currentExpiry?.toISOString() ?? null,
                    },
                },
            });

            return {
                claimedAt: now,
                benefitStartsAt,
                expiresAt,
            };
        });

        await syncPremiumRole(userId, true);
        return { status: "claimed", ...claim };
    } catch (error) {
        if (!isDuplicateClaimError(error)) throw error;

        const existing = await readExistingClaim(userId);
        if (!existing.expiresAt || existing.expiresAt > now) {
            await syncPremiumRole(userId, true);
        }
        return {
            status: "already_claimed",
            claimedAt: existing.claimedAt,
            expiresAt: existing.expiresAt,
        };
    }
};
