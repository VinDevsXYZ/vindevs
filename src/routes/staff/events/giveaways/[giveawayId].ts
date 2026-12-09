/**
 * One giveaway: validate, launch, and watch the draw.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadGiveawayDetail } from "@/views/staff/events/giveaways/[giveawayId]";
import {
    CE_ENTRY_REQUIREMENT_LABELS,
    CE_GIVEAWAY_RULES,
    CE_GIVEAWAY_RULE_TEXT,
    type CeEntryRequirement,
} from "@/services/CommunityEventsService";
import {
    emptyState,
    esc,
    formatCount,
    formatDateTime,
    formatRelative,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    statusChip,
} from "../_shell";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/giveaways/[giveawayId].ts.
    const result = await loadGiveawayDetail(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const {
        ce,
        notFound,
        giveaway,
        definition,
        issues,
        canReview,
        canLaunch,
        proof,
        entryRequirements,
    } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    if (notFound || !giveaway || !definition) {
        res.status(404).send(
            renderCeWorkspace({
                title: "Giveaway not found",
                activePath: "/staff/events/giveaways",
                crumbs: [
                    { label: "Community Events", href: "/staff/events" },
                    { label: "Giveaways", href: "/staff/events/giveaways" },
                    { label: "Not found" },
                ],
                access,
                sessionUser,
                sessionId,
                counts,
                body: emptyState({
                    title: "That giveaway does not exist",
                    body: "It may have been cancelled, or the link is out of date.",
                }),
            }),
        );
        return;
    }

    const reviewPanel =
        canReview && ["SUBMITTED", "UNDER_REVIEW", "CHANGES_REQUESTED"].includes(giveaway.status)
            ? `
                <section class="ce-card">
                    <div class="ce-card__head"><h2>Validation</h2></div>
                    ${
                        issues.length
                            ? `<div class="ce-section ce-stack-2">
                                ${issues
                                    .map(
                                        (issue) => `
                                            <p class="ce-note ce-note--warn">
                                                ${icon("warning")}
                                                <span><strong>${esc(issue.rule)}.</strong> ${esc(issue.detail)}</span>
                                            </p>
                                        `,
                                    )
                                    .join("")}
                               </div>`
                            : note("Every rule is satisfied. This can be approved for launch.", "accent")
                    }
                    <div class="ce-pagehead__actions ce-mt-4">
                        <button class="ce-btn ce-btn--primary" type="button"
                            ${issues.length ? "disabled aria-disabled=\"true\"" : ""}
                            data-ce-action="/api/ce/giveaways/${esc(giveaway.id)}/review"
                            data-ce-payload='{"approve":true}'
                            data-ce-prompt="Anything management should know?"
                            data-ce-reload>${icon("check")} Approve for launch</button>
                        <button class="ce-btn ce-btn--danger" type="button"
                            data-ce-action="/api/ce/giveaways/${esc(giveaway.id)}/review"
                            data-ce-payload='{"approve":false}'
                            data-ce-prompt="What does the sponsor need to fix?"
                            data-ce-reload>Send back to sponsor</button>
                    </div>
                    <p class="ce-caption ce-mt-3">Approving here does not start anything. Management sets the duration and entry rules and launches.</p>
                </section>
            `
            : "";

    const launchPanel =
        canLaunch && giveaway.status === "APPROVED"
            ? `
                <section class="ce-card">
                    <div class="ce-card__head"><h2>Launch</h2></div>
                    <form class="ce-section ce-stack-4"  data-ce-form
                        action="/api/ce/giveaways/${esc(giveaway.id)}/launch" data-ce-reload>
                        <div class="ce-grid-2">
                            <div class="ce-field">
                                <label for="durationHours">Runs for (hours)</label>
                                <input class="ce-input" id="durationHours" name="durationHours" type="number"
                                    min="1" max="720" value="${giveaway.durationHours}" />
                            </div>
                            <div class="ce-field">
                                <label for="entryRequirement">Who can enter</label>
                                <select class="ce-select" id="entryRequirement" name="entryRequirement">
                                    ${(Object.keys(CE_ENTRY_REQUIREMENT_LABELS) as CeEntryRequirement[])
                                        .map(
                                            (key) =>
                                                `<option value="${key}"${
                                                    key === giveaway.entryRequirement ? " selected" : ""
                                                }>${esc(CE_ENTRY_REQUIREMENT_LABELS[key])}</option>`,
                                        )
                                        .join("")}
                                </select>
                                <p class="ce-help">A premium restriction keeps a free alternate route open automatically, with identical odds. Entry never costs anything.</p>
                            </div>
                        </div>
                        <div class="ce-field">
                            <label for="discordChannelId">Announce in channel id</label>
                            <input class="ce-input" id="discordChannelId" name="discordChannelId" inputmode="numeric"
                                value="${esc(giveaway.discordChannelId ?? "")}" />
                        </div>
                        <div class="ce-field">
                            <label for="announcementMarkdown">Announcement</label>
                            <textarea class="ce-textarea" id="announcementMarkdown" name="announcementMarkdown"
                                placeholder="Leave blank for the standard announcement."></textarea>
                        </div>
                        <button class="ce-btn ce-btn--primary" type="submit"
                            data-ce-confirm-title="Launch draw" data-ce-confirm="Launching publishes the draw, commits the seed and posts the announcement."
                            data-ce-confirm-label="Launch giveaway">${icon("play")} Launch</button>
                    </form>
                </section>
            `
            : "";

    const drawPanel = giveaway.drawnAt
        ? `
            <section class="ce-card">
                <div class="ce-card__head"><h2>The draw</h2></div>
                <dl class="ce-facts">
                    <div><dt>Winner</dt><dd>${esc(shortId(giveaway.winnerId))}</dd></div>
                    <div><dt>Drawn</dt><dd>${esc(formatDateTime(giveaway.drawnAt))}</dd></div>
                    <div><dt>Re-draws</dt><dd>${giveaway.redrawCount}</dd></div>
                    <div><dt>Claimed</dt><dd>${
                        giveaway.winnerAckAt ? esc(formatRelative(giveaway.winnerAckAt)) : "not yet"
                    }</dd></div>
                </dl>
                ${
                    proof
                        ? `
                            <div class="ce-proof ce-mt-4">
                                <p class="ce-caption">Anyone can recompute this result. The seed hash was published when the draw opened; the seed itself was revealed when it closed.</p>
                                <dl>
                                    <div><dt>Algorithm</dt><dd>${esc(proof.algorithm ?? "")}</dd></div>
                                    <div><dt>Seed hash</dt><dd>${esc(proof.commitment ?? "")}</dd></div>
                                    ${"seed" in proof ? `<div><dt>Seed</dt><dd>${esc(proof.seed ?? "")}</dd></div>` : ""}
                                    ${
                                        "fingerprint" in proof
                                            ? `<div><dt>Entry list hash</dt><dd>${esc(proof.fingerprint ?? "")}</dd></div>`
                                            : ""
                                    }
                                    ${
                                        "commitmentOk" in proof
                                            ? `<div><dt>Verification</dt><dd>${
                                                  !proof.hadEntries
                                                      ? "no entries were received, so no winner was drawn"
                                                      : proof.commitmentOk && proof.matchesRecordedWinner
                                                        ? "seed matches the commitment and reproduces the recorded winner"
                                                        : "MISMATCH. Escalate before releasing the prize."
                                              }</dd></div>`
                                            : ""
                                    }
                                </dl>
                            </div>
                        `
                        : ""
                }
            </section>
        `
        : "";

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <div class="ce-hero__meta">
                    ${statusChip(giveaway.status)}
                    <span class="ce-chip ce-chip--plain">${esc(definition.label)}</span>
                    ${
                        giveaway.entryRequirement === "PREMIUM"
                            ? `<span class="ce-chip ce-chip--plain">free entry route open</span>`
                            : ""
                    }
                </div>
                <h1 class="ce-h1">${esc(giveaway.prizeName)}</h1>
                <p class="ce-lede">${esc(giveaway.prizeDetail || definition.note)}</p>
            </div>
            <div class="ce-pagehead__actions">
                ${
                    giveaway.status === "LIVE"
                        ? `<a class="ce-btn" href="/giveaways/${esc(giveaway.slug)}" target="_blank" rel="noopener">${icon(
                              "external",
                          )} Public page</a>`
                        : ""
                }
                ${
                    canLaunch && giveaway.status === "LIVE"
                        ? `<button class="ce-btn ce-btn--primary" type="button"
                                data-ce-action="/api/ce/giveaways/${esc(giveaway.id)}/draw"
                                data-ce-confirm-title="Draw winner now" data-ce-confirm="This closes entry early and draws the winner now."
                                data-ce-confirm-label="Draw now"
                                data-ce-reload>Draw now</button>`
                        : ""
                }
                ${
                    canLaunch && !["ENDED", "CANCELLED"].includes(giveaway.status)
                        ? `<button class="ce-btn ce-btn--danger" type="button"
                                data-ce-action="/api/ce/giveaways/${esc(giveaway.id)}/cancel"
                                data-ce-prompt="Why is this being cancelled?"
                                data-ce-danger
                                data-ce-reload>Cancel</button>`
                        : ""
                }
            </div>
        </div>

        <div class="ce-split">
            <div class="ce-section">
                ${reviewPanel}
                ${launchPanel}
                ${drawPanel}

                <section class="ce-card">
                    <div class="ce-card__head"><h2>Rules this is checked against</h2></div>
                    <ul class="ce-prose">
                        ${CE_GIVEAWAY_RULE_TEXT.map((rule) => `<li>${esc(rule)}</li>`).join("")}
                    </ul>
                </section>
            </div>

            <aside class="ce-aside">
                <section class="ce-card">
                    <div class="ce-card__head"><h2>Details</h2></div>
                    <dl class="ce-facts">
                        <div><dt>Sponsor</dt><dd>${esc(shortId(giveaway.sponsorId))}</dd></div>
                        <div><dt>Declared value</dt><dd>$${giveaway.prizeValueUsd.toFixed(2)}</dd></div>
                        <div><dt>Entry</dt><dd>${esc(
                            CE_ENTRY_REQUIREMENT_LABELS[giveaway.entryRequirement as CeEntryRequirement],
                        )}</dd></div>
                        <div><dt>Entries</dt><dd>${formatCount(giveaway.entryCount)}</dd></div>
                        <div><dt>Opens</dt><dd>${esc(formatDateTime(giveaway.startAt))}</dd></div>
                        <div><dt>Closes</dt><dd>${esc(formatDateTime(giveaway.endAt))}</dd></div>
                        <div><dt>Claim window</dt><dd>${CE_GIVEAWAY_RULES.winnerAcknowledgementHours}h</dd></div>
                    </dl>
                </section>

                <section class="ce-card">
                    <div class="ce-card__head"><h2>Escrow</h2></div>
                    ${
                        definition.escrowed
                            ? giveaway.escrowPurgedAt
                                ? note("The code was delivered and has since been destroyed.", "accent")
                                : giveaway.escrowCipher
                                  ? note(
                                        `Held encrypted. Fingerprint ${esc(
                                            giveaway.escrowFingerprint ?? "unknown",
                                        )}. It is decrypted once, at the moment the winner claims it.`,
                                    )
                                  : note("No code attached yet. This cannot be approved without one.", "warn")
                            : note("This prize type is not escrowed. Delivery is arranged with the winner.")
                    }
                    ${
                        giveaway.proofUrl
                            ? `<a class="ce-btn ce-btn--sm ce-mt-3"  href="${esc(
                                  giveaway.proofUrl,
                              )}" target="_blank" rel="noopener nofollow">${icon("external")} Proof of ownership</a>`
                            : `<p class="ce-caption ce-mt-3">No proof of ownership uploaded.</p>`
                    }
                </section>

                ${
                    giveaway.reviewNote
                        ? `
                            <section class="ce-card">
                                <div class="ce-card__head"><h2>Review note</h2></div>
                                <p class="ce-body">${esc(giveaway.reviewNote)}</p>
                                <p class="ce-caption ce-mt-2">${esc(
                                    shortId(giveaway.reviewedBy),
                                )} - ${esc(formatRelative(giveaway.reviewedAt))}</p>
                            </section>
                        `
                        : ""
                }
            </aside>
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: giveaway.prizeName,
            activePath: "/staff/events/giveaways",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "Giveaways", href: "/staff/events/giveaways" },
                { label: giveaway.prizeName },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
