/**
 * Submit an event request.
 *
 * The front door for every tier. This form carries a concept, not a finished
 * event: management turns an approved request into the real thing and seats a
 * Senior as host.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventRequestForm } from "@/views/staff/events/request";
import {
    CE_CONTENT_POLICY,
    CE_PRIZE_DEFINITIONS,
} from "@/services/CommunityEventsService";
import {
    esc,
    formatRelative,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    statusChip,
} from "./_shell";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/request.ts; this handler renders.
    const result = await loadEventRequestForm(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, mine } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">Submit an event request</h1>
                <p class="ce-lede">Describe the event you want to run. A Senior reviews it and flags anything that needs work, then management converts it into a full event page and assigns the host.</p>
            </div>
        </div>

        <div class="ce-split">
            <form class="ce-card" data-ce-form action="/api/ce/requests" data-ce-redirect="/staff/events/request?submitted=1">
                <div class="ce-section ce-stack-5">
                    <div class="ce-field">
                        <label for="title">Event title</label>
                        <input class="ce-input" id="title" name="title" required maxlength="140"
                            placeholder="Winter build showcase" />
                    </div>

                    <div class="ce-grid-2">
                        <div class="ce-field">
                            <label for="type">Type</label>
                            <select class="ce-select" id="type" name="type">
                                <option value="SUBMISSION">Submission based, where members submit work</option>
                                <option value="COMMUNITY">Community based, live in voice or stage</option>
                            </select>
                            <p class="ce-help">Submission events get a form, moderation and two rounds of voting. Community events get pre-registration and participation tracking.</p>
                        </div>
                        <div class="ce-field">
                            <label for="proposedStartAt">Proposed start</label>
                            <input class="ce-input" id="proposedStartAt" name="proposedStartAt" type="datetime-local" />
                            <p class="ce-help">Phase 4 runs from day 21 to the end of the month.</p>
                        </div>
                    </div>

                    <div class="ce-field">
                        <label for="description">What happens</label>
                        <textarea class="ce-textarea" id="description" name="description" required minlength="20"
                            placeholder="What members do, how it runs, and what makes it worth their evening."></textarea>
                        <p class="ce-help">Markdown is supported. Aim for enough that a Senior can judge it without asking you anything.</p>
                    </div>

                    <div class="ce-field">
                        <label for="rules">Rules</label>
                        <textarea class="ce-textarea" id="rules" name="rules"
                            placeholder="Eligibility, what counts as a valid entry, and how ties are handled."></textarea>
                    </div>

                    <fieldset class="ce-fieldset">
                        <legend>Prize</legend>
                        <div class="ce-grid-2">
                            <div class="ce-field">
                                <label for="prizeKind">Prize type</label>
                                <select class="ce-select" id="prizeKind" name="prizeKind">
                                    ${CE_PRIZE_DEFINITIONS.map(
                                        (prize) =>
                                            `<option value="${prize.kind}">${esc(prize.label)}</option>`,
                                    ).join("")}
                                </select>
                            </div>
                            <div class="ce-field">
                                <label for="prizeAmount">Amount per winner</label>
                                <input class="ce-input" id="prizeAmount" name="prizeAmount" type="number" min="0" step="1" />
                                <p class="ce-help">For Vinyls and VinTokens. Leave blank for gift cards and physical prizes.</p>
                            </div>
                        </div>
                        <div class="ce-field">
                            <label for="prizeDetail">Prize description</label>
                            <input class="ce-input" id="prizeDetail" name="prizeDetail" maxlength="240"
                                placeholder="1st: 5,000 Vinyls - 2nd and 3rd: 2,000 Vinyls" />
                        </div>
                        <div class="ce-field">
                            <label for="budgetNote">Budget note</label>
                            <input class="ce-input" id="budgetNote" name="budgetNote" maxlength="500"
                                placeholder="Roughly what this costs and where it comes from." />
                        </div>
                    </fieldset>

                    <p class="ce-caption" data-ce-form-error hidden></p>

                    <div class="ce-pagehead__actions">
                        <button class="ce-btn ce-btn--primary" type="submit">${icon("send")} Submit request</button>
                        <a class="ce-btn ce-btn--ghost" href="/staff/events">Cancel</a>
                    </div>
                </div>
            </form>

            <aside class="ce-aside">
                ${
                    req.query.submitted
                        ? note("Request submitted. It is now in the queue for review.", "accent")
                        : ""
                }

                <section class="ce-card">
                    <div class="ce-card__head"><h2>Event content policy</h2></div>
                    <ul class="ce-prose ce-prose--sm">
                        ${CE_CONTENT_POLICY.map((line) => `<li>${esc(line)}</li>`).join("")}
                    </ul>
                </section>

                <section class="ce-card">
                    <div class="ce-card__head"><h2>Your requests</h2></div>
                    ${
                        mine.length
                            ? `<div class="ce-section ce-stack-3">
                                ${mine
                                    .slice(0, 8)
                                    .map(
                                        (request) => `
                                            <div>
                                                <div class="ce-queue__title">
                                                    <strong  class="ce-caption">${esc(request.title)}</strong>
                                                    ${statusChip(request.status)}
                                                </div>
                                                <p class="ce-caption">${esc(formatRelative(request.createdAt))}${
                                                    request.decisionNote
                                                        ? ` - ${esc(request.decisionNote)}`
                                                        : ""
                                                }</p>
                                            </div>
                                        `,
                                    )
                                    .join("")}
                               </div>`
                            : `<p class="ce-caption">Nothing submitted yet. Requests you raise show their status here.</p>`
                    }
                </section>
            </aside>
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: "Submit an event request",
            activePath: "/staff/events",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "Event request" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
