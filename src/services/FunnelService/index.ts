// Marketplace funnel telemetry.
//
// Thin emitters over VinGrowthService. These record VinDevs-internal ACTIVITY
// (a browse, a detail view, a sign-in gate shown), never money. Revenue truth
// lives in revenueTruth.ts and comes from Stripe alone.

import type { Request } from "express";

import {
    recordGrowthEvent,
    type GrowthEventTypeKey,
    type GrowthFeatureKey,
} from "@/community/telemetry";

// Action names. Every funnel step is one of these strings, so a query for the
// funnel never has to guess at free-text.
export const FUNNEL_ACTIONS = {
    gateImpression: "marketplace_gate_impression",
    publicBrowse: "marketplace_public_browse",
    listingDetailView: "listing_detail_view",
} as const;

export type FunnelAttribution = {
    referrer?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    utmTerm?: string | null;
    utmContent?: string | null;
    campaignSource?: string | null;
};

/**
 * Everything these emitters read off a request: the two growth cookies and the
 * attribution query/header set. Read once with readFunnelRequestContext and
 * carried by callers that have no request to hand — the extracted view loaders
 * (src/views/) are deliberately request-free, and a gate whose impression
 * silently stopped being recorded would make the cost of that gate unmeasurable
 * without anything failing.
 */
export type FunnelRequestContext = {
    anonymousId: string | null;
    sessionId: string | null;
    attribution: FunnelAttribution;
};

export type FunnelContext = {
    userId?: string | null;
    anonymousId?: string | null;
    sessionId?: string | null;
    /** Optional request, used only to read attribution and the growth cookies. */
    req?: Request;
    /** The same values, pre-read. Takes precedence over `req`. */
    attribution?: FunnelAttribution;
    metadata?: Record<string, unknown> | null;
};

// Cookie names mirror GROWTH_ANONYMOUS_COOKIE / GROWTH_SESSION_COOKIE in
// VinGrowthService. Read-only: this file never mints or writes them, the growth
// middleware owns that.
const GROWTH_ANONYMOUS_COOKIE = "vg_aid";
const GROWTH_SESSION_COOKIE = "vg_sid";

const clamp = (value: unknown, max = 180) =>
    typeof value === "string" ? value.trim().slice(0, max) || null : null;

const readCookie = (req: Request | undefined, name: string) => {
    const header = req?.headers?.cookie;
    if (typeof header !== "string" || !header) return null;
    for (const part of header.split(";")) {
        const index = part.indexOf("=");
        if (index < 0) continue;
        if (part.slice(0, index).trim() !== name) continue;
        try {
            return decodeURIComponent(part.slice(index + 1).trim()) || null;
        } catch {
            return part.slice(index + 1).trim() || null;
        }
    }
    return null;
};

const attributionFrom = (req?: Request) => {
    if (!req) return {};
    const query = (req.query ?? {}) as Record<string, unknown>;
    return {
        referrer: clamp(req.headers?.referer, 280),
        utmSource: clamp(query.utm_source, 80),
        utmMedium: clamp(query.utm_medium, 80),
        utmCampaign: clamp(query.utm_campaign, 120),
        utmTerm: clamp(query.utm_term, 120),
        utmContent: clamp(query.utm_content, 120),
        campaignSource: clamp(query.campaign_source) ?? clamp(query.campaign),
    };
};

export const readFunnelRequestContext = (
    req: Request | undefined,
): FunnelRequestContext => ({
    anonymousId: readCookie(req, GROWTH_ANONYMOUS_COOKIE),
    sessionId: readCookie(req, GROWTH_SESSION_COOKIE),
    attribution: attributionFrom(req),
});

const identityFrom = (context: FunnelContext) => ({
    userId: context.userId ?? null,
    anonymousId:
        context.anonymousId ??
        readCookie(context.req, GROWTH_ANONYMOUS_COOKIE) ??
        null,
    sessionId:
        context.sessionId ??
        readCookie(context.req, GROWTH_SESSION_COOKIE) ??
        null,
});

/**
 * The single emit path. Fire-and-forget by construction: nothing here is
 * awaited by the caller and every failure is logged, never thrown.
 */
const emit = (
    type: GrowthEventTypeKey,
    action: string,
    context: FunnelContext,
    feature: GrowthFeatureKey = "TEAMS",
    extraMetadata?: Record<string, unknown>,
) => {
    void recordGrowthEvent({
        ...identityFrom(context),
        ...(context.attribution ?? attributionFrom(context.req)),
        type,
        feature,
        action,
        metadata: {
            ...(context.metadata ?? {}),
            ...(extraMetadata ?? {}),
        },
    }).catch((error) => {
        console.error(`Failed to record VinGrowth Teams event ${action}:`, error);
    });
};

export const emitGateImpression = (
    context: FunnelContext & {
        path: string;
        gate: string;
        feature?: GrowthFeatureKey;
    },
) =>
    emit(
        "DROP_OFF",
        FUNNEL_ACTIONS.gateImpression,
        context,
        context.feature ?? "MARKETPLACE",
        {
            path: clamp(context.path, 280),
            gate: clamp(context.gate, 80),
        },
    );

/**
 * A signed-out visitor read a page that rendered in full. Same call signature as
 * `emitGateImpression` so a read path that used to record a wall can be swapped
 * one-for-one; `gate` now names the interaction that is still unavailable to
 * them, and `interactionAvailable: false` is what separates these rows from a
 * signed-in view of the same surface.
 */
export const emitPublicBrowse = (
    context: FunnelContext & {
        path: string;
        gate: string;
        feature?: GrowthFeatureKey;
    },
) =>
    emit(
        "CONTENT_VIEW",
        FUNNEL_ACTIONS.publicBrowse,
        context,
        context.feature ?? "MARKETPLACE",
        {
            path: clamp(context.path, 280),
            gate: clamp(context.gate, 80),
            interactionAvailable: false,
        },
    );

/** A public listing detail page was read. */
export const emitListingDetailView = (
    context: FunnelContext & {
        listingId: string;
        listingKind?: string | null;
        feature?: GrowthFeatureKey;
    },
) =>
    emit(
        "CONTENT_VIEW",
        FUNNEL_ACTIONS.listingDetailView,
        context,
        context.feature ?? "MARKETPLACE",
        {
            listingId: clamp(context.listingId, 120),
            listingKind: clamp(context.listingKind, 60),
        },
    );
