/**
 * Submission pipeline.
 *
 * Members submit through the event page using the form the host built.
 * Everything lands on the website, no Discord uploads, no screenshots in a
 * channel that nobody can audit three weeks later.
 */

import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { createUserNotification } from "@/services/UserNotificationService";
import { assertCe, ceCan, isCeSeniorOrAbove, type CeAccess } from "./access";
import { writeCeAudit } from "./audit";
import { refreshEventCounters, requireEvent } from "./events";
import { resolveMembership } from "./membership";

// --------------------------------------------------------------------------
// The host-built form
// --------------------------------------------------------------------------

export type CeFormFieldType = "text" | "textarea" | "url" | "number" | "select" | "file";

export type CeFormField = {
    key: string;
    label: string;
    type: CeFormFieldType;
    required: boolean;
    maxLength?: number;
    help?: string;
    options?: string[];
};

const FIELD_TYPES: CeFormFieldType[] = ["text", "textarea", "url", "number", "select", "file"];

const slugKey = (value: string, index: number) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40) || `field_${index + 1}`;

/** Normalises whatever the builder posted into a form we are willing to store. */
export const normalizeSubmissionForm = (raw: unknown): CeFormField[] => {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();

    return raw
        .slice(0, 20)
        .map((entry, index): CeFormField | null => {
            const source = (entry ?? {}) as Record<string, unknown>;
            const label = sanitizeUserText(String(source.label ?? "")).slice(0, 80);
            if (!label) return null;

            let key = slugKey(String(source.key ?? label), index);
            while (seen.has(key)) key = `${key}_${index + 1}`;
            seen.add(key);

            const type = FIELD_TYPES.includes(source.type as CeFormFieldType)
                ? (source.type as CeFormFieldType)
                : "text";

            const options = Array.isArray(source.options)
                ? source.options
                      .map((option) => sanitizeUserText(String(option)).slice(0, 60))
                      .filter(Boolean)
                      .slice(0, 20)
                : undefined;

            return {
                key,
                label,
                type,
                required: Boolean(source.required),
                maxLength: Math.min(Math.max(Number(source.maxLength) || 500, 1), 5000),
                help: source.help ? sanitizeUserText(String(source.help)).slice(0, 160) : undefined,
                options: type === "select" ? options ?? [] : undefined,
            };
        })
        .filter((field): field is CeFormField => field !== null);
};

export const readSubmissionForm = (event: { submissionFormJson: unknown }): CeFormField[] =>
    normalizeSubmissionForm(event.submissionFormJson);

/** A sensible starting form so a host is never staring at a blank builder. */
export const DEFAULT_SUBMISSION_FORM: CeFormField[] = [
    {
        key: "entry_link",
        label: "Link to your entry",
        type: "url",
        required: true,
        maxLength: 500,
        help: "Link to wherever the work lives, such as a Roblox place or a repository.",
    },
    {
        key: "what_you_built",
        label: "What you built",
        type: "textarea",
        required: true,
        maxLength: 1200,
        help: "A short description judges and voters can read at a glance.",
    },
];

// --------------------------------------------------------------------------
// Submitting
// --------------------------------------------------------------------------

const validateAgainstForm = (form: CeFormField[], values: Record<string, unknown>) => {
    const cleaned: Record<string, string> = {};
    const errors: string[] = [];

    for (const field of form) {
        const raw = values[field.key];
        const value = sanitizeUserText(String(raw ?? "")).slice(0, field.maxLength ?? 500);

        if (!value) {
            if (field.required) errors.push(`${field.label} is required.`);
            continue;
        }

        if (field.type === "url" && !/^https?:\/\/\S+$/i.test(value)) {
            errors.push(`${field.label} must be a link starting with http or https.`);
            continue;
        }
        if (field.type === "number" && !Number.isFinite(Number(value))) {
            errors.push(`${field.label} must be a number.`);
            continue;
        }
        if (field.type === "select" && field.options?.length && !field.options.includes(value)) {
            errors.push(`${field.label} must be one of the listed options.`);
            continue;
        }

        cleaned[field.key] = value;
    }

    return { cleaned, errors };
};

/**
 * One entry per member per event. While submissions are open the member can
 * replace their own entry, resubmitting is normal, and forcing them to ask a
 * moderator to delete the old one just creates queue traffic.
 */
export const submitEntry = async (
    userId: string,
    eventId: string,
    input: { title: string; values: Record<string, unknown>; fileUrls?: string[] },
) => {
    const event = await requireEvent(eventId);
    assertCe(event.type === "SUBMISSION", "This event does not take submissions.", 409);
    assertCe(
        event.state === "SUBMISSIONS_OPEN",
        event.state === "SUBMISSIONS_CLOSED" || event.state === "VOTING"
            ? "Submissions for this event have closed."
            : "Submissions are not open yet.",
        409,
        "CE_SUBMISSIONS_CLOSED",
    );

    const membership = await resolveMembership(userId);
    assertCe(
        membership.isVerified,
        "Link your Roblox account before submitting to an event.",
        403,
        "CE_VERIFICATION_REQUIRED",
    );

    const form = readSubmissionForm(event);
    const activeForm = form.length ? form : DEFAULT_SUBMISSION_FORM;
    const { cleaned, errors } = validateAgainstForm(activeForm, input.values);
    assertCe(errors.length === 0, errors.join(" "), 400, "CE_FORM_INVALID");

    const title = sanitizeUserText(input.title || "").slice(0, 120) || "Untitled entry";
    const fileUrls = (input.fileUrls ?? [])
        .map((url) => String(url).trim())
        .filter((url) => /^https?:\/\//i.test(url))
        .slice(0, 6);

    const existing = await Prisma.ceSubmission.findFirst({
        where: { eventId, userId, status: { not: "WITHDRAWN" } },
    });

    const submission = existing
        ? await Prisma.ceSubmission.update({
              where: { id: existing.id },
              data: {
                  title,
                  fieldsJson: cleaned as never,
                  fileUrls,
                  // A replaced entry goes back into the moderation queue: it is
                  // not the thing that was approved.
                  status: "PENDING",
                  moderatedBy: null,
                  moderatedAt: null,
                  moderationNote: null,
              },
          })
        : await Prisma.ceSubmission.create({
              data: { eventId, userId, title, fieldsJson: cleaned as never, fileUrls },
          });

    await refreshEventCounters(eventId);
    return submission;
};

export const withdrawSubmission = async (userId: string, submissionId: string) => {
    const submission = await Prisma.ceSubmission.findUnique({ where: { id: submissionId } });
    assertCe(submission, "Submission not found.", 404);
    assertCe(submission!.userId === userId, "That is not your submission.", 403);
    assertCe(
        submission!.status !== "WINNER",
        "A confirmed winning entry cannot be withdrawn.",
        409,
    );

    const updated = await Prisma.ceSubmission.update({
        where: { id: submissionId },
        data: { status: "WITHDRAWN" },
    });
    await refreshEventCounters(submission!.eventId);
    return updated;
};

// --------------------------------------------------------------------------
// Moderation
// --------------------------------------------------------------------------

/**
 * "Moderate submissions" is a Yes for every tier, but base staff moderate the
 * events they are assigned to, not every event on the site.
 */
export const canModerateEvent = (
    access: CeAccess,
    event: { hostId: string | null; coHostIds: string[] },
) => {
    if (!ceCan(access, "moderate_submissions")) return false;
    if (isCeSeniorOrAbove(access)) return true;
    return event.hostId === access.userId || event.coHostIds.includes(access.userId);
};

export const moderateSubmission = async (
    access: CeAccess,
    submissionId: string,
    input: { status: "APPROVED" | "REJECTED" | "PENDING"; note?: string },
) => {
    const submission = await Prisma.ceSubmission.findUnique({ where: { id: submissionId } });
    assertCe(submission, "Submission not found.", 404);

    const event = await requireEvent(submission!.eventId);
    assertCe(
        canModerateEvent(access, event),
        "You can only moderate submissions for events you are assigned to.",
        403,
        "CE_MODERATION_DENIED",
    );

    const note = sanitizeUserText(input.note ?? "").slice(0, 500);
    const updated = await Prisma.ceSubmission.update({
        where: { id: submissionId },
        data: {
            status: input.status,
            moderatedBy: access.userId,
            moderatedAt: new Date(),
            moderationNote: note || null,
        },
    });

    // Rejections are always explained to the author; silent removal is how a
    // contest loses the people who entered it.
    if (input.status === "REJECTED") {
        await createUserNotification({
            userId: submission!.userId,
            kind: "CE_SUBMISSION_MODERATED",
            title: `Your entry to ${event.title} was not accepted`,
            body: note || "It did not meet the event rules.",
            targetHref: `/events/${event.slug}`,
            dm: true,
        }).catch(() => null);
    }

    await writeCeAudit({
        actorId: access.userId,
        action: "submission.moderated",
        entityType: "submission",
        entityId: submissionId,
        summary: `${input.status} on "${submission!.title}"`,
        data: { eventId: event.id },
    });

    await refreshEventCounters(event.id);
    return updated;
};

// --------------------------------------------------------------------------
// Reading
// --------------------------------------------------------------------------

export const listSubmissions = async (
    eventId: string,
    filter: { status?: string[]; limit?: number } = {},
) => {
    const where: Record<string, unknown> = { eventId };
    if (filter.status?.length) where.status = { in: filter.status };

    return Prisma.ceSubmission.findMany({
        where,
        orderBy: [{ createdAt: "asc" }],
        take: Math.min(Math.max(filter.limit ?? 300, 1), 1000),
    });
};

export const getMySubmission = async (userId: string, eventId: string) =>
    Prisma.ceSubmission.findFirst({
        where: { eventId, userId, status: { not: "WITHDRAWN" } },
    });

export const getSubmission = async (submissionId: string) =>
    Prisma.ceSubmission.findUnique({ where: { id: submissionId } });
