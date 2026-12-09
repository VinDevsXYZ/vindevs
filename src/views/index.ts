// View model for / — the home page.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The announcement is simply the first of the sorted posts: pinned first, then
// newest. That ordering is a read decision, and a surface that re-sorted could
// promote a different post to the banner than the one the API reports.
//
// The fallback set exists because an empty news table must not leave the home
// page with a blank banner. It ships with the loader rather than the template
// so both surfaces fall back to the same thing.

import { listNews, toPublicNews, type NewsPostRecord } from "@/services/DiscoveryService";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { resolveMarketplaceViewer } from "@/services/AuthService/marketplaceAccess";
import { listFeedPosts } from "@/services/FeedService";
import { listUserNotifications } from "@/services/UserNotificationService";
import { Prisma } from "@/utils/prisma";
import type { HomeViewData } from "@contracts/home";
import { absoluteUrl } from "./_context";
import type { ViewLoader, ViewResult } from "./_types";

export const HOME_DESCRIPTION =
    "Find a Roblox creator, agree on the work, and manage delivery in a shared workspace.";

export const HOME_FALLBACK_POSTS: NewsPostRecord[] = [
    {
        id: "vindevs-3-0-release",
        title: "VinDevs 3.0!",
        body: 'VinDevs 3.0 is the newest, finest version of VinDevs. We have introduced the workspace, organizations, and much more! With the new workspace, you may now: Create documents (with a seamless experience), check all your current projects, invite developers to work with you, and much more! For the new messaging system features, we have added the brand new "Conceptualizer". The conceptualizer is a whiteboard where the client(s) and developer(s) can easily draw or create concepts without needing to transfer to another application. We also added the 3D-viewer, where 3D models are directly rendered and displayed, and clients can specifically comment on areas of improvement. Can\'t explain where the problem is, can\'t view the model properly? This new model solves that problem. The new marketplace and assets page have been modified to have less friction, where things are split into categories, and the old design has been redesigned by professional engineers.',
        highlights: [
            "Shared Workspaces & Conceptualizer::Create documents, track active projects, and sketch concepts together on an built-in whiteboard.",
            "Interactive 3D Model Viewer::Render 3D assets directly in the deal room so clients can pin feedback onto specific geometry.",
            "Redesigned Marketplace & Organizations::Category-split asset browsing, studio organization teams, and protected commission delivery.",
        ],
        category: "NEWS",
        pinned: true,
        published: true,
        authorId: null,
        createdAt: new Date("2026-07-14T12:00:00.000Z"),
        updatedAt: new Date("2026-07-14T12:00:00.000Z"),
    },
    {
        id: "protected-deal-milestones",
        title: "Protected Commission Milestones & Escrow Updates",
        body: "Commission workspaces now keep scope, deliverables, and escrow state in a single shared log. Funds remain protected until each agreed milestone is reviewed and approved.",
        highlights: [
            "Milestone Escrow Controls::Lock scope and pricing upfront before work begins.",
            "Unified Delivery Log::Keep files, revisions, and sign-offs in one auditable thread.",
        ],
        category: "UPDATE",
        pinned: false,
        published: true,
        authorId: null,
        createdAt: new Date("2026-07-10T12:00:00.000Z"),
        updatedAt: new Date("2026-07-10T12:00:00.000Z"),
    },
    {
        id: "creator-portfolio-builder",
        title: "Creator Portfolio Builder & Live Canvas",
        body: "Creators can now publish portfolios using a guided interview, structured manual sections, website import, or a custom multi-block canvas with live preview.",
        highlights: [],
        category: "NEWS",
        pinned: false,
        published: true,
        authorId: null,
        createdAt: new Date("2026-07-02T12:00:00.000Z"),
        updatedAt: new Date("2026-07-02T12:00:00.000Z"),
    },
    {
        id: "skill-role-evaluations",
        title: "Community Skill Role Evaluations Open",
        body: "Verified Roblox scripters, UI designers, builders, and 3D modellers can submit original work samples for department review and verified skill badges.",
        highlights: [],
        category: "EVENT",
        pinned: false,
        published: true,
        authorId: null,
        createdAt: new Date("2026-06-24T12:00:00.000Z"),
        updatedAt: new Date("2026-06-24T12:00:00.000Z"),
    },
];

export const load: ViewLoader<HomeViewData<Date>> = async (
    ctx,
): Promise<ViewResult<HomeViewData<Date>>> => {
    // The home page is PUBLIC and indexable, so the feed's author identities go
    // through the marketplace viewer gate: a signed-out reader gets the
    // redacted name and avatar, a signed-in one gets the real account.
    const viewer = await resolveMarketplaceViewer(ctx.session);
    const [dbPosts, feedPosts, notifications, userProfile] = await Promise.all([
        listNews(8),
        listFeedPosts({
            viewerId: ctx.session?.user.id ?? null,
            canSeeIdentities: !viewer.isPublic,
        }).catch(() => []),
        ctx.session
            ? listUserNotifications(ctx.session.user.id, 1).catch(() => ({
                  unread: 0,
              }))
            : Promise.resolve({ unread: 0 }),
        ctx.session
            ? Prisma.userProfile
                  .findUnique({
                      where: { discordId: ctx.session.user.id },
                      select: { profileHeadline: true },
                  })
                  .catch(() => null)
            : Promise.resolve(null),
    ]);
    const usingFallback = dbPosts.length === 0;
    const posts = usingFallback ? HOME_FALLBACK_POSTS : dbPosts;

    const [announcement, ...news] = [...posts]
        .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return (b.publishedAt ?? b.createdAt).getTime() - (a.publishedAt ?? a.createdAt).getTime();
        })
        .slice(0, 7)
        .map(toPublicNews);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Roblox commissions, run like a build",
                description: HOME_DESCRIPTION,
                navActive: "/",
                mainContainerClassName: "home-container",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: absoluteUrl(ctx, ctx.path || "/"),
                    title: "Roblox commissions, run like a build - VinDevs",
                    description: HOME_DESCRIPTION,
                    badge: "VinDevs",
                    keywords: [
                        "Roblox commissions",
                        "commission a Roblox developer",
                        "Roblox scripting commission",
                        "Roblox GFX commission",
                        "protected payment",
                        "Roblox modeller",
                    ],
                    twitterHandle: "@VinDevsHQ",
                },
            },
            data: {
                announcement: announcement ?? null,
                news,
                usingFallback,
                posts: feedPosts,
                viewer: ctx.session
                    ? {
                          id: ctx.session.user.id,
                          name: ctx.session.user.username,
                          avatarUrl: ctx.sessionUser?.avatarUrl ?? null,
                          headline: userProfile?.profileHeadline ?? null,
                          csrfToken: createCsrfToken(ctx.session.id),
                          unreadNotifications: notifications.unread ?? 0,
                      }
                    : null,
            },
        },
    };
};

export default load;
