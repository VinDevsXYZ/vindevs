import type { Request, Response } from "express";
import { submitGiveawayRequest } from "@/services/CommunityEventsService";
import {
    body,
    guardMember,
    handleCeError,
    ok,
    readNumber,
    readString,
} from "./_util";

/**
 * Submit a giveaway. Anyone signed in can sponsor one, a Senior validates it
 * before it goes anywhere near members.
 */
export async function POST(req: Request, res: Response) {
    const member = await guardMember(req, res);
    if (!member) return;

    const input = body(req);

    try {
        const result = await submitGiveawayRequest(member.userId, {
            prizeName: readString(input.prizeName),
            prizeKind: (readString(input.prizeKind) || "GIFT_CARD") as never,
            prizeValueUsd: readNumber(input.prizeValueUsd) ?? 0,
            prizeDetail: readString(input.prizeDetail),
            proofUrl: readString(input.proofUrl) || null,
            proofNote: readString(input.proofNote),
            escrowCode: readString(input.escrowCode) || null,
            entryRequirement: (readString(input.entryRequirement) || "VERIFIED") as never,
            durationHours: readNumber(input.durationHours) ?? 48,
            discordChannelId: readString(input.discordChannelId) || null,
        });

        return ok(res, {
            giveawayId: result.giveaway.id,
            issues: result.issues,
            message: result.issues.length
                ? "Submitted. A Senior flagged some things to fix before it can be approved."
                : "Submitted for review.",
            redirect: `/giveaways/${result.giveaway.slug}`,
        });
    } catch (error) {
        return handleCeError(res, error, "submit giveaway");
    }
}
