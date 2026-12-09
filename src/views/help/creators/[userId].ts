// View model for /help/creators/[userId] — a creator's public reputation page.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE 404 HERE IS A PRIVACY CONTROL, NOT A MISSING RECORD. This page maps a
// Discord snowflake to a display name with no auth, which is correct for
// people who actually publish on VinDevs — it is their public creator page —
// and a de-anonymization oracle for everyone else. The marketplace redacts
// author ids from anonymous viewers, and resolving any pasted id here would
// undo that. So a user with no public surface resolves to "not found" unless
// the viewer is that user or staff. Widening `hasPublicPresence`, or dropping
// the check on the new surface, re-opens the oracle.
//
// `notifyProfileView` stays on the route: it is a write, and a loader is a
// read. The view-model smoke harness calls every loader on every profile, and
// a loader that notified would make that harness spam real people.

import {
    canManagePublicKnowledge,
    getCreatorProfile,
    getPublicHelpRestriction,
} from "@/services/PublicKnowledgeService";
import { buildAbsoluteUrl } from "@/utils/html";
import type { ViewLoader, ViewResult } from "../../_types";

type CreatorProfile = NonNullable<
    Awaited<ReturnType<typeof getCreatorProfile>>
>;

export type CreatorProfileViewData = {
    creator: CreatorProfile;
    reputation: CreatorProfile["reputation"];
    /** Recognition balances, defaulted rather than left undefined. */
    balances: { vinyls: number; vinTokens: number; public: boolean };
    profileWidgets: string[];
    shopConcepts: unknown[];
    /** True only when the viewer can moderate AND is not the creator. */
    canModerate: boolean;
    /** An active public-help restriction on this creator — null if the lookup
     *  has nothing to say, and null again if it throws. Moderation state that
     *  cannot be read is not the same as "no restriction", but the page has
     *  only one safe way to render it, so both resolve the same way here. */
    moderation: Awaited<ReturnType<typeof getPublicHelpRestriction>> | null;
    /** Whether the viewer is the creator — the surface greets them differently. */
    viewerIsSelf: boolean;
};

const notFound = (): Extract<ViewResult<never>, { kind: "error" }> => ({
    kind: "error",
    status: 404,
    code: "creator_not_found",
    // Deliberately identical for "no such user" and "this user has no public
    // surface". A different message for the second case would answer the
    // question the 404 exists to refuse.
    message: "Creator not found.",
});

export const load: ViewLoader<CreatorProfileViewData> = async (
    ctx,
): Promise<ViewResult<CreatorProfileViewData>> => {
    const userId = String(
        ctx.params.userId ??
            ctx.params.id ??
            Object.values(ctx.params ?? {})[0] ??
            ctx.path.split("/").filter(Boolean).at(-1) ??
            "",
    ).trim();
    if (!userId) return notFound();

    const creator = await getCreatorProfile(userId).catch(() => null);
    if (!creator) return notFound();

    const hasPublicPresence = Boolean(
        (creator.portfolios?.length ?? 0) > 0 ||
            (creator.listings?.length ?? 0) > 0 ||
            (creator.reputation?.skillVerifications ?? 0) > 0 ||
            (creator.reputation?.acceptedAnswers ?? 0) > 0,
    );
    const viewerIsSelf = ctx.session?.user.id === creator.userId;
    const viewerIsStaff = Boolean(ctx.session?.staffGuilds?.length);
    if (!hasPublicPresence && !viewerIsSelf && !viewerIsStaff) {
        return notFound();
    }

    const [canModerate, moderation] = await Promise.all([
        ctx.session
            ? canManagePublicKnowledge(ctx.session.user.id).catch(() => false)
            : Promise.resolve(false),
        getPublicHelpRestriction(creator.userId).catch(() => null),
    ]);

    const loose = creator as CreatorProfile & {
        balances?: { vinyls?: number; vinTokens?: number; public?: boolean };
        profileWidgets?: string[];
        shopConcepts?: unknown[];
    };

    return {
        kind: "view",
        envelope: {
            shell: {
                title: `${creator.displayName} - Creator Profile`,
                description: `${creator.displayName} creator reputation profile on VinDevs.`,
                navActive: "/help",
                pageCategory: "reports",
                bodyClassName: "help-community-page",
                mainContainerClassName: "help-community-container",
                sessionUser: ctx.sessionUser,
                showStaffNav: viewerIsStaff,
                seo: {
                    url: buildAbsoluteUrl(ctx.path),
                    title: `${creator.displayName} - VinDevs Creator Profile`,
                    description: `${creator.displayName} reputation, portfolio, marketplace, skills, and creator badges.`,
                    badge: "Creator Profile",
                },
            },
            data: {
                creator,
                reputation: creator.reputation,
                balances: {
                    vinyls: Number(loose.balances?.vinyls ?? 0),
                    vinTokens: Number(loose.balances?.vinTokens ?? 0),
                    public: loose.balances?.public ?? true,
                },
                profileWidgets: loose.profileWidgets ?? [],
                shopConcepts: loose.shopConcepts ?? [],
                // A moderator never moderates themselves from this panel.
                canModerate: Boolean(canModerate && !viewerIsSelf),
                moderation,
                viewerIsSelf,
            },
        },
    };
};

export default load;
