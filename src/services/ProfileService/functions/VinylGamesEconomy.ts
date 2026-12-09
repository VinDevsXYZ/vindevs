import { Prisma } from "@utils/prisma";
import { addVinyls } from "./ProfileManager";

export const VINYL_BETA_CONFIG = {
    dailyCap: 45,

    contractDailyEnergy: 5,
    contractSlotsPerDay: 3,
    contractDiminishAfterWins: 3,
    contractPostDiminishMultiplier: 0.6,
    contractAnswerTimeoutMs: 30_000,

    quizCooldownMs: 2 * 60 * 1000,
    quizAnswerTimeoutMs: 30_000,
    quizMaxPaidPerDay: 10,

    dailyChoiceCooldownMs: 24 * 60 * 60 * 1000,
    dailyChoiceSafeReward: 5,
    dailyChoiceFocusReward: 8,
    dailyChoiceSkillReward: 10,
    dailyChoiceAnswerTimeoutMs: 20_000,

    duelWinnerReward: 6,
    duelAcceptTimeoutMs: 20_000,
    duelAnswerTimeoutMs: 20_000,
} as const;

const baseDailyState = (dayKey: string) => ({
    dayKey,
    dailyEarned: 0,
    contractEnergy: VINYL_BETA_CONFIG.contractDailyEnergy,
    contractWins: 0,
    contractCompletedSlots: [] as number[],
    quizPaidCount: 0,
});

export const toDayKey = (date = new Date()) => date.toISOString().slice(0, 10);

export const unixTimestamp = (date: Date) => Math.floor(date.getTime() / 1000);

export const secondsUntil = (date: Date) =>
    Math.max(0, Math.ceil((date.getTime() - Date.now()) / 1000));

export const ensureVinylGameState = async (userId: string) => {
    const today = toDayKey();

    let state = await Prisma.vinylGameState.upsert({
        where: { userId },
        create: {
            userId,
            quizStreak: 0,
            ...baseDailyState(today),
        },
        update: {},
    });

    if (state.dayKey !== today) {
        state = await Prisma.vinylGameState.update({
            where: { userId },
            data: {
                ...baseDailyState(today),
            },
        });
    }

    return state;
};

export const getRemainingDailyCap = (dailyEarned: number) =>
    Math.max(0, VINYL_BETA_CONFIG.dailyCap - dailyEarned);

export const grantVinylGameReward = async (
    userId: string,
    requestedAmount: number
) => {
    const state = await ensureVinylGameState(userId);
    const remainingBefore = getRemainingDailyCap(state.dailyEarned);
    const grantedAmount = Math.max(0, Math.min(requestedAmount, remainingBefore));

    let newBalance: number | null = null;
    if (grantedAmount > 0) {
        const updatedProfile = await addVinyls(grantedAmount, userId);
        newBalance = updatedProfile.vinylsBalance;
        await Prisma.vinylGameState.update({
            where: { userId },
            data: {
                dailyEarned: {
                    increment: grantedAmount,
                },
            },
        });
    }

    return {
        requestedAmount,
        grantedAmount,
        remainingBefore,
        remainingAfter: Math.max(0, remainingBefore - grantedAmount),
        newBalance,
    };
};

export const isQuizOnCooldown = (date: Date | null | undefined) => {
    if (!date) return false;
    return date.getTime() > Date.now();
};

export const isDailyChoiceOnCooldown = (date: Date | null | undefined) => {
    if (!date) return false;
    return Date.now() - date.getTime() < VINYL_BETA_CONFIG.dailyChoiceCooldownMs;
};

export const nextDailyChoiceAt = (date: Date) =>
    new Date(date.getTime() + VINYL_BETA_CONFIG.dailyChoiceCooldownMs);
