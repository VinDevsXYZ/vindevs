// View model for /help — Roblox Creator Discussions.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE RANKING IS POLICY, SO IT LIVES HERE. `scoreFor` decides which
// discussions are "trending" and who the top contributors are, and that is a
// product decision about what the community is rewarded for, not a layout
// choice. Two surfaces computing it separately would eventually rank the same
// board differently.
//
// `creatorIdentities` and `categoryCounts` are plain objects, NOT Maps. This
// model is serialized to JSON, where a Map arrives as `{}` — every byline
// would fall back to "Creator 1234" and every category would read as empty.
//
// Entry categories are normalized once: an entry without one is placed by the
// hundreds digit of its publicId, which is how the numbering was laid out, and
// falls back to the first category rather than rendering uncategorised.

import { isPremiumActive } from "@/services/PremiumService";
import {
    canManagePublicKnowledge,
    getCreatorReputationSummary,
    getPublicKnowledgeHub,
    resolvePublicCreatorIdentities,
} from "@/services/PublicKnowledgeService";
import { buildAbsoluteUrl } from "@/utils/html";
import { Prisma } from "@utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

type Hub = Awaited<ReturnType<typeof getPublicKnowledgeHub>>;
type HubEntry = Hub["entries"][number] & { category?: unknown };
type CreatorIdentity = Awaited<
    ReturnType<typeof resolvePublicCreatorIdentities>
> extends Map<string, infer V>
    ? V
    : never;

export type HelpContributor = {
    id: string;
    name: string;
    reputation: NonNullable<
        Awaited<ReturnType<typeof getCreatorReputationSummary>>
    >;
};

export type HelpHubViewData = {
    categories: Hub["categories"];
    /** Every entry, each with a resolved category. */
    entries: HubEntry[];
    discussions: HubEntry[];
    guides: HubEntry[];
    /** Top 5 by the community score. */
    trending: HubEntry[];
    /** Touched in the last seven days, best first. */
    popularThisWeek: HubEntry[];
    helpfulDiscussions: HubEntry[];
    successStories: HubEntry[];
    topContributors: HelpContributor[];
    /** authorId -> public identity. Object, never a Map. */
    creatorIdentities: Record<string, CreatorIdentity>;
    /** category slug -> entry count. Object, never a Map. */
    categoryCounts: Record<string, number>;
    /** Whether the viewer may moderate the hub. */
    canManage: boolean;
    premiumActive: boolean;
};

/** What the board rewards: agreement, usefulness, and replies it provoked.
 *  Exported because each card carries it as a data attribute for the
 *  client-side sorter, and a second copy there would rank the board twice. */
export const scoreFor = (entry: any) =>
    Number(entry.upvoteCount ?? 0) -
    Number(entry.downvoteCount ?? 0) +
    Number(entry.helpfulCount ?? 0) * 2 +
    Number(entry.replyCount ?? 0);

export const load: ViewLoader<HelpHubViewData> = async (
    ctx,
): Promise<ViewResult<HelpHubViewData>> => {
    const [{ categories, entries }, canManage, premiumProfile] =
        await Promise.all([
            getPublicKnowledgeHub(),
            ctx.session
                ? canManagePublicKnowledge(ctx.session.user.id)
                : Promise.resolve(false),
            ctx.session
                ? Prisma.userProfile
                      .findUnique({
                          where: { discordId: ctx.session.user.id },
                          select: {
                              premiumAccess: true,
                              premiumTier: true,
                              premiumExpiresAt: true,
                          },
                      })
                      .catch(() => null)
                : Promise.resolve(null),
        ]);

    const categoryByCode = new Map(
        categories.map((category: any) => [Number(category.code), category]),
    );
    const normalizedEntries: HubEntry[] = entries.map((entry: any) => ({
        ...entry,
        category:
            entry.category ??
            categoryByCode.get(Math.floor(Number(entry.publicId) / 100)) ??
            categories[0],
    }));

    const discussions = normalizedEntries.filter(
        (entry: any) => entry.kind === "DISCUSSION",
    );
    const guides = normalizedEntries.filter(
        (entry: any) => entry.kind === "GUIDE",
    );

    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    // At most eight candidates are scored, because reputation is a per-creator
    // round trip and the board only shows five.
    const contributorSeeds = Array.from(
        new Map(
            normalizedEntries
                .filter((entry: any) => entry.authorId)
                .map((entry: any) => [
                    entry.authorId,
                    {
                        id: entry.authorId as string,
                        name:
                            entry.authorName ??
                            `Creator ${String(entry.authorId).slice(-4)}`,
                    },
                ]),
        ).values(),
    ).slice(0, 8);

    const topContributors = (
        await Promise.all(
            contributorSeeds.map(async (creator) => ({
                ...creator,
                reputation: await getCreatorReputationSummary(creator.id).catch(
                    () => null,
                ),
            })),
        )
    )
        // A creator whose reputation could not be read is dropped rather than
        // ranked at zero: an unreadable score is not a bad score.
        .filter((creator): creator is HelpContributor =>
            Boolean(creator.reputation),
        )
        .sort((left, right) => right.reputation.score - left.reputation.score)
        .slice(0, 5);

    const fallbackNames = new Map<string, string | null | undefined>();
    for (const entry of normalizedEntries as any[]) {
        if (entry.authorId) fallbackNames.set(entry.authorId, entry.authorName);
    }
    const creatorIdentities = Object.fromEntries(
        await resolvePublicCreatorIdentities(
            Array.from(fallbackNames.keys()),
            fallbackNames,
        ),
    );

    const categoryCounts: Record<string, number> = {};
    for (const entry of normalizedEntries as any[]) {
        const slug = entry.category?.slug;
        if (slug) categoryCounts[slug] = (categoryCounts[slug] ?? 0) + 1;
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Roblox Creator Discussions",
                description:
                    "Public discussions, FAQs, and guides for Roblox creators. Ask about hiring, pricing, portfolios, and payouts.",
                navActive: "/help",
                pageCategory: "reports",
                bodyClassName: "help-community-page",
                mainContainerClassName: "help-community-container",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: buildAbsoluteUrl(ctx.path),
                    title: "Roblox Creator Discussions - VinDevs",
                    description:
                        "Public discussions, FAQs, and guides for Roblox creators. Ask about hiring, pricing, portfolios, and payouts. Helpful and accepted replies earn their author reputation.",
                    badge: "Creator Discussions",
                },
            },
            data: {
                categories,
                entries: normalizedEntries,
                discussions,
                guides,
                trending: [...discussions]
                    .sort((left, right) => scoreFor(right) - scoreFor(left))
                    .slice(0, 5),
                popularThisWeek: discussions
                    .filter(
                        (entry: any) =>
                            new Date(entry.updatedAt).getTime() >= weekAgo,
                    )
                    .sort((left, right) => scoreFor(right) - scoreFor(left)),
                helpfulDiscussions: [...discussions].sort(
                    (left: any, right: any) =>
                        Number(right.helpfulCount ?? 0) -
                        Number(left.helpfulCount ?? 0),
                ),
                successStories: normalizedEntries
                    .filter(
                        (entry: any) =>
                            entry.category?.slug === "success-stories",
                    )
                    .slice(0, 5),
                topContributors,
                creatorIdentities,
                categoryCounts,
                canManage,
                premiumActive: isPremiumActive(premiumProfile),
            },
        },
    };
};

export default load;
