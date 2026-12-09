import { promises as fs } from "fs";
import path from "path";
import { Prisma } from "@/utils/prisma";
// One-way import: AiAssistService never statically imports this module (it
// uses a lazy dynamic import), so pulling the key list here is cycle-safe.
import { AI_PROVIDER_KEYS } from "@/services/AiAssistService";

export const ONBOARDING_INTENTS = ["creator", "buyer", "both"] as const;
export type OnboardingIntent = (typeof ONBOARDING_INTENTS)[number];

type LegacyStoredUserFeaturePreference = {
    experimentalEnabled?: boolean;
    onboardingIntent?: OnboardingIntent | null;
    aiProvider?: string | null;
    updatedAt?: string;
};

type LegacyFeaturePreferenceStore = {
    users: Record<string, LegacyStoredUserFeaturePreference>;
};

type DbOnboardingIntent = "CREATOR" | "BUYER" | "BOTH";

export type UserFeaturePreference = {
    experimentalEnabled: boolean;
    onboardingIntent: OnboardingIntent | null;
    /** Preferred AI provider key (see AI_PROVIDER_KEYS); null = default routing. */
    aiProvider: string | null;
    updatedAt: string | null;
};

const LEGACY_STORE_PATH = path.join(
    process.cwd(),
    "data",
    "user-feature-preferences.json"
);

const DEFAULT_PREFERENCE: UserFeaturePreference = {
    experimentalEnabled: true,
    onboardingIntent: null,
    aiProvider: null,
    updatedAt: null,
};

const normalizeAiProvider = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    return (AI_PROVIDER_KEYS as readonly string[]).includes(value)
        ? value
        : null;
};

const ONBOARDING_TO_DB: Record<OnboardingIntent, DbOnboardingIntent> = {
    creator: "CREATOR",
    buyer: "BUYER",
    both: "BOTH",
};

const ONBOARDING_FROM_DB: Record<DbOnboardingIntent, OnboardingIntent> = {
    CREATOR: "creator",
    BUYER: "buyer",
    BOTH: "both",
};

const normalizeIntent = (value: unknown): OnboardingIntent | null => {
    if (typeof value !== "string") return null;
    return (ONBOARDING_INTENTS as readonly string[]).includes(value)
        ? (value as OnboardingIntent)
        : null;
};

const toDbIntent = (value: OnboardingIntent | null): DbOnboardingIntent | null =>
    value ? ONBOARDING_TO_DB[value] : null;

const fromDbIntent = (value: unknown): OnboardingIntent | null => {
    if (typeof value !== "string") return null;
    if (!(value in ONBOARDING_FROM_DB)) return null;
    return ONBOARDING_FROM_DB[value as DbOnboardingIntent];
};

const normalizePreference = (
    input: LegacyStoredUserFeaturePreference | undefined
): UserFeaturePreference => {
    if (!input || typeof input !== "object") {
        return { ...DEFAULT_PREFERENCE };
    }

    return {
        experimentalEnabled:
            typeof input.experimentalEnabled === "boolean"
                ? input.experimentalEnabled
                : DEFAULT_PREFERENCE.experimentalEnabled,
        onboardingIntent: normalizeIntent(input.onboardingIntent),
        aiProvider: normalizeAiProvider(input.aiProvider),
        updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : null,
    };
};

const normalizeDbPreference = (input: {
    experimentalEnabled: boolean;
    onboardingIntent: unknown;
    aiProvider?: unknown;
    updatedAt: Date;
}): UserFeaturePreference => ({
    experimentalEnabled: input.experimentalEnabled !== false,
    onboardingIntent: fromDbIntent(input.onboardingIntent),
    // Legacy VinDB rows may lack the column entirely, always coalesce.
    aiProvider: normalizeAiProvider(input.aiProvider ?? null),
    updatedAt: input.updatedAt?.toISOString?.() ?? null,
});

const readLegacyStore = async (): Promise<LegacyFeaturePreferenceStore> => {
    try {
        const raw = await fs.readFile(LEGACY_STORE_PATH, "utf-8");
        const parsed = JSON.parse(raw) as LegacyFeaturePreferenceStore;
        if (!parsed || typeof parsed !== "object") {
            return { users: {} };
        }
        if (!parsed.users || typeof parsed.users !== "object") {
            return { users: {} };
        }
        return { users: parsed.users };
    } catch {
        return { users: {} };
    }
};

const writeLegacyStore = async (store: LegacyFeaturePreferenceStore) => {
    const directory = path.dirname(LEGACY_STORE_PATH);
    await fs.mkdir(directory, { recursive: true }).catch(() => undefined);
    await fs.writeFile(
        LEGACY_STORE_PATH,
        JSON.stringify(store, null, 2),
        "utf-8"
    );
};

const getLegacyPreference = async (
    userId: string
): Promise<UserFeaturePreference | null> => {
    const store = await readLegacyStore();
    if (!(userId in store.users)) return null;
    return normalizePreference(store.users[userId]);
};

const setLegacyPreference = async (
    userId: string,
    preference: UserFeaturePreference
) => {
    const store = await readLegacyStore();
    store.users[userId] = {
        experimentalEnabled: preference.experimentalEnabled,
        onboardingIntent: preference.onboardingIntent,
        aiProvider: preference.aiProvider,
        updatedAt: preference.updatedAt ?? new Date().toISOString(),
    };
    await writeLegacyStore(store);
    return normalizePreference(store.users[userId]);
};

const deleteLegacyPreference = async (userId: string) => {
    const store = await readLegacyStore();
    if (!(userId in store.users)) return;
    delete store.users[userId];
    await writeLegacyStore(store);
};

const getDbPreference = async (
    userId: string
): Promise<UserFeaturePreference | null> => {
    const row = await Prisma.userFeaturePreference.findUnique({
        where: { userId },
        select: {
            experimentalEnabled: true,
            onboardingIntent: true,
            aiProvider: true,
            updatedAt: true,
        },
    });
    if (!row) return null;
    return normalizeDbPreference(row);
};

const upsertDbPreference = async (
    userId: string,
    preference: UserFeaturePreference
): Promise<UserFeaturePreference> => {
    const row = await Prisma.userFeaturePreference.upsert({
        where: { userId },
        create: {
            userId,
            experimentalEnabled: preference.experimentalEnabled,
            onboardingIntent: toDbIntent(preference.onboardingIntent),
            aiProvider: preference.aiProvider,
        },
        update: {
            experimentalEnabled: preference.experimentalEnabled,
            onboardingIntent: toDbIntent(preference.onboardingIntent),
            aiProvider: preference.aiProvider,
        },
        select: {
            experimentalEnabled: true,
            onboardingIntent: true,
            aiProvider: true,
            updatedAt: true,
        },
    });
    return normalizeDbPreference(row);
};

const persistPreference = async (
    userId: string,
    preference: UserFeaturePreference
) => {
    try {
        const saved = await upsertDbPreference(userId, preference);
        await deleteLegacyPreference(userId).catch(() => undefined);
        return saved;
    } catch (error) {
        console.error(
            "Feature preference DB write failed, falling back to legacy store:",
            error
        );
        return setLegacyPreference(userId, preference);
    }
};

export const getUserFeaturePreference = async (
    userId: string
): Promise<UserFeaturePreference> => {
    try {
        const dbPreference = await getDbPreference(userId);
        if (dbPreference) return dbPreference;
    } catch (error) {
        console.error(
            "Feature preference DB read failed, checking legacy store:",
            error
        );
    }

    const legacyPreference = await getLegacyPreference(userId);
    if (!legacyPreference) {
        return { ...DEFAULT_PREFERENCE };
    }

    try {
        const migrated = await upsertDbPreference(userId, legacyPreference);
        await deleteLegacyPreference(userId).catch(() => undefined);
        return migrated;
    } catch (error) {
        console.error("Feature preference migration failed:", error);
        return legacyPreference;
    }
};

export const getUserExperimentalFeaturesEnabled = async (userId: string) => {
    const preference = await getUserFeaturePreference(userId);
    return preference.experimentalEnabled;
};

export const setUserExperimentalFeaturesEnabled = async (
    userId: string,
    enabled: boolean
) => {
    const previous = await getUserFeaturePreference(userId);
    return persistPreference(userId, {
        experimentalEnabled: enabled,
        onboardingIntent: previous.onboardingIntent,
        aiProvider: previous.aiProvider,
        updatedAt: new Date().toISOString(),
    });
};

export const setUserOnboardingIntent = async (
    userId: string,
    intent: OnboardingIntent | null
) => {
    const previous = await getUserFeaturePreference(userId);
    return persistPreference(userId, {
        experimentalEnabled: previous.experimentalEnabled,
        onboardingIntent: intent,
        aiProvider: previous.aiProvider,
        updatedAt: new Date().toISOString(),
    });
};

/** Preferred AI provider key for a user, or null for default routing. */
export const getUserAiProvider = async (
    userId: string
): Promise<string | null> => {
    const preference = await getUserFeaturePreference(userId);
    return preference.aiProvider ?? null;
};

/** Set (or clear with null) a user's preferred AI provider. */
export const setUserAiProvider = async (
    userId: string,
    provider: string | null
) => {
    if (
        provider !== null &&
        !(AI_PROVIDER_KEYS as readonly string[]).includes(provider)
    ) {
        throw new Error(`Unknown AI provider: ${provider}`);
    }
    const previous = await getUserFeaturePreference(userId);
    return persistPreference(userId, {
        experimentalEnabled: previous.experimentalEnabled,
        onboardingIntent: previous.onboardingIntent,
        aiProvider: provider,
        updatedAt: new Date().toISOString(),
    });
};
