// View model for /help/:publicId — one public discussion or guide.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// MESSAGES ARE FILTERED IN THE QUERY, not after it. Only APPROVED and PENDING
// replies are read; a REJECTED one never enters the model at all. Filtering
// later would put removed content in the page payload, where it is readable
// whether or not a template chose to print it.
//
// The entry resolves from the database first and the cached hub second. The
// hub copy has no messages, so an entry that only exists there renders as a
// post with no replies rather than 404 — the cache is the fallback, not the
// source of truth.
//
// `creatorIdentities` is a plain object, NOT a Map: serialized to JSON a Map
// arrives as `{}` and every byline falls back to a raw id.
//
// The view-count increment stays on the ROUTE. It is a write, and the smoke
// harness calls every loader on every profile — a loader that incremented
// would inflate the counter on every test run.

import { isPremiumActive } from "@/services/PremiumService";
import {
    getCreatorReputationSummary,
    getPublicKnowledgeHub,
    resolvePublicCreatorIdentities,
} from "@/services/PublicKnowledgeService";
import { buildAbsoluteUrl } from "@/utils/html";
import { Prisma } from "@utils/prisma";
import { kindLabel, kindNoun } from "@/routes/help/_copy";
import type { ViewLoader, ViewResult } from "../_types";

type StoredEntry = NonNullable<
    Awaited<ReturnType<typeof Prisma.publicKnowledgeEntry.findUnique>>
>;
type CreatorIdentity = Awaited<
    ReturnType<typeof resolvePublicCreatorIdentities>
> extends Map<string, infer V>
    ? V
    : never;

export type HelpEntryViewData = {
    entry: any;
    /** The entry's own row when it came from the database, else null. */
    storedEntryId: string | null;
    category: any;
    /** APPROVED and PENDING replies only, oldest first. */
    messages: any[];
    /** Net votes on the entry: upvotes minus downvotes. */
    entryScore: number;
    entryReputation: Awaited<
        ReturnType<typeof getCreatorReputationSummary>
    > | null;
    /** authorId -> public identity. Object, never a Map. */
    creatorIdentities: Record<string, CreatorIdentity>;
    premiumActive: boolean;
    /** The description used for both the page and its metadata. */
    entryDescription: string;
    /** Up to four published neighbours in the same category, never this one. */
    relatedEntries: any[];
    viewerId: string | null;
};

export const load: ViewLoader<HelpEntryViewData> = async (
    ctx,
): Promise<ViewResult<HelpEntryViewData>> => {
    const rawPublicId =
        ctx.params.publicId ??
        ctx.params.id ??
        Object.values(ctx.params ?? {})[0] ??
        ctx.path.split("/").filter(Boolean).at(-1) ??
        "";
    const publicId = Number.parseInt(String(rawPublicId), 10);

    const notFound: ViewResult<HelpEntryViewData> = {
        kind: "error",
        status: 404,
        code: "entry_not_found",
        message: "Public entry not found.",
    };
    if (!Number.isInteger(publicId)) return notFound;

    const hub = await getPublicKnowledgeHub();
    const fallbackEntry = (hub.entries as any[]).find(
        (entry) => Number(entry.publicId) === publicId,
    );
    const storedEntry = (await Prisma.publicKnowledgeEntry
        .findUnique({
            where: { publicId },
            include: {
                category: true,
                messages: {
                    // Rejected replies are excluded in the QUERY. Anything read
                    // here ends up in the page payload whether or not it is
                    // printed.
                    where: {
                        moderationStatus: { in: ["APPROVED", "PENDING"] },
                    },
                    orderBy: [{ createdAt: "asc" }],
                    take: 100,
                },
            },
        })
        .catch(() => null)) as (StoredEntry & { messages: any[] }) | null;

    const entry: any = storedEntry ?? fallbackEntry;
    if (!entry) return notFound;

    const category =
        entry.category ??
        (hub.categories as any[]).find(
            (item) =>
                Number(item.code) === Math.floor(Number(entry.publicId) / 100),
        );
    const messages = storedEntry?.messages ?? [];

    const [entryReputation, premiumProfile] = await Promise.all([
        entry.authorId
            ? getCreatorReputationSummary(entry.authorId).catch(() => null)
            : Promise.resolve(null),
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

    const fallbackNames = new Map<string, string | null | undefined>();
    if (entry.authorId) fallbackNames.set(entry.authorId, entry.authorName);
    for (const message of messages) {
        fallbackNames.set(message.authorId, message.authorName);
    }
    const creatorIdentities = Object.fromEntries(
        await resolvePublicCreatorIdentities(
            Array.from(fallbackNames.keys()),
            fallbackNames,
        ),
    );

    const summaryText = String(entry.summary ?? "").trim();
    const entryDescription =
        summaryText ||
        `A public ${kindNoun(entry.kind)} in ${category?.name ?? "the VinDevs creator community"}, with replies from other Roblox creators.`;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: `${entry.publicId} - ${entry.title}`,
                description: entryDescription,
                navActive: "/help",
                pageCategory: "reports",
                bodyClassName: "help-community-page",
                mainContainerClassName: "help-community-container",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: buildAbsoluteUrl(ctx.path),
                    title: `${entry.title} - VinDevs Help & Community`,
                    description: entryDescription,
                    type: entry.kind === "GUIDE" ? "article" : "website",
                    badge: kindLabel(entry.kind),
                },
            },
            data: {
                entry,
                storedEntryId: storedEntry?.id ?? null,
                category,
                messages,
                entryScore:
                    Number(entry.upvoteCount ?? 0) -
                    Number(entry.downvoteCount ?? 0),
                entryReputation,
                creatorIdentities,
                premiumActive: isPremiumActive(premiumProfile),
                entryDescription,
                // The hub already holds every published entry, so real
                // neighbours are free. The slot used to carry a permanent
                // "related entries will appear here" placeholder; showing
                // nothing is better than promising something.
                relatedEntries: (hub.entries as any[])
                    .filter(
                        (item) =>
                            Number(item.publicId) !==
                                Number(entry.publicId) &&
                            Math.floor(Number(item.publicId) / 100) ===
                                Math.floor(Number(entry.publicId) / 100),
                    )
                    .slice(0, 4),
                viewerId: ctx.session?.user.id ?? null,
            },
        },
    };
};

export default load;
