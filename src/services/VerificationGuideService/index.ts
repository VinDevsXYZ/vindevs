import { promises as fs } from "fs";
import path from "path";
import Configuration from "@/Configuration";
import {
    isMissingJsonFileError,
    writeJsonFileAtomic,
} from "@/utils/jsonPersistence";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import type { OnboardingIntent } from "@/services/FeaturePreferenceService";

export type VerificationGuideAction = {
    label: string;
    href: string;
};

export type VerificationGuidePath = {
    description: string;
    quickGuide: string;
    actions: VerificationGuideAction[];
};

export type VerificationGuideConfig = {
    title: string;
    body: string;
    footer?: string | null;
    onboardingTitle: string;
    onboardingDescription: string;
    onboardingTermsLabel: string;
    onboardingTermsUrl: string;
    onboardingTermsRequired: boolean;
    creatorPath: VerificationGuidePath;
    buyerPath: VerificationGuidePath;
    bothPath: VerificationGuidePath;
    updatedAt?: string | null;
    updatedBy?: string | null;
};

const BASE_URL = Configuration.webApp.baseUrl.replace(/\/+$/, "");

const DEFAULT_CREATOR_PATH: VerificationGuidePath = {
    description:
        "Creator path selected. We prioritize publishing tools, seller onboarding, and portfolio visibility.",
    quickGuide: [
        "Complete your profile and link Roblox if you have not already.",
        "Set up your portfolio so buyers can review your work quickly.",
        "Publish a marketplace listing or asset with clear delivery terms.",
    ].join("\n"),
    actions: [
        { label: "Create listing", href: `${BASE_URL}/marketplace/create` },
        { label: "Sell an asset", href: `${BASE_URL}/marketplace/assets/create` },
        { label: "Open portfolio builder", href: `${BASE_URL}/portfolios/create` },
    ],
};

const DEFAULT_BUYER_PATH: VerificationGuidePath = {
    description:
        "Buyer path selected. We prioritize discovery, hiring flow shortcuts, and safer checkout guidance.",
    quickGuide: [
        "Browse creators and compare delivery/payment terms before you decide.",
        "Send direct requests to creators and confirm scope before purchase.",
        "Open asset purchase disputes within 7 days if delivery is invalid or missing.",
    ].join("\n"),
    actions: [
        { label: "Browse creators", href: `${BASE_URL}/marketplace` },
        { label: "Browse assets", href: `${BASE_URL}/marketplace/assets` },
        { label: "Open tickets", href: `${BASE_URL}/tickets` },
    ],
};

const DEFAULT_BOTH_PATH: VerificationGuidePath = {
    description:
        "Both path selected. You can switch between creator and buyer workflows with one account.",
    quickGuide: [
        "Set up your profile and portfolio first so trust signals are ready.",
        "Use marketplace filters to find work and talent quickly.",
        "Accept terms before posting so publishing and purchase flows stay unlocked.",
    ].join("\n"),
    actions: [
        { label: "Open marketplace", href: `${BASE_URL}/marketplace` },
        { label: "Create listing", href: `${BASE_URL}/marketplace/create` },
        { label: "Portfolio hub", href: `${BASE_URL}/portfolios` },
    ],
};

const DEFAULT_VERIFICATION_GUIDE: VerificationGuideConfig = {
    title: "You're verified, here’s what to do next",
    body: [
        "Welcome to VinDevs! Here are the fastest next steps:",
        "",
        "**Hire talent**",
        `- Post a hiring listing: ${BASE_URL}/marketplace/create`,
        `- Browse creators: ${BASE_URL}/marketplace`,
        "",
        "**Sell assets**",
        `- Optional Verified Seller badge: ${BASE_URL}/marketplace/assets/license`,
        `- Create an asset listing: ${BASE_URL}/marketplace/assets/create`,
        "",
        "**Get support**",
        `- Open a support ticket: ${BASE_URL}/tickets`,
    ].join("\n"),
    footer: "Questions? Reply here or open a ticket.",
    onboardingTitle: "Choose your path and complete onboarding",
    onboardingDescription:
        "Select the role flow you want VinDevs to prioritize. This updates your onboarding data and unlocks tailored quick actions.",
    onboardingTermsLabel:
        "I agree to the VinDevs marketplace and escrow policy terms for posting and protected deal flows.",
    onboardingTermsUrl: `${BASE_URL}/legal/terms#marketplace`,
    onboardingTermsRequired: true,
    creatorPath: { ...DEFAULT_CREATOR_PATH },
    buyerPath: { ...DEFAULT_BUYER_PATH },
    bothPath: { ...DEFAULT_BOTH_PATH },
    updatedAt: null,
    updatedBy: null,
};

const GUIDE_PATH = path.join(process.cwd(), "data", "verification-guide.json");
let guideStoreHealthy = true;

const normalizeText = (value: unknown, fallback: string) =>
    typeof value === "string" && value.trim().length
        ? value.trim()
        : fallback;

const normalizeUrl = (value: unknown, fallback: string) =>
    typeof value === "string" && value.trim().length
        ? value.trim()
        : fallback;

const normalizeActions = (
    value: unknown,
    fallback: VerificationGuideAction[]
): VerificationGuideAction[] => {
    if (!Array.isArray(value)) {
        return fallback.map((entry) => ({ ...entry }));
    }
    const normalized = value
        .map((entry) => {
            if (!entry || typeof entry !== "object") return null;
            const payload = entry as Partial<VerificationGuideAction>;
            const label =
                typeof payload.label === "string" ? payload.label.trim() : "";
            const href =
                typeof payload.href === "string" ? payload.href.trim() : "";
            if (!label || !href) return null;
            return { label, href };
        })
        .filter((entry): entry is VerificationGuideAction => Boolean(entry));
    if (!normalized.length) {
        return fallback.map((entry) => ({ ...entry }));
    }
    return normalized;
};

const normalizePath = (
    value: unknown,
    fallback: VerificationGuidePath
): VerificationGuidePath => {
    if (!value || typeof value !== "object") {
        return {
            description: fallback.description,
            quickGuide: fallback.quickGuide,
            actions: fallback.actions.map((entry) => ({ ...entry })),
        };
    }
    const payload = value as Partial<VerificationGuidePath>;
    return {
        description: normalizeText(payload.description, fallback.description),
        quickGuide: normalizeText(payload.quickGuide, fallback.quickGuide),
        actions: normalizeActions(payload.actions, fallback.actions),
    };
};

const normalizeGuide = (input: unknown): VerificationGuideConfig => {
    if (!input || typeof input !== "object") {
        return { ...DEFAULT_VERIFICATION_GUIDE };
    }

    const payload = input as Partial<VerificationGuideConfig>;
    const title = normalizeText(payload.title, DEFAULT_VERIFICATION_GUIDE.title);
    const body = normalizeText(payload.body, DEFAULT_VERIFICATION_GUIDE.body);
    const footer =
        typeof payload.footer === "string" && payload.footer.trim().length
            ? payload.footer.trim()
            : DEFAULT_VERIFICATION_GUIDE.footer ?? null;
    const onboardingTitle = normalizeText(
        payload.onboardingTitle,
        DEFAULT_VERIFICATION_GUIDE.onboardingTitle
    );
    const onboardingDescription = normalizeText(
        payload.onboardingDescription,
        DEFAULT_VERIFICATION_GUIDE.onboardingDescription
    );
    const onboardingTermsLabel = normalizeText(
        payload.onboardingTermsLabel,
        DEFAULT_VERIFICATION_GUIDE.onboardingTermsLabel
    );
    const onboardingTermsUrl = normalizeUrl(
        payload.onboardingTermsUrl,
        DEFAULT_VERIFICATION_GUIDE.onboardingTermsUrl
    );
    const onboardingTermsRequired =
        typeof payload.onboardingTermsRequired === "boolean"
            ? payload.onboardingTermsRequired
            : DEFAULT_VERIFICATION_GUIDE.onboardingTermsRequired;
    const creatorPath = normalizePath(
        payload.creatorPath,
        DEFAULT_VERIFICATION_GUIDE.creatorPath
    );
    const buyerPath = normalizePath(
        payload.buyerPath,
        DEFAULT_VERIFICATION_GUIDE.buyerPath
    );
    const bothPath = normalizePath(
        payload.bothPath,
        DEFAULT_VERIFICATION_GUIDE.bothPath
    );

    return {
        title,
        body,
        footer,
        onboardingTitle,
        onboardingDescription,
        onboardingTermsLabel,
        onboardingTermsUrl,
        onboardingTermsRequired,
        creatorPath,
        buyerPath,
        bothPath,
        updatedAt:
            typeof payload.updatedAt === "string" ? payload.updatedAt : null,
        updatedBy:
            typeof payload.updatedBy === "string" ? payload.updatedBy : null,
    };
};

const ensureGuidePath = async () => {
    const dir = path.dirname(GUIDE_PATH);
    await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
};

export const loadVerificationGuide = async (): Promise<VerificationGuideConfig> => {
    try {
        const raw = await fs.readFile(GUIDE_PATH, "utf-8");
        guideStoreHealthy = true;
        return normalizeGuide(JSON.parse(raw));
    } catch (error) {
        if (!isMissingJsonFileError(error)) {
            guideStoreHealthy = false;
            console.error(
                "Failed to load verification guide store; refusing to overwrite existing disk data.",
                error
            );
            return { ...DEFAULT_VERIFICATION_GUIDE };
        }
        guideStoreHealthy = true;
        return { ...DEFAULT_VERIFICATION_GUIDE };
    }
};

export const saveVerificationGuide = async (
    config: Partial<VerificationGuideConfig> & { updatedBy?: string | null }
): Promise<VerificationGuideConfig> => {
    const current = await loadVerificationGuide();
    const merged = { ...current, ...config };
    const normalized = normalizeGuide(merged);
    if (config.updatedBy) {
        normalized.updatedBy = config.updatedBy;
        normalized.updatedAt = new Date().toISOString();
    }
    if (!guideStoreHealthy) {
        throw new Error(
            "Verification guide storage is unhealthy; refusing to overwrite disk data."
        );
    }
    await ensureGuidePath();
    await writeJsonFileAtomic(GUIDE_PATH, normalized);
    return normalized;
};

export const resolveVerificationGuidePath = (
    guide: VerificationGuideConfig,
    intent: OnboardingIntent | null | undefined
) => {
    if (intent === "creator") return guide.creatorPath;
    if (intent === "buyer") return guide.buyerPath;
    return guide.bothPath;
};

const toGuideLines = (value: string) =>
    value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

const formatAcceptedAt = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().split("T")[0];
};

export const sendVerificationGuideToUser = async (
    userId: string,
    options?: {
        intent?: OnboardingIntent | null;
        termsAcceptedAt?: Date | string | null;
    }
) => {
    const guide = await loadVerificationGuide();
    const lines = guide.body ? toGuideLines(guide.body) : [];
    if (!guide.title || !lines.length) return false;

    const selectedPath = resolveVerificationGuidePath(guide, options?.intent);
    if (options?.intent) {
        const intentLabel =
            options.intent === "creator"
                ? "Creator"
                : options.intent === "buyer"
                ? "Buyer"
                : "Both";
        lines.push("", `Selected path: ${intentLabel}`);
        lines.push(selectedPath.description);
        const quickGuideLines = toGuideLines(selectedPath.quickGuide);
        if (quickGuideLines.length) {
            lines.push("", "Quick guide:");
            quickGuideLines.forEach((line) => lines.push(`- ${line}`));
        }
        if (selectedPath.actions.length) {
            lines.push("", "Start here:");
            selectedPath.actions.forEach((action) =>
                lines.push(`- ${action.label}: ${action.href}`)
            );
        }
    } else {
        lines.push("", `Complete onboarding path selection: ${BASE_URL}/verify`);
    }

    const acceptedStamp = formatAcceptedAt(options?.termsAcceptedAt);
    if (acceptedStamp) {
        lines.push("", `Marketplace terms accepted: ${acceptedStamp}`);
    } else {
        lines.push("", "Remember to accept marketplace terms in /verify.");
    }

    const embed = buildStandardDmEmbed({
        title: guide.title,
        lines,
        footer: guide.footer ? [guide.footer] : undefined,
    });
    await sendUserDirectMessage({ userId, embed });
    return true;
};
