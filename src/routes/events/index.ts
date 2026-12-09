/**
 * Public events index.
 *
 * Three bands rather than one endless grid: what is on now, what is coming, and
 * the permanent record of what already happened.
 */

import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type PublicEventCard } from "@/views/events";
import { CE_ASSET_VERSION } from "@/routes/staff/events/_shell";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

const dayParts = (value: Date | null) => {
    if (!value) return { day: "—", month: "" };
    return {
        day: String(value.getDate()),
        month: value.toLocaleString("en-GB", { month: "short" }),
    };
};

const eventRow = (event: PublicEventCard) => {
    const { day, month } = dayParts(event.startAt);
    return `
        <a class="ce-eventrow" href="/events/${esc(event.slug)}">
            <div class="ce-eventrow__date">
                <span>${esc(month)}</span>
                <strong>${esc(day)}</strong>
            </div>
            <div>
                <h3>${esc(event.title)}</h3>
                <p>${esc(
                    event.summary ||
                        (event.type === "SUBMISSION"
                            ? "Submit your work, then the community votes."
                            : "Live in the Discord voice channels."),
                )}</p>
                ${event.prizeDetail ? `<p class="ce-caption">Prize: ${esc(event.prizeDetail)}</p>` : ""}
            </div>
            <div>
                <span class="ce-chip" data-state="${esc(event.state)}">${esc(
                    event.state.replace(/_/g, " ").toLowerCase(),
                )}</span>
            </div>
        </a>
    `;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data: { active, upcoming, past } } = result.envelope;

    const band = (
        title: string,
        blurb: string,
        rows: typeof active,
        emptyCopy: string,
    ) => `
        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">${esc(title)}</h2>
                <p>${esc(blurb)}</p>
            </div>
            ${
                rows.length
                    ? `<div class="ce-eventlist">${rows.map(eventRow).join("")}</div>`
                    : `<div class="ce-empty"><h3>${esc(emptyCopy)}</h3><p>Follow the events channel in Discord and you will hear about the next one first.</p></div>`
            }
        </section>
    `;

    const body = `
        <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
        <div class="ce-surface">
            <header class="ce-hero">
                <div>
                    <p class="ce-eyebrow">Community Events</p>
                    <h1>Build showcases, design contests, and live nights in Discord</h1>
                    <p class="ce-hero__lede">VinDevs runs one or two events a month. You enter through the site, the community votes here, and Vinyls or VinTokens land on your balance the moment a result is confirmed.</p>
                </div>
                <div class="ce-hero__panel">
                    <div class="ce-hero__prize">
                        <span class="ce-caption">Running now</span>
                        <strong>${active.length}</strong>
                    </div>
                    <dl class="ce-facts">
                        <div><dt>Scheduled</dt><dd>${upcoming.length}</dd></div>
                        <div><dt>In the archive</dt><dd>${past.length}</dd></div>
                    </dl>
                    <a class="ce-btn ce-btn--primary" href="/giveaways">See giveaways</a>
                </div>
            </header>

            ${band("On now", "Open for entries or votes.", active, "Nothing running right now")}
            ${band("Coming up", "Register your interest and you will be told the moment it starts.", upcoming, "Nothing scheduled yet")}
            ${band("The record", "Every event that has run, with its winners.", past, "No events have finished yet")}
        </div>
        <script defer src="/ux/ce-events.js?v=${CE_ASSET_VERSION}"></script>
    `;

    res.send(
        renderPage({ ...shell, body }),
    );
}
