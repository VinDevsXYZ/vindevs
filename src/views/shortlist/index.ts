// View model for /shortlist — the premium layer over saved marketplace
// listings.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// This page is a state machine, so the model is a discriminated union rather
// than a bag of optional fields. Each state is a different page — a sign-in
// prompt, a premium pitch, a comparison, an empty shelf, the shortlist itself
// — and a surface that had to infer which one from `entries.length` and
// `premium.active` would eventually get the order wrong and show the pitch to
// someone who already paid.
//
// COMPARE IS SERVER-RENDERED ON PURPOSE. The ids are in the URL so the back
// button works and the comparison is shareable. Ids that are not on this
// person's shortlist are dropped silently rather than erroring: the id came
// from their own URL bar, and a stale one should degrade to a smaller
// comparison, not a failure. Dropping them also means `?compare=` cannot be
// used to look up listings the viewer never saved.

import { getPremiumState } from "@/services/PremiumService";
import {
    activeEntries,
    buildCompareMatrix,
    buildShortlistChanges,
    buildShortlistLens,
    buildShortlistSuggestions,
    COMPARE_MAX,
    COMPARE_MIN,
    fetchMarketBaseline,
    loadShortlist,
    type ChangeRow,
    type CompareMatrix,
    type MarketBaseline,
    type ShortlistEntry,
    type ShortlistLens,
    type Suggestion,
} from "@/services/MarketplaceService/shortlist";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type ShortlistViewData =
    /** Nobody is signed in, so there is no shortlist to read. */
    | { state: "signed-out" }
    /** Signed in without Premium: the page explains what it would do. */
    | { state: "locked" }
    /** ?compare= named enough saved listings to put side by side. */
    | { state: "compare"; matrix: CompareMatrix; requestedIds: string[] }
    /** Premium, but nothing saved yet. */
    | { state: "empty" }
    | {
          state: "ready";
          entries: ShortlistEntry[];
          changes: ChangeRow[];
          lens: ShortlistLens;
          /** Where this segment sits against the wider market. */
          market: MarketBaseline;
          suggestions: {
              items: Suggestion[];
              basis: "shortlist" | string;
              roleLabel: string | null;
          };
          /** Ids ticked for comparison, below the minimum to render one. */
          requestedIds: string[];
      };

/** A baseline we did not have enough saved listings to compute. */
const THIN_MARKET: MarketBaseline = {
    ok: false,
    basis: null,
    basisLabel: "",
    sampleSize: 0,
    medianUsd: null,
    verifiedShare: null,
    error: "thin",
} as MarketBaseline;

export const load: ViewLoader<ShortlistViewData> = async (
    ctx,
): Promise<ViewResult<ShortlistViewData>> => {
    const shell = {
        title: "Shortlist",
        description:
            "Track saved marketplace listings, see what changed since you saved them, and compare them side by side.",
        navActive: "/shortlist",
        // Inherit the marketplace card rules without faking nav state.
        pageKey: "marketplace",
        bodyClassName: "sl-surface",
        sessionUser: ctx.sessionUser,
    };
    const envelope = (data: ShortlistViewData): ViewResult<ShortlistViewData> =>
        ({ kind: "view", envelope: { shell, data } });

    if (!ctx.sessionUser || !ctx.session) {
        return envelope({ state: "signed-out" });
    }
    const userId = ctx.sessionUser.id;

    const premium = await getPremiumState(userId).catch(() => ({
        active: false,
    }));
    if (!premium?.active) {
        return envelope({ state: "locked" });
    }

    const entries = await loadShortlist(userId);
    const active = activeEntries(entries);
    const changes = buildShortlistChanges(entries);
    const lens = buildShortlistLens(entries);

    const requestedIds = (queryString(ctx, "compare") ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
        // Only ids this person actually saved. This is the check that stops
        // ?compare= being a lookup for listings they never shortlisted.
        .filter((id) => active.some((entry) => entry.postId === id))
        .slice(0, COMPARE_MAX);

    if (requestedIds.length >= COMPARE_MIN) {
        return envelope({
            state: "compare",
            matrix: buildCompareMatrix(entries, requestedIds),
            requestedIds,
        });
    }

    if (!entries.length) {
        return envelope({ state: "empty" });
    }

    const [market, suggestions] = await Promise.all([
        // Below three saved listings the segment is too thin to say anything
        // honest about the market, so we do not ask.
        active.length >= 3 ? fetchMarketBaseline(lens) : Promise.resolve(THIN_MARKET),
        buildShortlistSuggestions(userId, entries, lens).catch(() => ({
            items: [],
            basis: "shortlist" as const,
            roleLabel: null,
        })),
    ]);

    return envelope({
        state: "ready",
        entries,
        changes,
        lens,
        market,
        suggestions,
        requestedIds,
    });
};

export default load;
