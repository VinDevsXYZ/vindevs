/**
 * Public giveaway index.
 */

import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type GiveawayCard } from "@/views/giveaways";
import { CE_ASSET_VERSION } from "@/routes/staff/events/_shell";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data: { live, settled, claimHours } } = result.envelope;

    const card = (giveaway: GiveawayCard) => {
        return `
            <a class="ce-eventrow" href="/giveaways/${esc(giveaway.slug)}">
                <div class="ce-eventrow__date">
                    <span>Value</span>
                    <strong>$${Math.round(giveaway.prizeValueUsd)}</strong>
                </div>
                <div>
                    <h3>${esc(giveaway.prizeName)}</h3>
                    <p>${esc(giveaway.prizeDetail || giveaway.prizeLabel)}</p>
                    <p class="ce-caption">${esc(
                        giveaway.entryRequirementLabel,
                    )} - ${giveaway.entryCount} ${giveaway.entryCount === 1 ? "entry" : "entries"}</p>
                </div>
                <div>
                    <span class="ce-chip" data-state="${esc(giveaway.status)}">${esc(
                        giveaway.status.replace(/_/g, " ").toLowerCase(),
                    )}</span>
                    ${
                        giveaway.endAt && giveaway.status === "LIVE"
                            ? `<p class="ce-countdown" data-ce-countdown="${esc(
                                  new Date(giveaway.endAt).toISOString(),
                              )}">&nbsp;</p>`
                            : ""
                    }
                </div>
            </a>
        `;
    };

    const body = `
        <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
        <div class="ce-surface">
            <header class="ce-hero">
                <div>
                    <p class="ce-eyebrow">Giveaways</p>
                    <h1>Sponsored prizes, drawn by the site</h1>
                    <p class="ce-hero__lede">A sponsor puts up a prize, our team checks it is real, and the website draws the winner from a seed published before entries opened. No staff member picks the winner, and nobody hands the prize over by hand.</p>
                </div>
                <div class="ce-hero__panel">
                    <div class="ce-hero__prize">
                        <span class="ce-caption">Open now</span>
                        <strong>${live.length}</strong>
                    </div>
                    <dl class="ce-facts">
                        <div><dt>Entry cost</dt><dd>Always free</dd></div>
                        <div><dt>Claim window</dt><dd>${claimHours} hours</dd></div>
                    </dl>
                    <a class="ce-btn ce-btn--primary" href="/giveaways/submit">Sponsor a giveaway</a>
                </div>
            </header>

            <section class="ce-section">
                <div class="ce-section__head">
                    <h2 class="ce-h2">Open now</h2>
                    <p>One click to enter. One entry per person.</p>
                </div>
                ${
                    live.length
                        ? `<div class="ce-eventlist">${live.map(card).join("")}</div>`
                        : `<div class="ce-empty"><h3>Nothing open right now</h3><p>Sponsored prizes appear here as soon as the team has validated them.</p></div>`
                }
            </section>

            <section class="ce-section">
                <div class="ce-section__head">
                    <h2 class="ce-h2">Finished</h2>
                    <p>Every draw stays up with its winner and its verification.</p>
                </div>
                ${
                    settled.length
                        ? `<div class="ce-eventlist">${settled.map(card).join("")}</div>`
                        : `<div class="ce-empty"><h3>No finished draws yet</h3><p>They stay listed here permanently once they are drawn.</p></div>`
                }
            </section>
        </div>
        <script defer src="/ux/ce-events.js?v=${CE_ASSET_VERSION}"></script>
    `;

    res.send(
        renderPage({ ...shell, body }),
    );
}
