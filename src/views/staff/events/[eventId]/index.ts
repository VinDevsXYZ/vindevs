// View model for /staff/events/:eventId — the event builder.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Five capability flags travel in the model because each one controls whether
// the builder offers something: editing fields, publishing, changing the host
// roster, archiving, and whether a published event's times are still editable.
// `live` is the one worth naming — once an event leaves DRAFT/SCHEDULED its
// time fields are disabled for anyone who cannot publish, and a surface that
// re-derived that rule could present an input the API would reject.

import {
    canEditEvent,
    ceCan,
    DEFAULT_SUBMISSION_FORM,
    getEventById,
    listEventTriggers,
    readSubmissionForm,
    tierAtLeast,
    type CeFormField,
} from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../../_types";
import { ceShell, resolveCeView, type CeChrome } from "../_ce";

export type EventBuilderData = {
    ce: CeChrome;
    notFound: boolean;
    event: Awaited<ReturnType<typeof getEventById>> | null;
    triggers: Awaited<ReturnType<typeof listEventTriggers>>;
    editable: boolean;
    canPublish: boolean;
    /** Senior and above may ASK management to publish when they cannot. */
    canRequestPublish: boolean;
    canRoster: boolean;
    canArchive: boolean;
    isSubmissionEvent: boolean;
    /** Past DRAFT/SCHEDULED: the schedule is running and times are locked. */
    live: boolean;
    /** The event's own form, or the default one when it has none yet. */
    activeForm: CeFormField[];
};

export const load: ViewLoader<EventBuilderData> = async (
    ctx,
): Promise<ViewResult<EventBuilderData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/all",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Event" },
        ],
    });
    if (!resolved.ok) return resolved.result;
    const { access } = resolved.chrome;

    const eventId = String(ctx.params.eventId ?? "");
    const event = await getEventById(eventId);
    if (!event) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: ceShell(ctx, resolved.context, "Event not found"),
                data: {
                    ce: {
                        ...resolved.chrome,
                        crumbs: [
                            { label: "Community Events", href: "/staff/events" },
                            { label: "Not found" },
                        ],
                    },
                    notFound: true,
                    event: null,
                    triggers: [],
                    editable: false,
                    canPublish: false,
                    canRequestPublish: false,
                    canRoster: false,
                    canArchive: false,
                    isSubmissionEvent: false,
                    live: false,
                    activeForm: [],
                },
            },
        };
    }

    const triggers = await listEventTriggers(event.id);
    const form = readSubmissionForm(event);
    const canPublish = ceCan(access, "publish_event");

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, event.title),
            data: {
                ce: resolved.chrome,
                notFound: false,
                event,
                triggers,
                editable: canEditEvent(access, event),
                canPublish,
                canRequestPublish:
                    !canPublish &&
                    tierAtLeast(access.tier, "senior") &&
                    event.state === "DRAFT",
                canRoster: ceCan(access, "change_hosts"),
                canArchive: ceCan(access, "archive_event"),
                isSubmissionEvent: event.type === "SUBMISSION",
                live: !["DRAFT", "SCHEDULED"].includes(event.state),
                activeForm: form.length ? form : [...DEFAULT_SUBMISSION_FORM],
            },
        },
    };
};

export default load;
