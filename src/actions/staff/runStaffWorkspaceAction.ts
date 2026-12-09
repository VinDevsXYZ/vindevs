// The /staff/workspace form: leave requests and reviews, quota rules,
// promotions, punishments, evaluations, and the staff assembly (suggestions,
// votes, anonymous reports).
//
// Ported from the POST half of src/routes/staff/workspace.ts in Phase 2 of
// docs/frontend-rebuild-plan.md. One form, one destination: every branch lands
// back on the same tab with a flash message, which is why nothing here returns
// JSON. The leader checks are per-branch and stay exactly where they were.

import { Prisma } from "@/utils/prisma";
import {
    hasAnyDepartmentLeader,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    castVote,
    closePoll,
    createEvaluation,
    createPoll,
    createSuggestion,
    getLeave,
    issuePunishment,
    QUOTA_METRIC_KEYS,
    QUOTA_METRIC_LABELS,
    requestPromotion,
    reviewAnonymousReport,
    reviewLeave,
    reviewPromotion,
    revokePunishment,
    setQuotaRule,
    setSuggestionStatus,
    submitAnonymousReport,
    submitLeave,
    toggleSuggestionUpvote,
    type CompetencyKey,
    type LeaveDecision,
    type QuotaMetric,
    type QuotaPeriod,
    type StaffPunishmentSeverity,
    type StaffPunishmentType,
} from "@/services/StaffOSService";
import { isDepartmentKey } from "@/utils/staffCommands";
import { resolveActiveStaffGuild } from "@/utils/staffDashboard";
import { logError } from "@/utils/logger";
import { done, type Action } from "../_types";

export const runStaffWorkspaceAction: Action = async (ctx) => {
    const access = await resolveStaffAccessSnapshot(ctx.session.user.id);
    const isStaff = access.isSuperuser || access.departments.length > 0;
    // Not a 403 page: a signed-in non-staff visitor is sent back to the
    // workspace, which shows them what it shows anyone without a department.
    if (!isStaff) return done("/staff/workspace");
    const isLeader = access.isSuperuser || hasAnyDepartmentLeader(access);

    const active = await resolveActiveStaffGuild(
        ctx.session.user.id,
        typeof ctx.body.guild === "string" ? ctx.body.guild : null,
        access,
    );
    const guildId = active.guildId;
    const tab = typeof ctx.body.tab === "string" ? ctx.body.tab : "overview";
    const userParam =
        typeof ctx.body.user === "string" ? ctx.body.user.trim() : "";
    const action = ctx.body.action;

    // Every outcome of this form is the same page again with a flash on it,
    // success and refusal alike, so there is one destination builder rather
    // than a redirect per branch.
    const back = (flash: string) => {
        const params = new URLSearchParams({ guild: guildId, tab });
        if (userParam) params.set("user", userParam);
        if (flash) params.set("flash", flash);
        return done(`/staff/workspace?${params.toString()}`);
    };

    const parseDate = (value: unknown): Date | null => {
        if (typeof value !== "string") return null;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
        if (!m) return null;
        const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
        return Number.isNaN(d.getTime()) ? null : d;
    };

    try {
        if (action === "leave_submit") {
            const reason = String(ctx.body.reason ?? "").trim();
            const start = parseDate(ctx.body.start);
            const end = parseDate(ctx.body.end);
            const departmentRaw = String(ctx.body.department ?? "").trim();
            const department =
                departmentRaw && isDepartmentKey(departmentRaw)
                    ? departmentRaw
                    : null;
            if (!reason || !start || !end || end <= start)
                return back("Invalid leave request, check dates and reason.");
            await submitLeave({
                userId: ctx.session.user.id,
                guildId,
                department,
                reason,
                startDate: start,
                endDate: end,
                emergency: ctx.body.emergency === "1",
            });
            return back("Leave request submitted for review.");
        }

        if (action === "leave_review") {
            if (!isLeader) return back("Only leaders can review leaves.");
            const leaveId = String(ctx.body.leaveId ?? "");
            const decision = String(ctx.body.decision ?? "") as LeaveDecision;
            const note = String(ctx.body.note ?? "").trim() || undefined;
            if (!["approve", "reject", "request_info"].includes(decision))
                return back("Unknown decision.");
            const leave = await getLeave(leaveId);
            if (!leave || leave.guildId !== guildId)
                return back("Leave not found.");
            await reviewLeave(leaveId, ctx.session.user.id, decision, note);
            return back(`Leave marked ${decision}.`);
        }

        if (action === "quota_rule_set") {
            if (!isLeader) return back("Only leaders can set quota rules.");
            const department = String(ctx.body.department ?? "").trim();
            if (!isDepartmentKey(department))
                return back("Unknown department.");
            const metric = String(ctx.body.metric ?? "").trim() as QuotaMetric;
            if (!QUOTA_METRIC_KEYS.includes(metric))
                return back("Unknown quota metric.");
            const target = Number.parseInt(String(ctx.body.target ?? ""), 10);
            if (!Number.isInteger(target) || target < 1 || target > 10_000)
                return back("Target must be a whole number from 1 to 10,000.");
            const period: QuotaPeriod =
                ctx.body.period === "weekly" ? "weekly" : "monthly";
            await setQuotaRule({
                guildId,
                department,
                metric,
                target,
                period,
                actorId: ctx.session.user.id,
            });
            return back(
                `Quota rule saved: ${target} ${QUOTA_METRIC_LABELS[metric].toLowerCase()} per ${period === "weekly" ? "week" : "month"}.`,
            );
        }

        if (action === "promotion_request") {
            const department = String(ctx.body.department ?? "").trim();
            if (!isDepartmentKey(department))
                return back("Unknown department.");
            const outcome = await requestPromotion(
                ctx.session.user.id,
                guildId,
                department,
            );
            return back(
                outcome.ok
                    ? "Promotion request submitted, eligible for review, not guaranteed."
                    : outcome.reason,
            );
        }

        if (action === "promotion_review") {
            if (!isLeader) return back("Only leaders can review promotions.");
            const requestId = String(ctx.body.requestId ?? "");
            const decision = String(ctx.body.decision ?? "");
            const note = String(ctx.body.note ?? "").trim() || undefined;
            if (decision !== "approve" && decision !== "reject")
                return back("Unknown decision.");
            const request = await Prisma.staffPromotionRequest.findUnique({
                where: { id: requestId },
            });
            if (!request || request.guildId !== guildId)
                return back("Request not found.");
            await reviewPromotion(requestId, ctx.session.user.id, decision, note);
            return back(`Promotion ${decision}d.`);
        }

        if (action === "punishment_issue") {
            if (!isLeader) return back("Only leaders can issue punishments.");
            const userId = userParam;
            const type = String(ctx.body.type ?? "") as StaffPunishmentType;
            const reason = String(ctx.body.reason ?? "").trim();
            const severity =
                (String(
                    ctx.body.severity ?? "minor",
                ) as StaffPunishmentSeverity) || "minor";
            const departmentRaw = String(ctx.body.department ?? "").trim();
            const department =
                departmentRaw && isDepartmentKey(departmentRaw)
                    ? departmentRaw
                    : null;
            const vintokens = Number.parseInt(
                String(ctx.body.vintokens ?? "0"),
                10,
            );
            if (!/^\d{5,25}$/.test(userId)) return back("Open a member first.");
            if (
                ![
                    "reminder",
                    "deduction",
                    "strike",
                    "demotion",
                    "removal",
                ].includes(type)
            )
                return back("Unknown punishment type.");
            if (!reason) return back("A reason is required.");
            if (
                type === "deduction" &&
                (!Number.isFinite(vintokens) || vintokens <= 0)
            )
                return back("Provide a positive Vintoken amount.");
            const result = await issuePunishment({
                userId,
                guildId,
                type,
                reason,
                severity,
                issuedBy: ctx.session.user.id,
                department,
                vinTokenAmount: Number.isFinite(vintokens) ? vintokens : 0,
            });
            return back(
                `Issued ${type}.${result.sideEffect ? ` ${result.sideEffect}` : ""}`,
            );
        }

        if (action === "punishment_revoke") {
            if (!isLeader) return back("Only leaders can revoke punishments.");
            const revoked = await revokePunishment(
                String(ctx.body.punishmentId ?? ""),
                ctx.session.user.id,
            );
            return back(revoked ? "Punishment revoked." : "Not found.");
        }

        if (action === "evaluation_create") {
            if (!isLeader) return back("Only leaders can evaluate.");
            const subjectId = userParam;
            if (!/^\d{5,25}$/.test(subjectId))
                return back("Open a member first.");
            if (subjectId === ctx.session.user.id)
                return back("You cannot evaluate yourself.");
            const scoreOf = (key: CompetencyKey) =>
                Number.parseInt(String(ctx.body[`score_${key}`] ?? "0"), 10) ||
                0;
            await createEvaluation({
                subjectId,
                evaluatorId: ctx.session.user.id,
                guildId,
                scores: {
                    reliability: scoreOf("reliability"),
                    communication: scoreOf("communication"),
                    judgment: scoreOf("judgment"),
                    initiative: scoreOf("initiative"),
                    teamwork: scoreOf("teamwork"),
                },
                strengths: String(ctx.body.strengths ?? ""),
                growthAreas: String(ctx.body.growthAreas ?? ""),
                privateNote: String(ctx.body.privateNote ?? ""),
            });
            return back("Evaluation saved.");
        }

        // ── Assembly: suggestions, voting, anonymous reports ──
        if (action === "suggestion_create") {
            const title = String(ctx.body.title ?? "").trim();
            const bodyText = String(ctx.body.body ?? "").trim();
            if (!title || !bodyText) return back("Add a title and details.");
            await createSuggestion({
                guildId,
                authorId: ctx.session.user.id,
                title,
                body: bodyText,
            });
            return back("Suggestion posted.");
        }

        if (action === "suggestion_upvote") {
            await toggleSuggestionUpvote(
                String(ctx.body.suggestionId ?? ""),
                ctx.session.user.id,
            );
            return back("");
        }

        if (action === "suggestion_status") {
            if (!isLeader) return back("Only leaders can update status.");
            await setSuggestionStatus(
                String(ctx.body.suggestionId ?? ""),
                String(ctx.body.status ?? ""),
                ctx.session.user.id,
            );
            return back("Suggestion updated.");
        }

        if (action === "poll_create") {
            if (!isLeader) return back("Only leaders can open a vote.");
            const title = String(ctx.body.title ?? "").trim();
            const options = String(ctx.body.options ?? "")
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean);
            if (!title || options.length < 2)
                return back("Add a question and at least two options.");
            const poll = await createPoll({
                guildId,
                createdBy: ctx.session.user.id,
                title,
                description: String(ctx.body.description ?? "").trim() || null,
                options,
            });
            return back(poll ? "Vote opened." : "Could not open the vote.");
        }

        if (action === "poll_vote") {
            const choice = Number.parseInt(String(ctx.body.choice ?? "-1"), 10);
            const ballot = await castVote(
                String(ctx.body.pollId ?? ""),
                ctx.session.user.id,
                Number.isFinite(choice) ? choice : -1,
            );
            return back(
                ballot ? "Vote counted." : "Could not record your vote.",
            );
        }

        if (action === "poll_close") {
            if (!isLeader) return back("Only leaders can close a vote.");
            await closePoll(String(ctx.body.pollId ?? ""), ctx.session.user.id);
            return back("Vote closed.");
        }

        if (action === "report_submit") {
            const bodyText = String(ctx.body.body ?? "").trim();
            if (!bodyText) return back("Write your report before sending.");
            const categoryRaw = String(ctx.body.category ?? "").trim();
            await submitAnonymousReport({
                guildId,
                body: bodyText,
                category: categoryRaw || null,
                authorId: ctx.session.user.id, // stored privately, never displayed
            });
            return back("Report sent anonymously.");
        }

        if (action === "report_review") {
            if (!isLeader) return back("Only leaders can review reports.");
            await reviewAnonymousReport(
                String(ctx.body.reportId ?? ""),
                String(ctx.body.status ?? ""),
                String(ctx.body.note ?? "").trim() || undefined,
                ctx.session.user.id,
            );
            return back("Report updated.");
        }
    } catch (error) {
        logError("Staff workspace POST failed", error);
        return back("Something went wrong. Please try again.");
    }

    return back("");
};
