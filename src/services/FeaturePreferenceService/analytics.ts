import { Prisma } from "@/utils/prisma";
import { promises as fs } from "fs";
import path from "path";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const LINK_FLOW_MARKER = "Flow: Link";
const LEGACY_STORE_PATH = path.join(
    process.cwd(),
    "data",
    "user-feature-preferences.json"
);

const safePercent = (value: number, total: number) => {
    if (total <= 0) return 0;
    return Number(((value / total) * 100).toFixed(1));
};

export type ExperimentalAdoptionMetrics = {
    generatedAt: string;
    totals: {
        totalUsers: number;
        usersWithPreference: number;
        legacyPendingMigration: number;
        experimentalEnabled: number;
        experimentalDisabled: number;
    };
    intents: {
        creator: number;
        buyer: number;
        both: number;
        unset: number;
    };
    linkedCases: {
        total: number;
        thisWeek: number;
    };
    rates: {
        preferenceCoverage: number;
        experimentalEnabledAmongPreferences: number;
    };
};

const countLegacyPreferenceRows = async () => {
    try {
        const raw = await fs.readFile(LEGACY_STORE_PATH, "utf-8");
        const parsed = JSON.parse(raw) as { users?: Record<string, unknown> };
        if (!parsed || typeof parsed !== "object") return 0;
        if (!parsed.users || typeof parsed.users !== "object") return 0;
        return Object.keys(parsed.users).length;
    } catch {
        return 0;
    }
};

export const getExperimentalAdoptionMetrics =
    async (): Promise<ExperimentalAdoptionMetrics> => {
        const weekStart = new Date(Date.now() - WEEK_MS);
        const [
            totalUsers,
            usersWithPreference,
            legacyPendingMigration,
            experimentalEnabled,
            experimentalDisabled,
            creatorIntent,
            buyerIntent,
            bothIntent,
            linkedCasesTotal,
            linkedCasesThisWeek,
        ] = await Promise.all([
            Prisma.userProfile.count().catch(() => 0),
            Prisma.userFeaturePreference.count().catch(() => 0),
            countLegacyPreferenceRows(),
            Prisma.userFeaturePreference
                .count({ where: { experimentalEnabled: true } })
                .catch(() => 0),
            Prisma.userFeaturePreference
                .count({ where: { experimentalEnabled: false } })
                .catch(() => 0),
            Prisma.userFeaturePreference
                .count({ where: { onboardingIntent: "CREATOR" } })
                .catch(() => 0),
            Prisma.userFeaturePreference
                .count({ where: { onboardingIntent: "BUYER" } })
                .catch(() => 0),
            Prisma.userFeaturePreference
                .count({ where: { onboardingIntent: "BOTH" } })
                .catch(() => 0),
            Prisma.middlemanCase
                .count({
                    where: {
                        messages: {
                            some: {
                                content: { contains: LINK_FLOW_MARKER },
                            },
                        },
                    },
                })
                .catch(() => 0),
            Prisma.middlemanCase
                .count({
                    where: {
                        createdAt: { gte: weekStart },
                        messages: {
                            some: {
                                content: { contains: LINK_FLOW_MARKER },
                            },
                        },
                    },
                })
                .catch(() => 0),
        ]);

        const intentTotal = creatorIntent + buyerIntent + bothIntent;
        const unset = Math.max(0, usersWithPreference - intentTotal);

        return {
            generatedAt: new Date().toISOString(),
            totals: {
                totalUsers,
                usersWithPreference,
                legacyPendingMigration,
                experimentalEnabled,
                experimentalDisabled,
            },
            intents: {
                creator: creatorIntent,
                buyer: buyerIntent,
                both: bothIntent,
                unset,
            },
            linkedCases: {
                total: linkedCasesTotal,
                thisWeek: linkedCasesThisWeek,
            },
            rates: {
                preferenceCoverage: safePercent(usersWithPreference, totalUsers),
                experimentalEnabledAmongPreferences: safePercent(
                    experimentalEnabled,
                    usersWithPreference
                ),
            },
        };
    };
