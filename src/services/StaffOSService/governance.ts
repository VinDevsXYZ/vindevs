import { Prisma } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";

// ── Suggestions ─────────────────────────────────────────────────────────────

export const SUGGESTION_STATUSES = [
    "open",
    "considered",
    "accepted",
    "declined",
] as const;

export const createSuggestion = async (input: {
    guildId: string;
    authorId: string;
    title: string;
    body: string;
}) => {
    const suggestion = await Prisma.staffSuggestion.create({
        data: {
            guildId: input.guildId,
            authorId: input.authorId,
            title: input.title.slice(0, 160),
            body: input.body.slice(0, 2000),
            upvoterIds: [input.authorId],
        },
    });
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.authorId,
        action: "staff_suggestion.create",
        metadata: { suggestionId: suggestion.id, title: suggestion.title },
    });
    return suggestion;
};

export const listSuggestions = (guildId: string) =>
    Prisma.staffSuggestion.findMany({
        where: { guildId },
        orderBy: { createdAt: "desc" },
        take: 100,
    });

/** Toggles the actor's upvote on a suggestion. */
export const toggleSuggestionUpvote = async (
    suggestionId: string,
    userId: string
) => {
    const suggestion = await Prisma.staffSuggestion.findUnique({
        where: { id: suggestionId },
    });
    if (!suggestion) return null;
    const has = suggestion.upvoterIds.includes(userId);
    const upvoterIds = has
        ? suggestion.upvoterIds.filter((id) => id !== userId)
        : [...suggestion.upvoterIds, userId];
    return Prisma.staffSuggestion.update({
        where: { id: suggestionId },
        data: { upvoterIds },
    });
};

export const setSuggestionStatus = async (
    suggestionId: string,
    status: string,
    actorId: string
) => {
    if (!SUGGESTION_STATUSES.includes(status as (typeof SUGGESTION_STATUSES)[number])) {
        return null;
    }
    const suggestion = await Prisma.staffSuggestion.findUnique({
        where: { id: suggestionId },
    });
    if (!suggestion) return null;
    const updated = await Prisma.staffSuggestion.update({
        where: { id: suggestionId },
        data: { status },
    });
    await writeStaffAudit({
        guildId: suggestion.guildId,
        actorId,
        action: "staff_suggestion.status",
        metadata: { suggestionId, status },
    });
    return updated;
};

// ── Polls (quarterly voting / any staff vote) ───────────────────────────────

export const createPoll = async (input: {
    guildId: string;
    createdBy: string;
    title: string;
    description?: string | null;
    options: string[];
    closesAt?: Date | null;
}) => {
    const options = input.options
        .map((option) => option.trim())
        .filter(Boolean)
        .slice(0, 12);
    if (options.length < 2) return null;
    const poll = await Prisma.staffPoll.create({
        data: {
            guildId: input.guildId,
            createdBy: input.createdBy,
            title: input.title.slice(0, 200),
            description: input.description?.slice(0, 1000) || null,
            options,
            closesAt: input.closesAt ?? null,
        },
    });
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.createdBy,
        action: "staff_poll.create",
        metadata: { pollId: poll.id, title: poll.title },
    });
    return poll;
};

export const listPolls = (guildId: string) =>
    Prisma.staffPoll.findMany({
        where: { guildId },
        orderBy: { createdAt: "desc" },
        take: 50,
    });

export const castVote = async (
    pollId: string,
    userId: string,
    choice: number
) => {
    const poll = await Prisma.staffPoll.findUnique({ where: { id: pollId } });
    if (!poll || poll.status !== "open") return null;
    if (choice < 0 || choice >= poll.options.length) return null;
    // One ballot per user; updating re-uses the unique (pollId,userId).
    const existing = await Prisma.staffPollBallot.findFirst({
        where: { pollId, userId },
    });
    if (existing) {
        return Prisma.staffPollBallot.update({
            where: { id: existing.id },
            data: { choice },
        });
    }
    return Prisma.staffPollBallot.create({
        data: { pollId, userId, choice },
    });
};

export const closePoll = async (pollId: string, actorId: string) => {
    const poll = await Prisma.staffPoll.findUnique({ where: { id: pollId } });
    if (!poll) return null;
    const updated = await Prisma.staffPoll.update({
        where: { id: pollId },
        data: { status: "closed" },
    });
    await writeStaffAudit({
        guildId: poll.guildId,
        actorId,
        action: "staff_poll.close",
        metadata: { pollId },
    });
    return updated;
};

export type PollResult = {
    counts: number[];
    total: number;
    myChoice: number | null;
};

export const getPollResults = async (
    pollId: string,
    optionCount: number,
    userId: string
): Promise<PollResult> => {
    const ballots = await Prisma.staffPollBallot
        .findMany({ where: { pollId }, select: { userId: true, choice: true } })
        .catch(() => [] as { userId: string; choice: number }[]);
    const counts = new Array(optionCount).fill(0);
    let myChoice: number | null = null;
    for (const ballot of ballots) {
        if (ballot.choice >= 0 && ballot.choice < optionCount) {
            counts[ballot.choice] += 1;
        }
        if (ballot.userId === userId) myChoice = ballot.choice;
    }
    return { counts, total: ballots.length, myChoice };
};

// ── Anonymous reports ───────────────────────────────────────────────────────

export const REPORT_CATEGORIES = [
    "leadership_concern",
    "peer_conduct",
    "process_issue",
    "safety",
    "other",
] as const;

export const REPORT_CATEGORY_LABELS: Record<string, string> = {
    leadership_concern: "Leadership concern",
    peer_conduct: "Peer conduct",
    process_issue: "Process issue",
    safety: "Safety",
    other: "Other",
};

export const submitAnonymousReport = async (input: {
    guildId: string;
    body: string;
    category?: string | null;
    authorId?: string | null;
}) => {
    const report = await Prisma.staffAnonymousReport.create({
        data: {
            guildId: input.guildId,
            body: input.body.slice(0, 2000),
            category: input.category ?? null,
            // Stored privately for abuse handling; never returned to any UI.
            authorId: input.authorId ?? null,
        },
    });
    // Audited WITHOUT the author, to preserve anonymity in the trail.
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: "anonymous",
        action: "staff_report.submit",
        metadata: { reportId: report.id, category: report.category },
    });
    return report;
};

/** Leader view, explicitly strips authorId so identity never leaks. */
export const listAnonymousReports = async (guildId: string) => {
    const reports = await Prisma.staffAnonymousReport.findMany({
        where: { guildId },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
            id: true,
            category: true,
            body: true,
            status: true,
            reviewNote: true,
            createdAt: true,
        },
    });
    return reports;
};

export const reviewAnonymousReport = async (
    reportId: string,
    status: string,
    note: string | undefined,
    actorId: string
) => {
    if (!["open", "reviewing", "resolved"].includes(status)) return null;
    const report = await Prisma.staffAnonymousReport.findUnique({
        where: { id: reportId },
        select: { guildId: true },
    });
    if (!report) return null;
    const updated = await Prisma.staffAnonymousReport.update({
        where: { id: reportId },
        data: { status, reviewNote: note ?? null, reviewedBy: actorId },
    });
    await writeStaffAudit({
        guildId: report.guildId,
        actorId,
        action: "staff_report.review",
        metadata: { reportId, status },
    });
    return updated;
};
