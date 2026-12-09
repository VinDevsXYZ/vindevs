/**
 * Event mutations, dispatched by the trailing path segment.
 *
 * One file rather than a dozen three-line ones: the guard, the error shape and
 * the audit trail are identical for every branch, and keeping them together is
 * what stops one endpoint quietly drifting from its neighbours.
 */

import type { Request, Response } from "express";
import {
    CeError,
    confirmWinners,
    closeShortlistPhase,
    castVote,
    joinEvent,
    leaveEvent,
    publishEvent,
    publishRecap,
    submitArchiveRequest,
    submitChangeRequest,
    submitEntry,
    submitHostChangeRequest,
    submitPublishRequest,
    setEventRoster,
    transitionEvent,
    withdrawSubmission,
    type CeState,
} from "@/services/CommunityEventsService";
import {
    body,
    guardMember,
    guardStaff,
    handleCeError,
    ok,
    readBoolean,
    readIdList,
    readString,
} from "../../_util";

/** Actions any signed-in member may take on an event. */
const MEMBER_ACTIONS = new Set(["join", "leave", "submit", "vote", "withdraw"]);

export async function POST(req: Request, res: Response) {
    const action = String(req.params.action ?? "");
    const eventId = String(req.params.eventId ?? "");
    const input = body(req);

    try {
        if (MEMBER_ACTIONS.has(action)) {
            const member = await guardMember(req, res);
            if (!member) return;

            switch (action) {
                case "join": {
                    const kind = readString(input.kind) === "PARTICIPANT" ? "PARTICIPANT" : "PRE_REGISTERED";
                    await joinEvent(member.userId, eventId, {
                        kind,
                        notifyDiscord: readBoolean(input.notifyDiscord),
                    });
                    return ok(res, {
                        message:
                            kind === "PARTICIPANT"
                                ? "You are in. See you there."
                                : "Registered. You will be told when it starts.",
                    });
                }
                case "leave": {
                    await leaveEvent(member.userId, eventId);
                    return ok(res, { message: "You have been removed from this event." });
                }
                case "submit": {
                    const values = (input.values ?? input) as Record<string, unknown>;
                    const submission = await submitEntry(member.userId, eventId, {
                        title: readString(values.title ?? input.title),
                        values,
                        fileUrls: readIdList(input.fileUrls),
                    });
                    return ok(res, {
                        submissionId: submission.id,
                        message: "Entry submitted. A moderator will review it shortly.",
                    });
                }
                case "vote": {
                    const result = await castVote(
                        member.userId,
                        eventId,
                        readString(input.submissionId),
                    );
                    return ok(res, {
                        voted: result.voted,
                        message: result.voted ? "Vote recorded." : "Vote withdrawn.",
                    });
                }
                case "withdraw": {
                    await withdrawSubmission(member.userId, readString(input.submissionId));
                    return ok(res, { message: "Your entry has been withdrawn." });
                }
                default:
                    break;
            }
        }

        const staff = await guardStaff(req, res);
        if (!staff) return;

        switch (action) {
            case "publish": {
                const event = await publishEvent(staff.access, eventId, {
                    publishAt: input.publishAt ?? null,
                    immediate: readBoolean(input.immediate),
                });
                return ok(res, { state: event.state, message: "Event published." });
            }
            case "publish-request": {
                await submitPublishRequest(staff.access, eventId, {
                    publishAt: readString(input.publishAt) || null,
                    note: readString(input.note),
                });
                return ok(res, { message: "Publish request sent to management." });
            }
            case "roster": {
                const result = await setEventRoster(staff.access, eventId, {
                    hostId: readString(input.hostId) || null,
                    coHostIds: readIdList(input.coHostIds),
                    scriptWriterId: readString(input.scriptWriterId) || null,
                });
                return ok(res, {
                    message: result.demotedRequestedHost
                        ? "Saved. The person you named is not a Senior, so they were seated as a co-host."
                        : "Roster saved.",
                });
            }
            case "roster-request": {
                await submitHostChangeRequest(staff.access, eventId, {
                    hostId: readString(input.hostId) || null,
                    coHostIds: readIdList(input.coHostIds),
                    reason: readString(input.reason),
                });
                return ok(res, { message: "Host change request sent." });
            }
            case "change-request": {
                await submitChangeRequest(staff.access, eventId, {
                    summary: readString(input.summary),
                    patch: (input.patch ?? {}) as never,
                });
                return ok(res, { message: "Change request sent to management." });
            }
            case "archive-request": {
                await submitArchiveRequest(staff.access, eventId, { note: readString(input.note) });
                return ok(res, { message: "Archive request sent." });
            }
            case "state": {
                const event = await transitionEvent(
                    staff.access,
                    eventId,
                    readString(input.state) as CeState,
                    { reason: readString(input.reason) },
                );
                return ok(res, { state: event.state, message: `Event is now ${event.state.toLowerCase()}.` });
            }
            case "recap": {
                await publishRecap(staff.access, eventId, readString(input.recapMarkdown));
                return ok(res, { message: "Recap published." });
            }
            case "shortlist": {
                const result = await closeShortlistPhase(staff.access, eventId);
                return ok(res, {
                    message: `Shortlisted ${result.shortlisted} of ${result.of} entries. The public round is open.`,
                });
            }
            case "winners": {
                const placements = Array.isArray(input.placements)
                    ? (input.placements as Array<{ submissionId: string; placement: number }>)
                    : [];
                const result = await confirmWinners(staff.access, eventId, placements);
                return ok(res, {
                    message: `Confirmed. ${result.awards.length} prize(s) released.`,
                });
            }
            default:
                throw new CeError("Unknown action.", 404, "CE_UNKNOWN_ACTION");
        }
    } catch (error) {
        return handleCeError(res, error, `event action ${action}`);
    }
}
