import type { Request, Response } from "express";
import {
    CE_GIVEAWAY_RULES,
    CeError,
    acknowledgePrize,
    cancelGiveaway,
    drawGiveaway,
    enterGiveaway,
    launchGiveaway,
    reviewGiveaway,
    withdrawEntry,
} from "@/services/CommunityEventsService";
import {
    body,
    guardMember,
    guardStaff,
    handleCeError,
    ok,
    readBoolean,
    readNumber,
    readString,
} from "../../_util";

const MEMBER_ACTIONS = new Set(["enter", "leave", "claim"]);

export async function POST(req: Request, res: Response) {
    const action = String(req.params.action ?? "");
    const giveawayId = String(req.params.giveawayId ?? "");
    const input = body(req);

    try {
        if (MEMBER_ACTIONS.has(action)) {
            const member = await guardMember(req, res);
            if (!member) return;

            if (action === "enter") {
                // Entry is an explicit, timestamped opt-in: the client has to
                // send the acknowledgement, it is never assumed from the click.
                if (!readBoolean(input.consent)) {
                    throw new CeError(
                        "Tick the box to confirm you want to enter before we record anything.",
                        400,
                        "CE_CONSENT_REQUIRED",
                    );
                }
                const result = await enterGiveaway(member.userId, giveawayId);
                return ok(res, {
                    entryCount: result.entryCount,
                    message: "You are entered. Good luck.",
                });
            }

            if (action === "leave") {
                const result = await withdrawEntry(member.userId, giveawayId);
                return ok(res, {
                    entryCount: result.entryCount,
                    message: "Entry withdrawn and deleted.",
                });
            }

            const result = await acknowledgePrize(member.userId, giveawayId);
            return ok(res, {
                message:
                    result.award.status === "DELIVERED"
                        ? "Claimed. Check your inbox."
                        : "Claimed. A staff member will arrange delivery.",
            });
        }

        if (action === "review") {
            const context = await guardStaff(req, res, "senior");
            if (!context) return;
            const approve = readBoolean(input.approve);
            await reviewGiveaway(context.access, giveawayId, {
                approve,
                note: readString(input.note),
            });
            return ok(res, {
                message: approve ? "Approved for launch." : "Sent back to the sponsor.",
            });
        }

        const context = await guardStaff(req, res, "management");
        if (!context) return;

        switch (action) {
            case "launch": {
                const giveaway = await launchGiveaway(context.access, giveawayId, {
                    durationHours: readNumber(input.durationHours) ?? undefined,
                    entryRequirement: (readString(input.entryRequirement) || undefined) as never,
                    discordChannelId: readString(input.discordChannelId) || null,
                    announcementMarkdown: readString(input.announcementMarkdown) || null,
                });
                return ok(res, {
                    message: `Live until ${giveaway.endAt?.toISOString() ?? "the set time"}.`,
                });
            }
            case "draw": {
                const giveaway = await drawGiveaway(giveawayId, context.userId);
                return ok(res, {
                    message: giveaway.winnerId
                        ? `Drawn. The winner has ${CE_GIVEAWAY_RULES.winnerAcknowledgementHours} hours to claim.`
                        : "Drawn, but there were no valid entries.",
                });
            }
            case "cancel": {
                await cancelGiveaway(context.access, giveawayId, readString(input.note));
                return ok(res, { message: "Giveaway cancelled." });
            }
            default:
                throw new CeError("Unknown action.", 404, "CE_UNKNOWN_ACTION");
        }
    } catch (error) {
        return handleCeError(res, error, `giveaway action ${action}`);
    }
}
