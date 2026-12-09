/**
 * Create a full event draft. Senior and above.
 *
 * A draft is not visible to anyone outside the CE team until management
 * publishes it, so this form is deliberately short: the detail belongs in the
 * builder, where autosave means nothing gets lost.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadNewEventDraft } from "@/views/staff/events/new";
import {
    CE_PRIZE_DEFINITIONS,
} from "@/services/CommunityEventsService";
import {
    esc,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
} from "./_shell";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/new.ts; this handler renders.
    const result = await loadNewEventDraft(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, prizeDefinitions } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">New event draft</h1>
                <p class="ce-lede">Start the shell, then build it out. Nothing here is visible to members until management publishes or schedules it.</p>
            </div>
        </div>

        <div class="ce-split">
            <form class="ce-card" data-ce-form action="/api/ce/events">
                <div class="ce-section ce-stack-5">
                    <div class="ce-field">
                        <label for="title">Title</label>
                        <input class="ce-input" id="title" name="title" required maxlength="120" />
                    </div>

                    <div class="ce-field">
                        <label for="summary">One-line summary</label>
                        <input class="ce-input" id="summary" name="summary" maxlength="240"
                            placeholder="Shown on the events list and in search results." />
                    </div>

                    <div class="ce-grid-2">
                        <div class="ce-field">
                            <label for="type">Type</label>
                            <select class="ce-select" id="type" name="type">
                                <option value="SUBMISSION">Submission based</option>
                                <option value="COMMUNITY">Community based</option>
                            </select>
                        </div>
                        <div class="ce-field">
                            <label for="visibility">Visibility</label>
                            <select class="ce-select" id="visibility" name="visibility">
                                <option value="PUBLIC">Public</option>
                                <option value="STAFF_ONLY">Staff only</option>
                            </select>
                        </div>
                    </div>

                    <div class="ce-grid-2">
                        <div class="ce-field">
                            <label for="startAt">Starts</label>
                            <input class="ce-input" id="startAt" name="startAt" type="datetime-local" />
                        </div>
                        <div class="ce-field">
                            <label for="endAt">Ends</label>
                            <input class="ce-input" id="endAt" name="endAt" type="datetime-local" />
                        </div>
                    </div>

                    <fieldset class="ce-fieldset">
                        <legend>Prize block</legend>
                        <div class="ce-grid-2">
                            <div class="ce-field">
                                <label for="prizeKind">Type</label>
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
                            </div>
                        </div>
                        <div class="ce-field">
                            <label for="winnersCount">How many winners</label>
                            <input class="ce-input" id="winnersCount" name="winnersCount" type="number" min="1" max="50" value="3" />
                        </div>
                    </fieldset>

                    <div class="ce-field">
                        <label for="hostId">Host (Discord id)</label>
                        <input class="ce-input" id="hostId" name="hostId" inputmode="numeric"
                            placeholder="Leave blank to host it yourself" />
                        <p class="ce-help">The host must be CS+ . If the id you enter is not a Senior, they are seated as a co-host instead and you keep the host seat.</p>
                    </div>

                    <p class="ce-caption" data-ce-form-error hidden></p>

                    <div class="ce-pagehead__actions">
                        <button class="ce-btn ce-btn--primary" type="submit">${icon("plus")} Create draft</button>
                        <a class="ce-btn ce-btn--ghost" href="/staff/events">Cancel</a>
                    </div>
                </div>
            </form>

            <aside class="ce-aside">
                ${note(
                    "One to two events a month. The budget is allocated monthly and splitting it across two is not ideal.",
                )}
                ${note(
                    "Every event needs a script writer involved in how it is presented and how it flows. That is not optional. Set one in the builder.",
                    "accent",
                )}
            </aside>
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: "New event draft",
            activePath: "/staff/events",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "New draft" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
