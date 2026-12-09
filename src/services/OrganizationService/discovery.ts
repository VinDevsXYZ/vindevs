import { Prisma } from "@/utils/prisma";
import { SKILL_ROLE_KEYS, getSkillRoleFamilyKey } from "@/services/SkillRoleService/config";
import { orgHasFeatureFrom } from "./entitlements";

/**
 * Organization marketplace discovery.
 *
 * Orgs opt in via `discoverable`. When on, they surface in marketplace search
 * as first-class result rows alongside individual developers, filterable by
 * the same skill vocabulary (SkillRoleService keys) + org type. VinDB can't
 * query inside String[] columns, so skill/kind/search matching happens in
 * memory over the discoverable set (kept small by the opt-in default of off).
 */

export type OrgDirectoryCard = {
    id: string;
    slug: string;
    name: string;
    kind: string;
    tagline: string | null;
    logoUrl: string | null;
    skillRoles: string[];
    focusAreas: string[];
    since: Date;
    verified: boolean;
    memberCount: number;
    listingCount: number;
};

type OrgRow = {
    id: string;
    slug: string;
    name: string;
    kind: string;
    tagline: string | null;
    logoUrl: string | null;
    headerUrl: string | null;
    about: string | null;
    availability: string | null;
    skillRoles: string[];
    focusAreas: string[];
    discoverable: boolean;
    verified: boolean;
    createdAt: Date;
};

export type OrgDirectoryFilters = {
    role?: string;
    family?: string;
    search?: string;
    kind?: string;
    limit?: number;
};

export const queryOrgDirectory = async (
    filters: OrgDirectoryFilters = {},
): Promise<OrgDirectoryCard[]> => {
    const rows = (await Prisma.organization.findMany({
        where: { discoverable: true },
        orderBy: { createdAt: "desc" },
        take: 200,
    })) as OrgRow[];

    const familyRoles =
        filters.family && filters.family.trim()
            ? new Set(
                  SKILL_ROLE_KEYS.filter(
                      (k) => getSkillRoleFamilyKey(k) === filters.family,
                  ),
              )
            : null;
    const q = filters.search?.trim().toLowerCase();

    const matched = rows
        .filter((o) => o.discoverable) // defensive: old rows read `undefined`
        // The directory links every card to /orgs/:slug, which 404s unless the
        // org holds "org.publicPage". Settings clears `discoverable` on save and
        // the expiry sweep clears it on downgrade, but neither runs for an org
        // nobody has touched since its term lapsed, so the read path has to
        // check too, or the directory advertises dead links.
        .filter((o) => orgHasFeatureFrom(o, "org.publicPage"))
        .filter((o) => {
            const skills = o.skillRoles ?? [];
            if (filters.role && !skills.includes(filters.role)) return false;
            if (familyRoles && !skills.some((s) => familyRoles.has(s))) return false;
            if (filters.kind && o.kind !== filters.kind) return false;
            if (q) {
                const hay = `${o.name} ${o.tagline ?? ""} ${o.about ?? ""} ${(o.focusAreas ?? []).join(" ")}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        })
        .slice(0, filters.limit ?? 12);

    if (!matched.length) return [];

    // Batch member + listing counts for the matched set only.
    const ids = matched.map((o) => o.id);
    const [memberships, posts] = await Promise.all([
        Prisma.orgMembership
            .findMany({
                where: { orgId: { in: ids }, status: "active" },
                select: { orgId: true },
            })
            .catch(() => [] as Array<{ orgId: string }>),
        Prisma.marketplacePost
            .findMany({
                where: { post_org_id: { in: ids }, post_status: "Approved" },
                select: { post_org_id: true },
            })
            .catch(() => [] as Array<{ post_org_id: string | null }>),
    ]);
    const memberCounts = new Map<string, number>();
    for (const m of memberships) {
        memberCounts.set(m.orgId, (memberCounts.get(m.orgId) ?? 0) + 1);
    }
    const listingCounts = new Map<string, number>();
    for (const p of posts) {
        if (!p.post_org_id) continue;
        listingCounts.set(p.post_org_id, (listingCounts.get(p.post_org_id) ?? 0) + 1);
    }

    return matched.map((o) => ({
        id: o.id,
        slug: o.slug,
        name: o.name,
        kind: o.kind,
        tagline: o.tagline ?? null,
        logoUrl: o.logoUrl ?? null,
        skillRoles: o.skillRoles ?? [],
        focusAreas: o.focusAreas ?? [],
        since: o.createdAt,
        verified: Boolean(o.verified),
        memberCount: memberCounts.get(o.id) ?? 0,
        listingCount: listingCounts.get(o.id) ?? 0,
    }));
};

/** Public profile view for a single discoverable org (by slug). */
export const getPublicOrg = async (slug: string): Promise<OrgRow | null> => {
    const org = (await Prisma.organization.findFirst({
        where: { OR: [{ slug }, { id: slug }] },
    })) as OrgRow | null;
    return org;
};
