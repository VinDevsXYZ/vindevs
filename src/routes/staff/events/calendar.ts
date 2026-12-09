/**
 * The monthly cycle.
 *
 * Four phases, derived from the calendar rather than advanced by hand, with the
 * month's events laid against them.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventCalendar } from "@/views/staff/events/calendar";
import {
    monthLabel,
    shiftMonth,
} from "@/services/CommunityEventsService";
import {
    emptyState,
    esc,
    formatDate,
    formatDateTime,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    stateChip,
} from "./_shell";

const MONTH_PATTERN = /^\d{4}-\d{2}$/;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/calendar.ts; this handler renders.
    const result = await loadEventCalendar(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, month, overview, handoff } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const eventsInPhase = (fromDay: number, toDay: number | null) =>
        overview.events.filter((event) => {
            if (!event.startAt) return false;
            const day = new Date(event.startAt).getUTCDate();
            return day >= fromDay && (toDay === null || day <= toDay);
        });

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <p class="ce-eyebrow">Monthly cycle</p>
                <h1 class="ce-h1">${esc(overview.label)}</h1>
                <p class="ce-lede">${overview.scheduled} of ${overview.limit} slots used. The budget is allocated monthly, and one strong event beats two thin ones.</p>
            </div>
            <div class="ce-pagehead__actions">
                <a class="ce-btn" href="?month=${esc(shiftMonth(month, -1))}">${icon("chevronLeft")} ${esc(
                    monthLabel(shiftMonth(month, -1)).split(" ")[0],
                )}</a>
                <a class="ce-btn" href="?month=${esc(shiftMonth(month, 1))}">${esc(
                    monthLabel(shiftMonth(month, 1)).split(" ")[0],
                )} ${icon("chevronRight")}</a>
            </div>
        </div>

        ${
            handoff.inWindow
                ? note(
                      `Recording handoff window is open: last month's event recording goes to the Media Team for a YouTube upload between the 4th and the 6th.`,
                      "accent",
                  )
                : ""
        }
        ${overview.atLimit ? note("This month is at the event ceiling.", "warn") : ""}

        <section class="ce-section">
            ${overview.phases
                .map((phase) => {
                    const events = eventsInPhase(phase.dayFrom, phase.dayTo);
                    return `
                        <article class="ce-card ce-card--current" data-current="${phase.current}">
                            <div class="ce-card__head">
                                <div>
                                    <p class="ce-eyebrow">Phase ${phase.number} - day ${phase.dayFrom}${
                                        phase.dayTo ? `–${phase.dayTo}` : " to end of month"
                                    }</p>
                                    <h2 class="ce-h3">${esc(phase.label)}</h2>
                                </div>
                                ${phase.current ? `<span class="ce-tier">Now</span>` : ""}
                            </div>
                            <p class="ce-body ce-muted ce-measure">${esc(phase.summary)}</p>
                            ${
                                events.length
                                    ? `
                                        <div class="ce-eventlist ce-mt-4">
                                            ${events
                                                .map(
                                                    (event) => `
                                                        <a class="ce-eventrow" href="/staff/events/${esc(event.id)}">
                                                            <div class="ce-eventrow__date">
                                                                <span>${esc(
                                                                    formatDate(event.startAt).split(" ")[1] ?? "",
                                                                )}</span>
                                                                <strong>${esc(
                                                                    formatDate(event.startAt).split(" ")[0] ?? "",
                                                                )}</strong>
                                                            </div>
                                                            <div>
                                                                <h3>${esc(event.title)}</h3>
                                                                <p>${esc(
                                                                    event.summary ||
                                                                        (event.type === "SUBMISSION"
                                                                            ? "Submission based"
                                                                            : "Community based"),
                                                                )}</p>
                                                                <p class="ce-caption">Host ${esc(
                                                                    shortId(event.hostId),
                                                                )} - ${esc(formatDateTime(event.startAt))}</p>
                                                            </div>
                                                            <div>${stateChip(event.state)}</div>
                                                        </a>
                                                    `,
                                                )
                                                .join("")}
                                        </div>
                                    `
                                    : `<p class="ce-caption ce-mt-3">No event scheduled inside this window.</p>`
                            }
                        </article>
                    `;
                })
                .join("")}
        </section>

        ${
            overview.events.length
                ? ""
                : emptyState({
                      title: "Nothing scheduled this month",
                      body: "Once an event has a start time it appears against the phase it lands in.",
                  })
        }
    `;

    res.send(
        renderCeWorkspace({
            title: `${overview.label} monthly cycle`,
            activePath: "/staff/events/calendar",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "Monthly cycle" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
