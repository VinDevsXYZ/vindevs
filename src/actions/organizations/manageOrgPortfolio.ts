// Create or update the organization's portfolio.
//
// Ported from the POST half of src/routes/organizations/[slug]/portfolio.ts in
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// An org has at most one portfolio, so "create" is idempotent: if one exists,
// the request lands back on the page rather than minting a second.

import { Prisma } from "@/utils/prisma";
import type { OrgPermission } from "@/services/OrganizationService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, type Action } from "../_types";
import { resolveOrgForAction } from "./_guard";

const MANAGE: OrgPermission = "org.manage";

export type OrgPortfolioRow = {
    id: string;
    orgId: string | null;
    slug: string;
    title: string | null;
    tagline: string | null;
    bio: string | null;
    isPublic: boolean;
    focusAreas: string[];
    status: string;
};

/**
 * The org's portfolio, if it has one.
 *
 * The in-memory `find` after a `where` on orgId is not redundant: under VinDB a
 * filter on a field some rows do not carry can let those rows through, so the
 * match is re-asserted here. The page's loader uses this too.
 */
export const findOrgPortfolio = async (
    orgId: string,
): Promise<OrgPortfolioRow | null> => {
    const rows = (await Prisma.portfolio.findMany({
        where: { orgId },
        orderBy: { updatedAt: "desc" },
        take: 5,
    })) as OrgPortfolioRow[];
    return rows.find((row) => row.orgId === orgId) ?? null;
};

export const portfolioSlugify = (input: string) =>
    input
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "studio";

export const uniquePortfolioSlug = async (base: string): Promise<string> => {
    let slug = base;
    let n = 2;
    // Portfolio.slug is globally unique.
    while (
        await Prisma.portfolio.findFirst({
            where: { slug },
            select: { id: true },
        })
    ) {
        slug = `${base}-${n++}`;
        if (n > 50) {
            slug = `${base}-${Date.now().toString(36)}`;
            break;
        }
    }
    return slug;
};

export const manageOrgPortfolio: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx, { permission: MANAGE });
    if (!guard.ok) return guard.result;
    const { org } = guard.target;
    const back = `/organizations/${org.slug}/portfolio`;

    const action = typeof ctx.body.action === "string" ? ctx.body.action : "";

    try {
        if (action === "create") {
            const existing = await findOrgPortfolio(org.id);
            if (!existing) {
                const portfolioSlug = await uniquePortfolioSlug(
                    portfolioSlugify(org.name),
                );
                await Prisma.portfolio.create({
                    data: {
                        discordId: ctx.session.user.id,
                        orgId: org.id,
                        title: org.name,
                        slug: portfolioSlug,
                        tagline: org.tagline ?? null,
                        bio: org.about ?? null,
                        focusAreas: org.focusAreas ?? [],
                        primaryTools: [],
                        // Created private and pre-approved: an org portfolio is
                        // published by its own form, not by existing.
                        isPublic: false,
                        status: "Approved",
                        tosAcceptedAt: new Date(),
                    },
                });
            }
            return done(back);
        }

        if (action === "update") {
            const id = typeof ctx.body.id === "string" ? ctx.body.id : "";
            const existing = await findOrgPortfolio(org.id);
            // The id has to match the org's own portfolio, so a posted id
            // cannot address someone else's.
            if (!existing || existing.id !== id) return done(back);

            const isPublic = Boolean(ctx.body.isPublic);
            const nowPublic = isPublic && !existing.isPublic;
            await Prisma.portfolio.update({
                where: { id: existing.id },
                data: {
                    title:
                        typeof ctx.body.title === "string"
                            ? ctx.body.title.slice(0, 120)
                            : undefined,
                    tagline:
                        typeof ctx.body.tagline === "string"
                            ? ctx.body.tagline.slice(0, 160)
                            : undefined,
                    bio:
                        typeof ctx.body.bio === "string"
                            ? ctx.body.bio.slice(0, 2000)
                            : undefined,
                    isPublic,
                    ...(isPublic ? { publishedAt: new Date() } : {}),
                },
            });
            if (nowPublic) {
                void recordOrgActivity({
                    orgId: org.id,
                    actorId: ctx.session.user.id,
                    action: "portfolio.published",
                    category: "marketplace",
                    targetLabel: existing.title ?? org.name,
                    targetHref: `/portfolios/${existing.slug}`,
                });
            }
            return done(back, { portfolioId: existing.id, isPublic });
        }

        return done(back);
    } catch {
        return done(back);
    }
};
