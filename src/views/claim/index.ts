// View model for /claim — redeeming reward codes.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE SUPERUSER GATE IS A READ GATE, not a render gate. `codes` and `logs` stay
// empty arrays for everyone else, so an ordinary account's view model contains
// no live code strings and no other person's redemption history. The old page
// already skipped the reads; stating it here is what keeps it true once the
// same model is served as JSON.
//
// `isSuperuser` was called three times per request for one answer. It is
// resolved once.

import {
    getClaimCodeCatalog,
    listClaimCodeRedemptionLogsForSuperuser,
    listClaimCodesForSuperuser,
} from "@/services/ClaimCodeService";
import {
    getExperienceSnapshot,
    isSuperuser,
} from "@/services/ExperienceService";
import type {
    ClaimCodeRow,
    ClaimRedemptionLogRow,
    ClaimViewData,
} from "@contracts/claim";
import type { ViewContext, ViewResult } from "../_types";

const number = new Intl.NumberFormat("en");

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "No expiry";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "No expiry";
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<ClaimViewData>> => {
    if (!ctx.session)
        return { kind: "redirect", location: "/login/start?next=/claim" };

    const userId = ctx.session.user.id;
    const superuser = isSuperuser(userId);
    const [experience, claimCodes, redemptionLogs] = await Promise.all([
        getExperienceSnapshot(userId).catch(() => null),
        superuser
            ? listClaimCodesForSuperuser(userId).catch(() => [])
            : Promise.resolve([]),
        superuser
            ? listClaimCodeRedemptionLogsForSuperuser(userId, 50).catch(
                  () => [],
              )
            : Promise.resolve([]),
    ]);

    const codes: ClaimCodeRow[] = claimCodes.map((code) => {
        const rewards = [
            code.vinTokens > 0
                ? `${number.format(code.vinTokens)} VinTokens`
                : "",
            code.decorationIds.length
                ? `${code.decorationIds.length} overlay${code.decorationIds.length === 1 ? "" : "s"}`
                : "",
        ]
            .filter(Boolean)
            .join(", ");
        return {
            code: code.code,
            title: code.title,
            rewards,
            usage:
                typeof code.maxRedemptions === "number"
                    ? `${number.format(code.claimedCount)} / ${number.format(code.maxRedemptions)}`
                    : `${number.format(code.claimedCount)} / unlimited`,
            state: !code.active
                ? "Inactive"
                : code.expiresAt && code.expiresAt.getTime() <= Date.now()
                  ? "Expired"
                  : "Active",
            expiresLabel: formatDate(code.expiresAt),
            active: code.active,
            allowRepeatRedemptions: code.allowRepeatRedemptions,
        };
    });

    const logs: ClaimRedemptionLogRow[] = redemptionLogs.map((log) => ({
        id: String(log.id),
        createdAtLabel: formatDate(log.createdAt),
        code: log.code,
        userId: log.userId,
        outcome: log.outcome,
        reason: log.reason ?? "Rewards granted",
    }));

    // The snapshot predates premium living on it, so these two reads are not on
    // its published type.
    const premium = (
        experience as {
            premium?: {
                active?: boolean;
                expiresAt?: string | null;
                premiumExpiresAt?: string | null;
            };
        } | null
    )?.premium;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Claim Rewards",
                description: "Redeem VinDevs reward codes for free prizes.",
                navActive: "/claim",
                pageCategory: "neutral",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                superuser,
                balances: {
                    vinTokens: experience?.vinTokens ?? 0,
                    vinyls: experience?.vinyls ?? 0,
                },
                ownedDecorations:
                    experience?.decorations?.inventory?.length ?? 0,
                decorations: getClaimCodeCatalog(),
                codes,
                logs,
                experience: {
                    hypeEnabled: Boolean(experience?.hype?.enabled),
                    marketplaceDecoration:
                        experience?.decorations?.activeMarketplace ?? null,
                    portfolioDecoration:
                        experience?.decorations?.activePortfolio ?? null,
                    premiumActive: Boolean(premium?.active),
                    premiumExpiresAt:
                        premium?.expiresAt ?? premium?.premiumExpiresAt ?? null,
                },
            },
        },
    };
};

export default load;
