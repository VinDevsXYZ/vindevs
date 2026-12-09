import { Prisma } from "@/utils/prisma";
import type { OrgMembershipSnapshot } from "@/services/AuthService/sessionStore";
import { SKILL_ROLE_KEYS } from "@/services/SkillRoleService/config";
import { resolveSkillRoleKey } from "@/services/SkillRoleService";
import { generateUniqueOrgSlug } from "./slug";
import { resolveOrgPermissions } from "./permissions";
import {
    OrgPlanError,
    TIER_LABELS,
    WORKROOM_LIMIT_PER_OWNER,
    WORKROOM_SEAT_LIMIT,
} from "./entitlements";

// Collaborative identity types, NOT legal classifications. Anyone can pick
// any of these in <30s; they only affect presentation + marketplace facets.
export type OrgKind =
    | "studio"
    | "agency"
    | "business"
    | "community"
    | "team"
    | "personal"
    | "other";
export const ORG_KINDS: OrgKind[] = [
    "studio",
    "agency",
    "business",
    "community",
    "team",
    "personal",
    "other",
];
export const ORG_KIND_LABELS: Record<OrgKind, string> = {
    studio: "Studio",
    agency: "Agency",
    business: "Business",
    community: "Community",
    team: "Team",
    personal: "Personal",
    other: "Other",
};
export const normalizeOrgKind = (value: unknown): OrgKind =>
    typeof value === "string" && (ORG_KINDS as string[]).includes(value)
        ? (value as OrgKind)
        : "business";

const VALID_SKILL_KEYS = new Set<string>(SKILL_ROLE_KEYS);

/** Normalize a user-supplied skill list to canonical SkillRoleService keys. */
export const sanitizeSkillRoles = (values: unknown, max = 24): string[] => {
    if (!Array.isArray(values)) return [];
    const out: string[] = [];
    for (const value of values) {
        if (typeof value !== "string") continue;
        const trimmed = value.trim();
        if (!trimmed) continue;
        const key = resolveSkillRoleKey(trimmed);
        if (VALID_SKILL_KEYS.has(key) && !out.includes(key)) out.push(key);
        if (out.length >= max) break;
    }
    return out;
};

/** Freeform disciplines (mirror Portfolio.focusAreas), kept as trimmed text. */
export const sanitizeFocusAreas = (values: unknown, max = 16): string[] => {
    if (!Array.isArray(values)) return [];
    const out: string[] = [];
    for (const value of values) {
        if (typeof value !== "string") continue;
        const trimmed = value.trim().slice(0, 40);
        if (trimmed && !out.includes(trimmed)) out.push(trimmed);
        if (out.length >= max) break;
    }
    return out;
};

export type OrganizationRecord = Awaited<
    ReturnType<typeof Prisma.organization.findUniqueOrThrow>
>;
export type OrgMembershipRecord = Awaited<
    ReturnType<typeof Prisma.orgMembership.findUniqueOrThrow>
>;

const clampText = (value: unknown, max: number): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : null;
};

/**
 * Sanitize a logo/banner URL. These render into `background-image:url('…')`
 * (a CSS-string context escapeHtml can't protect) as well as <img src>, so we
 * reject anything with quotes/parens/angle-brackets/whitespace/backslash and
 * require an https URL or a same-origin path. Mirrors WorkspaceDocService's
 * cleanCover, the canonical fix for CSS url() breakout via a decoded quote.
 */
export const sanitizeAssetUrl = (value: unknown, max = 400): string | null => {
    if (typeof value !== "string") return null;
    const raw = value.trim().slice(0, max);
    if (!raw) return null;
    if (/['"()<>\s\\]/.test(raw)) return null;
    return /^(https:\/\/|\/)/i.test(raw) ? raw : null;
};

/**
 * Create an organization owned by `ownerUserId` and seed the owner membership
 * in the same flow. Returns both records.
 *
 * This is the only place an Organization row is born, both the web form and
 * VinAuth registration come through here, so the free-tier ceiling is enforced
 * in the service rather than in a route that could be bypassed.
 *
 * Everything is created on the free `workroom` tier. A paid term is only ever
 * applied by Stripe fulfillment (see Payments/stripeFulfillment.ts); nothing in
 * the creation path can mint a paid organization.
 */
export const createOrganization = async (input: {
    name: string;
    kind?: string;
    ownerUserId: string;
    contactEmail?: string | null;
    website?: string | null;
    about?: string | null;
}) => {
    const name = clampText(input.name, 80);
    if (!name) throw new Error("Organization name is required.");
    if (!input.ownerUserId) throw new Error("Owner is required.");

    // One free Workroom per owner. Counts only what the owner still holds:
    // archived workrooms release their slot.
    const existingFree = await Prisma.organization.count({
        where: {
            ownerUserId: input.ownerUserId,
            tier: "workroom",
            status: "active",
        },
    });
    if (existingFree >= WORKROOM_LIMIT_PER_OWNER) {
        throw new OrgPlanError(
            `You already have a free ${TIER_LABELS.workroom}. Upgrade it to an Organization to create more.`,
            "upgrade-required",
        );
    }

    const slug = await generateUniqueOrgSlug(name);
    const organization = await Prisma.organization.create({
        data: {
            name,
            slug,
            kind: normalizeOrgKind(input.kind),
            ownerUserId: input.ownerUserId,
            contactEmail: clampText(input.contactEmail, 160),
            website: clampText(input.website, 200),
            about: clampText(input.about, 2000),
            tier: "workroom",
            planStatus: "none",
            planSeatLimit: WORKROOM_SEAT_LIMIT,
            status: "active",
        },
    });

    const membership = await Prisma.orgMembership.create({
        data: {
            orgId: organization.id,
            userId: input.ownerUserId,
            role: "owner",
            status: "active",
        },
    });

    return { organization, membership };
};

/** Fetch an org by id OR slug, along with the given user's membership (if any). */
export const getOrgWithMembership = async (
    orgIdOrSlug: string,
    userId: string,
) => {
    const org = await Prisma.organization.findFirst({
        where: { OR: [{ id: orgIdOrSlug }, { slug: orgIdOrSlug }] },
    });
    if (!org) return null;
    const membership = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId: org.id, userId } },
    });
    return { org, membership };
};

/**
 * All organizations a user actually belongs to, with their membership.
 *
 * Active memberships only. A pending invite is not membership, it is surfaced
 * separately via listPendingInvitesForUser so an unaccepted invite can never
 * put an org in someone's switcher (or, before permissions were fixed, hand
 * them its permissions).
 */
export const listUserOrganizations = async (
    userId: string,
    opts: { includeArchived?: boolean } = {},
) => {
    const memberships = await Prisma.orgMembership.findMany({
        where: { userId, status: "active" },
        include: { organization: true },
        orderBy: { joinedAt: "asc" },
    });
    return memberships
        .filter((m) => m.organization)
        .filter(
            (m) =>
                opts.includeArchived || m.organization!.status !== "archived",
        )
        .map((m) => ({ org: m.organization, membership: m }));
};

/**
 * Build the lightweight membership snapshot cached on a web session, so pages
 * can render the org switcher and gate features without a DB round-trip.
 */
export const buildOrgMembershipsSnapshot = async (
    userId: string,
): Promise<OrgMembershipSnapshot[]> => {
    const rows = await listUserOrganizations(userId);
    return rows.map(({ org, membership }) => ({
        id: org.id,
        slug: org.slug,
        name: org.name,
        role: membership.role,
        permissions: Array.from(
            resolveOrgPermissions(membership, org, userId),
        ),
    }));
};

export const updateOrganization = async (
    orgId: string,
    patch: {
        name?: string;
        kind?: string;
        about?: string | null;
        tagline?: string | null;
        website?: string | null;
        contactEmail?: string | null;
        logoUrl?: string | null;
        headerUrl?: string | null;
        availability?: string | null;
        skillRoles?: unknown;
        focusAreas?: unknown;
        discoverable?: boolean;
        pinned?: boolean;
    },
) => {
    const data: Record<string, unknown> = {};
    if (patch.name !== undefined) {
        const name = clampText(patch.name, 80);
        if (name) data.name = name;
    }
    if (patch.kind !== undefined) data.kind = normalizeOrgKind(patch.kind);
    if (patch.about !== undefined) data.about = clampText(patch.about, 2000);
    if (patch.tagline !== undefined) data.tagline = clampText(patch.tagline, 160);
    if (patch.website !== undefined) data.website = clampText(patch.website, 200);
    if (patch.contactEmail !== undefined)
        data.contactEmail = clampText(patch.contactEmail, 160);
    if (patch.logoUrl !== undefined)
        data.logoUrl = sanitizeAssetUrl(patch.logoUrl);
    if (patch.headerUrl !== undefined)
        data.headerUrl = sanitizeAssetUrl(patch.headerUrl);
    if (patch.availability !== undefined)
        data.availability = clampText(patch.availability, 80);
    if (patch.skillRoles !== undefined)
        data.skillRoles = sanitizeSkillRoles(patch.skillRoles);
    if (patch.focusAreas !== undefined)
        data.focusAreas = sanitizeFocusAreas(patch.focusAreas);
    if (patch.discoverable !== undefined)
        data.discoverable = Boolean(patch.discoverable);
    if (patch.pinned !== undefined) data.pinned = Boolean(patch.pinned);
    return Prisma.organization.update({ where: { id: orgId }, data });
};
