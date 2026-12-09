/**
 * The handbook.
 *
 * Rendered from the same constants the system enforces, so it cannot drift out
 * of date the way a copied-out document does. If the matrix on this page is
 * wrong, the software is wrong.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventHandbook } from "@/views/staff/events/handbook";
import {
    CE_CAPABILITY_LABELS,
    CE_CAPABILITY_ORDER,
    CE_CONTENT_POLICY,
    CE_GIVEAWAY_RULE_TEXT,
    CE_PHASES,
    CE_PRIZE_DEFINITIONS,
    CE_RETENTION,
    CE_TIER_LABELS,
    CE_TIER_ORDER,
    CE_TRIGGER_DEFINITIONS,
    capabilityLevel,
} from "@/services/CommunityEventsService";
import {
    esc,
    note,
    renderCeWorkspace,
    respondCeNonView,
    statusChip,
} from "./_shell";

const levelChip = (level: string) => {
    const map: Record<string, [string, string]> = {
        yes: ["APPROVED", "Yes"],
        request: ["PENDING", "Request"],
        review: ["REVIEWED", "Review"],
        no: ["DENIED", "No"],
    };
    const [state, label] = map[level] ?? ["PENDING", level];
    return statusChip(state, label);
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/handbook.ts; this handler renders.
    const result = await loadEventHandbook(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce,  } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">CE handbook</h1>
                <p class="ce-lede">How events and giveaways run here. Every table on this page is generated from the rules the system actually enforces.</p>
            </div>
        </div>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">Permissions</h2>
                <p>Three tiers. Anything a tier cannot do directly becomes a queued request.</p>
            </div>
            <div class="ce-tablewrap">
                <table class="ce-table">
                    <thead>
                        <tr>
                            <th scope="col">Action</th>
                            ${CE_TIER_ORDER.map(
                                (tier) => `<th scope="col">${esc(CE_TIER_LABELS[tier])}</th>`,
                            ).join("")}
                        </tr>
                    </thead>
                    <tbody>
                        ${CE_CAPABILITY_ORDER.map(
                            (capability) => `
                                <tr>
                                    <td><strong>${esc(CE_CAPABILITY_LABELS[capability])}</strong></td>
                                    ${CE_TIER_ORDER.map(
                                        (tier) => `<td>${levelChip(capabilityLevel(capability, tier))}</td>`,
                                    ).join("")}
                                </tr>
                            `,
                        ).join("")}
                    </tbody>
                </table>
            </div>
            ${note(
                "“Request” means the action is available to you but lands in the management queue. “Review” means you can annotate and endorse someone else's request without being the one who decides it.",
            )}
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">The monthly cycle</h2>
                <p>One to two events a month, each on the same four-phase run-up.</p>
            </div>
            <div class="ce-phases">
                ${CE_PHASES.map(
                    (phase) => `
                        <article class="ce-phase">
                            <p class="ce-phase__no">Phase ${phase.number}</p>
                            <h3>${esc(phase.label)}</h3>
                            <p class="ce-phase__days">Day ${phase.dayFrom}${
                                phase.dayTo ? `–${phase.dayTo}` : " – end of month"
                            }</p>
                            <p>${esc(phase.summary)}</p>
                        </article>
                    `,
                ).join("")}
            </div>
            ${note(
                "Host is Senior (CS+) only and speaks to participants. Co-hosts are Intern (CI) or above. Every event has a script writer involved in how it is presented and how it flows. That is not optional.",
            )}
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">Timed triggers</h2>
                <p>Each trigger can change the state, notify a website audience, and post to Discord. The three are independent.</p>
            </div>
            <div class="ce-tablewrap">
                <table class="ce-table">
                    <thead>
                        <tr>
                            <th scope="col">Trigger</th>
                            <th scope="col">State change</th>
                            <th scope="col">Website notification</th>
                            <th scope="col">Bot announcement</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${CE_TRIGGER_DEFINITIONS.map(
                            (trigger) => `
                                <tr>
                                    <td>
                                        <strong>${esc(trigger.label)}</strong>
                                        <small>${esc(trigger.hint)}</small>
                                    </td>
                                    <td>${trigger.stateTo ? esc(trigger.stateTo.replace(/_/g, " ").toLowerCase()) : "—"}</td>
                                    <td>${
                                        trigger.notify === "NONE"
                                            ? "—"
                                            : esc(trigger.notify.replace(/_/g, " ").toLowerCase())
                                    }</td>
                                    <td>${trigger.announces ? "Yes" : "—"}</td>
                                </tr>
                            `,
                        ).join("")}
                    </tbody>
                </table>
            </div>
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">Prizes</h2>
                <p>How each prize type reaches a winner.</p>
            </div>
            <div class="ce-tablewrap">
                <table class="ce-table">
                    <thead>
                        <tr>
                            <th scope="col">Prize</th>
                            <th scope="col">Delivery</th>
                            <th scope="col">Notes</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${CE_PRIZE_DEFINITIONS.map(
                            (prize) => `
                                <tr>
                                    <td><strong>${esc(prize.label)}</strong></td>
                                    <td>${esc(
                                        prize.channel === "BALANCE_CREDIT"
                                            ? "Automatic balance credit"
                                            : prize.channel === "INBOX_CODE"
                                              ? "Escrowed code to the winner's inbox"
                                              : "Staff-assisted, tracked as a task",
                                    )}</td>
                                    <td>${esc(prize.note)}</td>
                                </tr>
                            `,
                        ).join("")}
                    </tbody>
                </table>
            </div>
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">Giveaway rules</h2>
                <p>Enforced by the software at submission, review and launch.</p>
            </div>
            <ul class="ce-prose">
                ${CE_GIVEAWAY_RULE_TEXT.map((rule) => `<li>${esc(rule)}</li>`).join("")}
                <li>Entry never costs anything. Where a draw is limited to premium members, a free alternate route stays open with identical odds.</li>
                <li>The winner is drawn by the website from a seed committed before entries opened and revealed afterwards, so the result can be recomputed by anyone.</li>
            </ul>
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">Event content policy</h2>
            </div>
            <ul class="ce-prose">
                ${CE_CONTENT_POLICY.map((line) => `<li>${esc(line)}</li>`).join("")}
            </ul>
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">What we keep, and for how long</h2>
                <p>CE records a Discord id, what someone entered and what they voted for. No IP address, no user agent, no browsing trail.</p>
            </div>
            <div class="ce-tablewrap">
                <table class="ce-table">
                    <thead>
                        <tr><th scope="col">Record</th><th scope="col">Kept</th><th scope="col">Why</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Escrowed prize codes</strong></td>
                            <td>${CE_RETENTION.escrowPurgeAfterDeliveryDays} days after delivery</td>
                            <td>Long enough for a redemption problem to surface, then destroyed.</td>
                        </tr>
                        <tr>
                            <td><strong>Giveaway entries</strong></td>
                            <td>${CE_RETENTION.giveawayEntryDays} days after the draw</td>
                            <td>Covers the window where a result could be disputed.</td>
                        </tr>
                        <tr>
                            <td><strong>Individual ballots</strong></td>
                            <td>${CE_RETENTION.voteRecordDays} days after archiving</td>
                            <td>Totals stay on the entry, so results survive the deletion.</td>
                        </tr>
                        <tr>
                            <td><strong>Audit trail</strong></td>
                            <td>${CE_RETENTION.auditLogDays} days</td>
                            <td>Outlives everything else so decisions stay explainable.</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            ${note(
                "Members can export or erase their own CE data at any time from the event pages. Erasure anonymises entries other people voted on rather than deleting them, so published results stay accurate.",
            )}
        </section>
    `;

    res.send(
        renderCeWorkspace({
            title: "CE handbook",
            activePath: "/staff/events/handbook",
            crumbs: [{ label: "Community Events", href: "/staff/events" }, { label: "Handbook" }],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
