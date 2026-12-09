// View model for /staff/network/:applicationId — review one application.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Superuser only.
//
// `open` and `claimedByMe` both gate what the page offers: the decision panel
// only appears while the application is undecided, and the claim button flips
// between claiming and releasing. Claiming is advisory rather than a lock —
// deciding a application someone else holds still works — so the page warns
// instead of blocking, and that distinction is in the model.

import {
    getApplication,
    isUndecidedApplicationStatus,
    listApplicationEvents,
    listApplicationNotes,
    questionsForKind,
} from "@/services/GuildNetworkService";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../../_types";
import { resolveStaffView, staffShell } from "../_staff";

export type NetworkApplicationDetailData = {
    notFound: boolean;
    application: Awaited<ReturnType<typeof getApplication>> | null;
    notes: Awaited<ReturnType<typeof listApplicationNotes>>;
    events: Awaited<ReturnType<typeof listApplicationEvents>>;
    /** The directory listing this application produced, once approved. */
    member: Awaited<ReturnType<typeof Prisma.networkMember.findUnique>> | null;
    /** The questions for this application's kind, paired with its answers. */
    answers: Array<{ key: string; label: string; answer: string }>;
    /** Undecided: the decision panel is only offered while this is true. */
    open: boolean;
    claimedByMe: boolean;
    csrf: string;
};

export const load: ViewLoader<NetworkApplicationDetailData> = async (
    ctx,
): Promise<ViewResult<NetworkApplicationDetailData>> => {
    const resolved = await resolveStaffView(ctx, { superuserOnly: true });
    if (!resolved.ok) return resolved.result;
    const { session } = resolved.context;

    const applicationId = String(ctx.params.applicationId ?? "");
    const application = await getApplication(applicationId);

    const shellFor = (title: string, description?: string) =>
        staffShell(ctx, resolved.context, title, {
            description,
            navActive: "/staff/network",
        });

    if (!application) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: shellFor("Application not found - VinDevs"),
                data: {
                    notFound: true,
                    application: null,
                    notes: [],
                    events: [],
                    member: null,
                    answers: [],
                    open: false,
                    claimedByMe: false,
                    csrf: createCsrfToken(session.id),
                },
            },
        };
    }

    const [notes, events, member] = await Promise.all([
        listApplicationNotes(application.id),
        listApplicationEvents(application.id),
        application.memberId
            ? Prisma.networkMember.findUnique({
                  where: { id: application.memberId },
              })
            : Promise.resolve(null),
    ]);

    const responses = (application.responses ?? {}) as Record<string, string>;

    return {
        kind: "view",
        envelope: {
            shell: shellFor(
                `${application.communityName} - Network review - VinDevs`,
                "Superuser review of a VinDevs network application.",
            ),
            data: {
                notFound: false,
                application,
                notes,
                events,
                member,
                // Unanswered questions are dropped rather than rendered empty.
                answers: questionsForKind(application.kind)
                    .map((question) => ({
                        key: question.key,
                        label: question.label,
                        answer: responses[question.key] ?? "",
                    }))
                    .filter((entry) => Boolean(entry.answer)),
                open: isUndecidedApplicationStatus(application.status),
                claimedByMe: application.claimedById === session.user.id,
                csrf: createCsrfToken(session.id),
            },
        },
    };
};

export default load;
