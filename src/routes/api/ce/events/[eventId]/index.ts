import type { Request, Response } from "express";
import {
    normalizeSubmissionForm,
    updateEvent,
    type CeEventPatch,
} from "@/services/CommunityEventsService";
import {
    body,
    guardStaff,
    handleCeError,
    ok,
    readBoolean,
    readNumber,
    readString,
} from "../../_util";

const TEXT_FIELDS = [
    "title",
    "summary",
    "descriptionMarkdown",
    "rulesMarkdown",
    "prizeDetail",
    "discordChannelId",
    "bannerUrl",
    "scriptWriterId",
] as const;

const DATE_FIELDS = [
    "publishAt",
    "startAt",
    "endAt",
    "submissionsOpenAt",
    "submissionsCloseAt",
    "votingOpenAt",
    "votingCloseAt",
] as const;

const NUMBER_FIELDS = [
    "prizeAmount",
    "winnersCount",
    "shortlistSize",
    "staffVotesPerUser",
    "publicVotesPerUser",
] as const;

const BOOLEAN_FIELDS = [
    "preRegistrationEnabled",
    "participationOpen",
    "judgePanelOnly",
] as const;

/**
 * Autosave endpoint for the event builder. Only keys present in the payload are
 * touched, so a partial save from a debounced keystroke cannot blank a field
 * the form did not send.
 */
export async function PATCH(req: Request, res: Response) {
    const context = await guardStaff(req, res);
    if (!context) return;

    const input = body(req);
    const patch: CeEventPatch = {};

    for (const field of TEXT_FIELDS) {
        if (field in input) (patch as Record<string, unknown>)[field] = readString(input[field]);
    }
    for (const field of DATE_FIELDS) {
        if (field in input) (patch as Record<string, unknown>)[field] = input[field] || null;
    }
    for (const field of NUMBER_FIELDS) {
        if (field in input) (patch as Record<string, unknown>)[field] = readNumber(input[field]);
    }
    for (const field of BOOLEAN_FIELDS) {
        if (field in input) (patch as Record<string, unknown>)[field] = readBoolean(input[field]);
    }
    if ("visibility" in input) {
        patch.visibility = readString(input.visibility) === "STAFF_ONLY" ? "STAFF_ONLY" : "PUBLIC";
    }
    if ("prizeKind" in input && readString(input.prizeKind)) {
        patch.prizeKind = readString(input.prizeKind) as never;
    }
    if ("submissionFormJson" in input) {
        const raw = input.submissionFormJson;
        let parsed: unknown = raw;
        if (typeof raw === "string") {
            try {
                parsed = JSON.parse(raw);
            } catch {
                parsed = [];
            }
        }
        patch.submissionFormJson = normalizeSubmissionForm(parsed);
    }

    try {
        const event = await updateEvent(context.access, String(req.params.eventId), patch);
        return ok(res, { updatedAt: event.updatedAt, message: "Saved." });
    } catch (error) {
        return handleCeError(res, error, "update event");
    }
}
