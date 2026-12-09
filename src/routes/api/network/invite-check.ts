// POST /api/network/invite-check
//
// Backs the live invite validation on /network/apply (public/ux/network.js).
// It resolves a pasted Discord invite so the applicant sees the server we
// resolved BEFORE they submit, rather than being told after the fact that the
// link was wrong.
//
// Read-only. It writes nothing, queues nothing, and reads nothing that belongs
// to a user. `checkInvite` asks Discord about a public invite and returns what
// Discord says.
//
// ─────────────────────────────────────────────────────────────────────────
// ANONYMOUS CALLERS
// ─────────────────────────────────────────────────────────────────────────
// The application form is readable signed-out, sign-in is only asked at
// submit, so this endpoint has to answer without a session. That has one
// consequence worth stating plainly: the global
// `enforceAuthenticatedMutationProtection` middleware only covers
// session-bearing mutations, so a request with no session reaches this handler
// with no CSRF check at all. That is acceptable HERE, and only here, because
// the endpoint has no side effects and returns nothing private, a forged
// cross-site POST achieves exactly what the attacker could have achieved by
// calling it directly. Any endpoint in this directory that writes must carry
// its own session gate.
//
// What it does expose is our bot as an invite resolver: an anonymous caller
// can ask us to resolve arbitrary invite codes. Hence the rate limit below.
//
// The response is a deliberate subset of InviteCheck. `iconUrl` and
// `bannerUrl` are dropped, the form does not use them, and there is no reason
// to widen what an unauthenticated endpoint emits.
//
// `isVerified` and `isPartnered` are DISCORD'S badges on the server. They are
// not VinDevs statuses and the form labels them as Discord's.

import type { Request, Response } from "express";

import { checkInvite } from "@/services/GuildNetworkService";

// --------------------------------------------------------------------------
// Rate limiting
//
// Per-process, and therefore best-effort: this Map lives in one worker's
// memory, so it neither survives a restart nor coordinates across processes.
// It is not a defence against a determined attacker. It is enough to stop this
// endpoint being used as a free bulk invite resolver, and to stop a stuck
// client hammering Discord on our token.
//
// Expired entries are pruned on every call, so the Map is bounded by the
// number of distinct callers seen inside a single window.
// --------------------------------------------------------------------------

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;

const buckets = new Map<string, { count: number; windowStart: number }>();

const rateLimited = (key: string) => {
    const now = Date.now();

    for (const [id, entry] of buckets) {
        if (now - entry.windowStart >= WINDOW_MS) buckets.delete(id);
    }

    // Anything still present is inside the current window.
    const bucket = buckets.get(key);
    if (!bucket) {
        buckets.set(key, { count: 1, windowStart: now });
        return false;
    }

    bucket.count += 1;
    return bucket.count > MAX_PER_WINDOW;
};

export async function POST(req: Request, res: Response) {
    if (rateLimited(req.ip || "unknown")) {
        return res.status(429).json({
            success: false,
            error: "Too many invite checks. Wait a minute.",
        });
    }

    try {
        // `checkInvite` never throws: a bad paste, an expired invite and an
        // unreachable Discord all come back as a structured InviteCheck. The
        // catch below is for an unexpected fault, not for invalid input.
        const invite = await checkInvite(String(req.body?.inviteUrl ?? ""));

        return res.json({
            success: true,
            invite: {
                ok: invite.ok,
                code: invite.code,
                url: invite.url,
                guildId: invite.guildId,
                guildName: invite.guildName,
                memberCount: invite.memberCount,
                isVerified: invite.isVerified,
                isPartnered: invite.isPartnered,
                error: invite.error,
                unavailable: invite.unavailable,
            },
        });
    } catch (error) {
        console.error("Network invite check failed:", error);
        return res.status(500).json({
            success: false,
            error: "Could not check that invite.",
        });
    }
}
