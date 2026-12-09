// View model for /orgs/:slug — the public organization storefront.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// EVERY DISCLOSURE DECISION IS MADE HERE, not in a template. This page is
// indexable and is the org's most crawler-exposed surface, so the roster and
// the listings are redacted for an anonymous viewer before they enter the view
// model. A template that received raw rows and chose what to print would leak
// the rest to anything reading the JSON.
//
// Four separate failures are kept separate on purpose:
//   - no org, archived, or no org.publicPage entitlement -> 404, never an
//     upgrade prompt. Out here an org that cannot show a page and one that
//     never existed must be indistinguishable.
//   - not discoverable and the viewer is not a member -> 404.
//   - anonymous and over the read budget -> 429.
//   - one of the content reads failed -> the page still renders, with
//     `loadFailed` set. A storefront missing its listings is still a
//     storefront; a blank page tells a visitor nothing.

import {
    buildPublicIdentityMap,
    publicIdentityFor,
    redactMarketplacePostForPublic,
    resolveMarketplaceViewer,
    type PublicIdentity,
} from "@/services/AuthService/marketplaceAccess";
import {
    getOrgWithMembership,
    getPublicOrg,
    isActiveMembership,
    listMembers,
    listOrgCases,
    resolveOrgEntitlementsFrom,
    ORG_KIND_LABELS,
    type OrgKind,
} from "@/services/OrganizationService";
import { queryMarketplacePosts } from "@/services/MarketplaceService/web";
import { getSkillRoleLabel } from "@/services/SkillRoleService";
import { Prisma } from "@/utils/prisma";
import type {
    OrgListingCard,
    OrgRosterMember,
    OrgTrustStat,
    OrgViewData,
} from "@contracts/orgs";
import { buildListingPath } from "../marketplace/listing/[slug]";
import { limitPublicMarketplaceReads } from "../marketplace/_publicRead";
import { absoluteUrl } from "../_context";
import type { ViewContext, ViewResult } from "../_types";

export const NOT_FOUND_ROBOTS = "noindex, follow";

/** Listings rendered on the storefront; the rest are counted, not drawn. */
const LISTINGS_SHOWN = 12;

/**
 * Deal statuses that mean work is genuinely running.
 *
 * The HQ's own "active" count is everything that is not Completed or Disputed,
 * which quietly also covers drafts, declined and expired offers, and
 * cancellations. Members can read that in context; a stranger reading
 * "3 deals in progress" on a storefront cannot, so the public number is the
 * narrow one.
 */
const DEALS_UNDERWAY = new Set([
    "Securing payment",
    "Awaiting client signature",
    "Awaiting developer signature",
    "Contract active",
    "Work in progress",
    "Awaiting delivery",
    "Awaiting client review",
    "Revision requested",
    "Protected release",
]);

// Anonymous traffic is metered per IP. Signed-in viewers are exempt: the global
// middleware already limits them and they share far fewer addresses.
const limitAnonymousReads = limitPublicMarketplaceReads(240);

const monthYear = (value: Date | string) =>
    new Date(value).toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
    });

// Both match src/routes/organizations/_shell.ts character for character. The
// labels themselves come from the service, which owns OrgKind: a second copy
// here once invented kinds the product does not have and silently rendered a
// `business` org as "Organization".
export const orgInitials = (value: string) =>
    (value || "O")
        .split(/\s+/)
        .map((part) => part[0])
        .filter(Boolean)
        .join("")
        .slice(0, 2)
        .toUpperCase();

export const kindLabel = (kind: string) =>
    ORG_KIND_LABELS[kind as OrgKind] ?? "Organization";

type Face = { name: string; avatarUrl: string | null };

/**
 * Names and faces for the roster.
 *
 * The redacted identity is the floor for everyone: a Discord CDN avatar URL
 * embeds the snowflake it belongs to, and `UserIdentitySnapshot.username` can
 * hold a raw tag, so both go through the marketplace's own choke point first.
 * A viewer who can already interact across the marketplace then gets the real
 * account name and picture on top.
 *
 * The account email is never read here. It is the fallback `displayName` uses
 * everywhere inside the HQ, and this page is public.
 */
const resolveRoster = async (
    userIds: string[],
    isPublic: boolean,
): Promise<Map<string, Face>> => {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    const roster = new Map<string, Face>();
    if (!ids.length) return roster;

    const identities = await buildPublicIdentityMap(ids).catch(
        () => new Map<string, PublicIdentity>(),
    );
    for (const id of ids) {
        const identity = publicIdentityFor(identities, id);
        roster.set(id, {
            name: identity.displayName,
            avatarUrl: identity.avatarUrl,
        });
    }
    if (isPublic) return roster;

    const rows = await Prisma.authIdentity
        .findMany({
            where: { userId: { in: ids } },
            orderBy: { updatedAt: "desc" },
            select: { userId: true, displayName: true, avatarUrl: true },
        })
        .catch(
            () =>
                [] as Array<{
                    userId: string;
                    displayName: string | null;
                    avatarUrl: string | null;
                }>,
        );
    const upgraded = new Set<string>();
    for (const row of rows) {
        // Newest identity first, so the first row for a person wins.
        if (upgraded.has(row.userId) || !roster.has(row.userId)) continue;
        upgraded.add(row.userId);
        const current = roster.get(row.userId)!;
        roster.set(row.userId, {
            name: row.displayName?.trim() || current.name,
            avatarUrl: row.avatarUrl ?? current.avatarUrl,
        });
    }
    return roster;
};

const notFound = (
    ctx: ViewContext,
    message: string,
): Extract<ViewResult<never>, { kind: "error" }> => ({
    kind: "error",
    status: 404,
    code: "org_not_found",
    message,
    shell: {
        title: "Organization not found",
        description:
            "This organization page is not available. Browse the open organizations in the marketplace instead.",
        navActive: "/marketplace",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
        seo: { robots: NOT_FOUND_ROBOTS },
    },
});

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<OrgViewData>> => {
    const slug = String(ctx.params.slug ?? "");
    const viewer = await resolveMarketplaceViewer(ctx.session);
    if (viewer.isPublic) {
        const limited = limitAnonymousReads(ctx);
        if (limited) return limited;
    }

    const org = await getPublicOrg(slug);
    // getPublicOrg returns the whole row; its published shape predates org plans.
    const planRow = org as Parameters<typeof resolveOrgEntitlementsFrom>[0];
    const state = resolveOrgEntitlementsFrom(planRow);
    // The public page is part of the paid Organization plan, and an archived org
    // exercises no feature at all — `state.features` is empty for one — so the
    // feature check already covers it and the explicit test only makes that
    // legible.
    if (!org || state.isArchived || !state.features.has("org.publicPage")) {
        return notFound(ctx, "This organization doesn't exist or isn't public.");
    }

    // Membership lets a member preview a not-yet-discoverable org.
    let isMember = false;
    if (ctx.session) {
        const found = await getOrgWithMembership(org.id, ctx.session.user.id);
        isMember = Boolean(
            found &&
                (found.org.ownerUserId === ctx.session.user.id ||
                    isActiveMembership(found.membership)),
        );
    }
    if (!org.discoverable && !isMember)
        return notFound(ctx, "This organization isn't public.");

    // Each read fails on its own.
    let loadFailed = false;
    const [members, listingPage, cases, portfolios] = await Promise.all([
        listMembers(org.id).catch(() => {
            loadFailed = true;
            return [] as Awaited<ReturnType<typeof listMembers>>;
        }),
        queryMarketplacePosts({
            orgId: org.id,
            pageSize: LISTINGS_SHOWN,
            sort: "newest",
        }).catch(() => {
            loadFailed = true;
            return null;
        }),
        listOrgCases(org.id).catch(() => {
            loadFailed = true;
            return [] as Awaited<ReturnType<typeof listOrgCases>>;
        }),
        Prisma.portfolio
            .findMany({
                where: { orgId: org.id, isPublic: true },
                orderBy: { updatedAt: "desc" },
                take: 3,
            })
            .catch(() => {
                loadFailed = true;
                return [] as Array<{
                    slug: string;
                    orgId: string | null;
                    isPublic: boolean;
                    title: string | null;
                    tagline: string | null;
                    thumbnailUrl: string | null;
                    availability: string | null;
                }>;
            }),
    ]);

    const listings = listingPage?.posts ?? [];
    const listingTotal = listingPage?.total ?? 0;
    const activeMembers = members.filter((m) => m.status === "active");
    const faces = await resolveRoster(
        activeMembers.map((m) => m.userId),
        viewer.isPublic,
    );
    // orgId is re-checked in memory: it was added after existing rows were
    // written, so a filtered query alone is not proof of ownership.
    const portfolioRow =
        portfolios.find((p) => p.orgId === org.id && p.isPublic) ?? null;

    const posts = viewer.isPublic
        ? await (async () => {
              const identities = await buildPublicIdentityMap(
                  listings.map((p) => p.author?.id ?? null),
              ).catch(() => new Map<string, PublicIdentity>());
              return listings.map((p) =>
                  redactMarketplacePostForPublic(p, identities),
              );
          })()
        : listings;

    const completed = cases.filter((c) => c.status === "Completed").length;
    const active = cases.filter((c) => DEALS_UNDERWAY.has(c.status)).length;

    // A protected deal is always opened against a listing, so "Work with us"
    // points at this org's own listing rather than a feed it happens to be in.
    const hireListing = posts.find((p) => p.category === "for-hire") ?? null;
    const hireHref = hireListing
        ? `/marketplace/hiring?listing=${encodeURIComponent(hireListing.id)}&action=offer`
        : null;
    const isHiringOnly =
        !hireListing && posts.some((p) => p.category === "hiring");

    const trust: OrgTrustStat[] = [
        { value: monthYear(org.createdAt), label: "On VinDevs since" },
        ...(activeMembers.length
            ? [
                  {
                      value: String(activeMembers.length),
                      label: activeMembers.length === 1 ? "Person" : "People",
                  },
              ]
            : []),
        ...(completed
            ? [
                  {
                      value: String(completed),
                      label:
                          completed === 1
                              ? "Completed deal"
                              : "Completed deals",
                  },
              ]
            : []),
        ...(active
            ? [{ value: String(active), label: "Deals in progress" }]
            : []),
        ...(listingTotal
            ? [
                  {
                      value: String(listingTotal),
                      label:
                          listingTotal === 1 ? "Open listing" : "Open listings",
                  },
              ]
            : []),
    ];

    const roster: OrgRosterMember[] = activeMembers.map((member) => {
        const face = faces.get(member.userId);
        return {
            userId: member.userId,
            name: face?.name ?? member.userId,
            avatarUrl: face?.avatarUrl ?? null,
            initials: orgInitials(face?.name ?? member.userId),
            role: member.role,
            title: member.title ?? null,
            isOwner: member.role === "owner",
        };
    });

    const shown: OrgListingCard[] = posts.map((post) => ({
        id: post.id,
        title: post.title,
        path: buildListingPath(post),
        shortDescription: post.shortDescription ?? null,
        thumbnailUrl: post.thumbnailUrl ?? null,
        paymentSummary: post.paymentSummary || post.intentLabel || null,
        roleLabel: post.roleLabel ?? null,
    }));

    const skills = (org.skillRoles ?? []).map((s) => getSkillRoleLabel(s));
    const focusAreas = [...(org.focusAreas ?? [])];
    const label = kindLabel(org.kind);

    const canonicalUrl = absoluteUrl(
        ctx,
        `/orgs/${encodeURIComponent(org.slug)}`,
    );
    const description =
        org.tagline ||
        (org.about ? org.about.replace(/\s+/g, " ").trim().slice(0, 200) : "") ||
        `${org.name} is a ${label.toLowerCase()} on VinDevs${
            skills.length ? `, working in ${skills.slice(0, 3).join(", ")}` : ""
        }.`;
    const socialImage = org.headerUrl ?? org.logoUrl ?? null;

    /**
     * Organization JSON-LD for a COLLABORATIVE profile.
     *
     * Deliberately carries no legalName, taxID, vatID, duns, address or any
     * other registration property: these organizations are groups of people
     * working together on VinDevs, not incorporated entities, and structured
     * data that implied otherwise would be a claim we cannot substantiate.
     * `disambiguatingDescription` says so in the record itself.
     */
    const organization: Record<string, unknown> = {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: org.name,
        url: canonicalUrl,
        description,
        disambiguatingDescription:
            "A collaborative organization profile on VinDevs. Not a registered legal entity.",
        mainEntityOfPage: canonicalUrl,
    };
    if (org.logoUrl) organization.logo = org.logoUrl;
    if (socialImage) organization.image = socialImage;
    if (skills.length || focusAreas.length)
        organization.knowsAbout = [...skills, ...focusAreas];

    return {
        kind: "view",
        cacheControl: "no-store",
        envelope: {
            shell: {
                title: `${org.name} - ${label}`,
                description,
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: canonicalUrl,
                    title: `${org.name} - ${label} on VinDevs`,
                    description,
                    badge: "Organization",
                    // A member previewing an org that has not opted in to
                    // discovery is looking at a page the public cannot reach;
                    // it must not be indexed on their behalf.
                    robots: org.discoverable ? "index, follow" : NOT_FOUND_ROBOTS,
                    ...(socialImage
                        ? { image: { url: socialImage, alt: org.name } }
                        : {}),
                },
            },
            data: {
                org: {
                    slug: org.slug,
                    name: org.name,
                    kindLabel: label,
                    tagline: org.tagline ?? null,
                    about: org.about ?? null,
                    logoUrl: org.logoUrl ?? null,
                    headerUrl: org.headerUrl ?? null,
                    availability: org.availability ?? null,
                    verified: Boolean(org.verified),
                    discoverable: Boolean(org.discoverable),
                    initials: orgInitials(org.name),
                },
                isMember,
                loadFailed,
                trust,
                skills,
                focusAreas,
                listings: { shown, total: listingTotal },
                portfolio: portfolioRow
                    ? {
                          slug: portfolioRow.slug,
                          title:
                              portfolioRow.title || `${org.name} portfolio`,
                          tagline: portfolioRow.tagline ?? null,
                          thumbnailUrl: portfolioRow.thumbnailUrl ?? null,
                          availability: portfolioRow.availability ?? null,
                      }
                    : null,
                roster,
                hire: { href: hireHref, isHiringOnly },
                schema: {
                    organization,
                    breadcrumb: {
                        "@context": "https://schema.org",
                        "@type": "BreadcrumbList",
                        itemListElement: [
                            {
                                "@type": "ListItem",
                                position: 1,
                                name: "Marketplace",
                                item: absoluteUrl(ctx, "/marketplace"),
                            },
                            {
                                "@type": "ListItem",
                                position: 2,
                                name: org.name,
                                item: canonicalUrl,
                            },
                        ],
                    },
                },
            },
        },
    };
};

export default load;
