// Staff verdict on one automod decision.
//
// This is the write that turns raw flag volume into a precision number, and
// precision is the gate for taking a guild out of shadow mode, so it is worth
// an audit row. A dismissal also stops that decision counting toward the
// author's repeat-offence escalation (see countPriorDecisions), which is the
// other reason it must be attributable.

import type { Request, Response } from "express";

import {
    getDecision,
    setReviewOutcome,
    type AutomodReviewOutcome,
} from "@/services/AutomodService/decisions";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import {
    readBodyString,
    requireAutomodMutation,
    resolveAutomodGuildScope,
} from "./_shared";

const OUTCOMES = new Set<string>(["confirmed", "false_positive"]);

export async function POST(req: Request, res: Response) {
    const context = await requireAutomodMutation(req, res);
    if (!context) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const decisionId = readBodyString(body.decisionId, 100);
    const outcome = readBodyString(body.outcome, 32);

    if (!decisionId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing decision id." });
    }
    if (!OUTCOMES.has(outcome)) {
        return res
            .status(400)
            .json({ success: false, error: "Unknown review outcome." });
    }

    const decision = (await getDecision(decisionId)) as {
        id: string;
        guildId: string;
        authorId: string;
        category: string;
        action: string;
        reviewOutcome: string | null;
    } | null;
    if (!decision) {
        return res
            .status(404)
            .json({ success: false, error: "Decision not found." });
    }

    // The feed is guild-scoped, so the id came from a guild this member covers,
    // but the id also travels in a request body, so the scope is re-checked
    // against the row rather than against whatever the client claimed.
    const scope = await resolveAutomodGuildScope(context);
    const inScope =
        scope.allowAllGuilds ||
        scope.guilds.some((guild) => guild.id === decision.guildId);
    if (!inScope) {
        return res.status(403).json({
            success: false,
            error: "Your staff enrollment does not cover that server.",
        });
    }

    const updated = await setReviewOutcome(
        decisionId,
        outcome as AutomodReviewOutcome,
        context.session.user.id,
    );
    if (!updated) {
        return res.status(500).json({
            success: false,
            error: "The verdict could not be saved.",
        });
    }

    void writeStaffAudit({
        guildId: decision.guildId,
        actorId: context.session.user.id,
        action: `automod.review.${outcome}`,
        // The subject of the record is the flagged member, not the decision.
        targetId: decision.authorId,
        metadata: {
            decisionId,
            category: decision.category,
            action: decision.action,
            previousOutcome: decision.reviewOutcome ?? null,
        },
    }).catch(() => null);

    return res.json({
        success: true,
        decisionId,
        outcome,
        reviewedById: context.session.user.id,
        reviewedAt: new Date().toISOString(),
    });
}
