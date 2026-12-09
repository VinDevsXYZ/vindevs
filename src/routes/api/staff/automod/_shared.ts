// Shared guards and scoping for the /staff/automod API surface.
//
// Underscore-prefixed, so the file router skips it (see lazyFileRouter's
// IGNORE_PREFIX_CHAR). Every route in this folder re-checks staff access here
// rather than trusting the page that rendered the button: a POST straight at
// one of these routes from a non-staff session is refused exactly the same way.

import type { Request, Response } from "express";

import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import {
    hasHandpickedPrivileges,
    resolveStaffGuildsForUser,
} from "@/services/StaffService/access";
import { requireStaffApi, type StaffGuardContext } from "@/utils/staffGuard";
import { AUTOMOD_STAFF_DEPARTMENTS } from "@/services/AutomodService/types";

export const requireAutomodApi = (req: Request, res: Response) =>
    requireStaffApi(req, res, { departments: AUTOMOD_STAFF_DEPARTMENTS });

/**
 * Same guard, plus the CSRF check every mutating route needs.
 *
 * `verifySessionMutationRequest` accepts either a signed token or a verified
 * same-origin request, which is the house rule everywhere else in the product.
 */
export const requireAutomodMutation = async (req: Request, res: Response) => {
    const context = await requireAutomodApi(req, res);
    if (!context) return null;

    if (!verifySessionMutationRequest(req, context.session.id)) {
        res.status(403).json({
            success: false,
            error: "Invalid authenticated request.",
        });
        return null;
    }

    return context;
};

export const readQueryString = (value: unknown) => {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
        const first = value[0];
        return typeof first === "string" ? first : "";
    }
    return "";
};

export const readBodyString = (value: unknown, limit = 200) =>
    typeof value === "string" ? value.trim().slice(0, limit) : "";

export type AutomodGuildScope = {
    guilds: Array<{ id: string; name: string }>;
    /** Superusers may read across every guild at once. */
    allowAllGuilds: boolean;
};

export const resolveAutomodGuildScope = async (
    context: StaffGuardContext,
): Promise<AutomodGuildScope> => {
    const guilds = await resolveStaffGuildsForUser(
        context.session.user.id,
        context.access,
    ).catch(() => [] as Array<{ id: string; name: string }>);

    return {
        guilds: guilds.map((guild) => ({ id: guild.id, name: guild.name })),
        allowAllGuilds: context.access.isSuperuser,
    };
};

export type GuildResolution =
    | { ok: true; guildId: string | null }
    | { ok: false; error: string };

/**
 * Resolve which guild a request is asking about, against the guilds this staff
 * member actually covers.
 *
 * "All guilds" (an absent parameter, or `all`) is superuser-only on purpose:
 * `listDecisions` and `getPrecisionStats` take one guild id or nothing at all,
 * so an unscoped read from a single-server moderator would hand them every
 * other server's flagged messages.
 */
export const resolveRequestedGuildId = (
    scope: AutomodGuildScope,
    raw: string,
): GuildResolution => {
    // Guild ids are used verbatim: VinDB ids can contain spaces, so nothing
    // beyond the surrounding whitespace of a query parameter is stripped.
    const requested = raw.trim();

    if (!requested || requested === "all") {
        if (scope.allowAllGuilds) return { ok: true, guildId: null };
        // Someone who covers exactly one server should not have to name it.
        if (scope.guilds.length === 1) {
            return { ok: true, guildId: scope.guilds[0]!.id };
        }
        return {
            ok: false,
            error: "Pick a server before reading automod data.",
        };
    }

    if (
        scope.allowAllGuilds ||
        scope.guilds.some((guild) => guild.id === requested)
    ) {
        return { ok: true, guildId: requested };
    }

    return {
        ok: false,
        error: "Your staff enrollment does not cover that server.",
    };
};

/**
 * Whether this viewer may read flagged message bodies.
 *
 * Same rule the behaviour-signals surface uses (see
 * src/routes/api/staff/behavior/index.ts): department access gets you the
 * decision, handpicked/superuser access gets you the text that produced it.
 */
export const canSeeDecisionContent = async (context: StaffGuardContext) =>
    context.access.isSuperuser ||
    (await hasHandpickedPrivileges(context.session.user.id).catch(() => false));

/** The exact notice the behaviour surface renders, so the two read alike. */
export const CONTENT_HIDDEN_NOTICE =
    "Message content hidden (HPR access required).";
