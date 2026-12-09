import { Prisma } from "@/utils/prisma";
import {
    getUserFeaturePreference,
    type OnboardingIntent,
} from "@/services/FeaturePreferenceService";
import {
    fetchMarketplaceSignalState,
    fetchMarketplaceSignals,
} from "@/services/MarketplaceSignalService";

const prismaAny = Prisma as any;

export type CreatorState =
    | "NEW"
    | "READY"
    | "LISTED"
    | "ACTIVE"
    | "CONVERTING"
    | "SUCCESSFUL"
    | "STUCK";

export type BuyerState =
    | "EXPLORING"
    | "SHORTLISTING"
    | "ENGAGING"
    | "TRANSACTING"
    | "COMPLETED"
    | "STUCK";

export type NextAction = {
    identity: OnboardingIntent | "unknown";
    path: "creator" | "buyer" | "hybrid";
    state: CreatorState | BuyerState;
    priority: number;
    title: string;
    body: string;
    ctaLabel: string;
    href: string;
    reason: string;
    tone: "primary" | "warning" | "success" | "info";
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const ageMs = (date: Date | string | null | undefined) => {
    if (!date) return 0;
    const parsed = date instanceof Date ? date : new Date(date);
    const time = parsed.getTime();
    return Number.isFinite(time) ? Date.now() - time : 0;
};

const buildAction = (input: NextAction) => input;

// Callers that already hold the UserProfile row can pass it (or null when the
// row is missing) to skip the duplicate lookup; undefined keeps the old fetch.
type PreloadedNextActionProfile = {
    robloxId?: string | null;
    marketplaceTermsAcceptedAt?: Date | null;
} | null;

const fetchCreatorState = async (
    userId: string,
    preloadedProfile?: PreloadedNextActionProfile
): Promise<NextAction> => {
    const [profile, portfolio, latestPost, completedDeals, activeCases] =
        await Promise.all([
            preloadedProfile !== undefined
                ? Promise.resolve(preloadedProfile)
                : prismaAny.userProfile.findUnique({
                      where: { discordId: userId },
                      select: {
                          robloxId: true,
                          marketplaceTermsAcceptedAt: true,
                      },
                  }),
            prismaAny.portfolio.findFirst({
                where: {
                    discordId: userId,
                    status: "Approved",
                    isPublic: true,
                },
                orderBy: { updatedAt: "desc" },
                select: { id: true },
            }),
            prismaAny.marketplacePost.findFirst({
                where: {
                    author_id: userId,
                    post_category: "for-hire",
                    post_status: {
                        in: ["Approved", "Pending", "RevisionsRequired"],
                    },
                },
                orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
                select: {
                    post_id: true,
                    post_status: true,
                    post_title: true,
                    createdAt: true,
                    updatedAt: true,
                    reviewedAt: true,
                },
            }),
            prismaAny.middlemanCase.count({
                where: {
                    developerId: userId,
                    status: "COMPLETED",
                },
            }),
            prismaAny.middlemanCase.findFirst({
                where: {
                    developerId: userId,
                    status: { notIn: ["COMPLETED", "CANCELLED"] },
                },
                orderBy: { updatedAt: "desc" },
                select: {
                    id: true,
                    paymentStatus: true,
                    updatedAt: true,
                },
            }),
        ]);

    if (!profile?.robloxId) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "NEW",
            priority: 100,
            title: "Verify before you sell",
            body: "Roblox verification is the first trust gate before VinDevs can route clients to you.",
            ctaLabel: "Verify Roblox",
            href: "/verify",
            reason: "creator_unverified",
            tone: "primary",
        });
    }

    if (!profile.marketplaceTermsAcceptedAt) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "NEW",
            priority: 96,
            title: "Accept marketplace terms",
            body: "Accept the rules once so your posts can enter review and broadcast safely.",
            ctaLabel: "Open posting flow",
            href: "/marketplace/create",
            reason: "terms_missing",
            tone: "primary",
        });
    }

    if (!portfolio) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "READY",
            priority: 86,
            title: "Create your proof wall",
            body: "A portfolio gives clients evidence before they contact you.",
            ctaLabel: "Create portfolio",
            href: "/portfolios/create",
            reason: "portfolio_missing",
            tone: "primary",
        });
    }

    if (!latestPost) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "READY",
            priority: 84,
            title: "Post your first listing",
            body: "Use the for-hire template and get into the client discovery loop.",
            ctaLabel: "Get clients",
            href: "/marketplace/create?intent=creator",
            reason: "creator_no_listing",
            tone: "primary",
        });
    }

    if (activeCases) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "CONVERTING",
            priority: 92,
            title: "Follow up on the active request",
            body: "A legacy case is still open. Keep scope and delivery notes current while new requests move through direct contact.",
            ctaLabel: "Open case",
            href: `/middleman/${activeCases.id}`,
            reason: "creator_active_case",
            tone: "primary",
        });
    }

    const signalState = await fetchMarketplaceSignalState(latestPost.post_id);

    if (completedDeals > 0 || (signalState.dealCount ?? 0) > 0) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "SUCCESSFUL",
            priority: 62,
            title: "Turn the win into more demand",
            body: "Completed deals compound trust. Repost, request a rating, or boost your proven offer.",
            ctaLabel: "Repost listing",
            href: `/marketplace?post=${latestPost.post_id}`,
            reason: "creator_completed_deal",
            tone: "success",
        });
    }

    const views = signalState.viewCount ?? 0;
    const saves = signalState.saveCount ?? 0;
    const responses = signalState.responseCount ?? 0;
    const postAge = ageMs(latestPost.createdAt);

    if (responses === 0 && views > 0 && postAge >= DAY_MS) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "STUCK",
            priority: 94,
            title: "Your listing is getting seen but not converting",
            body: "Improve the proof, pricing, or opening line. If the offer is strong, boost it.",
            ctaLabel: "Improve listing",
            href: `/marketplace/create?post=${latestPost.post_id}`,
            reason: "views_no_responses_24h",
            tone: "warning",
        });
    }

    if (responses === 0 && views === 0 && postAge >= DAY_MS) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "STUCK",
            priority: 90,
            title: "Your listing needs distribution",
            body: "No views after 24 hours. Repost, broaden the role, or boost visibility.",
            ctaLabel: "Open listing",
            href: `/marketplace?post=${latestPost.post_id}`,
            reason: "no_views_24h",
            tone: "warning",
        });
    }

    if (responses > 0) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "CONVERTING",
            priority: 82,
            title: "Convert responses into a client",
            body: "You have demand. Reply directly, confirm scope, and keep delivery expectations clear.",
            ctaLabel: "Open marketplace",
            href: `/marketplace?post=${latestPost.post_id}`,
            reason: "creator_responses_waiting",
            tone: "primary",
        });
    }

    if (views > 0 || saves > 0) {
        return buildAction({
            identity: "creator",
            path: "creator",
            state: "ACTIVE",
            priority: 70,
            title: "Momentum is starting",
            body: `${views} views and ${saves} saves. Tighten the offer while attention is fresh.`,
            ctaLabel: "Tune listing",
            href: `/marketplace/create?post=${latestPost.post_id}`,
            reason: "creator_active_signals",
            tone: "info",
        });
    }

    const justPosted = postAge < HOUR_MS;
    return buildAction({
        identity: "creator",
        path: "creator",
        state: "LISTED",
        priority: justPosted ? 66 : 60,
        title: justPosted ? "Your listing is live" : "Create the first signal",
        body: justPosted
            ? "Share the listing or boost it while it is fresh."
            : "Your next goal is the first view, save, or response.",
        ctaLabel: "Open listing",
        href: `/marketplace?post=${latestPost.post_id}`,
        reason: justPosted ? "creator_just_listed" : "creator_listed_no_signals",
        tone: "info",
    });
};

const fetchBuyerState = async (userId: string): Promise<NextAction> => {
    const [activeCase, completedCase, bookmarks, sentSignals, recentViews] =
        await Promise.all([
            prismaAny.middlemanCase.findFirst({
                where: {
                    OR: [{ clientId: userId }, { requesterId: userId }],
                    status: { notIn: ["COMPLETED", "CANCELLED"] },
                },
                orderBy: { updatedAt: "desc" },
                select: { id: true, paymentStatus: true, updatedAt: true },
            }),
            prismaAny.middlemanCase.findFirst({
                where: {
                    OR: [{ clientId: userId }, { requesterId: userId }],
                    status: "COMPLETED",
                },
                orderBy: { updatedAt: "desc" },
                select: { id: true },
            }),
            prismaAny.marketplaceBookmark.findMany({
                where: { userId },
                orderBy: { createdAt: "desc" },
                take: 5,
                select: { postId: true, createdAt: true },
            }),
            fetchMarketplaceSignals({
                filter: {
                    actorId: userId,
                    signalType: { in: ["RESPONSE", "MATCH_YES", "LINKED_CASE"] },
                },
                limit: 5,
            }),
            fetchMarketplaceSignals({
                filter: {
                    actorId: userId,
                    signalType: "VIEW",
                },
                limit: 5,
            }),
        ]);

    if (activeCase) {
        const inactive = ageMs(activeCase.updatedAt) >= 48 * HOUR_MS;
        return buildAction({
            identity: "buyer",
            path: "buyer",
            state: inactive ? "STUCK" : "TRANSACTING",
            priority: inactive ? 95 : 91,
            title: inactive ? "Your request needs a follow-up" : "Continue the active request",
            body: inactive
                ? "The case is inactive. Send the next update or complete the required payment step."
                : "Keep the conversation moving and confirm the next delivery or purchase step.",
            ctaLabel: "Open case",
            href: `/middleman/${activeCase.id}`,
            reason: inactive ? "buyer_inactive_case" : "buyer_active_case",
            tone: inactive ? "warning" : "primary",
        });
    }

    if (completedCase) {
        return buildAction({
            identity: "buyer",
            path: "buyer",
            state: "COMPLETED",
            priority: 58,
            title: "Compound the completed deal",
            body: "Rate the developer, save similar talent, or start another direct request.",
            ctaLabel: "Hire another dev",
            href: "/marketplace?category=for-hire",
            reason: "buyer_completed_deal",
            tone: "success",
        });
    }

    if (sentSignals.length > 0) {
        const latest = sentSignals[0];
        const stale = ageMs(latest.createdAt) >= DAY_MS;
        return buildAction({
            identity: "buyer",
            path: "buyer",
            state: stale ? "STUCK" : "ENGAGING",
            priority: stale ? 88 : 76,
            title: stale ? "No reply yet? Keep the pipeline moving" : "Turn outreach into a deal",
            body: stale
                ? "Contact 3 more verified devs or make the budget and scope clearer."
                : "You have started outreach. Follow up with the best fit directly.",
            ctaLabel: stale ? "Find more devs" : "Open marketplace",
            href: "/marketplace?category=for-hire",
            reason: stale ? "buyer_no_reply_24h" : "buyer_engaging",
            tone: stale ? "warning" : "primary",
        });
    }

    if (bookmarks.length > 0) {
        const abandoned = ageMs(bookmarks[0]?.createdAt) >= DAY_MS;
        return buildAction({
            identity: "buyer",
            path: "buyer",
            state: abandoned ? "STUCK" : "SHORTLISTING",
            priority: abandoned ? 86 : 78,
            title: "Your shortlist needs action",
            body: `You saved ${bookmarks.length} developer${bookmarks.length === 1 ? "" : "s"}. Contact the strongest fit now.`,
            ctaLabel: "Open saved devs",
            href: "/profile",
            reason: abandoned ? "buyer_abandoned_shortlist" : "buyer_shortlisting",
            tone: abandoned ? "warning" : "primary",
        });
    }

    if (recentViews.length > 0) {
        return buildAction({
            identity: "buyer",
            path: "buyer",
            state: "EXPLORING",
            priority: 54,
            title: "Save the best candidates",
            body: "You are browsing. Save a few verified devs so the system can push you toward a deal.",
            ctaLabel: "Browse devs",
            href: "/marketplace?category=for-hire",
            reason: "buyer_viewing_no_shortlist",
            tone: "info",
        });
    }

    return buildAction({
        identity: "buyer",
        path: "buyer",
        state: "EXPLORING",
        priority: 52,
        title: "Find a developer",
        body: "Browse verified for-hire listings and save candidates that match your budget and deadline.",
        ctaLabel: "Hire dev",
        href: "/marketplace?category=for-hire",
        reason: "buyer_exploring",
        tone: "primary",
    });
};

export const getNextBestAction = async (
    userId: string,
    options?: { profile?: PreloadedNextActionProfile }
): Promise<NextAction> => {
    const preference = await getUserFeaturePreference(userId).catch(() => ({
        onboardingIntent: null,
    }));
    const intent = preference.onboardingIntent;
    const [creator, buyer] = await Promise.all([
        fetchCreatorState(userId, options?.profile),
        fetchBuyerState(userId),
    ]);

    if (intent === "creator") return { ...creator, identity: "creator" };
    if (intent === "buyer") return { ...buyer, identity: "buyer" };

    const selected = creator.priority >= buyer.priority ? creator : buyer;
    return {
        ...selected,
        identity: intent ?? "unknown",
        path: "hybrid",
    };
};
