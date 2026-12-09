// View model for /profile — the member's own profile.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE USERPROFILE ROW IS PROJECTED, NEVER PASSED THROUGH. The row carries more
// than this page shows and it is the only read here that is not already a
// narrow projection, so the eight fields the page reads are lifted out by name
// and the row itself stays on this side. The row is still handed, whole, to the
// three services that take it as a preload — that is server-to-server and never
// leaves the process.
//
// THE FAMILY LOOKUP WAS A MAP. `resolveFamilyUsers` returned a
// Map<id, {name, avatarUrl}> and the template did the joins. A Map serializes
// to `{}`, so the names and avatars are joined onto the three relation lists
// here and travel as arrays. This is the §11 rule that the plan says turns an
// access control into an open door when it is missed; here it would only have
// blanked the tree, but the shape is the same mistake.
//
// The dynamic imports are kept exactly as the page had them. They are not
// decoration: @sapphire/framework's container and seven services load on first
// request rather than at module load, and making them static would move that
// cost into route registration.

import type { MarketplacePostView } from "@/services/MarketplaceService/web";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
import { SKILL_ROLES } from "@/services/SkillRoleService/config";
import { formatNumber } from "@/utils/html";
import type {
    ProfileBookmarkCard,
    ProfileClassCard,
    ProfileFamilyMember,
    ProfileLinkState,
    ProfileLinkedAccount,
    ProfileMatchCard,
    ProfileOwnedDecoration,
    ProfilePostStudioCard,
    ProfileViewData,
} from "@contracts/profile";
import { queryString } from "../_context";
import type { ViewContext, ViewResult } from "../_types";

// Roles have canonical labels in SKILL_ROLES ("VFX Artist", "QA Tester",
// "UI/UX Designer"). Title-casing the raw key instead produced "Vfx", "Qa" and
// "Ui Ux", so prefer the registry and fall back to title case only for values
// that are not roles (categories).
const SKILL_ROLE_LABELS = new Map(
    SKILL_ROLES.map((role) => [role.key, role.label]),
);

const formatMarketplaceLabel = (value: string | null | undefined) => {
    const key = String(value ?? "").trim();
    if (!key) return "";
    return (
        SKILL_ROLE_LABELS.get(key) ??
        key
            .replace(/-/g, " ")
            .replace(/\b\w/g, (match) => match.toUpperCase())
            .trim()
    );
};

const formatProfileDate = (value: Date | string | null | undefined) => {
    if (!value) return "Not set";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "Not set";
    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
};

const formatProfileDateTime = (value: Date | string | null | undefined) => {
    if (!value) return "Not scheduled";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "Not scheduled";
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
};

const truncateProfileText = (value: string | null | undefined, max = 150) => {
    const text = String(value ?? "").trim();
    if (text.length <= max) return text;
    return `${text.slice(0, Math.max(0, max - 3)).trim()}...`;
};

/** Staff department chips shown beside the display name. */
const MAX_IDENTITY_CHIPS = 4;
/** Character budget for the plain-text staff summary under the avatar. */
const MAX_IDENTITY_SUMMARY_CHARS = 90;

/** The headline fallback. Doubles as the sentinel the edit form blanks. */
const HEADLINE_FALLBACK = "VinDevs member";
const DESCRIPTION_FALLBACK =
    "No description yet. Use Edit profile info to add one.";

const detectPortfolioLink = (
    links: Array<{ label: string; url: string }>,
    hosts: string[],
) =>
    links.find((link) => {
        try {
            const hostname = new URL(link.url).hostname.replace(/^www\./, "");
            return hosts.some(
                (host) => hostname === host || hostname.endsWith(`.${host}`),
            );
        } catch {
            return false;
        }
    }) ?? null;

/** The three states the OAuth return query can be in. */
const readLinkState = (
    ctx: ViewContext,
    key: "github" | "google",
): ProfileLinkState => {
    const value = queryString(ctx, key) ?? "";
    if (value === "linked") return "linked";
    return value ? "failed" : "";
};

const HYPE_THEMES: Array<{ value: string; label: string; premium?: boolean }> =
    [
        { value: "simplistic", label: "Simplistic Style" },
        { value: "cmd-terminal", label: "CMD Terminal" },
        { value: "micro-grid", label: "Micro Grid" },
        { value: "galaxy", label: "Galaxy" },
        { value: "blueprint", label: "Blueprint" },
        { value: "holographic", label: "Holographic", premium: true },
        { value: "arcade", label: "Arcade", premium: true },
    ];

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<ProfileViewData>> => {
    const { session } = ctx;
    if (!session)
        return { kind: "redirect", location: "/login/start?next=/profile" };

    const { Prisma } = await import("@utils/prisma");
    const [
        { container },
        { fetchMarketplacePostById },
        { getMarketplaceDashboardData },
        {
            DECORATION_CATALOG,
            HYPE_MODE_NAME,
            HYPE_UNLOCK_COST,
            HYPE_WIFI_WARNING,
            getExperienceSnapshot,
            isSuperuser,
        },
        { getNextBestAction },
        { fetchMarketplaceMatches },
        {
            describeChildLabel,
            describeRelationType,
            getFamilyConfig,
            getFamilySnapshot,
        },
    ] = await Promise.all([
        import("@sapphire/framework"),
        import("@/services/MarketplaceService/web"),
        import("@/services/MarketplaceService/userData"),
        import("@/services/ExperienceService"),
        import("@/services/NextActionService"),
        import("@/services/MarketplaceSignalService"),
        import("@/services/FamilyService"),
    ]);

    const [
        departments,
        profile,
        primaryPortfolio,
        registeredClassRows,
        bookmarkRows,
        marketplaceMatches,
        familyConfig,
        familySnapshot,
    ] = await Promise.all([
        Prisma.staffDepartmentAssignment.findMany({
            where: { userId: session.user.id, active: true },
        }),
        Prisma.userProfile
            .findUnique({ where: { discordId: session.user.id } })
            .catch(() => null),
        Prisma.portfolio
            .findFirst({
                where: { discordId: session.user.id },
                orderBy: [{ isPublic: "desc" }, { updatedAt: "desc" }],
                select: {
                    title: true,
                    bio: true,
                    tagline: true,
                    slug: true,
                    isPublic: true,
                    status: true,
                    reviewerId: true,
                    focusAreas: true,
                    availability: true,
                    rateCard: true,
                    primaryTools: true,
                    updatedAt: true,
                    links: {
                        orderBy: { order: "asc" },
                        select: { label: true, url: true },
                    },
                },
            })
            .catch(() => null),
        Prisma.classSession
            .findMany({
                where: {
                    status: { in: ["SCHEDULED", "LIVE"] },
                    OR: [
                        { hostId: session.user.id },
                        { coHostIds: { has: session.user.id } },
                    ],
                },
                orderBy: { startsAt: "asc" },
                take: 6,
                select: {
                    id: true,
                    title: true,
                    summary: true,
                    topic: true,
                    hostName: true,
                    startsAt: true,
                    endsAt: true,
                    durationMin: true,
                    locationKind: true,
                    locationRef: true,
                    status: true,
                },
            })
            .catch(() => []),
        Prisma.marketplaceBookmark.findMany({
            where: { userId: session.user.id },
            orderBy: { createdAt: "desc" },
            take: 4,
            select: { postId: true },
        }),
        fetchMarketplaceMatches(session.user.id).catch(() => []),
        getFamilyConfig().catch(() => null),
        getFamilySnapshot(session.user.id).catch(() => null),
    ]);
    const bookmarkIdSet = new Set(bookmarkRows.map((row) => row.postId));
    const hasFamily = Boolean(familySnapshot?.hasFamily);
    const familyIds = hasFamily
        ? [
              ...(familySnapshot?.parents ?? []).map((parent) => parent.id),
              ...(familySnapshot?.spouses ?? []),
              ...(familySnapshot?.children ?? []).map((child) => child.id),
          ]
        : [];

    const resolveFamilyUsers = async (ids: string[]) => {
        const client = container.client;
        const uniqueIds = Array.from(new Set(ids));
        const entries: Array<
            readonly [string, { name: string; avatarUrl: string | null }]
        > = await Promise.all(
            uniqueIds.map(async (id) => {
                try {
                    const user =
                        client.users.cache.get(id) ??
                        (await client.users.fetch(id));
                    if (user) {
                        return [
                            id,
                            {
                                name: user.globalName ?? user.username,
                                avatarUrl: user.displayAvatarURL({ size: 64 }),
                            },
                        ] as const;
                    }
                } catch {
                    // ignore lookup failures
                }
                return [
                    id,
                    {
                        name: id,
                        avatarUrl: null,
                    },
                ] as const;
            }),
        );
        return new Map(entries);
    };

    // Every entry has its own fallback, so an external outage (Roblox,
    // Discord lookups) cannot reject the batch or serialize the page.
    const [
        robloxAccount,
        experience,
        bookmarkPosts,
        marketplaceDashboard,
        nextAction,
        familyUserMap,
    ] = await Promise.all([
        profile?.robloxId
            ? import("@/services/ProfileService/Profiles/Manager")
                  .then(({ fetchRobloxUser }) =>
                      fetchRobloxUser(profile.robloxId),
                  )
                  .catch(() => null)
            : null,
        getExperienceSnapshot(session.user.id, { profile }).catch(() => null),
        bookmarkRows.length
            ? Promise.all(
                  bookmarkRows.map((row) =>
                      fetchMarketplacePostById(row.postId, bookmarkIdSet),
                  ),
              )
            : Promise.resolve<Array<MarketplacePostView | null>>([]),
        getMarketplaceDashboardData(session.user.id, undefined, {
            profile,
        }).catch(() => null),
        getNextBestAction(session.user.id, { profile }).catch(() => null),
        hasFamily
            ? resolveFamilyUsers(familyIds)
            : new Map<string, { name: string; avatarUrl: string | null }>(),
    ]);

    const vinTokens =
        experience?.vinTokens ??
        (profile as { vinTokensBalance?: number })?.vinTokensBalance ??
        profile?.vinylsBalance ??
        0;
    const vinyls = experience?.vinyls ?? profile?.vinylsBalance ?? 0;
    const hypeUnlocked = experience?.hype?.unlocked ?? false;
    const hypeEnabled =
        Boolean(experience?.hype?.enabled) &&
        Boolean(experience?.hype?.unlocked);
    const premiumActive = Boolean(
        (experience as { premium?: { active?: boolean } } | null)?.premium
            ?.active,
    );
    const premiumExpiresAt =
        (
            experience as {
                premium?: {
                    expiresAt?: string | null;
                    premiumExpiresAt?: string | null;
                };
            } | null
        )?.premium?.expiresAt ??
        (
            experience as {
                premium?: { premiumExpiresAt?: string | null };
            } | null
        )?.premium?.premiumExpiresAt ??
        null;
    const resolvedBookmarks = bookmarkPosts.filter(
        (post): post is MarketplacePostView => Boolean(post),
    );
    const decorationInventory = experience?.decorations?.inventory ?? [];
    const activePortfolioDecoration =
        experience?.decorations?.activePortfolio ?? null;
    const activeMarketplaceDecoration =
        experience?.decorations?.activeMarketplace ?? null;

    const owned: ProfileOwnedDecoration[] = decorationInventory
        .map((id) => DECORATION_CATALOG.find((pack) => pack.id === id))
        .filter((pack): pack is (typeof DECORATION_CATALOG)[number] =>
            Boolean(pack),
        )
        .map((pack) => ({
            id: pack.id,
            label: pack.label,
            description: pack.description,
            accent: pack.accent,
            background: pack.background,
            scopes: pack.scopes,
            portfolioActive: activePortfolioDecoration === pack.id,
            marketplaceActive: activeMarketplaceDecoration === pack.id,
        }));

    const displayName = session.user.globalName || session.user.username;
    // Profile identity is its own surface, description, headline, avatar, and
    // banner are stored on UserProfile and edited here, never derived from the
    // portfolio. The Discord avatar remains the default until one is set.
    const customAvatarUrl =
        (profile as { profileAvatarUrl?: string | null } | null)
            ?.profileAvatarUrl ?? null;
    const aboutText =
        (profile as { profileAboutText?: string | null } | null)
            ?.profileAboutText ?? "";
    const profileHeadline =
        (profile as { profileHeadline?: string | null } | null)
            ?.profileHeadline?.trim() || HEADLINE_FALLBACK;
    const portfolioLinks = primaryPortfolio?.links ?? [];

    const connectedAccounts =
        profile &&
        typeof (profile as { connectedAccounts?: unknown })
            .connectedAccounts === "object" &&
        (profile as { connectedAccounts?: unknown }).connectedAccounts
            ? ((
                  profile as {
                      connectedAccounts?: Record<
                          string,
                          { url?: string; label?: string }
                      >;
                  }
              ).connectedAccounts ?? {})
            : {};
    const googleLink = detectPortfolioLink(portfolioLinks, [
        "google.com",
        "drive.google.com",
        "docs.google.com",
    ]);
    const robloxAccountName =
        (robloxAccount as { displayName?: string } | null)?.displayName ||
        (robloxAccount as { username?: string } | null)?.username ||
        (robloxAccount as { name?: string } | null)?.name ||
        (profile?.robloxId ? `Roblox ${profile.robloxId}` : "Not connected");
    const storedGithub = connectedAccounts.github;
    const storedGoogle = connectedAccounts.google;
    // Google sign-in stores the verified email as the account label. The
    // Account panel used to hardcode "Not provided", contradicting the Linked
    // accounts panel two sections above it.
    const verifiedEmail =
        typeof storedGoogle?.label === "string" &&
        storedGoogle.label.includes("@")
            ? storedGoogle.label
            : "";
    const storedRoblox = connectedAccounts.roblox;

    const accountRows: ProfileLinkedAccount[] = [
        {
            provider: "discord",
            label: "Discord",
            value: `${displayName} (${session.user.id})`,
            connected: true,
            href: `https://discord.com/users/${session.user.id}`,
        },
        {
            provider: "roblox",
            label: "Roblox",
            value: storedRoblox?.label || robloxAccountName,
            connected: Boolean(profile?.robloxId),
            href: profile?.robloxId
                ? `https://www.roblox.com/users/${encodeURIComponent(
                      profile.robloxId,
                  )}/profile`
                : "/verify",
        },
        {
            provider: "github",
            label: "GitHub",
            value:
                storedGithub?.label ||
                (storedGithub as { username?: string } | undefined)?.username ||
                "Connect with GitHub sign-in",
            connected: Boolean(storedGithub?.url),
            href: storedGithub?.url ?? "/profile/github/start",
        },
        {
            provider: "google",
            label: "Google",
            value:
                storedGoogle?.label ||
                googleLink?.label ||
                googleLink?.url ||
                "Connect with Google sign-in",
            connected: Boolean(storedGoogle?.url || googleLink),
            href: storedGoogle?.url ?? googleLink?.url ?? "/profile/google/start",
        },
    ];

    const staffIdentityLabels = departments
        .slice(0, MAX_IDENTITY_CHIPS)
        .map((d) => `${d.department} (${d.rank ?? "Staff"})`);
    // Plain-text form of the same list, for the avatar caption. Built from the
    // source labels rather than by regex-stripping the rendered chips: that
    // path escaped once into HTML and then escaped the result again, so "R&D"
    // surfaced as "R&amp;D" and a truncation could sever an entity mid-run.
    const staffIdentitySummary =
        truncateProfileText(
            staffIdentityLabels.join(", "),
            MAX_IDENTITY_SUMMARY_CHARS,
        ) || "Community member";

    // The name and avatar joins the template used to do through a Map.
    const familyMember = (id: string, meta: string): ProfileFamilyMember => {
        const display = familyUserMap.get(id) ?? { name: id, avatarUrl: null };
        return {
            id,
            name: display.name,
            avatarUrl: display.avatarUrl,
            meta,
        };
    };

    const bookmarks: ProfileBookmarkCard[] = resolvedBookmarks.map((post) => ({
        id: post.id,
        title: post.title,
        eyebrow: post.headline || post.intentLabel || "Listing",
        authorTag: post.author.tag,
        body: post.description || post.shortDescription,
        categoryLabel: post.categoryLabel ?? "",
        // Only a for-hire listing claims a verification state; on anything else
        // the chip would assert something the listing does not carry.
        showVerification:
            post.category === "for-hire" && Boolean(post.verification),
        verification: post.verification ?? "",
        roleLabel: post.roleLabel ?? "",
        actionLabel: post.category === "for-hire" ? "Hire" : "Apply",
    }));

    const postStudio: ProfilePostStudioCard[] = (
        marketplaceDashboard?.posts ?? []
    ).map((post) => ({
        id: post.id,
        title: post.title ?? null,
        overallStatus: post.overallStatus ?? resolveMarketplaceStatus(post.status),
        category: post.category ?? null,
        categoryLabel: formatMarketplaceLabel(post.category),
        role: post.role ?? null,
        roleLabel: formatMarketplaceLabel(post.role),
        messageUrl: post.messageUrl ?? null,
    }));

    // Three is what the panel shows, so three is what travels: the fetch
    // returns up to 25 candidates and the rest are nobody's business here.
    const matches: ProfileMatchCard[] = marketplaceMatches
        .slice(0, 3)
        .map((match) => ({
            id: match.id,
            title: match.title,
            roleLabel: match.roleLabel,
            summary: truncateProfileText(match.summary, 130),
            payment: match.payment ?? "",
            views: match.signals.views,
        }));

    const classes: ProfileClassCard[] = registeredClassRows.map((row) => ({
        title: row.title,
        summary: row.summary ?? "",
        topic: row.topic ?? "",
        startsAtLabel: formatProfileDateTime(row.startsAt),
        status: String(row.status),
        durationMin: row.durationMin ?? null,
        locationKind: String(row.locationKind ?? ""),
    }));

    return {
        kind: "view",
        envelope: {
            shell: {
                // Profile and the global header provide the app navigation.
                chrome: "app",
                title: "Profile",
                navActive: "/profile",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                identity: {
                    discordId: session.user.id,
                    displayName,
                    alias: `@${session.user.username}`,
                    avatarUrl:
                        customAvatarUrl || ctx.sessionUser?.avatarUrl || null,
                    initial: displayName.trim().slice(0, 1).toUpperCase() || "V",
                    headline: profileHeadline,
                    // Blank when the headline is the fallback: the form must
                    // not prefill a value the member never typed.
                    headlineInput:
                        profileHeadline === HEADLINE_FALLBACK
                            ? ""
                            : profileHeadline,
                    description: aboutText.trim() || DESCRIPTION_FALLBACK,
                    aboutText,
                    bannerUrl:
                        (profile as { profileBannerUrl?: string | null } | null)
                            ?.profileBannerUrl ?? null,
                    tags: [
                        ...(primaryPortfolio?.focusAreas ?? []),
                        ...(primaryPortfolio?.primaryTools ?? []),
                    ].slice(0, 6),
                    staffChips: staffIdentityLabels,
                    staffSummary: staffIdentitySummary,
                    // The pill must carry the portfolio's real state. It
                    // previously hardcoded data-status="Approved", so a pending
                    // or rejected portfolio still rendered in the approved
                    // colour.
                    portfolioStatusLabel: primaryPortfolio
                        ? resolveMarketplaceStatus(primaryPortfolio.status, {
                              reviewerId: primaryPortfolio.reviewerId,
                          })
                        : "",
                    portfolioUpdatedLabel: formatProfileDate(
                        primaryPortfolio?.updatedAt,
                    ),
                },
                premium: {
                    active: premiumActive,
                    expiresAt: premiumExpiresAt
                        ? new Date(premiumExpiresAt).toISOString()
                        : null,
                },
                balances: {
                    vinTokens,
                    vinyls,
                    vinTokensLabel: formatNumber(vinTokens),
                    vinylsLabel: formatNumber(vinyls),
                },
                hype: {
                    name: HYPE_MODE_NAME,
                    wifiWarning: HYPE_WIFI_WARNING,
                    unlocked: hypeUnlocked,
                    enabled: hypeEnabled,
                    cost: experience?.hype?.cost ?? HYPE_UNLOCK_COST,
                    defaultCost: HYPE_UNLOCK_COST,
                    themes: HYPE_THEMES.map((theme) => ({
                        value: theme.value,
                        label: theme.label,
                        premium: Boolean(theme.premium),
                        locked: Boolean(theme.premium) && !premiumActive,
                    })),
                },
                decorations: {
                    owned,
                    activePortfolio: activePortfolioDecoration,
                    activeMarketplace: activeMarketplaceDecoration,
                    catalog: DECORATION_CATALOG as unknown as Record<
                        string,
                        unknown
                    >[],
                },
                experience: experience
                    ? (experience as unknown as Record<string, unknown>)
                    : null,
                accounts: {
                    rows: accountRows,
                    githubOauthConnected: Boolean(storedGithub?.url),
                    googleOauthConnected: Boolean(storedGoogle?.url),
                    githubLinkState: readLinkState(ctx, "github"),
                    googleLinkState: readLinkState(ctx, "google"),
                    verifiedEmail,
                    robloxId: profile?.robloxId ?? null,
                },
                family: {
                    hasFamily,
                    enabled: familyConfig?.moduleEnabled ?? true,
                    parents: (familySnapshot?.parents ?? []).map((parent) =>
                        familyMember(
                            parent.id,
                            describeRelationType(parent.relationType),
                        ),
                    ),
                    // A spouse has no relation kind, so its chip carries no
                    // meta line.
                    spouses: (familySnapshot?.spouses ?? []).map((spouseId) =>
                        familyMember(spouseId, ""),
                    ),
                    children: (familySnapshot?.children ?? []).map((child) =>
                        familyMember(
                            child.id,
                            `${describeRelationType(
                                child.relationType,
                            )} ${describeChildLabel(child.label)}`,
                        ),
                    ),
                },
                marketplace: {
                    bookmarks,
                    postStudio,
                    hasDraft: Boolean(marketplaceDashboard?.draft),
                    postCount: marketplaceDashboard?.posts.length ?? 0,
                    matches,
                },
                classes,
                nextAction: nextAction
                    ? {
                          title: nextAction.title,
                          body: nextAction.body,
                          href: nextAction.href,
                          ctaLabel: nextAction.ctaLabel,
                      }
                    : null,
                superuser: isSuperuser(session.user.id),
            },
        },
    };
};

export default load;
