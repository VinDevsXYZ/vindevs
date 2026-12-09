/**
 * The public giveaway page.
 *
 * Odds, entry, the result, and the arithmetic behind the result. The
 * verification block is not decoration: the seed hash was published before the
 * first entry, so anyone can recompute the draw and land on the same person.
 */

import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/giveaways/[slug]";
import { CE_ASSET_VERSION } from "@/routes/staff/events/_shell";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

const when = (value: Date | null | undefined) =>
    value
        ? new Date(value).toLocaleString("en-GB", {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
          })
        : "—";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;

    if (data.state === "not_found") {
        res.status(404).send(
            renderPage({
                ...shell,
                body: `
                    <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
                    <div class="ce-surface">
                        <div class="ce-empty">
                            <h3>We could not find that giveaway</h3>
                            <p>It may still be in review, or the link is out of date.</p>
                            <a class="ce-btn ce-btn--primary" href="/giveaways">All giveaways</a>
                        </div>
                    </div>
                `,
            }),
        );
        return;
    }

    const { giveaway, definition, eligibility, entryState, entered, proof, claimHours, entryNotice, csrfToken } = data;
    const odds =
        giveaway.entryCount > 0
            ? `1 in ${giveaway.entryCount}${entered ? "" : " (1 in " + (giveaway.entryCount + 1) + " if you enter)"}`
            : "You would be the first entry";

    const entryPanel = (() => {
        if (entryState === "claim") {
            return `
                <div class="ce-section ce-stack-3">
                    <p class="ce-note ce-note--accent"><span>You won. Claim it within ${
                        claimHours
                    } hours or it is re-drawn.</span></p>
                    <button class="ce-btn ce-btn--primary ce-btn--lg" type="button"
                        data-ce-action="/api/ce/giveaways/${esc(giveaway.id)}/claim"
                        data-ce-reload>Claim my prize</button>
                </div>
            `;
        }

        if (entryState === "closed") {
            return `<p class="ce-caption">Entry is closed.</p>`;
        }

        if (entryState === "sign_in") {
            return `<a class="ce-btn ce-btn--primary ce-btn--lg" href="/login/start?next=${encodeURIComponent(
                `/giveaways/${giveaway.slug}`,
            )}">Sign in to enter</a>`;
        }

        if (entryState === "entered") {
            return `
                <div class="ce-section ce-stack-3">
                    <p class="ce-note ce-note--accent"><span>You are entered. Odds right now: ${esc(
                        odds,
                    )}.</span></p>
                    <button class="ce-btn" type="button"
                        data-ce-action="/api/ce/giveaways/${esc(giveaway.id)}/leave"
                        data-ce-confirm-title="Withdraw your entry" data-ce-confirm="Withdrawing deletes your entry entirely."
                        data-ce-confirm-label="Withdraw"
                        data-ce-reload>Withdraw my entry</button>
                </div>
            `;
        }

        if (entryState === "blocked") {
            return `<p class="ce-note ce-note--warn"><span>${esc(
                eligibility.reason ?? "You cannot enter this giveaway.",
            )}</span></p>`;
        }

        return `
            <form class="ce-section ce-stack-3"  data-ce-form
                action="/api/ce/giveaways/${esc(giveaway.id)}/enter" data-ce-reload>
                ${
                    eligibility.viaFreeEntry
                        ? `<p class="ce-note"><span>This draw is aimed at premium members, so you are entering through the free route. Same odds, no cost.</span></p>`
                        : ""
                }
                <label class="ce-check">
                    <input type="checkbox" name="consent" required />
                    <span>Enter me, and record that I did</span>
                </label>
                <button class="ce-btn ce-btn--primary ce-btn--lg" type="submit">Enter the giveaway</button>
                <p class="ce-caption">${esc(entryNotice)}</p>
            </form>
        `;
    })();

    const proofPanel = proof?.drawn
        ? `
            <section class="ce-section">
                <div class="ce-section__head">
                    <h2 class="ce-h2">How this was drawn</h2>
                    <p>The seed hash below was published when entry opened, before anyone had entered. The seed itself was revealed when the draw closed.</p>
                </div>
                <div class="ce-proof">
                    <dl>
                        <div><dt>Method</dt><dd>${esc(proof.algorithm ?? "")}</dd></div>
                        <div><dt>Seed hash</dt><dd>${esc(proof.commitment ?? "")}</dd></div>
                        <div><dt>Revealed seed</dt><dd>${esc(proof.seed ?? "")}</dd></div>
                        <div><dt>Entry list hash</dt><dd>${esc(proof.fingerprint ?? "")}</dd></div>
                        <div><dt>Entries in the draw</dt><dd>${proof.entryCount ?? 0}</dd></div>
                        <div><dt>Round</dt><dd>${proof.round ?? 0}</dd></div>
                        <div><dt>Check</dt><dd>${
                            !proof.hadEntries
                                ? "no entries were received, so no winner was drawn"
                                : proof.commitmentOk && proof.matchesRecordedWinner
                                  ? "seed matches the published hash and reproduces the recorded winner"
                                  : "mismatch. Please report this."
                        }</dd></div>
                    </dl>
                </div>
            </section>
        `
        : "";

    const body = `
        <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
        <div class="ce-surface">
            <header class="ce-hero">
                <div>
                    <div class="ce-hero__meta">
                        <span class="ce-chip" data-state="${esc(giveaway.status)}">${esc(
                            giveaway.status.replace(/_/g, " ").toLowerCase(),
                        )}</span>
                        <span class="ce-chip ce-chip--plain">${esc(definition.label)}</span>
                    </div>
                    <h1>${esc(giveaway.prizeName)}</h1>
                    <p class="ce-hero__lede">${esc(giveaway.prizeDetail || definition.note)}</p>
                </div>

                <div class="ce-hero__panel">
                    <div class="ce-hero__prize">
                        <span class="ce-caption">Prize value</span>
                        <strong>$${giveaway.prizeValueUsd.toFixed(2)}</strong>
                        <span class="ce-caption">Entry is free</span>
                    </div>
                    <dl class="ce-facts">
                        <div><dt>Entries</dt><dd>${giveaway.entryCount}</dd></div>
                        <div><dt>Your odds</dt><dd>${esc(odds)}</dd></div>
                        <div><dt>Who can enter</dt><dd>${esc(
                            giveaway.entryRequirementLabel,
                        )}</dd></div>
                        <div><dt>Closes</dt><dd>${esc(when(giveaway.endAt))}</dd></div>
                    </dl>
                    ${
                        giveaway.endAt && giveaway.status === "LIVE"
                            ? `<p class="ce-countdown" data-ce-countdown="${esc(
                                  new Date(giveaway.endAt).toISOString(),
                              )}">&nbsp;</p>`
                            : ""
                    }
                    ${entryPanel}
                </div>
            </header>

            ${
                giveaway.hasWinner
                    ? `
                        <section class="ce-section">
                            <div class="ce-section__head"><h2 class="ce-h2">Result</h2></div>
                            <div class="ce-card">
                                <p class="ce-body">Drawn ${esc(when(giveaway.drawnAt))}${
                                    giveaway.redrawCount
                                        ? ` after ${giveaway.redrawCount} re-draw${
                                              giveaway.redrawCount === 1 ? "" : "s"
                                          } for unclaimed prizes`
                                        : ""
                                }.</p>
                                <p class="ce-caption ce-mt-2">${
                                    giveaway.winnerHasClaimed
                                        ? "The winner has claimed the prize."
                                        : `Waiting on the winner to claim. If they do not within ${claimHours} hours it is re-drawn.`
                                }</p>
                            </div>
                        </section>
                    `
                    : ""
            }

            ${proofPanel}

            <section class="ce-section">
                <div class="ce-section__head"><h2 class="ce-h2">How a giveaway runs</h2></div>
                <div class="ce-prose">
                    <ul>
                        <li>A sponsor puts up the prize and uploads proof they hold it. Digital codes are encrypted the moment they arrive and are readable only at the point the winner claims.</li>
                        <li>A CE Senior checks it against the giveaway rules. Management sets the entry rules and launches it.</li>
                        <li>Entry is one click and always free. Where a draw is aimed at premium members, a no-cost route stays open with identical odds.</li>
                        <li>The website draws the winner. No staff member selects, and the result can be recomputed by anyone from the published seed.</li>
                        <li>The prize is released to the winner automatically, either as a code in their site inbox or as a balance credit. No staff member sits in the middle.</li>
                    </ul>
                </div>
            </section>
        </div>
        <script defer src="/ux/ce-events.js?v=${CE_ASSET_VERSION}"></script>
    `;

    res.send(
        renderPage({ ...shell, body, csrfToken }),
    );
}
