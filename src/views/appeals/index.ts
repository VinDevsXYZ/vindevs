// View model for /appeals — appeal a VinSec access pause.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// This page decides whether an enforcement applies to THIS visitor, so it is
// keyed on the client signals rather than on the session: a pause can reach
// someone who is not signed in, and signing in must not clear it. The
// fingerprint and region come from ctx.client, resolved once from the request.
//
// Two lookups, in order of authority. A GLOBAL ban matches across every signal
// the platform holds — Discord id, any Roblox id the account has ever carried,
// IP, user agent, region — and it carries its own message and its own
// appealable flag. A local ban is the narrower IP/device match. The global one
// wins where both apply, because it is the one a human decided.
//
// `previousRobloxIds` is included deliberately: an account that relinked to a
// new Roblox id is still the same person, and an enforcement that only checked
// the current id would be cleared by relinking.

import { findGlobalBan } from "@/community/bans";
import { findBan } from "@/community/bans";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

/**
 * The canonical URL is the production one, literally, and not derived from the
 * request's own origin. This page is linked from ban notices that may be read
 * anywhere, and a canonical pointing at whatever host happened to serve the
 * response would drop the real page out of the index in favour of a staging or
 * localhost address. The page prints this same string as the link to share.
 */
export const APPEALS_URL = "https://www.vindevs.xyz/appeals";

export type AppealsData = {
    /**
     * The enforcement in force for this visitor, or null. Either shape: a
     * global ban and a local one are different records, and the page renders
     * the fields they share.
     */
    activeBan:
        | NonNullable<Awaited<ReturnType<typeof findBan>>>
        | NonNullable<Awaited<ReturnType<typeof findGlobalBan>>>["ban"]
        | null;
    /** Set when the match came from the global list, which carries copy. */
    globalBanMessage: string | null;
    /** False when the enforcement is explicitly marked unappealable. */
    canAppeal: boolean;
};

export const load: ViewLoader<AppealsData> = async (
    ctx,
): Promise<ViewResult<AppealsData>> => {
    const { ip, userAgent, deviceId, region } = ctx.client;

    const localBan = await findBan(ip, deviceId, userAgent, {
        enforceableOnly: true,
    });

    let robloxIds: string[] = [];
    if (ctx.session?.user?.id) {
        const profile = await Prisma.userProfile.findUnique({
            where: { discordId: ctx.session.user.id },
            select: { robloxId: true, previousRobloxIds: true },
        });
        if (profile?.robloxId) robloxIds.push(profile.robloxId);
        if (Array.isArray(profile?.previousRobloxIds)) {
            robloxIds = robloxIds.concat(profile.previousRobloxIds);
        }
    }

    const globalBanMatch = await findGlobalBan({
        discordId: ctx.session?.user?.id ?? null,
        robloxIds,
        ip,
        userAgent,
        region,
    });

    const activeBan = globalBanMatch?.ban ?? localBan ?? null;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "VinSec appeal - VinDevs",
                description:
                    "Appeal VinSec access pauses with a short explanation. Staff review the event before restoring access.",
                navActive: "",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: APPEALS_URL,
                    title: "VinDevs VinSec Appeals",
                    description:
                        "Visitors affected by VinSec can submit an appeal for review.",
                    // The card says "Blocked" only when something is actually
                    // in force, so a shared link does not label an unaffected
                    // visitor.
                    badge: activeBan ? "Blocked" : undefined,
                },
            },
            data: {
                activeBan,
                globalBanMessage: globalBanMatch?.ban.message ?? null,
                canAppeal: globalBanMatch
                    ? globalBanMatch.ban.appealable !== false
                    : true,
            },
        },
    };
};

export default load;
