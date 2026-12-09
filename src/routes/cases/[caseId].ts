import type { Request, Response } from "express";
import { renderPage, escapeHtml } from "@/utils/render";
import { Prisma } from "@/utils/prisma";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import { fetchCaseForUser } from "@/services/CaseService";
import { fetchRobloxProfile } from "@/services/secondProfileService/modules/fetchRobloxProfile";
import {
    decodeMiddlemanMessageContent,
} from "@/services/MiddlemanService/messagePayload";
import { resolveMiddlemanAttachmentUrl } from "@/services/MiddlemanService/attachments";
import { UI_ICONS } from "@/utils/streamlineIcons";
import {
    computeUserReputation,
    type MiddlemanReputation,
} from "@/services/MiddlemanService/reputation";
import { computeDealHealth } from "@/services/MiddlemanService/dealHealth";
import {
    listMilestones,
    summarizeMilestones,
    serializeMilestone,
    MILESTONE_STATUS_LABELS,
    type MiddlemanMilestoneStatus,
    type SerializedMilestone,
} from "@/services/MiddlemanService/milestones";
import {
    listWorkspaceDocs,
    serializeWorkspaceDoc,
    WORKSPACE_DOC_KIND_LABELS,
    type SerializedWorkspaceDoc,
} from "@/services/MiddlemanService/workspaceDocs";
import {
    aggregateReactionsForMessages,
} from "@/services/MiddlemanService/reactions";
import {
    computeRobuxPayout,
    computeGamepassPriceForTargetUsd,
    formatRobux,
    formatPayoutUsd,
    type RobuxPayoutBreakdown,
} from "@/services/MiddlemanService/payout";
import { computeMarketIntelligence } from "@/services/MiddlemanService/intelligence";
import {
    MIDDLEMAN_HOLD_DAYS,
    feeLabelForPercent,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import { getRobloxAutomationStatus } from "@/services/Payments/robloxAutomation";
import { confirmStripeReturnForCase } from "@/services/Payments/stripeReturn";
import {
    DEAL_RAIL,
    deriveDealPresentation,
    expireOfferIfDue,
    getDealStage,
    isDealCase,
    resolveChatPosting,
} from "@/services/MiddlemanService/dealFlow";
import {
    isFocusedDealStage,
    renderDealStagePage,
    PROTECTED_DEAL_ASSET_VERSION,
} from "./_dealStages";
import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    ROLE_LABELS,
    escapeAttr,
    fileExtensionLabel,
    formatBytes,
    initials,
    renderAvatar,
    renderCaseMessage,
    resolveMessageBlockMedia,
    type CaseAuthor,
} from "@/utils/caseMessageMarkup";
import { listCasesForUser } from "@/services/CaseService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { renderWorkspaceOs } from "@/routes/workspaces/_shell";
import {
    listMiddlemanTasks,
    serializeMiddlemanTask,
    type MiddlemanTaskRecord,
} from "@/services/MiddlemanService/tasks";

const formatDate = (value: Date | string | null | undefined) =>
    value ? new Date(value).toLocaleString("en-US") : "Not set";

// Message rows show time only, the feed's day separators carry the date.
const ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 11 12 4l8 7M6 10v9h12v-9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    deals: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 7h14v12H5z" stroke="currentColor" stroke-width="1.7"/><path d="M9 7V5h6v2M9 12h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    market: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 9h16l-1 10H5L4 9ZM8 9V6a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    messages:
        '<svg viewBox="0 0 24 24" fill="none"><path d="M4 5h16v11H8l-4 3V5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    payments:
        '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M3 10h18" stroke="currentColor" stroke-width="1.7"/></svg>',
    templates:
        '<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M4 9h16M9 9v11" stroke="currentColor" stroke-width="1.7"/></svg>',
    reports:
        '<svg viewBox="0 0 24 24" fill="none"><path d="M5 19V5M5 19h14M9 15v-4M13 15V8M17 15v-6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    settings:
        '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3.2" stroke="currentColor" stroke-width="1.7"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3 5 6v5c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6l-7-3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m9 12 2 2 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="1.7"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
};

/* ---------- tabs ----------
 * One generator so every tab carries the full set of tab semantics. Hand-written
 * buttons had role="tab" and nothing else: no aria-controls, no owning panel,
 * no roving tabindex, and role="tablist" sat on a <nav>, which is a role
 * conflict. tabPanelAttrs() stamps the other half of the relationship. */
type DealTab = {
    key: string;
    label: string;
    badge?: string;
    badgeAttr?: string;
    badgeClass?: string;
};

const tabId = (key: string) => `dealtab-${key}`;
const tabPanelId = (key: string) => `dealpanel-${key}`;

const renderTabList = (tabs: DealTab[]) => `
                <div class="deal-tabs" role="tablist" aria-label="Deal sections">
                    ${tabs
                        .map((tab, index) => {
                            const active = index === 0;
                            const badge = tab.badge
                                ? `<i${tab.badgeAttr ? ` ${tab.badgeAttr}` : ""}${tab.badgeClass ? ` class="${tab.badgeClass}"` : ""}>${escapeHtml(tab.badge)}</i>`
                                : "";
                            return `<button class="deal-tab${active ? " is-active" : ""}" type="button" role="tab" id="${tabId(tab.key)}" aria-controls="${tabPanelId(tab.key)}" aria-selected="${active ? "true" : "false"}" tabindex="${active ? "0" : "-1"}" data-tab="${escapeAttr(tab.key)}">${escapeHtml(tab.label)}${badge ? ` ${badge}` : ""}</button>`;
                        })
                        .join("\n                    ")}
                </div>`;

const tabPanelAttrs = (key: string) =>
    `id="${tabPanelId(key)}" role="tabpanel" tabindex="0" aria-labelledby="${tabId(key)}" data-tab-panel="${key}"`;

const compactUsd = (value: number) => {
    if (value >= 1000)
        return `$${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
    return `$${Math.round(value).toLocaleString("en-US")}`;
};

const renderPartyCard = (
    side: "client" | "developer",
    user: CaseAuthor,
    rep: MiddlemanReputation,
) => {
    const roleLabel = side === "client" ? "Client" : "Developer";
    // Nothing here may imply a check the platform never ran. This card used to
    // print "✓ Verified member" for anyone with a completed deal and
    // "✓ Identity linked" for anyone who had been rated, neither is a
    // verification, plus "100% success" for brand-new users, because the
    // reputation helper returns 100 when nothing has resolved yet.
    const resolvedDeals = rep.completedDeals + rep.openDisputes;
    const badges: string[] = [
        rep.completedDeals > 0
            ? `<span class="deal-verify-pill">${rep.completedDeals} completed deal${rep.completedDeals === 1 ? "" : "s"}</span>`
            : '<span class="deal-verify-pill is-new">No completed deals</span>',
    ];
    if (resolvedDeals > 0) {
        badges.push(
            `<span class="deal-verify-pill">${rep.successRate}% dispute-free</span>`,
        );
    }
    if (rep.openDisputes > 0) {
        badges.push(
            `<span class="deal-verify-pill is-warn">${rep.openDisputes} open dispute${rep.openDisputes === 1 ? "" : "s"}</span>`,
        );
    }
    // The rating and tenure line only claims what the record holds: an unrated
    // party says so rather than rendering an empty five-moon row reading 0.0.
    const ratingCell = rep.ratingCount
        ? `<span class="deal-rating"><b>${rep.avgRating.toFixed(1)}</b><small>from ${rep.ratingCount} rating${rep.ratingCount === 1 ? "" : "s"}</small></span>`
        : `<span class="deal-rating is-empty">Not rated yet</span>`;
    return `
        <article class="deal-party deal-party-${side}">
            <span class="deal-party-avatar">${renderAvatar(user)}</span>
            <div class="deal-party-main">
                <div class="deal-party-name u-row-8-2"><strong>${escapeHtml(user.username)}</strong><span class="deal-role-badge deal-role-${side}">${roleLabel}</span></div>
                <div class="deal-party-stats">
                    ${ratingCell}
                    <span><b>${compactUsd(rep.totalVolumeUsd)}</b> volume</span>
                    <span>${rep.yearsOnPlatform}y on VinDevs</span>
                </div>
                <div class="deal-party-badges">${badges.join("")}</div>
            </div>
        </article>`;
};

type ViewerRoleFlags = {
    isClient: boolean;
    isDeveloper: boolean;
    isAdmin: boolean;
};
type RobloxDealProfile = {
    id: string;
    username: string | null;
    displayName: string | null;
    avatarUrl: string;
} | null;

const robloxAvatarUrl = (robloxId: string) =>
    `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(robloxId)}&width=150&height=150&format=png`;

const resolveRobloxDealProfile = async (
    discordId: string,
): Promise<RobloxDealProfile> => {
    const profile = await Prisma.userProfile
        .findUnique({
            where: { discordId },
            select: { robloxId: true },
        })
        .catch(() => null);
    const robloxId = profile?.robloxId?.trim();
    if (!robloxId) return null;
    const roblox = await fetchRobloxProfile(robloxId).catch(() => null);
    const safe = roblox as any;
    return {
        id: robloxId,
        username: safe?.username ?? safe?.name ?? null,
        displayName: safe?.displayName ?? safe?.username ?? safe?.name ?? null,
        avatarUrl: robloxAvatarUrl(robloxId),
    };
};

const fmtShortDate = (iso: string | null | undefined) => {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

const milestoneAmountLabel = (milestone: SerializedMilestone) =>
    milestone.amountRobux
        ? `${milestone.amountRobux.toLocaleString("en-US")} Robux`
        : milestone.amountUsd != null
          ? `$${milestone.amountUsd.toLocaleString("en-US")}`
          : "Amount TBD";

/** Uber-style review strip: Funded -> Submitted -> Review verdict -> Released. */
const renderMilestoneTimeline = (milestone: SerializedMilestone) => {
    const beyondFunded = ["SUBMITTED", "IN_REVIEW", "RELEASED"].includes(
        milestone.status,
    );
    const steps: { label: string; date: string; done: boolean; tone?: string }[] = [
        {
            label: "Funded",
            date: fmtShortDate(milestone.fundedAt),
            done: Boolean(milestone.fundedAt) || beyondFunded,
        },
        {
            label: "Submitted",
            date: fmtShortDate(milestone.submittedAt),
            done: Boolean(milestone.submittedAt),
        },
        milestone.reviewOutcome === "approved"
            ? {
                  label: "Approved",
                  date: fmtShortDate(milestone.reviewedAt),
                  done: true,
                  tone: "ok",
              }
            : milestone.reviewOutcome === "needs_work"
              ? {
                    label: "Changes requested",
                    date: fmtShortDate(milestone.reviewedAt),
                    done: true,
                    tone: "warn",
                }
              : { label: "Review", date: "", done: false },
        {
            label: "Released",
            date: fmtShortDate(milestone.releasedAt),
            done: milestone.status === "RELEASED",
        },
    ];
    const firstPending = steps.findIndex((step) => !step.done);
    const items = steps
        .map((step, index) => {
            const state = step.done
                ? "is-done"
                : index === firstPending && milestone.status !== "CANCELLED"
                  ? "is-current"
                  : "is-pending";
            const tone = step.tone ? ` is-${step.tone}` : "";
            return `<li class="deal-ms-step ${state}${tone}"><b>${escapeHtml(step.label)}</b>${step.date ? `<span>${escapeHtml(step.date)}</span>` : ""}</li>`;
        })
        .join("");
    return `<ol class="deal-ms-timeline">${items}</ol>`;
};

const renderMilestoneQuotes = (milestone: SerializedMilestone) => {
    const blocks: string[] = [];
    if (milestone.submissionNote || milestone.submissionUrl) {
        blocks.push(`
            <blockquote class="deal-ms-quote is-submission">
                <span>Delivery note${milestone.submittedAt ? ` - ${escapeHtml(fmtShortDate(milestone.submittedAt))}` : ""}</span>
                ${milestone.submissionNote ? `<p>${escapeHtml(milestone.submissionNote)}</p>` : ""}
                ${milestone.submissionUrl ? `<a href="${escapeAttr(milestone.submissionUrl)}" target="_blank" rel="noopener noreferrer">Open delivery link</a>` : ""}
            </blockquote>`);
    }
    if (milestone.reviewComment) {
        const needsWork = milestone.reviewOutcome === "needs_work";
        blocks.push(`
            <blockquote class="deal-ms-quote is-review${needsWork ? " is-needs-work" : ""}">
                <span>${needsWork ? "Client review - needs work" : "Client review"}${milestone.reviewedAt ? ` - ${escapeHtml(fmtShortDate(milestone.reviewedAt))}` : ""}</span>
                <p>${escapeHtml(milestone.reviewComment)}</p>
            </blockquote>`);
    }
    return blocks.join("");
};

const renderMilestoneActionsV2 = (
    milestone: SerializedMilestone,
    flags: ViewerRoleFlags,
    dealFlowCase = false,
) => {
    const actions: string[] = [];
    if (dealFlowCase) {
        // Protected Deal cases: escrow moves through the deal flow; milestones
        // are a planning tool only.
        return "";
    }
    if (milestone.status === "PENDING" && (flags.isClient || flags.isAdmin)) {
        actions.push(
            `<button class="deal-mini-btn is-primary" type="button" data-ms-transition="FUNDED">Fund escrow</button>`,
        );
    }
    if (milestone.status === "FUNDED" && (flags.isDeveloper || flags.isAdmin)) {
        actions.push(
            `<button class="deal-mini-btn is-primary" type="button" data-ms-open-submit>Submit for review</button>`,
        );
    }
    if (
        (milestone.status === "SUBMITTED" || milestone.status === "IN_REVIEW") &&
        (flags.isClient || flags.isAdmin)
    ) {
        actions.push(
            `<button class="deal-mini-btn is-primary" type="button" data-ms-approve>Approve &amp; release</button>`,
            `<button class="deal-mini-btn" type="button" data-ms-open-review>Request changes</button>`,
        );
    }
    if (
        flags.isAdmin &&
        milestone.status !== "RELEASED" &&
        milestone.status !== "CANCELLED"
    ) {
        actions.push(
            `<button class="deal-mini-btn is-danger" type="button" data-ms-transition="CANCELLED">Cancel</button>`,
        );
    }
    return actions.join("");
};

const renderMilestoneCard = (
    milestone: SerializedMilestone,
    flags: ViewerRoleFlags,
    options: {
        dealFlowCase?: boolean;
        displayIndex: number;
        isFinal: boolean;
        releasedMilestones: SerializedMilestone[];
    },
) => {
    const status = milestone.status as MiddlemanMilestoneStatus;
    const statusLabel = MILESTONE_STATUS_LABELS[status] ?? milestone.status;
    const due = milestone.dueAt
        ? `Due ${new Date(milestone.dueAt).toLocaleDateString("en-US")}`
        : "No due date";
    const submitForm =
        status === "FUNDED" && (flags.isDeveloper || flags.isAdmin)
            ? `
            <form class="deal-ms-inline-form" data-ms-submit-form hidden>
                <textarea data-ms-note rows="3" maxlength="2000" placeholder="What did you deliver? Where should the client look first?"></textarea>
                <input data-ms-url type="url" maxlength="500" placeholder="Delivery link (optional)" />
                <div class="deal-ms-inline-actions">
                    <button class="deal-mini-btn" type="button" data-ms-cancel-form>Cancel</button>
                    <button class="deal-mini-btn is-primary" type="submit">Submit for review</button>
                </div>
            </form>`
            : "";
    const reviewForm =
        (status === "SUBMITTED" || status === "IN_REVIEW") &&
        (flags.isClient || flags.isAdmin)
            ? `
            <form class="deal-ms-inline-form" data-ms-review-form hidden>
                <textarea data-ms-comment rows="3" maxlength="2000" placeholder="What needs work before you can approve this?" required></textarea>
                <div class="deal-ms-inline-actions">
                    <button class="deal-mini-btn" type="button" data-ms-cancel-form>Cancel</button>
                    <button class="deal-mini-btn is-danger" type="submit">Request changes</button>
                </div>
            </form>`
            : "";
    const finalSummary = options.isFinal
        ? `
        <div class="deal-ms-final-summary">
            <span class="deal-ms-final-summary-label">Released so far</span>
            ${
                options.releasedMilestones.length
                    ? `<ul>${options.releasedMilestones
                          .map(
                              (released) =>
                                  `<li><b>${escapeHtml(released.title)}</b><span>${escapeHtml(milestoneAmountLabel(released))}${released.releasedAt ? ` - ${escapeHtml(fmtShortDate(released.releasedAt))}` : ""}</span></li>`,
                          )
                          .join("")}</ul>`
                    : `<p>No milestones released yet. Everything above must be approved before the final handover.</p>`
            }
        </div>`
        : "";
    return `
        <article class="deal-milestone deal-ms-card${options.isFinal ? " is-final" : ""}" data-ms-card data-ms-id="${escapeAttr(milestone.id)}" data-ms-status="${escapeAttr(status)}">
            <div class="deal-milestone-head">
                <span class="deal-milestone-index${options.isFinal ? " is-final" : ""}">${options.isFinal ? "★" : options.displayIndex}</span>
                <div class="deal-milestone-copy">
                    <strong>${escapeHtml(milestone.title)}${options.isFinal ? ` <span class="deal-ms-final-tag">Final delivery</span>` : ""}</strong>
                    ${milestone.description ? `<p>${escapeHtml(milestone.description)}</p>` : ""}
                </div>
                <span class="deal-milestone-status" data-status="${escapeAttr(status)}">${escapeHtml(statusLabel)}</span>
            </div>
            ${renderMilestoneTimeline(milestone)}
            ${renderMilestoneQuotes(milestone)}
            <div class="deal-milestone-foot">
                <span class="deal-milestone-amount">${escapeHtml(milestoneAmountLabel(milestone))}</span>
                <span class="deal-milestone-due">${escapeHtml(due)}</span>
                <div class="deal-milestone-actions" data-ms-actions>${renderMilestoneActionsV2(milestone, flags, Boolean(options.dealFlowCase))}</div>
            </div>
            ${submitForm}
            ${reviewForm}
            ${finalSummary}
        </article>`;
};

/** Order milestones so the final-delivery card always closes the list. */
const orderMilestonesForDisplay = (milestones: SerializedMilestone[]) => {
    if (!milestones.length)
        return { ordered: [] as SerializedMilestone[], finalId: null as string | null };
    const finalId =
        milestones.find((milestone) => milestone.isFinalDelivery)?.id ??
        milestones[milestones.length - 1].id;
    const ordered = [
        ...milestones.filter((milestone) => milestone.id !== finalId),
        ...milestones.filter((milestone) => milestone.id === finalId),
    ];
    return { ordered, finalId };
};

const renderTimelineItem = (
    label: string,
    value: string,
    state: "done" | "active" | "pending",
) =>
    `<li class="deal-timeline-item is-${state}"><span class="deal-timeline-dot"></span><div><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value)}</span></div></li>`;

const renderPayoutBreakdown = (b: RobuxPayoutBreakdown) => `
    <div class="deal-payout">
        <div class="deal-payout-head">
            <div><span>Gamepass charge</span><strong>${escapeHtml(formatRobux(b.grossRobux))}</strong></div>
            <div class="deal-payout-net"><span>Developer nets</span><strong>${escapeHtml(formatPayoutUsd(b.netUsd))}</strong><small>${escapeHtml(formatRobux(b.netRobux))} after fees</small></div>
        </div>
        <ul class="deal-payout-rows">
            <li><span>Gamepass price</span><b>${escapeHtml(formatRobux(b.grossRobux))}</b></li>
            <li class="is-cut"><span>Roblox marketplace tax (${b.robloxFeePercent}%)</span><b>− ${escapeHtml(formatRobux(b.robloxFeeRobux))}</b></li>
            <li class="is-cut"><span>VinDevs fee (${b.vinDevsFeePercent}%)</span><b>− ${escapeHtml(formatRobux(b.vinDevsFeeRobux))}</b></li>
            <li class="is-net"><span>Net to developer</span><b>${escapeHtml(formatRobux(b.netRobux))}</b></li>
            <li><span>DevEx rate</span><b>$${b.devexRate.toFixed(4)} / R$</b></li>
            <li class="is-net"><span>Net cash-out</span><b>${escapeHtml(formatPayoutUsd(b.netUsd))}</b></li>
        </ul>
        <div class="deal-payout-bar" role="img" aria-label="Developer keeps ${b.takeHomePercent}% of the charge">
            <span class="deal-payout-bar-net" style="width:${b.takeHomePercent}%"></span>
        </div>
        <p class="deal-payout-note">Developer keeps <b>${b.takeHomePercent}%</b> of the gamepass charge after Roblox tax and the VinDevs fee. Robux payouts route through the gated VinDevs group payout flow.</p>
    </div>`;

/* ---------- task board (grouped by status) ---------- */

type SerializedDealTask = ReturnType<typeof serializeMiddlemanTask>;

const TASK_COLUMNS: { key: "todo" | "doing" | "done"; label: string }[] = [
    { key: "todo", label: "To do" },
    { key: "doing", label: "In progress" },
    { key: "done", label: "Done" },
];

const TASK_ASSIGNEE_LABELS: Record<string, string> = {
    client: "Client",
    developer: "Developer",
    both: "Both",
};

const TASK_ADVANCE: Record<string, { next: string; label: string; primary: boolean }> = {
    todo: { next: "doing", label: "Start", primary: false },
    doing: { next: "done", label: "Mark done", primary: true },
    done: { next: "todo", label: "Reopen", primary: false },
};

const isTaskOverdue = (task: SerializedDealTask) =>
    Boolean(task.dueAt) &&
    task.status !== "done" &&
    new Date(task.dueAt as string).getTime() < Date.now();

const renderTaskCard = (
    task: SerializedDealTask,
    flags: ViewerRoleFlags,
    viewerId: string,
) => {
    const canDelete = task.createdById === viewerId || flags.isAdmin;
    const canAdvance = flags.isClient || flags.isDeveloper || flags.isAdmin;
    const advance = TASK_ADVANCE[task.status] ?? TASK_ADVANCE.todo;
    const chips = [
        `<span class="deal-task-chip is-assignee is-assignee-${escapeAttr(task.assignee)}">${escapeHtml(TASK_ASSIGNEE_LABELS[task.assignee] ?? "Both")}</span>`,
        task.dueAt
            ? `<span class="deal-task-chip is-due${isTaskOverdue(task) ? " is-overdue" : ""}">${isTaskOverdue(task) ? "Overdue - " : "Due "}${escapeHtml(fmtShortDate(task.dueAt))}</span>`
            : "",
        task.priority !== "normal"
            ? `<span class="deal-task-chip is-priority-${escapeAttr(task.priority)}">${escapeHtml(task.priority)}</span>`
            : "",
    ]
        .filter(Boolean)
        .join("");
    return `
        <article class="deal-task-card${task.status === "done" ? " is-done" : ""}" data-task-card data-task-id="${escapeAttr(task.id)}" data-task-status="${escapeAttr(task.status)}">
            <div class="deal-task-card-top">
                <strong class="deal-task-card-title">${escapeHtml(task.title)}</strong>
                ${canDelete ? `<button class="deal-task-del" type="button" data-task-delete aria-label="Delete task">×</button>` : ""}
            </div>
            ${task.description ? `<p class="deal-task-card-desc">${escapeHtml(task.description)}</p>` : ""}
            <div class="deal-task-card-meta">${chips}</div>
            ${canAdvance ? `<div class="deal-task-card-actions"><button class="deal-mini-btn${advance.primary ? " is-primary" : ""}" type="button" data-task-advance data-next="${escapeAttr(advance.next)}">${escapeHtml(advance.label)}</button></div>` : ""}
        </article>`;
};

const renderTaskBoard = (
    tasks: SerializedDealTask[],
    flags: ViewerRoleFlags,
    viewerId: string,
) =>
    TASK_COLUMNS.map((column) => {
        const items = tasks.filter((task) => task.status === column.key);
        const cards = items.length
            ? items.map((task) => renderTaskCard(task, flags, viewerId)).join("")
            : `<div class="deal-task-col-empty">Nothing here yet</div>`;
        return `
            <div class="deal-task-col" data-task-col="${column.key}">
                <div class="deal-task-col-head"><b>${column.label}</b><i data-task-col-count>${items.length}</i></div>
                <div class="deal-task-col-list" data-task-col-list="${column.key}">${cards}</div>
            </div>`;
    }).join("");

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.redirect(
            `/login/start?redirect=${encodeURIComponent(req.originalUrl || "/cases")}`,
        );
    }

    const caseId =
        typeof req.params.caseId === "string" ? req.params.caseId : "";
    const caseRecord = await fetchCaseForUser(caseId, session.user.id);
    if (!caseRecord) {
        return res.status(404).send(
            renderPage({
                title: "Deal not found",
                description: "This deal does not exist or is not shared with you.",
                navActive: "/cases",
                seo: { robots: "noindex, nofollow" },
                sessionUser: buildSessionUser(session),
                body: `<section class="panel"><h1>Deal not found</h1><p>This deal does not exist, or it is not shared with your account.</p><a class="apply-button" href="/workspaces">Back to workspaces</a></section>`,
            }),
        );
    }

    const viewerId = session.user.id;

    // Returning from Stripe. The redirect is not payment proof, so this
    // re-retrieves the session from Stripe and fulfills only on Stripe's own
    // payment_status. Without this the money is collected while the case still
    // reads "awaiting payment", which is how one case collected two charges:
    // it looked unpaid, so a second checkout link was issued.
    const stripeReturn = await confirmStripeReturnForCase({
        query: req.query,
        caseRecord,
        viewerId,
    });
    if (stripeReturn.status === "funded") {
        const refreshed = await fetchCaseForUser(caseId, viewerId);
        if (refreshed) Object.assign(caseRecord, refreshed);
    }

    // Protected Deal flow: pre-workspace stages (offer, agreement/funding) and
    // terminal stages render a focused one-decision screen instead of the full
    // workspace. ?view=room opens the raw transcript (read-only when frozen).
    if (isDealCase(caseRecord)) {
        if (await expireOfferIfDue(caseRecord as never)) {
            const refreshed = await fetchCaseForUser(caseId, viewerId);
            if (refreshed) Object.assign(caseRecord, refreshed);
        }
        const stage = getDealStage(caseRecord);
        if (isFocusedDealStage(stage) && req.query.view !== "room") {
            return res.send(
                await renderDealStagePage({
                    caseRecord,
                    viewerId,
                    sessionUser: buildSessionUser(session),
                    csrfToken: createCsrfToken(session.id),
                }),
            );
        }
    }
    const dealPresentation = deriveDealPresentation(caseRecord);
    const dealStageKey = getDealStage(caseRecord);

    const viewer = caseRecord.messageAuthors.get(viewerId) ?? {
        username: buildSessionUser(session)?.username ?? "You",
        avatarUrl: buildSessionUser(session)?.avatarUrl ?? null,
    };
    const viewerRole =
        caseRecord.developerId === viewerId
            ? "DEVELOPER"
            : caseRecord.clientId === viewerId
              ? "CLIENT"
              : "MIDDLEMAN";
    const roleFlags: ViewerRoleFlags = {
        isClient: caseRecord.clientId === viewerId,
        isDeveloper: caseRecord.developerId === viewerId,
        isAdmin: viewerRole === "MIDDLEMAN",
    };

    const decoded = caseRecord.messages.map((message) => ({
        message,
        payload: decodeMiddlemanMessageContent(message.content),
    }));
    const reactionsByMessage = await aggregateReactionsForMessages(
        caseRecord.messages.map((message) => message.id),
        viewerId,
    );
    const [
        clientRep,
        developerRep,
        milestones,
        rawTasks,
        developerRoblox,
        rawWorkspaceDocs,
    ] = await Promise.all([
        computeUserReputation(caseRecord.clientId),
        computeUserReputation(caseRecord.developerId),
        listMilestones(caseRecord.id),
        listMiddlemanTasks(caseRecord.id),
        resolveRobloxDealProfile(caseRecord.developerId),
        listWorkspaceDocs(caseRecord.id),
    ]);
    const viewerRep = roleFlags.isDeveloper
        ? developerRep
        : roleFlags.isClient
          ? clientRep
          : await computeUserReputation(viewerId);
    const milestoneSummary = summarizeMilestones(milestones);
    const health = computeDealHealth({
        caseRecord: {
            status: caseRecord.status,
            paymentStatus: caseRecord.paymentStatus,
            createdAt: caseRecord.createdAt,
            updatedAt: caseRecord.updatedAt,
            clientId: caseRecord.clientId,
            developerId: caseRecord.developerId,
            dealStage: caseRecord.dealStage,
        } as never,
        messages: caseRecord.messages.map((message) => ({
            authorId: message.authorId,
            createdAt: message.createdAt,
        })),
        milestones: milestones.map((m) => ({
            status: m.status,
            dueAt: m.dueAt,
        })),
    });

    // Evidence vault counts (message attachments + formal delivery files).
    let imageCount = 0;
    let voiceCount = 0;
    let attachmentFileCount = 0;
    for (const { payload } of decoded) {
        for (const att of payload.attachments) {
            attachmentFileCount += 1;
            if (att.kind === "image") imageCount += 1;
            else if (att.kind === "audio") voiceCount += 1;
        }
    }
    const filesCount = caseRecord.files.length + attachmentFileCount;
    const messagesCount = caseRecord.messages.length;
    const deliveriesCount = caseRecord.files.length;

    const messages = decoded
        .map(({ message, payload }) =>
            renderCaseMessage(
                message,
                resolveMessageBlockMedia(payload),
                viewerId,
                caseRecord.messageAuthors,
                reactionsByMessage.get(message.id) ?? [],
                {
                    caseId: caseRecord.id,
                    viewerName: viewer.username,
                    canPost: true,
                },
            ),
        )
        .join("");

    const composerAvatar = viewer.avatarUrl
        ? `<img src="${escapeAttr(viewer.avatarUrl)}" alt="${escapeAttr(viewer.username)}" loading="lazy" />`
        : `<span>${escapeHtml(initials(viewer.username))}</span>`;

    const serializedMilestones = milestones.map(serializeMilestone);
    const { ordered: orderedMilestones, finalId: finalMilestoneId } =
        orderMilestonesForDisplay(serializedMilestones);
    const releasedMilestones = serializedMilestones.filter(
        (milestone) => milestone.status === "RELEASED",
    );
    const milestoneCards = orderedMilestones.length
        ? orderedMilestones
              .map((milestone) =>
                  renderMilestoneCard(milestone, roleFlags, {
                      dealFlowCase: Boolean(dealPresentation),
                      displayIndex: milestone.orderIndex + 1,
                      isFinal: milestone.id === finalMilestoneId,
                      releasedMilestones,
                  }),
              )
              .join("")
        : `<div class="deal-empty"><strong>No milestones yet</strong><span>Break the deal into funded, reviewable steps to protect both sides.</span></div>`;
    const tasks = rawTasks.map((task: MiddlemanTaskRecord) =>
        serializeMiddlemanTask(task, viewerId),
    );
    const workspaceDocs = rawWorkspaceDocs.map(serializeWorkspaceDoc);
    const completedTasks = tasks.filter((task) => task.status === "done").length;
    const canManageTasks =
        roleFlags.isClient || roleFlags.isDeveloper || roleFlags.isAdmin;
    const taskBoard = renderTaskBoard(tasks, roleFlags, viewerId);
    const taskForm = canManageTasks
        ? `<form class="deal-taskboard-form" data-taskboard-form autocomplete="off">
                <input type="text" data-tb-title maxlength="180" placeholder="Add a task…" required />
                <input type="text" data-tb-desc maxlength="1200" placeholder="Details (optional)" />
                <div class="deal-taskboard-form-row">
                    <select data-tb-assignee aria-label="Assignee">
                        <option value="both">For both</option>
                        <option value="developer">Developer</option>
                        <option value="client">Client</option>
                    </select>
                    <input type="date" data-tb-due aria-label="Due date" />
                    <button class="deal-mini-btn is-primary" type="submit">Add task</button>
                </div>
            </form>`
        : "";

    const milestoneForm =
        roleFlags.isClient || roleFlags.isDeveloper || roleFlags.isAdmin
            ? `
        <form class="deal-milestone-form" data-ms-create-form autocomplete="off">
            <input type="text" data-ms2-title placeholder="Milestone title (e.g. Lobby delivery)" maxlength="160" required />
            <div class="deal-milestone-form-row">
                <input type="number" data-ms2-usd placeholder="USD amount" min="0" step="0.01" />
                <input type="number" data-ms2-robux placeholder="Robux amount" min="0" step="1" />
                <input type="date" data-ms2-due />
            </div>
            <label class="deal-check-row deal-ms-final-check"><input type="checkbox" data-ms2-final /> <span>This is the final delivery</span></label>
            <button class="deal-mini-btn is-primary" type="submit">Add milestone</button>
        </form>`
            : "";

    /* ---------- focus workspace (notes, plans, design docs) ---------- */
    const workspaceDocItems = workspaceDocs.length
        ? workspaceDocs
              .map(
                  (doc: SerializedWorkspaceDoc, index: number) => `
                <button class="deal-ws-item${index === 0 ? " is-active" : ""}" type="button" data-ws-item data-doc-id="${escapeAttr(doc.id)}">
                    <strong>${escapeHtml(doc.title)}</strong>
                    <small><span class="deal-task-chip is-kind-${escapeAttr(doc.kind)}">${escapeHtml(WORKSPACE_DOC_KIND_LABELS[doc.kind] ?? "Note")}</span><span>Updated ${escapeHtml(fmtShortDate(doc.updatedAt))}</span></small>
                </button>`,
              )
              .join("")
        : `<div class="deal-ws-empty" data-ws-empty>No documents yet. Start with a note, plan, or design brief.</div>`;

    const filesPanel = caseRecord.files.length
        ? caseRecord.files
              .map((file) => {
                  const url = resolveMiddlemanAttachmentUrl({
                      storagePath: file.storagePath,
                      url: file.storagePath,
                  });
                  const meta = `${file.fileType} - ${formatBytes(file.fileSize) || `${(file.fileSize / 1024).toFixed(1)} KB`} - ${file.approved ? "Approved" : "Pending review"}`;
                  const inner = `<span class="case-message-asset-icon">${escapeHtml(fileExtensionLabel(file.fileName))}</span><span class="case-message-asset-meta"><strong>${escapeHtml(file.fileName)}</strong><span>${escapeHtml(meta)}</span></span>`;
                  return url
                      ? `<a class="case-message-asset case-message-asset-file" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
                      : `<div class="case-message-asset case-message-asset-file">${inner}</div>`;
              })
              .join("")
        : `<div class="deal-empty"><strong>No files uploaded</strong><span>Final and milestone deliveries appear here.</span></div>`;

    const robuxTotal = milestones.reduce(
        (sum, m) => sum + (m.amountRobux ?? 0),
        0,
    );
    const escrowPrimary =
        robuxTotal > 0
            ? `${robuxTotal.toLocaleString("en-US")} Robux`
            : caseRecord.dealValue;
    const escrowSecondary =
        robuxTotal > 0 && caseRecord.dealValue !== "Not set"
            ? `= ${caseRecord.dealValue}`
            : milestoneSummary.releasedUsd > 0
              ? `$${milestoneSummary.releasedUsd.toLocaleString("en-US")} released`
              : "";

    // Visible money: the contract value broken into escrow state.
    const usd = (value: number) =>
        `$${Math.round(value).toLocaleString("en-US")}`;
    const pct = (value: number) =>
        Math.max(0, Math.min(100, Math.round(value)));
    const milestoneUsdTotal = milestones.reduce(
        (sum, m) => sum + (m.amountUsd ?? 0),
        0,
    );
    const contractValueUsd =
        caseRecord.paymentAmountUsd ??
        (milestoneUsdTotal > 0 ? milestoneUsdTotal : 0);
    // The rate the Stripe link route will actually charge, so the staff form
    // never states a different one. Resolved in memory off the loaded record:
    // a legacy case written before the column existed reads as self-serve.
    const caseFeePercent = resolveCaseFeePercent(caseRecord);
    const caseFeeLabel = feeLabelForPercent(caseFeePercent);
    const dealFunded = Boolean(caseRecord.fundedAt);
    const dealReleased =
        (caseRecord.paymentStatus ?? "").toUpperCase() === "RELEASED";
    const escrowedUsd = dealPresentation
        ? dealFunded && !dealReleased
            ? contractValueUsd
            : 0
        : milestoneSummary.fundedUsd;
    const releasedUsd = dealPresentation
        ? dealReleased
            ? contractValueUsd
            : 0
        : milestoneSummary.releasedUsd;
    const remainingUsd = Math.max(0, contractValueUsd - releasedUsd);
    const milestonePct =
        milestoneSummary.total > 0
            ? pct((milestoneSummary.released / milestoneSummary.total) * 100)
            : 0;
    const upcomingDue = milestones
        .filter(
            (m) =>
                m.dueAt && m.status !== "RELEASED" && m.status !== "CANCELLED",
        )
        .map((m) => new Date(m.dueAt as Date))
        .filter((d) => !Number.isNaN(d.getTime()))
        .sort((a, b) => a.getTime() - b.getTime())[0];

    const caseIsClosed =
        caseRecord.status === "COMPLETED" || caseRecord.status === "CANCELLED";
    const paymentReleased =
        (caseRecord.paymentStatus ?? "").toUpperCase() === "RELEASED";
    // Header action priority. This used to render up to five equally-weighted
    // `.deal-primary` buttons side by side, so nothing read as the next step,
    // and combined with a header that could not wrap, ~800px of unshrinkable
    // controls. Exactly ONE action is primary: whatever this viewer's stage
    // actually asks of them. Everything else drops to secondary, and the only
    // danger treatment is the dispute.
    const stagePrimary = dealPresentation
        ? roleFlags.isDeveloper && dealStageKey === "WORKING"
            ? { label: "Submit delivery", attrs: `data-tab="delivery"` }
            : null
        : roleFlags.isClient || roleFlags.isAdmin
          ? { label: "Fund escrow", attrs: `data-tab="payments"` }
          : roleFlags.isDeveloper
            ? { label: "Submit delivery", attrs: `data-quick="add-evidence"` }
            : null;

    const secondaryActions = [
        !dealPresentation && stagePrimary?.attrs !== `data-tab="milestones"`
            ? `<button class="deal-secondary" type="button" data-tab="milestones">Add milestone</button>`
            : "",
        !dealPresentation &&
        roleFlags.isAdmin &&
        stagePrimary?.label !== "Submit delivery"
            ? `<button class="deal-secondary" type="button" data-quick="add-evidence">Submit delivery</button>`
            : "",
        // Case closure is a middleman/staff action: the status endpoint
        // enforces the same permission set server-side. Completing requires a
        // released payment; otherwise closing cancels the case.
        roleFlags.isAdmin && !caseIsClosed
            ? `<button class="deal-secondary" type="button" data-quick="close-case" data-status-url="${escapeAttr(`/api/middleman/case/${encodeURIComponent(caseRecord.id)}/status`)}" data-payment-released="${paymentReleased ? "true" : "false"}">${paymentReleased ? "Complete deal" : "Cancel deal"}</button>`
            : "",
    ]
        .filter(Boolean)
        .join("");

    const primaryActions = [
        stagePrimary
            ? `<button class="deal-primary" type="button" ${stagePrimary.attrs}>${escapeHtml(stagePrimary.label)}</button>`
            : "",
        secondaryActions,
        `<button class="deal-danger" type="button" data-quick="escalate" data-dispute-url="${escapeAttr(`/api/middleman/case/${encodeURIComponent(caseRecord.id)}/dispute`)}">Open dispute</button>`,
    ]
        .filter(Boolean)
        .join("");

    // Net-profit breakdown for the Robux/Gamepass payout path. The Escrow tab is
    // visible to every participant, so it must quote the rate THIS case is
    // actually charged: a managed project showing 8% here contradicts the 15% its
    // own proposal disclosed.
    const payoutBreakdown =
        robuxTotal > 0
            ? computeRobuxPayout({
                  grossRobux: robuxTotal,
                  vinDevsFeePercent: caseFeePercent,
              })
            : contractValueUsd > 0
              ? computeGamepassPriceForTargetUsd({
                    targetUsd: contractValueUsd,
                    vinDevsFeePercent: caseFeePercent,
                }).breakdown
              : null;

    const paymentStatus = (caseRecord.paymentStatus ?? "PENDING").toUpperCase();
    // Human-readable label for display, while keeping paymentStatus raw for tone checks.
    const formatPaymentStatusLabel = (status: string) => {
        const awaitingSubject = status.startsWith("WAITING_FOR_")
            ? status.slice("WAITING_FOR_".length)
            : status.startsWith("AWAITING_")
              ? status.slice("AWAITING_".length)
              : "";
        if (awaitingSubject) {
            return `Awaiting ${awaitingSubject.toLowerCase().replace(/_/g, " ")}`;
        }
        return status
            .toLowerCase()
            .replace(/_/g, " ")
            .replace(/^\w/, (c) => c.toUpperCase());
    };
    const paymentStatusLabel = formatPaymentStatusLabel(paymentStatus);
    const paymentTone = paymentStatus.includes("DISPUT")
        ? "danger"
        : paymentStatus === "RELEASED" || paymentStatus === "COMPLETED"
          ? "success"
          : "warning";
    const riskClass =
        health.riskLabel === "High"
            ? "danger"
            : health.riskLabel === "Low"
              ? "success"
              : "warning";
    const statusTone =
        caseRecord.caseStatus === "Disputed"
            ? "danger"
            : caseRecord.caseStatus === "Completed"
              ? "success"
              : "warning";
    const disputeOpen =
        paymentStatus.includes("DISPUT") ||
        caseRecord.caseStatus === "Disputed";

    /* ---------- Deal command center (transaction-first) ---------- */
    // Two phase vocabularies used to fill this one tracker, and which one you
    // saw depended only on whether the record carried a dealStage, invisible
    // to the reader. The deleted set named a "Contract" object and a "Signed"
    // step that do not exist in the product: there is no Contract model and no
    // signing route; the persisted terms object is DealAgreementVersion.
    // DEAL_RAIL is the one real sequence, so every deal renders it.
    const lifecycleIndex = (() => {
        const status = caseRecord.caseStatus;
        if (status === "Completed") return DEAL_RAIL.length - 1;
        if (status.includes("review")) return 3;
        if (status.includes("delivery") || status.includes("Revision")) return 3;
        if (status === "Work in progress" || status === "Disputed") return 2;
        if (status === "Securing payment") return 1;
        return 0;
    })();
    // A percentage is only shown when milestone releases can produce one.
    // Where they can't, the phase tracker already says where the deal is.
    const hasReleaseProgress = milestoneSummary.total > 0;

    const firstActiveMilestone = milestones.findIndex(
        (m) => m.status !== "RELEASED" && m.status !== "CANCELLED",
    );
    type PhaseStep = { label: string; state: "done" | "current" | "pending" };
    const dealRailSteps: PhaseStep[] | null = dealPresentation
        ? DEAL_RAIL.map((step, i) => ({
              label: step.label,
              state:
                  i < dealPresentation.railIndex
                      ? ("done" as const)
                      : i === dealPresentation.railIndex
                        ? ("current" as const)
                        : ("pending" as const),
          }))
        : null;
    const phaseSteps: PhaseStep[] = dealRailSteps ?? (milestones.length
        ? milestones.map((m, i) => ({
              label: m.title,
              state:
                  m.status === "RELEASED"
                      ? "done"
                      : i === firstActiveMilestone
                        ? "current"
                        : "pending",
          }))
        : DEAL_RAIL.map((step, i) => ({
              label: step.label,
              state:
                  i < lifecycleIndex
                      ? "done"
                      : i === lifecycleIndex
                        ? "current"
                        : "pending",
          })));
    const phaseTracker = phaseSteps
        .map(
            (step) =>
                `<div class="deal-phase is-${step.state}"><span class="deal-phase-ic">${step.state === "done" ? "✓" : step.state === "current" ? "◉" : "○"}</span><b>${escapeHtml(step.label)}</b></div>`,
        )
        .join("");
    const phaseCurrentIndex = phaseSteps.findIndex(
        (s) => s.state === "current",
    );
    const phaseCountLabel = `Step ${Math.max(1, phaseCurrentIndex + 1)} of ${phaseSteps.length}`;

    const dueDays = upcomingDue
        ? Math.ceil(
              (upcomingDue.getTime() - Date.now()) / (1000 * 60 * 60 * 24),
          )
        : null;
    const dueLabel =
        dueDays != null
            ? dueDays > 0
                ? `In ${dueDays} day${dueDays === 1 ? "" : "s"}`
                : dueDays === 0
                  ? "Due today"
                  : `${Math.abs(dueDays)}d overdue`
            : "Set in contract";

    const viewerRoleLabel = ROLE_LABELS[viewerRole] ?? viewerRole;
    /* The Deal health rail already states "Last reply" and "Escrow funded", and
     * Record check states both a third time. Repeating them here made the room
     * read as several copies of the same few facts, so this strip now keeps only
     * what is not said anywhere else: how much evidence the room has captured. */
    const liveChips = [
        `<span class="deal-chip ${filesCount > 0 ? "is-ok" : "is-warn"}">Evidence auto-saved - ${filesCount}</span>`,
    ].join("");

    /* ---------- Record check (what a reviewer would actually find) ----------
     * Deliberately not a score. This used to render four invented gauges
     * ("readiness 63/100", "dispute risk 9%") computed from arbitrary weights
     *, numbers nobody could check, on the page where the money is. Each row
     * below is a fact that is either in the record or isn't. */
    const priced = contractValueUsd > 0;
    const hasDueDate = Boolean(upcomingDue) || milestones.some((m) => m.dueAt);
    const recordChecks = [
        {
            label: "Agreed amount",
            met: priced,
            detail: priced ? usd(contractValueUsd) : "Not set",
        },
        {
            label: "Milestones",
            met: milestones.length > 0,
            detail: milestones.length
                ? `${milestones.length} defined`
                : "None defined",
        },
        {
            label: "Due date",
            met: hasDueDate,
            detail: hasDueDate ? dueLabel : "None set",
        },
        {
            label: "Payment method",
            met: Boolean(caseRecord.paymentMethod),
            detail: caseRecord.paymentMethod
                ? String(caseRecord.paymentMethod)
                : "Not chosen",
        },
        {
            label: "Delivery proof",
            met: filesCount > 0,
            detail: filesCount
                ? `${filesCount} file${filesCount === 1 ? "" : "s"}`
                : "Nothing attached",
        },
        {
            label: "Written record",
            met: messagesCount > 0,
            detail: `${messagesCount} message${messagesCount === 1 ? "" : "s"}`,
        },
    ];
    const recordMissing = recordChecks.filter((row) => !row.met).length;
    const recordCheckRows = recordChecks
        .map(
            (row) =>
                `<li class="deal-check${row.met ? " is-met" : ""}"><span class="deal-check-mark" aria-hidden="true">${row.met ? "✓" : "○"}</span><span class="deal-check-label">${escapeHtml(row.label)}</span><b>${escapeHtml(row.detail)}</b></li>`,
        )
        .join("");

    const healthStrengths = health.factors
        .filter((f) => f.positive)
        .map(
            (f) =>
                `<li class="deal-factor is-pos"><span aria-hidden="true">✓</span>${escapeHtml(f.label)}</li>`,
        )
        .join("");
    const healthIssues = health.factors
        .filter((f) => !f.positive)
        .map(
            (f) =>
                `<li class="deal-factor is-neg"><span aria-hidden="true">⚠</span>${escapeHtml(f.label)}</li>`,
        )
        .join("");

    /* ---------- Market intelligence + Roblox payout status ---------- */
    const [marketIntel, robloxAutomation] = await Promise.all([
        computeMarketIntelligence({ currentValueUsd: contractValueUsd }),
        getRobloxAutomationStatus().catch(() => null),
    ]);
    const intelVerdict =
        marketIntel.verdict === "below"
            ? { label: "Below market", tone: "warning" }
            : marketIntel.verdict === "above"
              ? { label: "Above market", tone: "warning" }
              : marketIntel.verdict === "in_range"
                ? { label: "In range", tone: "success" }
                : { label: "No comparison yet", tone: "warning" };
    const intelCard =
        marketIntel.sample > 0
            ? `
        <div class="deal-card deal-intel" data-collapsible-card>
            <div class="deal-card-head"><strong>Price comparison</strong><span class="deal-intel-verdict deal-tone-${intelVerdict.tone}">${escapeHtml(intelVerdict.label)}</span></div>
            <div class="deal-intel-range">
                <span class="deal-cmd-eyebrow">Typical range</span>
                <strong>${escapeHtml(usd(marketIntel.suggestedLowUsd))} to ${escapeHtml(usd(marketIntel.suggestedHighUsd))}</strong>
            </div>
            <ul class="deal-intel-rows">
                <li><span>Average</span><b>${escapeHtml(usd(marketIntel.averageUsd))}</b></li>
                <li><span>Median</span><b>${escapeHtml(usd(marketIntel.medianUsd))}</b></li>
                <li><span>Platform dispute rate</span><b>${marketIntel.disputeRatePct}%</b></li>
            </ul>
            <p class="deal-warroom-note">Middle 50% of ${marketIntel.sample.toLocaleString("en-US")} priced listings and deals across VinDevs. This range is not filtered to this deal's category.</p>
        </div>`
            : "";

    const robloxConfigured = Boolean(
        robloxAutomation?.automationReady &&
        robloxAutomation?.liveAutomationEnabled,
    );
    const robloxPayoutNote = robloxConfigured
        ? "Robux payouts are automated through the VinDevs group via encrypted Open Cloud. No admin handoff needed."
        : robloxAutomation?.configured && !robloxAutomation?.automationReady
          ? "Roblox automation key is saved, but it is missing the required game-pass permissions."
          : robloxAutomation?.configured
            ? "Roblox automation is configured but live automation is currently turned off."
            : "Roblox Open Cloud automation isn't configured yet. Payouts will queue until it's connected.";
    const robloxPayee = developerRoblox;
    const robloxPayeeCard = robloxPayee
        ? `<div class="deal-roblox-identity">
                <img src="${escapeAttr(robloxPayee.avatarUrl)}" alt="${escapeAttr(robloxPayee.displayName ?? robloxPayee.username ?? "Roblox user")}" loading="lazy" />
                <div>
                    <span>Verified Roblox payout account</span>
                    <strong>${escapeHtml(robloxPayee.displayName ?? robloxPayee.username ?? `Roblox ${robloxPayee.id}`)}</strong>
                    <small>User ID ${escapeHtml(robloxPayee.id)}${robloxPayee.username ? ` - @${escapeHtml(robloxPayee.username)}` : ""}</small>
                </div>
            </div>`
        : `<div class="deal-roblox-identity is-missing">
                <span class="deal-roblox-avatar-fallback">RBX</span>
                <div>
                    <span>Roblox payout account missing</span>
                    <strong>${escapeHtml(caseRecord.developer.username)} has not linked a Roblox account</strong>
                    <small>Robux payouts need one. Ask them to link Roblox from their profile settings, then reload this tab.</small>
                </div>
            </div>`;

    const timeline = [
        renderTimelineItem(
            "Deal created",
            formatDate(caseRecord.createdAt),
            "done",
        ),
        renderTimelineItem(
            "Negotiation started",
            caseRecord.status !== "PENDING_MIDDLEMAN"
                ? "In progress"
                : "Awaiting both sides",
            caseRecord.status !== "PENDING_MIDDLEMAN" ? "done" : "pending",
        ),
        renderTimelineItem(
            "Protection review",
            caseRecord.assignedReviewer ? "Reviewer assigned" : "Not started",
            caseRecord.assignedReviewer ? "done" : "pending",
        ),
        renderTimelineItem("Current step", caseRecord.nextAction, "active"),
    ].join("");

    const repPct = Math.max(
        0,
        Math.min(
            100,
            Math.round(
                (viewerRep.xpIntoLevel / viewerRep.xpForNextLevel) * 100,
            ),
        ),
    );

    const caseRef = caseRecord.id.slice(0, 10).toUpperCase();
    // One rule for "may this viewer post", shared with /workspaces/messages and
    // with POST /message, which 409s on exactly this condition.
    const chatPosting = resolveChatPosting(caseRecord, {
        isSuperuser: roleFlags.isAdmin,
    });

    // The deal is a section of the Workspace OS, not a second application.
    // The rail, switcher, brand and global header all come from renderWorkspaceOs;
    // what follows is only the deal itself. `data-case-room` stays on the island
    // that case-room.js binds to.
    const main = `
        <div
            class="deal-room"
            data-case-room
            data-case-id="${escapeAttr(caseRecord.id)}"
            data-viewer-id="${escapeAttr(viewerId)}"
            data-viewer-name="${escapeAttr(viewer.username)}"
            data-viewer-avatar="${escapeAttr(viewer.avatarUrl ?? "")}"
            data-viewer-role="${escapeAttr(viewerRole)}"
            data-can-post="${chatPosting.canPost ? "true" : "false"}"
            data-post-block-reason="${escapeAttr(chatPosting.blockReason ?? "")}"
        >
                <header class="deal-topbar hq-head">
                    <div class="deal-topbar-head">
                        <span class="hq-head__eyebrow">Deal ${escapeHtml(caseRef)}</span>
                        <!-- No status pill here: the "Current phase" block below renders the
                             identical expression (escapeHtml(caseRecord.caseStatus)) with the
                             step count and next action around it, so a pill beside the title
                             was the same words twice with less information. -->
                        <div class="deal-title-row">
                            <h1>${escapeHtml(caseRecord.dealTitle ?? `${caseRecord.client.username} × ${caseRecord.developer.username}`)}</h1>
                        </div>
                        <p class="deal-meta">${caseRecord.dealTitle ? `${escapeHtml(caseRecord.client.username)} - ${escapeHtml(caseRecord.developer.username)} - ` : ""}Opened ${escapeHtml(formatDate(caseRecord.createdAt))}</p>
                    </div>
                    <div class="deal-topbar-actions">${primaryActions}</div>
                </header>

                <section class="deal-parties">
                    ${renderPartyCard("client", caseRecord.client, clientRep)}
                    <div class="deal-protected">
                        <img class="deal-protected-logo" src="/assets/brand/mark.svg" alt="" />
                        <strong>${escrowedUsd > 0 ? `${escapeHtml(usd(escrowedUsd))} held by VinDevs` : "Nothing held yet"}</strong>
                        <span class="deal-protected-terms">${caseFeePercent}% ${escapeHtml(caseFeeLabel)} added to the client's charge - released ${MIDDLEMAN_HOLD_DAYS} days after the client approves, or sooner if the client releases it</span>
                    </div>
                    ${renderPartyCard("developer", caseRecord.developer, developerRep)}
                </section>

                <section class="deal-cmd">
                    <div class="deal-cmd-grid">
                        <div class="deal-cmd-state">
                            <span class="deal-cmd-eyebrow">Current phase</span>
                            <strong class="deal-cmd-phase">${escapeHtml(caseRecord.caseStatus)}</strong>
                            <span class="deal-cmd-count">${escapeHtml(phaseCountLabel)}</span>
                        </div>
                        <div class="deal-cmd-state deal-cmd-next">
                            <span class="deal-cmd-eyebrow">Next action</span>
                            <strong>${escapeHtml(caseRecord.nextAction)}</strong>
                        </div>
                        <div class="deal-cmd-state">
                            <span class="deal-cmd-eyebrow">Due</span>
                            <strong>${escapeHtml(dueLabel)}</strong>
                        </div>
                        ${
                            // Only a milestone ledger gives a real completion
                            // figure. Without one this tile printed the phase
                            // index as a percentage, "50% complete" was the
                            // step counter beside it, restated as progress.
                            hasReleaseProgress
                                ? `<div class="deal-cmd-progress">
                            <div class="deal-cmd-pct">${milestonePct}<small>%</small></div>
                            <span class="deal-cmd-eyebrow">Released</span>
                        </div>`
                                : ""
                        }
                    </div>
                    ${hasReleaseProgress ? `<div class="deal-progress deal-cmd-bar"><span class="deal-progress-released" style="width:${Math.max(2, milestonePct)}%"></span></div>` : ""}
                    <div class="deal-cmd-track">${phaseTracker}</div>
                    <div class="deal-cmd-chips u-row-8">${liveChips}</div>
                    <div class="deal-money-grid">
                        <div class="deal-money-stat is-primary"><span>Deal value</span><strong>${escapeHtml(usd(contractValueUsd))}</strong></div>
                        <div class="deal-money-stat"><span>Escrowed</span><strong>${escapeHtml(usd(escrowedUsd))}</strong></div>
                        <div class="deal-money-stat"><span>Released</span><strong class="deal-tone-success">${escapeHtml(usd(releasedUsd))}</strong></div>
                        <div class="deal-money-stat"><span>Remaining</span><strong>${escapeHtml(usd(remainingUsd))}</strong></div>
                    </div>
                </section>

                ${dealPresentation && dealStageKey === "PROTECTION" ? `<section class="pd-room-banner" data-pd-protection data-protection-ends="${caseRecord.protectionEndsAt ? new Date(caseRecord.protectionEndsAt).toISOString() : ""}">
                    <div class="pd-room-banner-copy u-stack-3">
                        <strong>Protected release</strong>
                        <span>Developer payment is pending. It releases automatically on <b data-pd-protection-date></b> unless a protected dispute is opened.</span>
                    </div>
                    <div class="pd-room-banner-actions">
                        ${roleFlags.isClient ? `<button class="apply-button" type="button" data-pd-action="release-now">Release payment</button>` : ""}
                        ${roleFlags.isClient || roleFlags.isDeveloper ? `<button class="pd-ghost" type="button" data-pd-action="protected-dispute">Open dispute</button>` : ""}
                    </div>
                </section>` : ""}
                ${renderTabList([
                    { key: "chat", label: "Chat" },
                    ...(dealPresentation
                        ? [
                              { key: "delivery", label: "Delivery" },
                              {
                                  key: "agreement",
                                  label: "Agreement",
                                  badge: `v${caseRecord.activeAgreementVersion ?? 1}`,
                              },
                          ]
                        : []),
                    {
                        key: "tasks",
                        label: "Tasks",
                        badge: `${completedTasks}/${tasks.length}`,
                        badgeAttr: "data-task-count",
                    },
                    { key: "files", label: "Files", badge: String(filesCount) },
                    {
                        key: "milestones",
                        label: "Milestones",
                        badge: String(milestones.length),
                    },
                    { key: "payments", label: "Escrow" },
                    { key: "invites", label: "Access" },
                    {
                        key: "disputes",
                        label: "Resolution",
                        badge: disputeOpen ? "!" : undefined,
                        badgeClass: "is-alert",
                    },
                    {
                        key: "workspace",
                        label: "Documents",
                        badge: String(workspaceDocs.length),
                        badgeAttr: "data-doc-count",
                    },
                ])}

                <div class="deal-panels">
                    <section class="deal-panel is-active" ${tabPanelAttrs("chat")}>
                        <div class="case-message-feed deal-chat-feed" data-case-feed role="log" aria-live="polite" aria-label="Deal conversation">
                            ${messages || '<div class="case-thread-empty" data-thread-empty><strong>No messages yet</strong><br /><span>Messages, files, and voice notes posted here stay on the record. You can also send concept sketches and 3D models.</span></div>'}
                        </div>
                        <form class="case-message-form deal-composer" data-case-composer autocomplete="off">
                            <div class="case-reply-banner" data-reply-banner hidden>
                                <span>Replying to <strong data-reply-name></strong> - <span data-reply-excerpt></span></span>
                                <button class="ghost-button" type="button" data-reply-cancel aria-label="Cancel reply">Cancel</button>
                            </div>
                            <div class="case-message-attachment-list" data-attachment-list hidden></div>
                            <div class="deal-composer-row">
                                <textarea data-composer-input rows="1" maxlength="4000" placeholder="Message #deal-${escapeAttr(caseRef.toLowerCase())}…" aria-label="Write a message"></textarea>
                                <div class="deal-composer-preview" data-composer-preview hidden aria-live="polite"></div>
                                <div class="deal-composer-tools u-row-8-2">
                                    <div class="deal-insert" data-insert-menu>
                                        <button class="deal-tool-btn" type="button" data-insert-toggle aria-haspopup="true" aria-expanded="false" data-vd-tip="Insert" aria-label="Insert doc, 3D model, or concept">${UI_ICONS.plus}</button>
                                        <div class="deal-insert-pop" data-insert-pop hidden role="menu">
                                            <button type="button" data-quick="share-doc" role="menuitem"><span class="deal-insert-icon" aria-hidden="true">${UI_ICONS.doc}</span>Share a doc</button>
                                            <button type="button" data-quick="share-model" role="menuitem"><span class="deal-insert-icon" aria-hidden="true">${UI_ICONS.cube}</span>3D model + pins</button>
                                            <button type="button" data-quick="conceptualize" role="menuitem"><span class="deal-insert-icon" aria-hidden="true">${UI_ICONS.palette}</span>Conceptualize</button>
                                            <button type="button" data-quick="attach-file" role="menuitem"><span class="deal-insert-icon" aria-hidden="true">${UI_ICONS.attach}</span>Attach file</button>
                                        </div>
                                    </div>
                                    <label class="deal-tool-btn" data-attach-trigger data-vd-tip="Attach file" aria-label="Attach file">${UI_ICONS.attach}<input class="deal-file-input" type="file" data-file-input multiple aria-label="Attach file" /></label>
                                    <button class="deal-tool-btn deal-tool-mic" type="button" data-voice-record data-vd-tip="Record voice note" aria-label="Record voice note">${UI_ICONS.mic}</button>
                                    <span class="case-form-note" data-composer-status role="status" aria-live="polite"></span>
                                    <span class="case-composer-limit" data-composer-count>0 / 4000</span>
                                    <button class="apply-button deal-send" type="submit" data-composer-send>Send</button>
                                </div>
                            </div>
                        </form>
                    </section>

                    <section class="deal-panel" ${tabPanelAttrs("tasks")} hidden>
                        <div class="deal-panel-head"><strong>Task board</strong><span class="deal-task-progress-chip" data-task-progress>${completedTasks}/${tasks.length} done</span></div>
                        <div class="deal-task-board" data-task-board>${taskBoard}</div>
                        ${taskForm}
                    </section>

                    <section class="deal-panel" ${tabPanelAttrs("files")} hidden>
                        <div class="deal-panel-head"><strong>Files &amp; deliveries</strong><span>${deliveriesCount} formal delivery${deliveriesCount === 1 ? "" : " files"}, ${attachmentFileCount} shared in chat</span></div>
                        <div class="deal-asset-grid">${filesPanel}</div>
                        <p class="deal-vault-note">Files, messages, and voice notes stay attached to this deal and can be exported if a dispute is opened. ${messagesCount} message${messagesCount === 1 ? "" : "s"}, ${imageCount} image${imageCount === 1 ? "" : "s"}, and ${voiceCount} voice note${voiceCount === 1 ? "" : "s"} are on the record.</p>
                    </section>

                    <section class="deal-panel" ${tabPanelAttrs("milestones")} hidden>
                        <div class="deal-panel-head"><strong>Milestones</strong><span data-ms-summary>${milestoneSummary.released}/${milestoneSummary.total || 0} released</span></div>
                        <div class="deal-milestone-stack" data-ms-stack>${milestoneCards}</div>
                        ${milestoneForm}
                    </section>

                    ${dealPresentation ? `<section class="deal-panel" ${tabPanelAttrs("delivery")} hidden>
                        <div class="deal-panel-head"><strong>Delivery</strong><span>${roleFlags.isDeveloper ? "Submit your deliverables when the work is ready" : "Review deliverables against the agreement"}</span></div>
                        <div data-pd-delivery></div>
                    </section>

                    <section class="deal-panel" ${tabPanelAttrs("agreement")} hidden>
                        <div class="deal-panel-head"><strong>Protected agreement</strong><span>Every change creates a new version. Earlier versions stay on the record.</span></div>
                        <div data-pd-agreement></div>
                    </section>` : ""}

                    <section class="deal-panel" ${tabPanelAttrs("payments")} hidden>
                        <div class="deal-panel-head"><strong>Payments</strong><span>Request payment once. The payment card then appears in this deal.</span></div>
                        <div class="deal-pay-metrics">
                            <div><span>Deal value</span><strong>${escapeHtml(caseRecord.dealValue)}</strong></div>
                            <div><span>Payment status</span><strong>${escapeHtml(paymentStatusLabel)}</strong></div>
                            <div><span>Escrow held</span><strong>${escapeHtml(escrowPrimary)}</strong></div>
                            <div><span>Released</span><strong>$${milestoneSummary.releasedUsd.toLocaleString("en-US")}</strong></div>
                        </div>
                        <div class="deal-payment-method-grid">
                            <form class="deal-payment-request deal-stripe-request" data-payment-request-form method="POST" action="/api/middleman/case/${escapeHtml(caseRecord.id)}/stripe-link">
                                <div class="deal-payment-request-head">
                                    <span>Stripe Checkout</span>
                                    <strong>Card, wallet, and local methods</strong>
                                    <small>Creates a protected checkout link for the client and posts it here.</small>
                                </div>
                                <label><span>Base amount USD</span><input name="amountUsd" inputmode="decimal" placeholder="150.00" value="${contractValueUsd > 0 ? escapeAttr(contractValueUsd.toFixed(2)) : ""}" required /></label>
                                <label><span>Description</span><textarea name="description" rows="3" placeholder="Scope or milestone this payment covers"></textarea></label>
                                <label class="deal-check-row"><input name="includePlatformFee" type="checkbox" checked /> <span>Add ${caseFeePercent}% ${escapeHtml(caseFeeLabel)} to client charge</span></label>
                                <button class="apply-button" type="submit">Request Stripe payment</button>
                            </form>
                            <form class="case-robux-request deal-payment-request deal-robux" data-payment-request-form method="POST" action="/api/cases/${escapeHtml(caseRecord.id)}/robux-request">
                                <div class="deal-payment-request-head">
                                    <span>Robux / Gamepass</span>
                                    <strong>Verified Roblox payout path</strong>
                                    <small>The Roblox user ID is pulled from the developer's verified account.</small>
                                </div>
                                ${robloxPayeeCard}
                                <input type="hidden" name="clientId" value="${escapeHtml(caseRecord.clientId)}" />
                                <input type="hidden" name="developerId" value="${escapeHtml(caseRecord.developerId)}" />
                                <label><span>Target net USD</span><input name="amount" inputmode="decimal" placeholder="150.00" value="${contractValueUsd > 0 ? escapeAttr(contractValueUsd.toFixed(2)) : ""}" required /></label>
                                <label><span>Reason</span><textarea name="reason" rows="3" required placeholder="Reference the milestone or delivery this request pays for."></textarea></label>
                                <button class="apply-button" type="submit"${robloxPayee ? "" : " disabled"}>Request Robux payment</button>
                            </form>
                        </div>
                        ${payoutBreakdown ? `<div class="deal-panel-head deal-payout-title"><strong>Where the money goes</strong><span>Robux → DevEx, after every cut</span></div>${renderPayoutBreakdown(payoutBreakdown)}<div class="deal-payout-auto deal-payout-${robloxConfigured ? "ok" : "wait"}"><span class="deal-payout-auto-dot"></span>${escapeHtml(robloxPayoutNote)}</div>${payoutBreakdown && (roleFlags.isClient || roleFlags.isAdmin) ? `<form class="deal-robux-payout" method="POST" action="/api/middleman/case/${escapeHtml(caseRecord.id)}/robux-payout"><button class="apply-button" type="submit"${robloxConfigured ? "" : " disabled"}>${robloxConfigured ? `Create ${escapeHtml(formatRobux(payoutBreakdown.grossRobux))} gamepass payout` : "Roblox automation not connected"}</button></form>` : ""}` : ""}
                    </section>

                    <section class="deal-panel" ${tabPanelAttrs("invites")} hidden>
                        <div class="deal-panel-head"><strong>Conversation invites</strong><span>Expiring link or direct consent DM</span></div>
                        <form class="deal-invite-form" data-invite-form autocomplete="off">
                            <label><span>Invite type</span><select name="mode" data-invite-mode><option value="link">Expiring link</option><option value="dm">Direct DM consent</option></select></label>
                            <label><span>Discord user ID</span><input name="inviteeId" data-invite-user placeholder="Required for direct DM" inputmode="numeric" /></label>
                            <label><span>Expires in</span><select name="ttlHours"><option value="24">24 hours</option><option value="48" selected>48 hours</option><option value="168">7 days</option></select></label>
                            <button class="apply-button" type="submit">Create invite</button>
                        </form>
                        <div class="deal-invite-result" data-invite-result hidden></div>
                    </section>

                    <section class="deal-panel" ${tabPanelAttrs("disputes")} hidden>
                        <div class="deal-panel-head"><strong>Disputes &amp; resolution</strong><span>${disputeOpen ? "Active" : "None active"}</span></div>
                        ${
                            disputeOpen
                                ? `<div class="deal-dispute-card is-open"><strong>Dispute open</strong><p>The payment is held and will not release while this dispute is open. VinDevs staff are reviewing this deal against the locked agreement version. You can still post messages and files here; anything agreed outside this deal cannot be reviewed.</p></div>`
                                : `<div class="deal-empty"><strong>No active dispute</strong><span>Opening one stops the payment from releasing and gives VinDevs staff read access to this deal's messages, files, and agreement versions.</span></div>`
                        }
                    </section>

                    <section class="deal-panel deal-ws-panel" ${tabPanelAttrs("workspace")} hidden>
                        <div class="deal-panel-head"><strong>Documents</strong><span>Notes, plans, and design documents for this deal</span></div>
                        <div class="deal-ws-layout">
                            <aside class="deal-ws-side">
                                <div class="deal-ws-new">
                                    <span class="deal-ws-new-label">New doc</span>
                                    <div class="deal-ws-new-actions">
                                        <button class="deal-mini-btn" type="button" data-ws-new="note">Blank note</button>
                                        <button class="deal-mini-btn" type="button" data-ws-new="plan">Project plan</button>
                                        <button class="deal-mini-btn" type="button" data-ws-new="design">Design brief</button>
                                    </div>
                                </div>
                                <div class="deal-ws-items" data-ws-items>${workspaceDocItems}</div>
                            </aside>
                            <div class="deal-ws-editor" data-ws-editor>
                                <div class="deal-ws-editor-row">
                                    <input type="text" data-ws-title maxlength="160" placeholder="Document title" aria-label="Document title" />
                                    <select data-ws-kind aria-label="Document kind">
                                        <option value="note">Note</option>
                                        <option value="plan">Plan</option>
                                        <option value="design">Design</option>
                                        <option value="spec">Spec</option>
                                    </select>
                                </div>
                                <textarea data-ws-body rows="16" placeholder="Pick a document on the left, or start a new one."></textarea>
                                <div class="deal-ws-editor-foot u-row-8-2">
                                    <span class="deal-ws-hint" data-ws-hint>Docs are shared with everyone in this deal room.</span>
                                    <button class="deal-mini-btn is-danger" type="button" data-ws-delete hidden>Delete</button>
                                    <button class="deal-mini-btn is-primary" type="button" data-ws-save>Save doc</button>
                                </div>
                            </div>
                        </div>
                    </section>
                </div>
        </div>`;

    // Supporting context, rendered into the Workspace OS third column.
    const aside = `
                <div class="deal-card deal-health-card" data-collapsible-card data-tone="${health.tone}">
                    <div class="deal-card-head"><strong>Deal health</strong><span class="deal-health-word">${escapeHtml(health.label)}</span><button class="deal-card-toggle" type="button" data-card-toggle aria-label="Minimize deal health">−</button></div>
                    <!-- The 0-100 ring that sat here came out of weights like
                         (avgResponseHours - 4) * 1.5 and -18 per overdue milestone.
                         The four signals below are the actual measurements; the
                         score was a number nobody could check. -->
                    <ul class="deal-health-signals">
                        <li><span>Last reply</span><b>${escapeHtml(health.lastReplyLabel)}</b></li>
                        <li><span>Response time</span><b>${escapeHtml(health.responseLabel)}</b></li>
                        <li><span>Delivery pace</span><b>${escapeHtml(health.paceLabel)}</b></li>
                        <li><span>Risk level</span><b class="deal-tone-${riskClass}">${escapeHtml(health.riskLabel)}</b></li>
                    </ul>
                    <div class="deal-health-why">
                        ${healthStrengths ? `<span class="deal-health-why-label">Going well</span><ul class="deal-health-factors">${healthStrengths}</ul>` : ""}
                        ${healthIssues ? `<span class="deal-health-why-label is-warn">Needs attention</span><ul class="deal-health-factors">${healthIssues}</ul>` : ""}
                    </div>
                </div>

                <div class="deal-card deal-warroom" data-collapsible-card>
                    <div class="deal-card-head"><strong>Record check</strong><span class="deal-warroom-strength deal-tone-${recordMissing === 0 ? "success" : "warning"}">${recordMissing === 0 ? "Complete" : `${recordMissing} missing`}</span><button class="deal-card-toggle" type="button" data-card-toggle aria-label="Minimize Record check">−</button></div>
                    <ul class="deal-check-list">${recordCheckRows}</ul>
                    <p class="deal-warroom-note">What a reviewer would find in this room if the deal were disputed today.</p>
                </div>

                ${intelCard}

                <div class="deal-card" data-collapsible-card>
                    <div class="deal-card-head"><strong>Escrow &amp; payment</strong><button class="deal-card-toggle" type="button" data-card-toggle aria-label="Minimize Escrow and Payment">−</button></div>
                    <div class="deal-escrow-amount"><strong>${escapeHtml(escrowPrimary)}</strong>${escrowSecondary ? `<span>${escapeHtml(escrowSecondary)}</span>` : ""}</div>
                    <div class="deal-escrow-status"><span>Status</span><b data-tone="${paymentTone}">${escapeHtml(paymentStatusLabel)}</b></div>
                    <button class="deal-rail-btn" type="button" data-tab="payments">View payment details</button>
                </div>

                <div class="deal-card" data-collapsible-card>
                    <div class="deal-card-head"><strong>Timeline</strong><button class="deal-card-toggle" type="button" data-card-toggle aria-label="Minimize timeline">−</button></div>
                    <ul class="deal-timeline">${timeline}</ul>
                </div>

    `;

    const assets = `
        <link rel="stylesheet" href="/ux/deal-workspace.css?v=20260812-copy-a" />
        <link rel="stylesheet" href="/ux/case-blocks.css?v=20260812-copy-a" />
        <script type="application/json" data-deal-workspace-state>${JSON.stringify(
            {
                tasks,
                milestones: serializedMilestones,
                docs: workspaceDocs,
                dealStage: dealStageKey,
            },
        ).replace(/</g, "\\u003c")}</script>
        <script defer src="/ux/concept-pad.js?v=20260812-copy-a"></script>
        <script defer src="/ux/case-3d.js?v=20260812-copy-a"></script>
        <script defer src="/ux/case-room.js?v=20260812-copy-a"></script>
        <script defer src="/ux/deal-workspace.js?v=20260812-copy-a"></script>
        ${dealPresentation ? `<link rel="stylesheet" href="/ux/protected-deal.css?v=${PROTECTED_DEAL_ASSET_VERSION}" />
        <script type="application/json" data-protected-deal-state>${JSON.stringify(
            {
                caseId: caseRecord.id,
                stage: dealStageKey,
                viewerRole,
                budgetUsd: caseRecord.paymentAmountUsd ?? null,
                funded: Boolean(caseRecord.fundedAt),
                protectionEndsAt: caseRecord.protectionEndsAt
                    ? new Date(caseRecord.protectionEndsAt).toISOString()
                    : null,
                activeAgreementVersion: caseRecord.activeAgreementVersion ?? 1,
                clientId: caseRecord.clientId,
                developerId: caseRecord.developerId,
            },
        ).replace(/</g, "\\u003c")}</script>
        <script defer src="/ux/protected-deal.js?v=${PROTECTED_DEAL_ASSET_VERSION}"></script>` : ""}
    `;

    // The deal renders as a section of the Workspace OS. It used to call
    // renderPage directly with `deal-room-page vd-skin`, which hid the global
    // header, opted the page into a fourth design language, and stood up a
    // second navigation rail beside the product's real one.
    const workspaces = (await listCasesForUser(viewerId)).filter(
        (workspace) => !isHiddenGuildId(workspace.guildId),
    );

    return res.send(
        renderWorkspaceOs({
            activeSection: "deal",
            workspaces,
            activeWorkspaceId: caseRecord.id,
            // Unique per deal, but no party names: the title feeds og:title.
            title: `Deal ${caseRef} - Workspaces`,
            description: "Protected VinDevs deal room.",
            // Private, per-participant page: never indexed, followed, or cached.
            seo: { robots: "noindex, nofollow, noarchive" },
            bodyClassName: "deal-section",
            sessionUser: buildSessionUser(session),
            csrfToken: createCsrfToken(session.id),
            main,
            aside,
            assets,
        }),
    );
}
