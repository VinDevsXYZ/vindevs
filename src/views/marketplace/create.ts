// View model for /marketplace/create — post or revise a marketplace listing.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Four states, in this order, and the order is the product rule: the Discord
// gate, then Roblox verification, then a publishing mute, then the marketplace
// terms. Each one is a different page and each is a read decision, so the
// loader reports which applies and the surface renders it. Checking them in a
// different order would, for instance, ask a muted seller to accept terms.
//
// `editablePost` is the listing this form is actually editing. With ?post= it
// is that post, scoped to the caller's own authorship and to the statuses the
// web form may edit; without it, the caller's most recent listing that review
// sent back. Both reads are owner-scoped: a post id from the query can never
// address someone else's listing.

import { fetchUserProfile } from "@/services/secondProfileService";
import {
    hasDiscordMarketplaceAccess,
} from "@/services/AuthService/marketplaceAccess";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import { getPremiumState } from "@/services/PremiumService";
import { getAllGuilds } from "@/services/GuildService";
import { MARKETPLACE_CATEGORY_PRESETS } from "@/services/MarketplaceService/config";
import { WEB_EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";
import { listSkillRoles } from "@/services/SkillRoleService";
import { DECORATION_CATALOG } from "@/services/ExperienceService";
import { Prisma } from "@/utils/prisma";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";
import { resolveMarketplaceGate } from "./_gate";

const POST_SELECT = {
    post_id: true,
    post_status: true,
    post_title: true,
    post_description: true,
    post_thumbnail: true,
    portfolioUrl: true,
    post_category: true,
    post_role: true,
    post_audience: true,
    payment_method: true,
    payment_usd: true,
    payment_robux: true,
    payment_percentage: true,
    sourceGuildId: true,
    decorationId: true,
    premium_colour: true,
    reviewFeedback: true,
    reviewedAt: true,
} as const;

export type MarketplaceCreateState =
    | "verify-roblox"
    | "muted"
    | "accept-terms"
    | "ready";

export type EditablePostPayload = {
    postId: string;
    status: string;
    title: string;
    description: string;
    imageUrl: string;
    portfolioUrl: string;
    category: string;
    role: string;
    audience?: string;
    paymentMethod: string;
    paymentUsd: string | number;
    paymentRobux: string | number;
    paymentPercentage: string | number;
    sourceGuildId: string;
    decorationId: string;
    premiumColor: string;
    reviewFeedback: string;
    reviewedAt: string | null;
    /** Revisions expire 24h after review; null when nothing is pending. */
    revisionDueAt: string | null;
};

export type MarketplaceCreateData = {
    state: MarketplaceCreateState;
    /** Set when state is "muted": when it lifts and why. */
    mute: { until: string | null; reason: string | null } | null;
    premiumActive: boolean;
    /** ISO, for the shell's experience flags. null when not premium. */
    premiumExpiresAt: string | null;
    /** Pre-selected from ?intent=, which the onboarding paths link with. */
    defaultCategory: string;
    editablePost: EditablePostPayload | null;
    guildOptions: Array<{ value: string; label: string }>;
    categoryOptions: Array<{ value: string; label: string }>;
    roleOptions: Array<{ value: string; label: string }>;
    roleLabels: Record<string, string>;
    categoryPresets: typeof MARKETPLACE_CATEGORY_PRESETS;
    decorationCatalog: typeof DECORATION_CATALOG;
    /**
     * Active-org context for the audience gate (Talent/Studios need an org with
     * marketplace.post). Derived from the session snapshot; the write path
     * re-validates authoritatively on submit.
     */
    activeOrg: {
        activeOrgName: string | null;
        canPostAsOrg: boolean;
        hasAnyOrg: boolean;
    };
};

export const load: ViewLoader<MarketplaceCreateData> = async (
    ctx,
): Promise<ViewResult<MarketplaceCreateData>> => {
    const gate = await resolveMarketplaceGate(ctx, {
        gate: "marketplace_create",
        path: "/marketplace/create",
        title: "Create Marketplace Listing",
    });
    if (!gate.ok) return gate.result;
    const session = ctx.session;
    // hasDiscordMarketplaceAccess cannot pass without a session.
    if (!session) {
        return {
            kind: "redirect",
            location: "/login?redirect=/marketplace/create",
        };
    }

    const shell = {
        title: "Create Marketplace Listing",
        navActive: "/marketplace",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
    };
    const blocked = (
        state: MarketplaceCreateState,
        mute: MarketplaceCreateData["mute"] = null,
    ): ViewResult<MarketplaceCreateData> => ({
        kind: "view",
        envelope: {
            shell,
            data: {
                state,
                mute,
                premiumActive: false,
                premiumExpiresAt: null,
                defaultCategory: "",
                editablePost: null,
                guildOptions: [],
                categoryOptions: [],
                roleOptions: [],
                roleLabels: {},
                categoryPresets: MARKETPLACE_CATEGORY_PRESETS,
                decorationCatalog: DECORATION_CATALOG,
                activeOrg: {
                    activeOrgName: null,
                    canPostAsOrg: false,
                    hasAnyOrg: false,
                },
            },
        },
    });

    const profile = await fetchUserProfile(session.user.id);
    if (!profile.robloxId && !shouldBypassRobloxVerification(session)) {
        return blocked("verify-roblox");
    }

    const muteStatus = resolveSubmissionMute(
        profile as never,
        "marketplace",
    );
    if (muteStatus.active) {
        return blocked("muted", {
            until: muteStatus.until ? muteStatus.until.toISOString() : null,
            reason: muteStatus.reason ?? null,
        });
    }

    const termsAcceptedAt =
        (profile as { marketplaceTermsAcceptedAt?: Date | null })
            .marketplaceTermsAcceptedAt ?? null;
    if (!termsAcceptedAt) return blocked("accept-terms");

    const premiumState = await getPremiumState(session.user.id).catch(() => ({
        active: false,
        expiresAt: null,
    }));

    const requestedIntent = (queryString(ctx, "intent") ?? "").toLowerCase();
    const defaultCategory =
        requestedIntent === "creator" || requestedIntent === "get-clients"
            ? "for-hire"
            : requestedIntent === "buyer" || requestedIntent === "hire-dev"
              ? "hiring"
              : "";
    const requestedPostId = (queryString(ctx, "post") ?? "").trim();

    const editablePost = requestedPostId
        ? await Prisma.marketplacePost.findFirst({
              where: {
                  post_id: requestedPostId,
                  author_id: session.user.id,
                  post_status: {
                      in: [...WEB_EDITABLE_MARKETPLACE_POST_STATUSES],
                  },
              },
              select: POST_SELECT,
          })
        : await Prisma.marketplacePost.findFirst({
              where: {
                  author_id: session.user.id,
                  post_status: "RevisionsRequired",
              },
              orderBy: { reviewedAt: "desc" },
              select: POST_SELECT,
          });

    const revisionDueAt =
        editablePost?.post_status === "RevisionsRequired" &&
        editablePost.reviewedAt
            ? new Date(editablePost.reviewedAt.getTime() + 24 * 60 * 60 * 1000)
            : null;

    const editablePostPayload: EditablePostPayload | null = editablePost
        ? {
              postId: editablePost.post_id,
              status: editablePost.post_status,
              title: editablePost.post_title ?? "",
              description: editablePost.post_description ?? "",
              imageUrl: editablePost.post_thumbnail ?? "",
              portfolioUrl: editablePost.portfolioUrl ?? "",
              category: editablePost.post_category ?? "",
              role: editablePost.post_role ?? "",
              audience: editablePost.post_audience ?? "",
              paymentMethod: editablePost.payment_method ?? "",
              paymentUsd: editablePost.payment_usd ?? "",
              paymentRobux: editablePost.payment_robux ?? "",
              paymentPercentage: editablePost.payment_percentage ?? "",
              sourceGuildId: editablePost.sourceGuildId ?? "",
              decorationId: editablePost.decorationId ?? "",
              premiumColor: editablePost.premium_colour ?? "#5fe3c5",
              reviewFeedback: editablePost.reviewFeedback ?? "",
              reviewedAt: editablePost.reviewedAt
                  ? editablePost.reviewedAt.toISOString()
                  : null,
              revisionDueAt: revisionDueAt
                  ? revisionDueAt.toISOString()
                  : null,
          }
        : defaultCategory
          ? {
                postId: "",
                status: "Draft",
                title: "",
                description: "",
                imageUrl: "",
                portfolioUrl: "",
                category: defaultCategory,
                role: "",
                paymentMethod: "",
                paymentUsd: "",
                paymentRobux: "",
                paymentPercentage: "",
                sourceGuildId: "",
                decorationId: "",
                premiumColor: "#5fe3c5",
                reviewFeedback: "",
                reviewedAt: null,
                revisionDueAt: null,
            }
          : null;

    const guilds = await getAllGuilds();
    // One label per skill-role key; the registry can list a key twice.
    const skillRoleEntries = (() => {
        const map = new Map<string, string>();
        for (const role of listSkillRoles()) {
            if (!map.has(role.key)) map.set(role.key, role.label);
        }
        return [...map.entries()];
    })();

    const activeOrgMembership = session.activeOrgId
        ? (session.orgMemberships ?? []).find(
              (entry) => entry.id === session.activeOrgId,
          )
        : null;

    return {
        kind: "view",
        cacheControl: "no-store, private",
        envelope: {
            shell,
            data: {
                state: "ready",
                mute: null,
                premiumActive: Boolean(premiumState?.active),
                premiumExpiresAt: premiumState?.expiresAt
                    ? new Date(premiumState.expiresAt).toISOString()
                    : null,
                defaultCategory,
                editablePost: editablePostPayload,
                guildOptions: [
                    { value: "", label: "Broadcast to all guilds" },
                    ...guilds.map((guild) => ({
                        value: `${guild.id}`,
                        label: guild.name,
                    })),
                ],
                categoryOptions: [
                    { value: "", label: "Select category" },
                    ...Object.keys(MARKETPLACE_CATEGORY_PRESETS).map(
                        (category) => ({
                            value: category,
                            label: category
                                .replace(/-/g, " ")
                                .replace(/(^|\s)\S/g, (match) =>
                                    match.toUpperCase(),
                                ),
                        }),
                    ),
                ],
                roleOptions: [
                    { value: "", label: "Select role" },
                    ...skillRoleEntries.map(([value, label]) => ({
                        value,
                        label,
                    })),
                ],
                roleLabels: Object.fromEntries(skillRoleEntries),
                categoryPresets: MARKETPLACE_CATEGORY_PRESETS,
                decorationCatalog: DECORATION_CATALOG,
                activeOrg: {
                    activeOrgName: activeOrgMembership?.name ?? null,
                    canPostAsOrg: Boolean(
                        activeOrgMembership?.permissions?.includes(
                            "marketplace.post",
                        ),
                    ),
                    hasAnyOrg: (session.orgMemberships ?? []).length > 0,
                },
            },
        },
    };
};

export default load;
