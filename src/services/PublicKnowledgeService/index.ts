import { callAiJson, hasAiJsonProvider } from "@/services/AiAssistService";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import { stripMarkdown } from "@/utils/markdown";
import { sanitizeUserText } from "@/utils/textFilter";
import { Prisma } from "@utils/prisma";
import { addVinyls } from "@/services/ProfileService/functions/ProfileManager";

export const PUBLIC_KNOWLEDGE_KINDS = ["DISCUSSION", "FAQ", "GUIDE"] as const;
export type PublicKnowledgeKind = (typeof PUBLIC_KNOWLEDGE_KINDS)[number];

export const PUBLIC_DISCUSSION_ALLOW_DOWNVOTES =
    /^(1|true|yes|on)$/i.test(process.env.PUBLIC_DISCUSSION_ALLOW_DOWNVOTES?.trim() ?? "");

export const PUBLIC_HELP_FREE_IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;
export const PUBLIC_HELP_PREMIUM_IMAGE_LIMIT_BYTES = 15 * 1024 * 1024;

export type PublicDiscussionAttachment = {
    kind: "image";
    url: string;
    name: string;
    mimeType: string;
    size: number;
};

type PublicSolutionMeta = {
    kind: "solution_meta";
    state: PublicSolutionState | null;
    workedUserIds: string[];
    didNotWorkUserIds: string[];
    feedback: Array<{ userId: string; body: string; createdAt: string }>;
};

export const PUBLIC_SOLUTION_STATES = [
    "POSSIBLE_SOLUTION",
    "WORKED",
    "DID_NOT_WORK",
    "NEEDS_MORE_INFO",
    "FINAL_FIX",
] as const;
export type PublicSolutionState = (typeof PUBLIC_SOLUTION_STATES)[number];

export type HiringIntentDraft = {
    title: string | null;
    budget: string | null;
    requiredSkill: string | null;
    deadline: string | null;
    description: string;
};

export type HiringIntentResult = {
    detected: boolean;
    confidence: number;
    draft: HiringIntentDraft;
};

export const CREATOR_REPUTATION_LEVELS = [
    { level: 1, name: "Contributor", threshold: 0 },
    { level: 2, name: "Creator", threshold: 100 },
    { level: 3, name: "Professional", threshold: 300 },
    { level: 4, name: "Specialist", threshold: 700 },
    { level: 5, name: "Expert", threshold: 1_500 },
    { level: 6, name: "Authority", threshold: 3_000 },
    { level: 7, name: "Legend", threshold: 6_000 },
] as const;

export const HELP_SHOP_EXPANSION_CONCEPTS = [
    {
        name: "Profile Kits",
        currency: "VinTokens",
        purpose: "Professional profile layouts, verified proof sections, and portfolio framing.",
    },
    {
        name: "Reply Signatures",
        currency: "VinTokens",
        purpose: "Compact professional sign-offs for role, portfolio, and availability context.",
    },
    {
        name: "Thread Accents",
        currency: "VinTokens",
        purpose: "Subtle discussion framing for authors without changing answer ranking power.",
    },
    {
        name: "Profile Signals",
        currency: "Vinyls",
        purpose: "Earned credibility markers from helpful answers, accepted fixes, and verified work.",
    },
    {
        name: "Contributor Marks",
        currency: "Vinyls",
        purpose: "Recognition marks for repeated useful participation and strong thread health.",
    },
    {
        name: "Workspace Widgets",
        currency: "VinTokens + Vinyl unlocks",
        purpose: "Profile modules such as Featured Project, Solved Threads, Skill Proof, Client Trust, and Revenue Milestone.",
    },
] as const;

export const DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES = [
    {
        code: 1,
        slug: "getting-started",
        name: "Getting Started",
        description: "First steps for Roblox creators joining the VinDevs economy.",
    },
    {
        code: 2,
        slug: "hiring",
        name: "Hiring",
        description: "Find creators, scope work, compare proof, and start safer projects.",
    },
    {
        code: 3,
        slug: "looking-for-work",
        name: "Looking For Work",
        description: "Creator availability, skill proof, services, and collaboration openings.",
    },
    {
        code: 4,
        slug: "portfolio-reviews",
        name: "Portfolio Reviews",
        description: "Get feedback on proof, presentation, rates, and buyer trust signals.",
    },
    {
        code: 5,
        slug: "pricing-commissions",
        name: "Pricing & Commissions",
        description: "Rates, commission structure, deliverables, revisions, and negotiation.",
    },
    {
        code: 6,
        slug: "studio-building",
        name: "Studio Building",
        description: "Operational questions for teams, studios, pipelines, and production.",
    },
    {
        code: 7,
        slug: "leadership-teams",
        name: "Leadership & Teams",
        description: "Hiring leadership, team roles, management, and collaboration systems.",
    },
    {
        code: 8,
        slug: "creator-economy",
        name: "Creator Economy",
        description: "Market strategy, demand, buyer behavior, reputation, and growth.",
    },
    {
        code: 9,
        slug: "devex-monetization",
        name: "DevEx & Monetization",
        description: "Roblox monetization, payouts, pricing models, and creator tooling.",
    },
    {
        code: 10,
        slug: "success-stories",
        name: "Success Stories",
        description: "First clients, launches, commissions, asset wins, and milestones.",
    },
    {
        code: 11,
        slug: "marketplace-help",
        name: "Marketplace Help",
        description: "Listings, search, exposure, transactions, reviews, and seller support.",
    },
    {
        code: 12,
        slug: "middleman-safety",
        name: "Safety & Protection",
        description: "Risk, safe payment flow, escrow-protected deals, reports, and buyer protection.",
    },
    {
        code: 13,
        slug: "platform-feedback",
        name: "Platform Feedback",
        description: "Suggestions for VinDevs marketplace, portfolios, moderation, and DevEx.",
    },
] as const;

export type PublicModerationResult = {
    status: "APPROVED" | "PENDING" | "REVIEW" | "REJECTED";
    reason: string | null;
    provider: "ai" | "local";
};

const localRiskPatterns: Array<{ pattern: RegExp; reason: string; status: "REVIEW" | "REJECTED" }> = [
    {
        pattern: /\b(kill|murder|shoot|bomb|doxx|swat)\b/i,
        reason: "Potential threat or targeted-harm language.",
        status: "REVIEW",
    },
    {
        pattern: /\b(nigger|faggot|cunt)\b/i,
        reason: "Hateful or severely abusive language.",
        status: "REJECTED",
    },
    {
        pattern: /\b(password|token|api key|credit card|seed phrase)\b.{0,40}\b(is|:)\b/i,
        reason: "Potentially exposes private credentials or financial information.",
        status: "REVIEW",
    },
    {
        pattern: /(https?:\/\/\S+){4,}/i,
        reason: "Potential link spam.",
        status: "REVIEW",
    },
];

const normalizeModerationStatus = (value: unknown) => {
    const normalized = String(value ?? "").trim().toUpperCase();
    return normalized === "REJECTED" || normalized === "REVIEW" || normalized === "APPROVED"
        ? normalized
        : null;
};

export const moderatePublicText = async (
    text: string,
    context: "entry" | "message"
): Promise<PublicModerationResult> => {
    for (const rule of localRiskPatterns) {
        if (rule.pattern.test(text)) {
            return {
                status: rule.status,
                reason: rule.reason,
                provider: "local",
            };
        }
    }

    if (!hasAiJsonProvider()) {
        return { status: "APPROVED", reason: null, provider: "local" };
    }

    const prompt = [
        "You are a safety classifier for a public creator-community help forum.",
        "Classify the supplied text without rewriting it.",
        "APPROVED: normal disagreement, questions, support requests, or constructive criticism.",
        "REVIEW: possible harassment, threats, scams, spam, sexual content, privacy exposure, or ambiguous abuse.",
        "REJECTED: clear severe hate, explicit threats, illegal exploitation, or credential theft.",
        'Return JSON only: {"status":"APPROVED|REVIEW|REJECTED","reason":"short reason or null"}.',
        `Content type: ${context}`,
        `Text: ${JSON.stringify(text.slice(0, 6000))}`,
    ].join("\n");

    const result = await callAiJson(prompt, `public-knowledge-moderation:${context}`, {
        workload: "moderation",
    }).catch(() => null);
    const status = normalizeModerationStatus(result?.status);
    if (!status) {
        return { status: "APPROVED", reason: null, provider: "local" };
    }

    return {
        status,
        reason:
            typeof result?.reason === "string" && result.reason.trim()
                ? result.reason.trim().slice(0, 240)
                : null,
        provider: "ai",
    };
};

export const canManagePublicKnowledge = async (userId: string) => {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId).catch(() => null);
    return Boolean(
        access?.isSuperuser ||
            access?.departments.some((entry) =>
                ["administration", "moderation", "community_representatives"].includes(entry.key)
            )
    );
};

const ensureDefaultCategories = async () => {
    const defaultCodes = DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES.map((category) => category.code);
    const existing = await Prisma.publicKnowledgeCategory.findMany({
        where: { code: { in: defaultCodes } },
    });
    const existingCodes = new Set(existing.map((category) => category.code));
    const missing = DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES.filter(
        (category) => !existingCodes.has(category.code)
    );
    const existingByCode = new Map(existing.map((category) => [category.code, category]));
    await Promise.all(
        DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES.map((category) => {
            const stored = existingByCode.get(category.code);
            if (
                !stored ||
                (stored.slug === category.slug &&
                    stored.name === category.name &&
                    stored.description === category.description)
            ) {
                return Promise.resolve(null);
            }
            return Prisma.publicKnowledgeCategory.update({
                where: { code: category.code },
                data: {
                    slug: category.slug,
                    name: category.name,
                    description: category.description,
                    active: true,
                },
            });
        })
    );
    if (missing.length) {
        await Promise.all(
            missing.map((category) =>
                Prisma.publicKnowledgeCategory.create({
                    data: {
                        ...category,
                        createdById: "system",
                    },
                })
            )
        );
    }
    return Prisma.publicKnowledgeCategory.findMany({
        where: { active: true },
        orderBy: { code: "asc" },
    });
};

const FALLBACK_ENTRIES = [
    {
        publicId: 214,
        kind: "DISCUSSION",
        title: "Listing a collection on VinDevs",
        summary: "Steps, requirements, and tips for listing your collection.",
        authorName: "mira",
        replyCount: 12,
        helpfulCount: 18,
        viewCount: 148,
        updatedAt: new Date("2026-06-13T12:00:00.000Z"),
        category: DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES[1],
    },
    {
        publicId: 332,
        kind: "DISCUSSION",
        title: "Best practices for safer creator collaborations",
        summary: "Share patterns and resources that keep collaborations safe.",
        authorName: "alex.dev",
        replyCount: 8,
        helpfulCount: 16,
        viewCount: 121,
        updatedAt: new Date("2026-06-13T10:00:00.000Z"),
        category: DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES[2],
    },
    {
        publicId: 445,
        kind: "DISCUSSION",
        title: "How to integrate the VinDevs API",
        summary: "Authentication, rate limits, and common endpoints.",
        authorName: "liam",
        replyCount: 6,
        helpfulCount: 14,
        viewCount: 104,
        updatedAt: new Date("2026-06-13T08:00:00.000Z"),
        category: DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES[3],
    },
    {
        publicId: 301,
        kind: "FAQ",
        title: "What are the platform fees?",
        summary: "A plain-language breakdown of fees across VinDevs.",
        authorName: "VinDevs",
        replyCount: 0,
        helpfulCount: 23,
        viewCount: 224,
        updatedAt: new Date("2026-06-12T14:00:00.000Z"),
        category: DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES[2],
    },
    {
        publicId: 104,
        kind: "GUIDE",
        title: "Platform overview guide",
        summary: "A guided tour of the public creator workspace.",
        authorName: "VinDevs",
        replyCount: 0,
        helpfulCount: 31,
        viewCount: 290,
        updatedAt: new Date("2026-06-12T11:00:00.000Z"),
        category: DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES[0],
    },
] as const;

export const getPublicKnowledgeHub = async () => {
    try {
        const categories = await ensureDefaultCategories();
        const entries = await Prisma.publicKnowledgeEntry.findMany({
            where: {
                status: "PUBLISHED",
                moderationStatus: { in: ["APPROVED", "PENDING"] },
                category: { active: true },
            },
            include: { category: true },
            orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
            take: 80,
        });

        return {
            categories,
            entries: entries.length ? entries : FALLBACK_ENTRIES,
            usingFallbackEntries: entries.length === 0,
        };
    } catch {
        return {
            categories: DEFAULT_PUBLIC_KNOWLEDGE_CATEGORIES.map((category) => ({
                id: category.slug,
                ...category,
                active: true,
            })),
            entries: FALLBACK_ENTRIES,
            usingFallbackEntries: true,
        };
    }
};

const allocatePublicId = async (categoryCode: number) => {
    const lowerBound = categoryCode * 100 + 1;
    const upperBound = categoryCode * 100 + 99;
    const latest = await Prisma.publicKnowledgeEntry.findFirst({
        where: { publicId: { gte: lowerBound, lte: upperBound } },
        orderBy: { publicId: "desc" },
        select: { publicId: true },
    });
    const nextId = latest ? latest.publicId + 1 : lowerBound;
    if (nextId > upperBound) {
        throw new Error(`Category ${categoryCode} has reached its 99-entry limit.`);
    }
    return nextId;
};

const queuedModeration: PublicModerationResult = {
    status: "PENDING",
    reason: "Published instantly. Automated safety review is queued.",
    provider: "local",
};

const awardForumVinyls = (userId: string | null | undefined, amount: number) => {
    if (!userId || !Number.isFinite(amount) || amount <= 0) return;
    void addVinyls(Math.trunc(amount), userId).catch(() => null);
};

export const getPublicHelpRestriction = async (userId: string) => {
    const result = await (Prisma as any).publicHelpModeration
        .findUnique({ where: { targetId: userId } })
        .catch(() => null);
    const now = Date.now();
    const muteUntil = result?.muteUntil ? new Date(result.muteUntil) : null;
    const banUntil = result?.banUntil ? new Date(result.banUntil) : null;
    const muted = Boolean(muteUntil && muteUntil.getTime() > now);
    const banned = Boolean(banUntil && banUntil.getTime() > now);
    return {
        muted,
        banned,
        muteUntil,
        banUntil,
        muteReason: result?.muteReason ?? null,
        banReason: result?.banReason ?? null,
    };
};

export const assertCanPostPublicHelp = async (userId: string) => {
    const restriction = await getPublicHelpRestriction(userId);
    if (restriction.banned) {
        throw new Error(
            `You are banned from Help & Community until ${
                restriction.banUntil?.toLocaleString() ?? "further notice"
            }. ${restriction.banReason ? `Reason: ${restriction.banReason}` : ""}`.trim()
        );
    }
    if (restriction.muted) {
        throw new Error(
            `You are muted from Help & Community until ${
                restriction.muteUntil?.toLocaleString() ?? "further notice"
            }. ${restriction.muteReason ? `Reason: ${restriction.muteReason}` : ""}`.trim()
        );
    }
};

const readSolutionMeta = (attachments: unknown): PublicSolutionMeta => {
    const items = Array.isArray(attachments) ? attachments : [];
    const raw = items.find((item) => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        return record?.kind === "solution_meta";
    }) as Partial<PublicSolutionMeta> | undefined;
    return {
        kind: "solution_meta",
        state:
            raw?.state && PUBLIC_SOLUTION_STATES.includes(raw.state as PublicSolutionState)
                ? (raw.state as PublicSolutionState)
                : null,
        workedUserIds: uniqueIds(raw?.workedUserIds),
        didNotWorkUserIds: uniqueIds(raw?.didNotWorkUserIds),
        feedback: Array.isArray(raw?.feedback)
            ? raw.feedback
                  .map((item) => (item && typeof item === "object" ? item as Record<string, unknown> : null))
                  .filter(Boolean)
                  .map((item) => ({
                      userId: String(item?.userId ?? ""),
                      body: sanitizeUserText(String(item?.body ?? "")).slice(0, 500),
                      createdAt: String(item?.createdAt ?? new Date().toISOString()),
                  }))
                  .filter((item) => item.userId && item.body)
            : [],
    };
};

const writeSolutionMeta = (attachments: unknown, meta: PublicSolutionMeta) => {
    const items = Array.isArray(attachments) ? attachments : [];
    const withoutMeta = items.filter((item) => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        return record?.kind !== "solution_meta";
    });
    const hasMeta =
        meta.state ||
        meta.workedUserIds.length ||
        meta.didNotWorkUserIds.length ||
        meta.feedback.length;
    return hasMeta ? [...withoutMeta, meta] : withoutMeta;
};

const pickFirstMatch = (text: string, patterns: RegExp[]) => {
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match?.[1]) return sanitizeUserText(match[1]).slice(0, 120);
    }
    return null;
};

export const detectHiringIntent = (body: string): HiringIntentResult => {
    const text = sanitizeUserText(body).trim();
    const lower = text.toLowerCase();
    const phrases = [
        /\b(hiring|hire|looking for|need (?:a|an|someone|developer|builder|scripter|designer)|commissioning|paid work|budget)\b/i,
        /\b(pay|payment|paid|usd|robux|vintokens|\$)\b/i,
        /\b(deadline|due|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week))\b/i,
    ];
    const hits = phrases.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
    const detected = hits >= 2 || /\b(hiring|commissioning)\b/i.test(text);
    const requiredSkill = pickFirstMatch(text, [
        /\b(?:need|hiring|looking for|hire)\s+(?:a|an|someone)?\s*([a-z0-9 +#./-]{3,48}?(?:developer|builder|scripter|artist|designer|animator|modeler|ui|programmer))/i,
        /\b(?:skill|role)\s*[:\-]\s*([^\n]{3,80})/i,
    ]);
    const budget = pickFirstMatch(text, [
        /\b(?:budget|pay|payment)\s*[:\-]?\s*([^\n,.]{1,80}(?:\$|usd|robux|vintokens|tokens)[^\n,.]*)/i,
        /(\$\s?\d[\d,.]*(?:\s?-\s?\$?\d[\d,.]*)?)/i,
        /(\d[\d,.]*\s?(?:usd|robux|vintokens|tokens))/i,
    ]);
    const deadline = pickFirstMatch(text, [
        /\b(?:deadline|due|needed by)\s*[:\-]?\s*([^\n,.]{3,80})/i,
        /\bby\s+((?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|weekend|week|month)|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/i,
    ]);
    const title = requiredSkill
        ? `Hiring ${requiredSkill}`
        : detected
          ? "Hiring request from Help Forum reply"
          : null;

    return {
        detected,
        confidence: Math.min(0.95, hits / phrases.length + (detected ? 0.25 : 0)),
        draft: {
            title,
            budget,
            requiredSkill,
            deadline,
            description: text.slice(0, 1600),
        },
    };
};

export const normalizePublicDiscussionAttachments = (
    value: unknown,
    options: { premiumActive?: boolean } = {}
): PublicDiscussionAttachment[] => {
    const items = Array.isArray(value) ? value : [];
    if (items.length > 4) {
        throw new Error("Attach up to 4 images.");
    }

    return items.map((item) => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
        const kind = String(record.kind ?? "image");
        const url = String(record.url ?? "").trim();
        const name = sanitizeUserText(String(record.name ?? "image")).slice(0, 120);
        const mimeType = String(record.mimeType ?? "").trim().toLowerCase();
        const size = Number(record.size ?? 0);

        if (kind !== "image") {
            throw new Error("Only image attachments are supported.");
        }
        if (!url.startsWith("/uploads/help/")) {
            throw new Error("Upload the image before attaching it.");
        }
        if (!/^image\/(png|jpe?g|gif|webp|avif)$/i.test(mimeType)) {
            throw new Error("Attach PNG, JPG, GIF, WebP, or AVIF images.");
        }
        if (!Number.isFinite(size) || size <= 0) {
            throw new Error("Image attachment is missing a valid size.");
        }
        if (size > PUBLIC_HELP_PREMIUM_IMAGE_LIMIT_BYTES) {
            throw new Error("Images must be 15 MB or smaller.");
        }
        if (size > PUBLIC_HELP_FREE_IMAGE_LIMIT_BYTES && !options.premiumActive) {
            throw new Error("Images over 5 MB need Premium.");
        }

        return {
            kind: "image",
            url,
            name: name || "image",
            mimeType,
            size: Math.round(size),
        };
    });
};

const applyEntryModerationResult = async (
    entryId: string,
    text: string
) => {
    const moderation = await moderatePublicText(text, "entry");
    await Prisma.publicKnowledgeEntry.update({
        where: { id: entryId },
        data: {
            moderationStatus: moderation.status,
            moderationReason: moderation.reason,
            status: moderation.status === "APPROVED" ? "PUBLISHED" : "REVIEW",
        },
    });
};

const applyMessageModerationResult = async (
    messageId: string,
    entryId: string,
    body: string
) => {
    const moderation = await moderatePublicText(body, "message");
    await Prisma.publicDiscussionMessage.update({
        where: { id: messageId },
        data: {
            moderationStatus: moderation.status,
            moderationReason: moderation.reason,
        },
    });
    if (moderation.status !== "APPROVED") {
        await Prisma.publicKnowledgeEntry.update({
            where: { id: entryId },
            data: { replyCount: { decrement: 1 } },
        }).catch(() => null);
    }
};

const queueModeration = (work: () => Promise<void>) => {
    void work().catch((error) => {
        console.error("Public knowledge moderation failed:", error);
    });
};

export const createPublicKnowledgeEntry = async (input: {
    kind: PublicKnowledgeKind;
    categoryIdOrSlug: string;
    title: string;
    body: string;
    summary?: string | null;
    attachments?: PublicDiscussionAttachment[];
    authorId: string;
    authorName?: string | null;
}) => {
    await assertCanPostPublicHelp(input.authorId);
    await ensureDefaultCategories();
    const categoryLookup = /^[a-f0-9]{24}$/i.test(input.categoryIdOrSlug)
        ? [{ id: input.categoryIdOrSlug }, { slug: input.categoryIdOrSlug }]
        : [{ slug: input.categoryIdOrSlug }];
    const category = await Prisma.publicKnowledgeCategory.findFirst({
        where: {
            active: true,
            OR: categoryLookup,
        },
    });
    if (!category) throw new Error("Select a valid public category.");

    for (let attempt = 0; attempt < 3; attempt += 1) {
        const publicId = await allocatePublicId(category.code);
        try {
            const sanitizedTitle = sanitizeUserText(input.title).slice(0, 160);
            const sanitizedBody = sanitizeUserText(input.body).slice(0, 20_000);
            const entry = await Prisma.publicKnowledgeEntry.create({
                data: {
                    publicId,
                    kind: input.kind,
                    categoryId: category.id,
                    title: sanitizedTitle,
                    body: sanitizedBody,
                    summary: input.summary
                        ? sanitizeUserText(input.summary).slice(0, 320)
                        : stripMarkdown(sanitizedBody).slice(0, 220),
                    attachments: input.attachments?.length ? input.attachments : undefined,
                    status: "PUBLISHED",
                    moderationStatus: "PENDING",
                    moderationReason: queuedModeration.reason,
                    authorId: input.authorId,
                    authorName: input.authorName
                        ? sanitizeUserText(input.authorName).slice(0, 80)
                        : null,
                },
                include: { category: true },
            });
            queueModeration(() =>
                applyEntryModerationResult(entry.id, `${sanitizedTitle}\n${sanitizedBody}`)
            );
            return { entry, moderation: queuedModeration };
        } catch (error) {
            if (attempt === 2) throw error;
        }
    }
    throw new Error("Unable to allocate a public entry ID.");
};

export const createPublicDiscussionMessage = async (input: {
    entryIdOrPublicId: string;
    parentId?: string | null;
    body: string;
    attachments?: PublicDiscussionAttachment[];
    authorId: string;
    authorName?: string | null;
}) => {
    await assertCanPostPublicHelp(input.authorId);
    const numericId = Number.parseInt(input.entryIdOrPublicId, 10);
    const entryLookup = [
        ...(Number.isInteger(numericId) ? [{ publicId: numericId }] : []),
        ...(/^[a-f0-9]{24}$/i.test(input.entryIdOrPublicId)
            ? [{ id: input.entryIdOrPublicId }]
            : []),
    ];
    const entry = await Prisma.publicKnowledgeEntry.findFirst({
        where: {
            kind: "DISCUSSION",
            OR: entryLookup,
        },
    });
    if (!entry) throw new Error("Discussion not found.");
    let parentId: string | null = null;
    if (input.parentId && /^[a-f0-9]{24}$/i.test(input.parentId)) {
        const parent = await Prisma.publicDiscussionMessage.findFirst({
            where: {
                id: input.parentId,
                entryId: entry.id,
                moderationStatus: { in: ["APPROVED", "PENDING"] },
            },
            select: { id: true },
        });
        if (!parent) throw new Error("Reply target not found.");
        parentId = parent.id;
    }

    const sanitizedBody = sanitizeUserText(input.body).slice(0, 8_000);
    const message = await Prisma.publicDiscussionMessage.create({
        data: {
            entryId: entry.id,
            parentId,
            authorId: input.authorId,
            authorName: input.authorName
                ? sanitizeUserText(input.authorName).slice(0, 80)
                : null,
            body: sanitizedBody,
            attachments: input.attachments?.length ? input.attachments : undefined,
            moderationStatus: "PENDING",
            moderationReason: queuedModeration.reason,
        },
    });
    await Prisma.publicKnowledgeEntry.update({
        where: { id: entry.id },
        data: { replyCount: { increment: 1 }, updatedAt: new Date() },
    });
    queueModeration(() =>
        applyMessageModerationResult(message.id, entry.id, sanitizedBody)
    );
    return { message, moderation: queuedModeration };
};

const uniqueIds = (values: string[] | null | undefined) =>
    Array.from(new Set((Array.isArray(values) ? values : []).filter(Boolean)));

const applyVote = (
    current: {
        upvoterIds?: string[] | null;
        downvoterIds?: string[] | null;
        helpfulVoterIds?: string[] | null;
    },
    userId: string,
    vote: "up" | "down" | "helpful"
) => {
    let upvoterIds = uniqueIds(current.upvoterIds);
    let downvoterIds = uniqueIds(current.downvoterIds);
    let helpfulVoterIds = uniqueIds(current.helpfulVoterIds);

    if (vote === "up") {
        const active = upvoterIds.includes(userId);
        upvoterIds = active
            ? upvoterIds.filter((id) => id !== userId)
            : [...upvoterIds.filter((id) => id !== userId), userId];
        downvoterIds = downvoterIds.filter((id) => id !== userId);
    } else if (vote === "down") {
        if (!PUBLIC_DISCUSSION_ALLOW_DOWNVOTES) {
            throw new Error("Downvotes are not enabled for public discussions.");
        }
        const active = downvoterIds.includes(userId);
        downvoterIds = active
            ? downvoterIds.filter((id) => id !== userId)
            : [...downvoterIds.filter((id) => id !== userId), userId];
        upvoterIds = upvoterIds.filter((id) => id !== userId);
    } else {
        const active = helpfulVoterIds.includes(userId);
        helpfulVoterIds = active
            ? helpfulVoterIds.filter((id) => id !== userId)
            : [...helpfulVoterIds.filter((id) => id !== userId), userId];
    }

    return {
        upvoterIds,
        downvoterIds,
        helpfulVoterIds,
        upvoteCount: upvoterIds.length,
        downvoteCount: downvoterIds.length,
        helpfulCount: helpfulVoterIds.length,
        score: upvoterIds.length - downvoterIds.length,
        viewerVote: upvoterIds.includes(userId)
            ? "up"
            : downvoterIds.includes(userId)
              ? "down"
              : null,
        viewerHelpful: helpfulVoterIds.includes(userId),
    };
};

export const votePublicKnowledgeEntry = async (input: {
    entryIdOrPublicId: string;
    userId: string;
    vote: "up" | "down" | "helpful";
}) => {
    const numericId = Number.parseInt(input.entryIdOrPublicId, 10);
    const entryLookup = [
        ...(Number.isInteger(numericId) ? [{ publicId: numericId }] : []),
        ...(/^[a-f0-9]{24}$/i.test(input.entryIdOrPublicId)
            ? [{ id: input.entryIdOrPublicId }]
            : []),
    ];
    const entry = await Prisma.publicKnowledgeEntry.findFirst({
        where: {
            status: "PUBLISHED",
            OR: entryLookup,
        },
        select: {
            id: true,
            upvoterIds: true,
            downvoterIds: true,
            helpfulVoterIds: true,
        },
    });
    if (!entry) throw new Error("Discussion not found.");

    const next = applyVote(entry, input.userId, input.vote);
    const updated = await Prisma.publicKnowledgeEntry.update({
        where: { id: entry.id },
        data: {
            upvoterIds: next.upvoterIds,
            downvoterIds: next.downvoterIds,
            helpfulVoterIds: next.helpfulVoterIds,
            upvoteCount: next.upvoteCount,
            downvoteCount: next.downvoteCount,
            helpfulCount: next.helpfulCount,
        },
        select: {
            upvoteCount: true,
            downvoteCount: true,
            helpfulCount: true,
        },
    });
    return { ...updated, score: next.score, viewerVote: next.viewerVote, viewerHelpful: next.viewerHelpful };
};

export const votePublicDiscussionMessage = async (input: {
    messageId: string;
    userId: string;
    vote: "up" | "down" | "helpful";
}) => {
    const message = await Prisma.publicDiscussionMessage.findFirst({
        where: {
            id: input.messageId,
            moderationStatus: { in: ["APPROVED", "PENDING"] },
        },
        select: {
            id: true,
            upvoterIds: true,
            downvoterIds: true,
            helpfulVoterIds: true,
        },
    });
    if (!message) throw new Error("Reply not found.");

    const next = applyVote(message, input.userId, input.vote);
    const wasHelpful = Array.isArray(message.helpfulVoterIds)
        ? message.helpfulVoterIds.includes(input.userId)
        : false;
    const updated = await Prisma.publicDiscussionMessage.update({
        where: { id: message.id },
        data: {
            upvoterIds: next.upvoterIds,
            downvoterIds: next.downvoterIds,
            helpfulVoterIds: next.helpfulVoterIds,
            upvoteCount: next.upvoteCount,
            downvoteCount: next.downvoteCount,
            helpfulCount: next.helpfulCount,
        },
        select: {
            upvoteCount: true,
            downvoteCount: true,
            helpfulCount: true,
        },
    });
    if (input.vote === "helpful" && !wasHelpful && next.viewerHelpful) {
        const author = await Prisma.publicDiscussionMessage.findUnique({
            where: { id: message.id },
            select: { authorId: true },
        }).catch(() => null);
        if (author?.authorId && author.authorId !== input.userId) {
            awardForumVinyls(author.authorId, 3);
        }
    }
    return { ...updated, score: next.score, viewerVote: next.viewerVote, viewerHelpful: next.viewerHelpful };
};

export const markPublicDiscussionAcceptedAnswer = async (input: {
    entryIdOrPublicId: string;
    messageId: string;
    userId: string;
}) => {
    const numericId = Number.parseInt(input.entryIdOrPublicId, 10);
    const entryLookup = [
        ...(Number.isInteger(numericId) ? [{ publicId: numericId }] : []),
        ...(/^[a-f0-9]{24}$/i.test(input.entryIdOrPublicId)
            ? [{ id: input.entryIdOrPublicId }]
            : []),
    ];
    const entry = await Prisma.publicKnowledgeEntry.findFirst({
        where: { kind: "DISCUSSION", OR: entryLookup },
        select: { id: true, authorId: true, acceptedAnswerId: true },
    });
    if (!entry) throw new Error("Discussion not found.");
    const canManage = entry.authorId === input.userId || (await canManagePublicKnowledge(input.userId));
    if (!canManage) {
        throw new Error("Only the discussion author or staff can accept an answer.");
    }

    const message = await Prisma.publicDiscussionMessage.findFirst({
        where: {
            id: input.messageId,
            entryId: entry.id,
            moderationStatus: { in: ["APPROVED", "PENDING"] },
        },
        select: { id: true, acceptedAnswer: true },
    });
    if (!message) throw new Error("Reply not found.");

    const shouldAccept = entry.acceptedAnswerId !== message.id || !message.acceptedAnswer;
    await Prisma.publicDiscussionMessage.updateMany({
        where: { entryId: entry.id, acceptedAnswer: true },
        data: { acceptedAnswer: false, acceptedAt: null, acceptedById: null },
    });

    if (!shouldAccept) {
        const updatedEntry = await Prisma.publicKnowledgeEntry.update({
            where: { id: entry.id },
            data: { acceptedAnswerId: null },
            select: { acceptedAnswerId: true },
        });
        return { accepted: false, acceptedAnswerId: updatedEntry.acceptedAnswerId };
    }

    await Prisma.publicDiscussionMessage.update({
        where: { id: message.id },
        data: {
            acceptedAnswer: true,
            acceptedAt: new Date(),
            acceptedById: input.userId,
        },
    });
    const acceptedAuthor = await Prisma.publicDiscussionMessage.findUnique({
        where: { id: message.id },
        select: { authorId: true },
    }).catch(() => null);
    if (acceptedAuthor?.authorId) {
        awardForumVinyls(acceptedAuthor.authorId, 25);
    }
    const updatedEntry = await Prisma.publicKnowledgeEntry.update({
        where: { id: entry.id },
        data: { acceptedAnswerId: message.id },
        select: { acceptedAnswerId: true },
    });
    return { accepted: true, acceptedAnswerId: updatedEntry.acceptedAnswerId };
};

export const markPublicDiscussionSolution = async (input: {
    messageId: string;
    userId: string;
    state?: PublicSolutionState | null;
    worked?: boolean | null;
    feedback?: string | null;
}) => {
    const message = await Prisma.publicDiscussionMessage.findFirst({
        where: {
            id: input.messageId,
            moderationStatus: { in: ["APPROVED", "PENDING"] },
        },
        select: {
            id: true,
            authorId: true,
            attachments: true,
        },
    });
    if (!message) throw new Error("Reply not found.");

    const meta = readSolutionMeta(message.attachments);
    if (input.state !== undefined) {
        if (input.state && !PUBLIC_SOLUTION_STATES.includes(input.state)) {
            throw new Error("Select a valid solution state.");
        }
        const canSetState = message.authorId === input.userId || (await canManagePublicKnowledge(input.userId));
        if (!canSetState) {
            throw new Error("Only the reply author or staff can label a solution.");
        }
        meta.state = input.state;
    }

    const workedIds = uniqueIds(meta.workedUserIds);
    const didNotWorkIds = uniqueIds(meta.didNotWorkUserIds);
    const previouslyWorked = workedIds.includes(input.userId);

    if (input.worked === true) {
        meta.workedUserIds = [...workedIds.filter((id) => id !== input.userId), input.userId];
        meta.didNotWorkUserIds = didNotWorkIds.filter((id) => id !== input.userId);
        if (!meta.state) meta.state = "POSSIBLE_SOLUTION";
        if (!previouslyWorked && message.authorId !== input.userId) {
            awardForumVinyls(message.authorId, 5);
        }
    } else if (input.worked === false) {
        meta.workedUserIds = workedIds.filter((id) => id !== input.userId);
        meta.didNotWorkUserIds = [...didNotWorkIds.filter((id) => id !== input.userId), input.userId];
        if (input.feedback?.trim()) {
            meta.feedback = [
                ...meta.feedback.slice(-24),
                {
                    userId: input.userId,
                    body: sanitizeUserText(input.feedback).slice(0, 500),
                    createdAt: new Date().toISOString(),
                },
            ];
        }
        if (!meta.state) meta.state = "DID_NOT_WORK";
    }

    const updated = await Prisma.publicDiscussionMessage.update({
        where: { id: message.id },
        data: {
            attachments: writeSolutionMeta(message.attachments, meta),
        },
        select: {
            id: true,
            attachments: true,
        },
    });
    const updatedMeta = readSolutionMeta(updated.attachments);
    const workedCount = uniqueIds(updatedMeta.workedUserIds).length;
    const didNotWorkCount = uniqueIds(updatedMeta.didNotWorkUserIds).length;
    return {
        messageId: updated.id,
        solutionState: updatedMeta.state,
        workedCount,
        didNotWorkCount,
        successRate: workedCount + didNotWorkCount > 0
            ? Math.round((workedCount / (workedCount + didNotWorkCount)) * 100)
            : null,
        viewerWorked: uniqueIds(updatedMeta.workedUserIds).includes(input.userId),
        viewerDidNotWork: uniqueIds(updatedMeta.didNotWorkUserIds).includes(input.userId),
    };
};

export const resolveCreatorReputationLevel = (score: number) => {
    const current = [...CREATOR_REPUTATION_LEVELS]
        .reverse()
        .find((level) => score >= level.threshold) ?? CREATOR_REPUTATION_LEVELS[0];
    const next =
        CREATOR_REPUTATION_LEVELS.find((level) => level.threshold > score) ?? null;
    const progress = next
        ? Math.max(
              0,
              Math.min(
                  100,
                  Math.round(
                      ((score - current.threshold) /
                          Math.max(next.threshold - current.threshold, 1)) *
                          100
                  )
              )
          )
        : 100;
    return {
        level: current.level,
        name: current.name,
        threshold: current.threshold,
        next,
        progress,
    };
};

export const getCreatorReputationSummary = async (userId: string) => {
    const emptySum = { _sum: { upvoteCount: 0, helpfulCount: 0 } };
    const [
        entryStats,
        messageStats,
        entriesCreated,
        repliesCreated,
        acceptedAnswers,
        approvedPortfolios,
        marketplaceListings,
        marketplaceReviews,
        assetSales,
        skillVerifications,
    ] = await Promise.all([
        Prisma.publicKnowledgeEntry.aggregate({
            where: { authorId: userId, status: "PUBLISHED" },
            _sum: { upvoteCount: true, helpfulCount: true },
        }).catch(() => emptySum),
        Prisma.publicDiscussionMessage.aggregate({
            where: { authorId: userId, moderationStatus: { in: ["APPROVED", "PENDING"] } },
            _sum: { upvoteCount: true, helpfulCount: true },
        }).catch(() => emptySum),
        Prisma.publicKnowledgeEntry.count({
            where: { authorId: userId, status: "PUBLISHED" },
        }).catch(() => 0),
        Prisma.publicDiscussionMessage.count({
            where: { authorId: userId, moderationStatus: { in: ["APPROVED", "PENDING"] } },
        }).catch(() => 0),
        Prisma.publicDiscussionMessage.count({
            where: { authorId: userId, acceptedAnswer: true },
        }).catch(() => 0),
        Prisma.portfolio.count({
            where: { discordId: userId, isPublic: true, status: "Approved" },
        }).catch(() => 0),
        Prisma.marketplacePost.count({
            where: { author_id: userId, post_status: "Approved" },
        }).catch(() => 0),
        (async () => {
            const posts = await Prisma.marketplacePost.findMany({
                where: { author_id: userId },
                select: { post_id: true },
            });
            const postIds = posts.map((post) => post.post_id);
            if (!postIds.length) return 0;
            return Prisma.marketplacePostReview.count({
                where: { postId: { in: postIds }, status: "PUBLISHED" },
            });
        })().catch(() => 0),
        Prisma.assetPurchase.count({
            where: { sellerId: userId, status: "RELEASED" },
        }).catch(() => 0),
        Prisma.skillApplication.count({
            where: { applicantId: userId, status: "Approved" },
        }).catch(() => 0),
    ]);

    const discussionUpvotes = Number(entryStats._sum.upvoteCount ?? 0);
    const replyUpvotes = Number(messageStats._sum.upvoteCount ?? 0);
    const helpfulVotes =
        Number(entryStats._sum.helpfulCount ?? 0) + Number(messageStats._sum.helpfulCount ?? 0);
    const totalUpvotesReceived = discussionUpvotes + replyUpvotes;
    const reputationScore =
        totalUpvotesReceived * 5 +
        helpfulVotes * 8 +
        acceptedAnswers * 50 +
        entriesCreated * 8 +
        repliesCreated * 3 +
        marketplaceListings * 20 +
        marketplaceReviews * 15 +
        assetSales * 25 +
        approvedPortfolios * 40 +
        skillVerifications * 35;

    return {
        score: reputationScore,
        level: resolveCreatorReputationLevel(reputationScore),
        totalUpvotesReceived,
        helpfulVotes,
        entriesCreated,
        repliesCreated,
        acceptedAnswers,
        approvedPortfolios,
        marketplaceListings,
        marketplaceReviews,
        marketplaceTransactions: assetSales,
        skillVerifications,
    };
};

export const defaultDiscordAvatar = (userId: string) => {
    try {
        return `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(userId) >> 22n) % 6}.png`;
    } catch {
        return "https://cdn.discordapp.com/embed/avatars/0.png";
    }
};

export type PublicCreatorIdentity = {
    userId: string;
    displayName: string;
    avatarUrl: string;
};

export const resolvePublicCreatorIdentities = async (
    userIds: string[],
    fallbackNames: Map<string, string | null | undefined> = new Map()
) => {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    const identities = new Map<string, PublicCreatorIdentity>();
    if (!ids.length) return identities;

    ids.forEach((userId) => {
        identities.set(userId, {
            userId,
            displayName: fallbackNames.get(userId) || `Creator ${userId.slice(-4)}`,
            avatarUrl: defaultDiscordAvatar(userId),
        });
    });

    const snapshots = await Prisma.userIdentitySnapshot.findMany({
        where: { userId: { in: ids } },
        orderBy: { capturedAt: "desc" },
    }).catch(() => []);

    for (const snapshot of snapshots) {
        const current = identities.get(snapshot.userId);
        if (!current || current.avatarUrl !== defaultDiscordAvatar(snapshot.userId)) continue;
        identities.set(snapshot.userId, {
            userId: snapshot.userId,
            displayName:
                snapshot.username ??
                fallbackNames.get(snapshot.userId) ??
                `Creator ${snapshot.userId.slice(-4)}`,
            avatarUrl: snapshot.avatarUrl ?? defaultDiscordAvatar(snapshot.userId),
        });
    }

    return identities;
};

const normalizeConnectedAccounts = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, any>)
        : {};

const buildFallbackCreatorProfile = async (userId: string) => {
    const reputation = await getCreatorReputationSummary(userId).catch(() => ({
        score: 0,
        level: resolveCreatorReputationLevel(0),
        totalUpvotesReceived: 0,
        helpfulVotes: 0,
        entriesCreated: 0,
        repliesCreated: 0,
        acceptedAnswers: 0,
        approvedPortfolios: 0,
        marketplaceListings: 0,
        marketplaceReviews: 0,
        marketplaceTransactions: 0,
        skillVerifications: 0,
    }));
    const identity = await resolvePublicCreatorIdentities([userId]).then((items) => items.get(userId));
    return {
        userId,
        profile: null,
        displayName: identity?.displayName ?? `Creator ${userId.slice(-4)}`,
        avatarUrl: identity?.avatarUrl ?? defaultDiscordAvatar(userId),
        bio: "Creator profile is building reputation through discussions, portfolio proof, and marketplace activity.",
        joinDate: null,
        reputation,
        portfolio: null,
        portfolios: [],
        skills: [],
        listings: [],
        badges: [],
        balances: {
            vinyls: 0,
            vinTokens: 0,
            public: true,
        },
        profileWidgets: [],
        shopConcepts: HELP_SHOP_EXPANSION_CONCEPTS,
        verified: false,
        studioAffiliation: null,
        connectedAccounts: {},
    };
};

export const getCreatorProfile = async (userId: string) => {
    const fallback = () => buildFallbackCreatorProfile(userId);
    const result = await Promise.all([
        Prisma.userProfile.findUnique({
            where: { discordId: userId },
            select: {
                discordId: true,
                connectedAccounts: true,
                premiumAccess: true,
                vinylsBalance: true,
                vinTokensBalance: true,
                decorationInventory: true,
            } as any,
        }).catch(() => null),
        Prisma.userIdentitySnapshot.findFirst({
            where: { userId },
            orderBy: { capturedAt: "desc" },
        }).catch(() => null),
        getCreatorReputationSummary(userId).catch(() => null),
        Prisma.portfolio.findFirst({
            where: { discordId: userId, isPublic: true, status: "Approved" },
            orderBy: [{ publishedAt: "desc" }, { updatedAt: "desc" }],
            select: {
                id: true,
                slug: true,
                title: true,
                bio: true,
                tagline: true,
                focusAreas: true,
                primaryTools: true,
                availability: true,
                rateCard: true,
                thumbnailUrl: true,
            },
        }).catch(() => null),
        Prisma.portfolio.findMany({
            where: { discordId: userId, isPublic: true, status: "Approved" },
            orderBy: [{ publishedAt: "desc" }, { updatedAt: "desc" }],
            take: 4,
            select: { id: true, slug: true, title: true, tagline: true },
        }).catch(() => []),
        Prisma.marketplacePost.findMany({
            where: { author_id: userId, post_status: "Approved" },
            orderBy: [{ updatedAt: "desc" }],
            take: 5,
            select: {
                post_id: true,
                post_title: true,
                post_category: true,
                post_role: true,
                payment_method: true,
                viewCount: true,
            },
        }).catch(() => []),
        Prisma.skillApplication.findMany({
            where: { applicantId: userId, status: "Approved" },
            orderBy: [{ approvedAt: "desc" }, { updatedAt: "desc" }],
            take: 10,
            select: { skillKey: true, guildId: true, approvedAt: true },
        }).catch(() => []),
        (async () => {
            const [entry, reply, firstPortfolio] = await Promise.all([
                Prisma.publicKnowledgeEntry.findFirst({
                    where: { authorId: userId },
                    orderBy: { createdAt: "asc" },
                    select: { createdAt: true },
                }),
                Prisma.publicDiscussionMessage.findFirst({
                    where: { authorId: userId },
                    orderBy: { createdAt: "asc" },
                    select: { createdAt: true },
                }),
                Prisma.portfolio.findFirst({
                    where: { discordId: userId },
                    orderBy: { createdAt: "asc" },
                    select: { createdAt: true },
                }),
            ]);
            return [entry?.createdAt, reply?.createdAt, firstPortfolio?.createdAt]
                .filter((date): date is Date => date instanceof Date)
                .sort((left, right) => left.getTime() - right.getTime())[0] ?? null;
        })().catch(() => null),
    ]).catch(() => null);

    if (!result) return fallback();
    const [
        profile,
        latestIdentity,
        reputation,
        portfolio,
        portfolios,
        listings,
        approvedSkillRows,
        joinDate,
    ] = result;

    if (!reputation) return fallback();

    const connectedAccounts = normalizeConnectedAccounts((profile as any)?.connectedAccounts);
    const roblox = connectedAccounts.roblox ?? null;
    const github = connectedAccounts.github ?? null;
    const google = connectedAccounts.google ?? null;
    const displayName =
        latestIdentity?.username ??
        roblox?.displayName ??
        roblox?.username ??
        github?.displayName ??
        github?.username ??
        `Creator ${userId.slice(-4)}`;
    const bio =
        portfolio?.bio ??
        portfolio?.tagline ??
        "Creator profile is building reputation through discussions, portfolio proof, and marketplace activity.";
    const skills = Array.from(
        new Set([
            ...(portfolio?.focusAreas ?? []),
            ...(portfolio?.primaryTools ?? []),
            ...approvedSkillRows.map((row) => row.skillKey),
        ])
    ).slice(0, 12);
    const badges = [
        profile ? "Verified Creator" : null,
        reputation.approvedPortfolios > 0 ? "Portfolio" : null,
        reputation.marketplaceListings > 0 ? "Marketplace Seller" : null,
        reputation.marketplaceTransactions > 0 ? "Trusted Seller" : null,
        reputation.acceptedAnswers >= 3 ? "Top Answerer" : null,
        reputation.score >= CREATOR_REPUTATION_LEVELS[4].threshold ? "Top Contributor" : null,
        reputation.skillVerifications > 0 ? "Skill Verified" : null,
    ].filter(Boolean) as string[];

    return {
        userId,
        profile,
        displayName,
        avatarUrl: latestIdentity?.avatarUrl ?? github?.avatarUrl ?? google?.avatarUrl ?? defaultDiscordAvatar(userId),
        bio: sanitizeUserText(stripMarkdown(bio)).slice(0, 420),
        joinDate,
        reputation,
        portfolio,
        portfolios,
        skills,
        listings,
        badges,
        balances: {
            vinyls: Number((profile as any)?.vinylsBalance ?? 0),
            vinTokens: Number((profile as any)?.vinTokensBalance ?? 0),
            public: true,
        },
        profileWidgets: [
            portfolio ? "Featured Project Widget" : null,
            reputation.acceptedAnswers > 0 ? "Solved Threads Widget" : null,
            reputation.skillVerifications > 0 ? "Skill Proof Widget" : null,
            reputation.marketplaceTransactions > 0 ? "Client Trust Widget" : null,
            reputation.marketplaceTransactions >= 5 ? "Revenue Milestone Widget" : null,
        ].filter(Boolean),
        shopConcepts: HELP_SHOP_EXPANSION_CONCEPTS,
        verified: Boolean(profile),
        studioAffiliation:
            roblox?.groupName ??
            roblox?.studioName ??
            connectedAccounts.studio?.name ??
            null,
        connectedAccounts,
    };
};

export const createPublicKnowledgeCategory = async (input: {
    code: number;
    name: string;
    slug: string;
    description?: string | null;
    createdById: string;
}) => {
    if (!Number.isInteger(input.code) || input.code < 1 || input.code > 99) {
        throw new Error("Category code must be a whole number from 1 to 99.");
    }
    if (!(await canManagePublicKnowledge(input.createdById))) {
        throw new Error("Moderator access is required to create categories.");
    }
    const slug = input.slug
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80);
    if (!slug) {
        throw new Error("Category slug must include at least one letter or number.");
    }
    return Prisma.publicKnowledgeCategory.create({
        data: {
            code: input.code,
            name: sanitizeUserText(input.name).slice(0, 80),
            slug,
            description: input.description
                ? sanitizeUserText(input.description).slice(0, 240)
                : null,
            createdById: input.createdById,
        },
    });
};
