import { escapeHtml, renderPage } from "@/utils/render";
import {
    DEAL_RAIL,
    deriveDealPresentation,
    getDealStage,
    listAgreementVersions,
    listDealActivity,
    listDeliverables,
    type DealStage,
} from "@/services/MiddlemanService/dealFlow";
import {
    MIDDLEMAN_HOLD_DAYS,
    calculateFeeUsdAtPercent,
    calculateTotalChargeUsdAtPercent,
    feeLabelForPercent,
    formatUsd,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import type { fetchCaseForUser } from "@/services/CaseService";
import type { SessionUserPayload } from "@/services/AuthService/sessionStore";

export const PROTECTED_DEAL_ASSET_VERSION = "20260812-visual-a";

type CaseForUser = NonNullable<Awaited<ReturnType<typeof fetchCaseForUser>>>;

/** Stages that render a focused one-decision screen instead of the workspace. */
export const isFocusedDealStage = (stage: DealStage | null) =>
    stage === "OFFER" ||
    stage === "AGREEMENT" ||
    stage === "DECLINED" ||
    stage === "EXPIRED" ||
    stage === "CANCELLED" ||
    stage === "COMPLETED";

const fmtDate = (value: Date | string | null | undefined) =>
    value
        ? new Date(value).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
          })
        : null;

const budgetLabel = (record: CaseForUser) =>
    typeof record.paymentAmountUsd === "number" && record.paymentAmountUsd > 0
        ? formatUsd(record.paymentAmountUsd)
        : "To be agreed";

const renderRail = (stage: DealStage) => {
    const presentation = deriveDealPresentation({
        dealStage: stage,
        status: "IN_REVIEW",
        paymentStatus: null,
        clientId: "",
        developerId: "",
        offerSentById: null,
        fundedAt: null,
    } as never);
    const activeIndex = presentation?.railIndex ?? 0;
    const closed =
        stage === "DECLINED" || stage === "EXPIRED" || stage === "CANCELLED";
    return `<ol class="pd-rail" aria-label="Deal progress">${DEAL_RAIL.map(
        (step, index) => {
            const state = closed
                ? index === 0
                    ? "closed"
                    : "pending"
                : index < activeIndex
                  ? "done"
                  : index === activeIndex
                    ? "current"
                    : "pending";
            return `<li class="pd-rail-step is-${state}"><span class="pd-rail-dot"></span><span class="pd-rail-label">${escapeHtml(step.label)}</span></li>`;
        }
    ).join("")}</ol>`;
};

const renderOfferCard = (record: CaseForUser) => `
    <div class="pd-offer-card">
        <h2 class="pd-offer-title">${escapeHtml(record.dealTitle ?? "Protected deal")}</h2>
        ${
            record.dealDescription
                ? `<p class="pd-offer-desc">${escapeHtml(record.dealDescription)}</p>`
                : ""
        }
        <dl class="pd-facts">
            <div><dt>Budget</dt><dd>${escapeHtml(budgetLabel(record))}</dd></div>
            <div><dt>Preferred deadline</dt><dd>${escapeHtml(fmtDate(record.dealDeadlineAt) ?? "Flexible")}</dd></div>
            ${
                record.dealRevisionPolicy
                    ? `<div><dt>Revisions</dt><dd>${escapeHtml(record.dealRevisionPolicy)}</dd></div>`
                    : ""
            }
        </dl>
    </div>`;

const renderDiscussion = (heading: string, hint: string) => `
    <section class="pd-discussion" data-pd-discussion>
        <header class="pd-discussion-head">
            <strong>${escapeHtml(heading)}</strong>
            <span>${escapeHtml(hint)}</span>
        </header>
        <div class="pd-thread" data-pd-thread aria-live="polite"></div>
        <form class="pd-composer" data-pd-composer>
            <input type="text" name="message" placeholder="Write a message…" maxlength="1500" autocomplete="off" />
            <button class="apply-button" type="submit">Send</button>
        </form>
    </section>`;

const moonPicker = () => `
    <div class="pd-moons" data-pd-moons role="radiogroup" aria-label="Moon rating">
        ${["🌑", "🌒", "🌓", "🌔", "🌕"]
            .map(
                (moon, index) =>
                    `<button type="button" class="pd-moon" data-pd-moon="${index + 1}" role="radio" aria-checked="false" aria-label="${index + 1} of 5 moons">${moon}</button>`
            )
            .join("")}
    </div>
    <div class="pd-chips" data-pd-chips>
        ${[
            "Professional",
            "Fast",
            "Great Communication",
            "Met Deadline",
            "High Quality",
            "Would Hire Again",
        ]
            .map(
                (chip) =>
                    `<button type="button" class="pd-chip" data-pd-chip="${escapeHtml(chip)}">${escapeHtml(chip)}</button>`
            )
            .join("")}
    </div>`;

export const renderDealStagePage = async ({
    caseRecord,
    viewerId,
    sessionUser,
    csrfToken,
}: {
    caseRecord: CaseForUser;
    viewerId: string;
    sessionUser: SessionUserPayload | undefined;
    csrfToken: string;
}) => {
    const stage = getDealStage(caseRecord) as DealStage;
    const presentation = deriveDealPresentation(caseRecord);
    const isClient = caseRecord.clientId === viewerId;
    const isDeveloper = caseRecord.developerId === viewerId;
    const isSender = caseRecord.offerSentById === viewerId;
    const counterparty = isClient ? caseRecord.developer : caseRecord.client;
    const client = caseRecord.client;
    const developer = caseRecord.developer;
    const [agreements, deliverables, activity] = await Promise.all([
        listAgreementVersions(caseRecord.id),
        listDeliverables(caseRecord.id),
        listDealActivity(caseRecord.id),
    ]);

    const state = {
        caseId: caseRecord.id,
        stage,
        viewerRole: isClient ? "CLIENT" : isDeveloper ? "DEVELOPER" : "STAFF",
        isSender,
        offerExpiresAt: caseRecord.offerExpiresAt
            ? new Date(caseRecord.offerExpiresAt).toISOString()
            : null,
        budgetUsd: caseRecord.paymentAmountUsd ?? null,
        funded: Boolean(caseRecord.fundedAt),
        linkedPostId: caseRecord.linkedPostId ?? null,
        counterpartyId: isClient ? caseRecord.developerId : caseRecord.clientId,
        developerId: caseRecord.developerId,
        clientId: caseRecord.clientId,
        csrfToken,
    };

    const avatar = (user: { username: string; avatarUrl: string | null }) =>
        user.avatarUrl
            ? `<img class="pd-avatar" src="${escapeHtml(user.avatarUrl)}" alt="" loading="lazy" />`
            : `<span class="pd-avatar pd-avatar--letter">${escapeHtml((user.username || "?").slice(0, 1).toUpperCase())}</span>`;

    let hero = "";
    let after = "";

    if (stage === "OFFER" && isSender) {
        hero = `
        <div class="pd-hero">
            <div class="pd-sent-mark" aria-hidden="true">✓</div>
            <h1>Offer sent</h1>
            <p class="pd-waiting">Waiting for ${escapeHtml(counterparty.username)}…</p>
            <div class="pd-countdown" data-pd-countdown hidden>
                <!-- This counts down offerExpiresAt. It was labelled "Estimated
                     response", which reads as a prediction of when they will reply. -->
                <span class="pd-countdown-label">Offer expires in</span>
                <strong data-pd-countdown-value>—</strong>
            </div>
            ${renderOfferCard(caseRecord)}
            <button class="pd-ghost" type="button" data-pd-action="cancel">Cancel offer</button>
        </div>
        ${renderDiscussion("Questions & clarifications", "Anything you send here becomes part of the deal record.")}`;
    } else if (stage === "OFFER" && !isSender) {
        hero = `
        <div class="pd-hero">
            <div class="pd-from">${avatar(isClient ? developer : client)}<span>Offer from <strong>${escapeHtml((isSender ? counterparty : isClient ? developer : client).username)}</strong></span></div>
            <h1>Do you want to take this deal?</h1>
            ${renderOfferCard(caseRecord)}
            <div class="pd-decide">
                <button class="apply-button pd-primary" type="button" data-pd-action="accept">Accept</button>
                <button class="pd-secondary" type="button" data-pd-action="clarify">Need Clarification</button>
                <button class="pd-ghost" type="button" data-pd-action="decline">Unavailable</button>
            </div>
            <div class="pd-countdown pd-countdown--quiet" data-pd-countdown hidden>
                <span class="pd-countdown-label">Respond within</span>
                <strong data-pd-countdown-value>—</strong>
            </div>
            <p class="pd-note">Accepting locks these terms as Agreement v1 and VinDevs protects the deal end-to-end.</p>
        </div>
        ${renderDiscussion("Questions & clarifications", "Asking a question keeps the offer open while you talk.")}`;
    } else if (stage === "AGREEMENT") {
        const secureAmount =
            typeof caseRecord.paymentAmountUsd === "number" &&
            caseRecord.paymentAmountUsd > 0
                ? caseRecord.paymentAmountUsd
                : null;
        // The rate stated here has to be the rate the secure button charges:
        // a managed VinDevs Teams case carries the managed rate it was quoted
        // at. Resolved in memory off the loaded record, so a legacy case
        // written before the column existed still reads as self-serve.
        const feePercent = resolveCaseFeePercent(caseRecord);
        const feeLabel = feeLabelForPercent(feePercent);
        const feeNote =
            secureAmount !== null
                ? `A ${feePercent}% ${feeLabel} of ${escapeHtml(formatUsd(calculateFeeUsdAtPercent(secureAmount, feePercent)))} is added, so the charge is ${escapeHtml(formatUsd(calculateTotalChargeUsdAtPercent(secureAmount, feePercent)))}.`
                : `A ${feePercent}% ${feeLabel} is added to the agreed budget.`;
        if (isClient) {
            hero = `
            <div class="pd-hero">
                <h1>Both of you agreed ✓</h1>
                <p class="pd-waiting">One last step: secure the budget so ${escapeHtml(developer.username)} can start.</p>
                ${renderOfferCard(caseRecord)}
                <button class="apply-button pd-primary" type="button" data-pd-action="secure">
                    ${secureAmount ? `Confirm &amp; secure ${escapeHtml(formatUsd(secureAmount))}` : "Confirm agreement"}
                </button>
                <p class="pd-note">VinDevs holds the payment safely, it is only released ${MIDDLEMAN_HOLD_DAYS} days after you approve the delivery. ${feeNote}</p>
                <button class="pd-ghost" type="button" data-pd-action="cancel">Cancel deal</button>
            </div>
            ${renderDiscussion("Deal chat", "The full workspace opens as soon as the payment is protected.")}`;
        } else {
            hero = `
            <div class="pd-hero">
                <h1>Agreement locked ✓</h1>
                <p class="pd-waiting">Waiting for ${escapeHtml(client.username)} to secure the payment…</p>
                ${renderOfferCard(caseRecord)}
                <p class="pd-note">You'll be notified the moment the payment is protected. Work can start right after.</p>
                <button class="pd-ghost" type="button" data-pd-action="cancel">Cancel deal</button>
            </div>
            ${renderDiscussion("Deal chat", "The full workspace opens as soon as the payment is protected.")}`;
        }
    } else if (stage === "DECLINED" || stage === "EXPIRED") {
        const isTheOneWhoClosed =
            stage === "DECLINED" && !isSender && (isClient || isDeveloper);
        if (isSender) {
            hero = `
            <div class="pd-hero">
                <h1>${escapeHtml(counterparty.username)} isn't available</h1>
                <p class="pd-waiting">${stage === "EXPIRED" ? "They didn't respond in time." : "They marked themselves unavailable for this one."} Your offer stays on record, nothing is lost.</p>
                <section class="pd-similar" data-pd-similar hidden>
                    <h2>Developers similar to ${escapeHtml(counterparty.username)}</h2>
                    <div class="pd-similar-list u-stack-10" data-pd-similar-list></div>
                </section>
                <a class="apply-button pd-primary" href="/marketplace/talent">Browse developers</a>
            </div>`;
        } else if (isTheOneWhoClosed) {
            hero = `
            <div class="pd-hero">
                <h1>You passed on this offer</h1>
                <p class="pd-waiting">No hard feelings, the sender was pointed to similar developers.</p>
                <a class="apply-button pd-primary" href="/workspaces">Back to workspaces</a>
            </div>`;
        } else {
            hero = `
            <div class="pd-hero">
                <h1>This offer is closed</h1>
                <p class="pd-waiting">${stage === "EXPIRED" ? "It expired without a response." : "It was marked unavailable."}</p>
                <a class="apply-button pd-primary" href="/workspaces">Back to workspaces</a>
            </div>`;
        }
    } else if (stage === "CANCELLED") {
        hero = `
        <div class="pd-hero">
            <h1>This deal was ${presentation?.stageLabel === "Refunded" ? "refunded" : "cancelled"}</h1>
            <p class="pd-waiting">The record stays archived for both sides.</p>
            <a class="apply-button pd-primary" href="/workspaces">Back to workspaces</a>
        </div>`;
    } else if (stage === "COMPLETED") {
        const released = activity.some((row) => row.kind === "released");
        const ratingTarget = isClient ? developer : client;
        hero = `
        <div class="pd-hero">
            <h1>Deal complete</h1>
            <p class="pd-waiting">${escapeHtml(client.username)} × ${escapeHtml(developer.username)}, ${escapeHtml(caseRecord.dealTitle ?? "Protected deal")}</p>
            ${
                released
                    ? `<p class="pd-released-line">Payment released${typeof caseRecord.paymentAmountUsd === "number" && caseRecord.paymentAmountUsd > 0 ? `, ${escapeHtml(formatUsd(caseRecord.paymentAmountUsd))} protected end-to-end` : ""}.</p>`
                    : `<p class="pd-released-line">Payment for this deal was handled outside VinDevs protection.</p>`
            }
            ${
                isClient || isDeveloper
                    ? `
            <section class="pd-rate" data-pd-rate data-pd-rate-target="${escapeHtml(ratingTarget.username)}" data-pd-rate-target-id="${escapeHtml(isClient ? caseRecord.developerId : caseRecord.clientId)}">
                <h2>Would you work together again?</h2>
                ${moonPicker()}
                <textarea class="pd-rate-note" data-pd-rate-note placeholder="Say a little more (optional)…" maxlength="600"></textarea>
                <div class="pd-rate-actions u-row-10">
                    <button class="apply-button pd-primary" type="button" data-pd-action="rate">Send feedback</button>
                    <button class="pd-ghost" type="button" data-pd-action="skip-rate">Maybe later</button>
                </div>
                <p class="pd-note" data-pd-rate-status hidden></p>
            </section>`
                    : ""
            }
        </div>`;
        const timeline = activity
            .map(
                (row) => `
            <li class="pd-tl-item">
                <span class="pd-tl-dot"></span>
                <div class="pd-tl-body">
                    <strong>${escapeHtml(row.title)}</strong>
                    <time>${escapeHtml(
                        new Date(row.createdAt).toLocaleString("en-US", {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                        })
                    )}</time>
                </div>
            </li>`
            )
            .join("");
        const agreementRows = agreements
            .map(
                (row) => `
            <div class="pd-arch-row">
                <strong>Agreement v${row.version}</strong>
                <span class="pd-arch-status is-${escapeHtml(row.status.toLowerCase())}">${escapeHtml(row.status === "ACTIVE" ? "Final" : row.status.toLowerCase())}</span>
                <p>${escapeHtml(row.summary.slice(0, 240))}${row.summary.length > 240 ? "…" : ""}</p>
                <small>${row.budgetUsd ? escapeHtml(formatUsd(row.budgetUsd)) + " - " : ""}${escapeHtml(fmtDate(row.deadlineAt) ?? "No deadline")}</small>
            </div>`
            )
            .join("");
        const deliverableRows = deliverables
            .map(
                (row) => `
            <div class="pd-arch-row">
                <strong>Delivery ${escapeHtml(fmtDate(row.submittedAt) ?? "")}</strong>
                <span class="pd-arch-status is-${escapeHtml(row.status.toLowerCase())}">${escapeHtml(row.status.replace(/_/g, " ").toLowerCase())}</span>
                ${row.note ? `<p>${escapeHtml(row.note.slice(0, 200))}</p>` : ""}
                <small>${row.fileIds.length} file${row.fileIds.length === 1 ? "" : "s"}${row.links.length ? ` - ${row.links.length} link${row.links.length === 1 ? "" : "s"}` : ""}</small>
            </div>`
            )
            .join("");
        after = `
        <section class="pd-archive">
            <header class="pd-archive-head">
                <h2>Permanent record</h2>
                <a class="pd-secondary" href="/cases/${encodeURIComponent(caseRecord.id)}?view=room">Open full transcript</a>
            </header>
            <div class="pd-archive-grid">
                <div class="pd-arch-col">
                    <h3>Timeline</h3>
                    <ul class="pd-timeline">${timeline || '<li class="pd-tl-item"><span class="pd-tl-dot"></span><div class="pd-tl-body"><strong>Deal record</strong></div></li>'}</ul>
                </div>
                <div class="pd-arch-col">
                    <h3>Agreement history</h3>
                    ${agreementRows || '<p class="pd-note">Locked with the original offer terms.</p>'}
                    <h3>Deliverables</h3>
                    ${deliverableRows || '<p class="pd-note">Delivered inside the workspace.</p>'}
                </div>
            </div>
            <p class="pd-archive-note">This deal is frozen forever: agreement versions, deliverables, and the full transcript are preserved as a verified deal record for both portfolios.</p>
        </section>`;
    }

    const body = `
    <div class="pd-shell" data-protected-deal data-pd-stage="${escapeHtml(stage)}">
        <header class="pd-top">
            <a class="pd-back" href="/workspaces">← Workspaces</a>
            <span class="pd-brand">Protected deal</span>
            <span class="pd-pill" data-tone="${escapeHtml(presentation?.tone ?? "info")}">${escapeHtml(presentation?.stageLabel ?? stage)}</span>
        </header>
        ${renderRail(stage)}
        ${hero}
        ${after}
        <script type="application/json" data-protected-deal-state>${JSON.stringify(state).replace(/</g, "\\u003c")}</script>
    </div>
    <link rel="stylesheet" href="/ux/protected-deal.css?v=${PROTECTED_DEAL_ASSET_VERSION}" />
    <script defer src="/ux/protected-deal.js?v=${PROTECTED_DEAL_ASSET_VERSION}"></script>`;

    return renderPage({
        title:
            stage === "COMPLETED"
                ? "Deal complete"
                : stage === "OFFER"
                  ? "Protected offer"
                  : "Protected deal",
        description: "VinDevs Protected Deal",
        // Private to the two parties: never indexed, followed, or cached.
        seo: { robots: "noindex, nofollow, noarchive" },
        navActive: "/cases",
        bodyClassName: "protected-deal-page",
        sessionUser,
        csrfToken,
        body,
    });
};
