import {
    getCommunityImprovementStats,
    listCommunityImprovementEvents,
    listCommunityImprovementSubmissionsForStaff,
    resolveCommunityImprovementAccess,
} from "@/services/CommunityImprovementEventService";
import type { ViewContext, ViewResult } from "../_types";

const EVENT_STATUSES = [
    "DRAFT",
    "SCHEDULED",
    "ACTIVE",
    "PAUSED",
    "ENDED",
    "ARCHIVED",
];
const SUBMISSION_STATUSES = [
    "NEW",
    "UNDER_REVIEW",
    "ACCEPTED",
    "DUPLICATE",
    "REJECTED",
    "IMPLEMENTED",
    "REWARDED",
];
const SUBMISSION_TYPES = [
    "BUG",
    "UI_UX",
    "FEATURE",
    "BALANCE_ECONOMY",
    "TEXT_CONTENT",
    "SECURITY",
    "OTHER",
];
const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

const readEvent = async (userId: string, query: ViewContext["query"]) => {
    const events = await listCommunityImprovementEvents(userId);
    const selectedEventId =
        typeof query.eventId === "string" && query.eventId.trim()
            ? query.eventId.trim()
            : (events[0]?.id ?? null);
    const selectedEvent =
        events.find((event) => event.id === selectedEventId) ??
        events[0] ??
        null;
    const filters = {
        eventId: selectedEvent?.id,
        status: query.status,
        type: query.type,
        severity: query.severity,
        query: query.q,
        limit: 150,
    };
    const [submissions, stats] = await Promise.all([
        selectedEvent
            ? listCommunityImprovementSubmissionsForStaff(userId, filters)
            : Promise.resolve([]),
        selectedEvent
            ? getCommunityImprovementStats(selectedEvent.id).catch(() => null)
            : Promise.resolve(null),
    ]);

    return {
        events: events.map(
            ({ id, name, status, startAt, endAt, rightClickEnabled }) => ({
                id,
                name,
                status,
                startAt,
                endAt,
                rightClickEnabled,
            }),
        ),
        selectedEvent: selectedEvent && {
            id: selectedEvent.id,
            name: selectedEvent.name,
            description: selectedEvent.description,
            status: selectedEvent.status,
            startAt: selectedEvent.startAt,
            endAt: selectedEvent.endAt,
            rightClickEnabled: selectedEvent.rightClickEnabled,
            publicLeaderboardEnabled: selectedEvent.publicLeaderboardEnabled,
            publicRobuxEnabled: selectedEvent.publicRobuxEnabled,
            rewardPoolCredits: selectedEvent.rewardPoolCredits,
            rewardPoolRobux: selectedEvent.rewardPoolRobux,
            rewardPoolVinTokens: selectedEvent.rewardPoolVinTokens,
        },
        selectedEventId,
        submissions: submissions.map((submission) => ({
            id: submission.id,
            title: submission.title,
            currentUrl: submission.currentUrl,
            pagePath: submission.pagePath,
            type: submission.type,
            severity: submission.severity,
            status: submission.status,
            userId: submission.userId,
            displayName: submission.displayName,
            username: submission.username,
            assignedReviewerId: submission.assignedReviewerId,
            duplicateOfId: submission.duplicateOfId,
            internalNotes: submission.internalNotes,
            rewardCreditAmount: submission.rewardCreditAmount,
            rewardVinTokensAmount: submission.rewardVinTokensAmount,
            rewardRobuxAmount: submission.rewardRobuxAmount,
            rewardBadgeIds: submission.rewardBadgeIds,
            rewardTitleIds: submission.rewardTitleIds,
            createdAt: submission.createdAt,
        })),
        stats,
        filters: {
            status: query.status,
            type: query.type,
            severity: query.severity,
            q: query.q,
        },
        eventStatuses: EVENT_STATUSES,
        submissionStatuses: SUBMISSION_STATUSES,
        submissionTypes: SUBMISSION_TYPES,
        severities: SEVERITIES,
    };
};

export type StaffCommunityImprovementsData = Awaited<
    ReturnType<typeof readEvent>
>;

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<StaffCommunityImprovementsData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/staff/community-improvements",
        };
    }
    const { id } = ctx.session.user;
    const access = await resolveCommunityImprovementAccess(id);
    if (!access.canReview) {
        return {
            kind: "error",
            status: 403,
            code: "community_improvements_forbidden",
            message:
                "Community Representative or Administration access required.",
        };
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Community Improvement Event",
                description:
                    "Staff dashboard for the VinDevs Community Improvement Event.",
                navActive: "/staff/community-improvements",
                sessionUser: ctx.sessionUser && {
                    ...ctx.sessionUser,
                    staffAccess: access.snapshot,
                },
                showStaffNav: true,
                staffAccess: access.snapshot,
            },
            data: await readEvent(id, ctx.query),
        },
    };
};
