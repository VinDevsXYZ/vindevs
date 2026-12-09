import {
    LIMITS,
    TIER_LABELS,
    getMemberBySlug,
    resolveNetworkEntitlementsFrom,
} from "@/services/GuildNetworkService";
import type {
    PublicNetworkMember,
    PublicNetworkViewData,
} from "@contracts/network";
import { absoluteUrl } from "../_context";
import type { ViewContext, ViewResult } from "../_types";

/**
 * Only http(s) links are ever published from this page.
 *
 * The invite and the rules link are validated on write, and `links` is
 * normalized on write, but this page is the thing that turns a stored string
 * into an anchor a visitor clicks, so it re-checks the protocol itself rather
 * than trusting a column.
 */
const isHttpUrl = (value: unknown): value is string => {
    if (typeof value !== "string" || !value.trim()) return false;
    try {
        const url = new URL(value.trim());
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
};

/**
 * `NetworkMember.links` is a Json column, so its shape is whatever was last
 * written to it. Every entry is re-checked here: a listing that renders an
 * anchor straight out of a Json blob is one bad row away from publishing a
 * javascript: URL under a community's name.
 */
const readLinks = (value: unknown): Array<{ label: string; url: string }> => {
    if (!Array.isArray(value)) return [];
    const out: Array<{ label: string; url: string }> = [];
    for (const entry of value) {
        if (!entry || typeof entry !== "object") continue;
        const rawUrl = (entry as { url?: unknown }).url;
        if (!isHttpUrl(rawUrl)) continue;
        const url = rawUrl.trim();
        const rawLabel = (entry as { label?: unknown }).label;
        const label =
            typeof rawLabel === "string"
                ? rawLabel.trim().slice(0, LIMITS.linkLabel)
                : "";
        out.push({ label: label || url, url });
        if (out.length >= LIMITS.links) break;
    }
    return out;
};

const publicMember = (
    member: NonNullable<Awaited<ReturnType<typeof getMemberBySlug>>>,
): PublicNetworkMember<Date> => {
    const enhanced = resolveNetworkEntitlementsFrom(member).features.has(
        "partner.enhancedProfile",
    );
    return {
        slug: member.slug,
        name: member.name,
        tier: member.tier,
        tierLabel: TIER_LABELS[member.tier],
        verified: member.verified,
        verifiedAt: member.verifiedAt,
        status: member.status,
        tagline: member.tagline,
        about: member.about,
        focusAreas: member.focusAreas,
        inviteMemberCount: member.inviteMemberCount,
        createdAt: member.createdAt,
        joinUrl:
            member.inviteValid && isHttpUrl(member.inviteUrl)
                ? member.inviteUrl
                : null,
        rulesSummary: member.rulesSummary,
        rulesUrl: isHttpUrl(member.rulesUrl) ? member.rulesUrl : null,
        links: enhanced ? readLinks(member.links) : [],
        highlights: enhanced ? member.highlights : [],
    };
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<PublicNetworkViewData<Date>>> => {
    const slug = ctx.params.slug ?? "";
    const member = slug ? await getMemberBySlug(slug) : null;
    const shell = {
        navActive: "/network",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
    };
    if (!member || member.status !== "ACTIVE") {
        const description =
            "This community is not listed in the VinDevs Guild & Partner Network.";
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: {
                    ...shell,
                    title: "Community not found - VinDevs",
                    description,
                    seo: { description, robots: "noindex, follow" },
                },
                data: { state: "not_found" },
            },
        };
    }
    const tierLabel = TIER_LABELS[member.tier];
    const description =
        member.tagline?.trim() ||
        `${member.name} participates in the VinDevs Guild & Partner Network as a ${tierLabel}.`;

    return {
        kind: "view",
        envelope: {
            shell: {
                ...shell,
                title: `${member.name} - Guild & Partner Network - VinDevs`,
                description,
                seo: {
                    url: absoluteUrl(ctx, `/network/${member.slug}`),
                    description,
                },
            },
            data: { state: "listed", member: publicMember(member) },
        },
    };
};
