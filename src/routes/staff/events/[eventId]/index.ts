/**
 * The event builder.
 *
 * Everything the host writes lives here and autosaves. What the host cannot
 * change alone, publishing, the roster once the event is underway, the
 * schedule after it goes live, is presented as a request rather than hidden.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventBuilder } from "@/views/staff/events/[eventId]/index";
import {
    CE_PRIZE_DEFINITIONS,
    tierAtLeast,
    triggerDefinition,
    type CeTriggerKind,
} from "@/services/CommunityEventsService";
import {
    esc,
    formatDateTime,
    formatRelative,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    stateChip,
    statusChip,
} from "../_shell";

/** datetime-local wants `YYYY-MM-DDTHH:mm` in local time, not an ISO string. */
const dateInputValue = (value: Date | null | undefined) => {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    const pad = (input: number) => String(input).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
        date.getHours(),
    )}:${pad(date.getMinutes())}`;
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/[eventId]/index.ts.
    const result = await loadEventBuilder(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const {
        ce,
        notFound,
        event,
        triggers,
        editable,
        canPublish,
        canRequestPublish,
        canRoster,
        canArchive,
        isSubmissionEvent,
        live,
        activeForm,
    } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    if (notFound || !event) {
        res.status(404).send(
            renderCeWorkspace({
                title: "Event not found",
                activePath: "/staff/events/all",
                crumbs: ce.crumbs,
                access,
                sessionUser,
                sessionId,
                counts,
                body: `
                    <div class="ce-empty">
                        ${icon("warning")}
                        <h3>That event does not exist</h3>
                        <p>It may have been cancelled, or the link is out of date.</p>
                        <a class="ce-btn" href="/staff/events/all">Back to events</a>
                    </div>
                `,
            }),
        );
        return;
    }


    const topbarActions = `
        ${
            event.state !== "DRAFT"
                ? `<a class="ce-btn ce-btn--sm" href="/events/${esc(event.slug)}" target="_blank" rel="noopener">${icon(
                      "external",
                  )} View public page</a>`
                : ""
        }
        ${
            isSubmissionEvent
                ? `<a class="ce-btn ce-btn--sm" href="/staff/events/${esc(event.id)}/submissions">Submissions</a>
                   <a class="ce-btn ce-btn--sm" href="/staff/events/${esc(event.id)}/voting">Voting</a>`
                : ""
        }
        ${
            canPublish && (event.state === "DRAFT" || event.state === "SCHEDULED")
                ? `<button class="ce-btn ce-btn--sm ce-btn--primary" type="button"
                        data-ce-action="/api/ce/events/${esc(event.id)}/publish"
                        data-ce-payload='{"immediate":true}'
                        data-ce-confirm="This puts the event page in front of members and starts the timed trigger schedule."
                        data-ce-confirm-title="Publish event"
                        data-ce-confirm-label="Publish now"
                        data-ce-reload>Publish</button>`
                : ""
        }
        ${
            !canPublish && tierAtLeast(access.tier, "senior") && event.state === "DRAFT"
                ? `<button class="ce-btn ce-btn--sm ce-btn--primary" type="button"
                        data-ce-action="/api/ce/events/${esc(event.id)}/publish-request"
                        data-ce-prompt="Anything management should know before publishing?"
                        data-ce-success="Publish request sent to management."
                        data-ce-reload>Request publish</button>`
                : ""
        }
    `;

    const timeField = (
        name: string,
        label: string,
        value: Date | null,
        help?: string,
    ) => `
        <div class="ce-field">
            <label for="${name}">${esc(label)}</label>
            <input class="ce-input" id="${name}" name="${name}" type="datetime-local"
                value="${esc(dateInputValue(value))}"${live && !canPublish ? " disabled" : ""} />
            ${help ? `<p class="ce-help">${esc(help)}</p>` : ""}
        </div>
    `;

    const triggerRows = triggers.length
        ? triggers
              .map((trigger, index) => {
                  const definition = triggerDefinition(trigger.kind as CeTriggerKind);
                  const next =
                      trigger.status === "PENDING" &&
                      triggers.findIndex((row) => row.status === "PENDING") === index;
                  return `
                    <div class="ce-timeline__row" data-status="${esc(trigger.status)}" data-next="${next}">
                        <div class="ce-timeline__when">${esc(formatDateTime(trigger.fireAt))}</div>
                        <div class="ce-timeline__pip" aria-hidden="true"></div>
                        <div class="ce-timeline__body">
                            <strong>${esc(definition?.label ?? trigger.kind)}</strong>
                            <p>${esc(definition?.hint ?? "")}</p>
                            <div class="ce-timeline__tags">
                                ${statusChip(trigger.status)}
                                ${
                                    trigger.stateTo
                                        ? `<span class="ce-chip ce-chip--plain">→ ${esc(
                                              String(trigger.stateTo).replace(/_/g, " ").toLowerCase(),
                                          )}</span>`
                                        : ""
                                }
                                ${
                                    trigger.notifyAudience !== "NONE"
                                        ? `<span class="ce-chip ce-chip--plain">notifies ${esc(
                                              trigger.notifyAudience.replace(/_/g, " ").toLowerCase(),
                                          )}</span>`
                                        : ""
                                }
                                ${
                                    trigger.announcementMarkdown
                                        ? `<span class="ce-chip ce-chip--plain">posts to Discord</span>`
                                        : ""
                                }
                            </div>
                            ${
                                trigger.lastError
                                    ? `<p class="ce-error ce-mt-2">${esc(trigger.lastError)}</p>`
                                    : ""
                            }
                            ${
                                editable && trigger.status === "PENDING"
                                    ? `
                                        <details  class="ce-mt-2">
                                            <summary class="ce-caption ce-summary">Edit the announcement</summary>
                                            <form class="ce-field ce-mt-2"  data-ce-form
                                                action="/api/ce/events/${esc(event.id)}/triggers/${esc(trigger.id)}"
                                                data-ce-method="PATCH" data-ce-success="Announcement saved.">
                                                <textarea class="ce-textarea" name="announcementMarkdown"
                                                    placeholder="Markdown, posted to Discord exactly as written.">${esc(
                                                        trigger.announcementMarkdown ?? "",
                                                    )}</textarea>
                                                <button class="ce-btn ce-btn--sm" type="submit">Save announcement</button>
                                            </form>
                                        </details>
                                    `
                                    : ""
                            }
                        </div>
                    </div>
                  `;
              })
              .join("")
        : `<p class="ce-caption">No triggers yet. Set the publish and start times and the timeline builds itself.</p>`;

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <div class="ce-hero__meta">
                    ${stateChip(event.state)}
                    <span class="ce-chip ce-chip--plain">${esc(
                        event.type === "SUBMISSION" ? "Submission based" : "Community based",
                    )}</span>
                    ${
                        event.visibility === "STAFF_ONLY"
                            ? `<span class="ce-chip ce-chip--plain">Staff only</span>`
                            : ""
                    }
                </div>
                <h1 class="ce-h1">${esc(event.title)}</h1>
                <p class="ce-lede">${esc(event.summary || "No summary yet.")}</p>
            </div>
            <div class="ce-pagehead__actions">${topbarActions}</div>
        </div>

        ${
            !editable
                ? note(
                      event.state === "ARCHIVED"
                          ? "This event is archived. It stays public as a permanent record and can no longer be edited."
                          : "You are not on this event's roster, so it is read-only for you.",
                      "warn",
                  )
                : ""
        }
        ${
            live && !canPublish && editable
                ? note(
                      "The schedule and prize block are locked while the event is live, because members have planned around what was published. Use the change request below.",
                      "accent",
                  )
                : ""
        }
        ${
            !event.scriptWriterId && editable
                ? note(
                      "No script writer assigned. Every event needs one involved in how it is presented and how it flows.",
                      "warn",
                  )
                : ""
        }

        <div class="ce-split">
            <div>
                <form class="ce-section" data-ce-autosave="/api/ce/events/${esc(event.id)}">
                    <div class="ce-card">
                        <div class="ce-card__head">
                            <h2>Content</h2>
                            <span class="ce-caption" data-ce-autosave-status>Saved</span>
                        </div>
                        <div class="ce-section ce-stack-4">
                            <div class="ce-field">
                                <label for="title">Title</label>
                                <input class="ce-input" id="title" name="title" value="${esc(event.title)}"
                                    maxlength="120"${editable ? "" : " disabled"} />
                            </div>
                            <div class="ce-field">
                                <label for="summary">Summary</label>
                                <input class="ce-input" id="summary" name="summary" value="${esc(event.summary ?? "")}"
                                    maxlength="240"${editable ? "" : " disabled"} />
                            </div>
                            <div class="ce-field">
                                <label for="descriptionMarkdown">Description</label>
                                <textarea class="ce-textarea ce-textarea--lg" id="descriptionMarkdown" name="descriptionMarkdown" ${editable ? "" : " disabled"}>${esc(
                                        event.descriptionMarkdown,
                                    )}</textarea>
                                <p class="ce-help">Markdown. This is what members read on the event page.</p>
                            </div>
                            <div class="ce-field">
                                <label for="rulesMarkdown">Rules</label>
                                <textarea class="ce-textarea" id="rulesMarkdown" name="rulesMarkdown"${
                                    editable ? "" : " disabled"
                                }>${esc(event.rulesMarkdown)}</textarea>
                            </div>
                            <div class="ce-field">
                                <label for="bannerUrl">Banner image URL</label>
                                <input class="ce-input" id="bannerUrl" name="bannerUrl" type="url"
                                    value="${esc(event.bannerUrl ?? "")}"${editable ? "" : " disabled"} />
                            </div>
                        </div>
                    </div>

                    <div class="ce-card">
                        <div class="ce-card__head"><h2>Schedule</h2></div>
                        <div class="ce-grid-2">
                            ${timeField("publishAt", "Page goes live", event.publishAt, "When the event page becomes readable.")}
                            ${timeField("startAt", "Event starts", event.startAt)}
                            ${
                                isSubmissionEvent
                                    ? `
                                        ${timeField("submissionsOpenAt", "Submissions open", event.submissionsOpenAt)}
                                        ${timeField("submissionsCloseAt", "Submissions close", event.submissionsCloseAt)}
                                        ${timeField("votingOpenAt", "Voting opens", event.votingOpenAt)}
                                        ${timeField("votingCloseAt", "Voting closes", event.votingCloseAt)}
                                    `
                                    : ""
                            }
                            ${timeField("endAt", "Event ends", event.endAt)}
                        </div>
                        <p class="ce-caption ce-mt-3">Changing any of these rebuilds the trigger timeline. Announcements you have written are kept.</p>
                    </div>

                    <div class="ce-card">
                        <div class="ce-card__head"><h2>Prize block</h2></div>
                        <div class="ce-grid-2">
                            <div class="ce-field">
                                <label for="prizeKind">Prize type</label>
                                <select class="ce-select" id="prizeKind" name="prizeKind"${
                                    live && !canPublish ? " disabled" : editable ? "" : " disabled"
                                }>
                                    ${CE_PRIZE_DEFINITIONS.map(
                                        (prize) =>
                                            `<option value="${prize.kind}"${
                                                prize.kind === event.prizeKind ? " selected" : ""
                                            }>${esc(prize.label)}</option>`,
                                    ).join("")}
                                </select>
                            </div>
                            <div class="ce-field">
                                <label for="prizeAmount">Amount per winner</label>
                                <input class="ce-input" id="prizeAmount" name="prizeAmount" type="number" min="0"
                                    value="${event.prizeAmount ?? ""}"${
                                        live && !canPublish ? " disabled" : editable ? "" : " disabled"
                                    } />
                            </div>
                            <div class="ce-field">
                                <label for="winnersCount">Winners</label>
                                <input class="ce-input" id="winnersCount" name="winnersCount" type="number" min="1" max="50"
                                    value="${event.winnersCount}"${
                                        live && !canPublish ? " disabled" : editable ? "" : " disabled"
                                    } />
                            </div>
                            <div class="ce-field">
                                <label for="prizeDetail">Prize description</label>
                                <input class="ce-input" id="prizeDetail" name="prizeDetail" maxlength="240"
                                    value="${esc(event.prizeDetail ?? "")}"${editable ? "" : " disabled"} />
                            </div>
                        </div>
                        <p class="ce-caption ce-mt-3">
                            Vinyls and VinTokens are credited automatically when winners are confirmed. Gift cards go to the winner's inbox. Physical prizes become a tracked staff task.
                        </p>
                    </div>

                    ${
                        isSubmissionEvent
                            ? `
                                <div class="ce-card" data-ce-builder>
                                    <div class="ce-card__head">
                                        <h2>Submission form</h2>
                                        <button class="ce-btn ce-btn--sm" type="button" data-ce-builder-add>${icon(
                                            "plus",
                                        )} Add field</button>
                                    </div>
                                    <input type="hidden" name="submissionFormJson" />
                                    <div class="ce-section ce-stack-3"  data-ce-builder-list>
                                        ${activeForm
                                            .map(
                                                (field) => `
                                                    <div class="ce-card ce-pad-3" data-ce-field >
                                                        <div class="ce-grid-2">
                                                            <div class="ce-field">
                                                                <label>Label</label>
                                                                <input class="ce-input" name="label" value="${esc(field.label)}" />
                                                            </div>
                                                            <div class="ce-field">
                                                                <label>Type</label>
                                                                <select class="ce-select" name="type">
                                                                    ${["text", "textarea", "url", "number", "select", "file"]
                                                                        .map(
                                                                            (type) =>
                                                                                `<option value="${type}"${
                                                                                    type === field.type ? " selected" : ""
                                                                                }>${type}</option>`,
                                                                        )
                                                                        .join("")}
                                                                </select>
                                                            </div>
                                                            <div class="ce-field">
                                                                <label>Max length</label>
                                                                <input class="ce-input" name="maxLength" type="number" min="1"
                                                                    value="${field.maxLength ?? 500}" />
                                                            </div>
                                                            <div class="ce-field ce-self-end">
                                                                <label class="ce-check">
                                                                    <input type="checkbox" name="required"${
                                                                        field.required ? " checked" : ""
                                                                    } />
                                                                    <span>Required</span>
                                                                </label>
                                                            </div>
                                                        </div>
                                                        <button class="ce-btn ce-btn--sm ce-btn--ghost ce-mt-2" type="button"
                                                            data-ce-builder-remove >${icon(
                                                                "trash",
                                                            )} Remove</button>
                                                    </div>
                                                `,
                                            )
                                            .join("")}
                                    </div>
                                    <template>
                                        <div class="ce-card ce-pad-3" data-ce-field >
                                            <div class="ce-grid-2">
                                                <div class="ce-field">
                                                    <label>Label</label>
                                                    <input class="ce-input" name="label" value="" />
                                                </div>
                                                <div class="ce-field">
                                                    <label>Type</label>
                                                    <select class="ce-select" name="type">
                                                        <option value="text">text</option>
                                                        <option value="textarea">textarea</option>
                                                        <option value="url">url</option>
                                                        <option value="number">number</option>
                                                        <option value="select">select</option>
                                                        <option value="file">file</option>
                                                    </select>
                                                </div>
                                                <div class="ce-field">
                                                    <label>Max length</label>
                                                    <input class="ce-input" name="maxLength" type="number" min="1" value="500" />
                                                </div>
                                                <div class="ce-field ce-self-end">
                                                    <label class="ce-check">
                                                        <input type="checkbox" name="required" />
                                                        <span>Required</span>
                                                    </label>
                                                </div>
                                            </div>
                                            <button class="ce-btn ce-btn--sm ce-btn--ghost" type="button" data-ce-builder-remove>Remove</button>
                                        </div>
                                    </template>
                                </div>
                            `
                            : ""
                    }

                    <div class="ce-card">
                        <div class="ce-card__head"><h2>Participation and delivery</h2></div>
                        <div class="ce-section ce-stack-3">
                            <label class="ce-check">
                                <input type="checkbox" name="preRegistrationEnabled"${
                                    event.preRegistrationEnabled ? " checked" : ""
                                }${editable ? "" : " disabled"} />
                                <span>Allow members to pre-register before it starts</span>
                            </label>
                            <label class="ce-check">
                                <input type="checkbox" name="participationOpen"${
                                    event.participationOpen ? " checked" : ""
                                }${editable ? "" : " disabled"} />
                                <span>Members can join once it is live</span>
                            </label>
                            ${
                                isSubmissionEvent
                                    ? `
                                        <label class="ce-check">
                                            <input type="checkbox" name="judgePanelOnly"${
                                                event.judgePanelOnly ? " checked" : ""
                                            }${editable ? "" : " disabled"} />
                                            <span>Judge panel instead of the staff and premium round (game jams)</span>
                                        </label>
                                        <div class="ce-grid-2">
                                            <div class="ce-field">
                                                <label for="shortlistSize">Shortlist size</label>
                                                <input class="ce-input" id="shortlistSize" name="shortlistSize" type="number"
                                                    min="1" max="100" value="${event.shortlistSize}"${
                                                        editable ? "" : " disabled"
                                                    } />
                                            </div>
                                            <div class="ce-field">
                                                <label for="staffVotesPerUser">Votes per staff voter</label>
                                                <input class="ce-input" id="staffVotesPerUser" name="staffVotesPerUser" type="number"
                                                    min="1" max="20" value="${event.staffVotesPerUser}"${
                                                        editable ? "" : " disabled"
                                                    } />
                                            </div>
                                        </div>
                                    `
                                    : ""
                            }
                            <div class="ce-field">
                                <label for="discordChannelId">Discord channel id</label>
                                <input class="ce-input" id="discordChannelId" name="discordChannelId" inputmode="numeric"
                                    value="${esc(event.discordChannelId ?? "")}"${editable ? "" : " disabled"} />
                                <p class="ce-help">Where the bot posts every announcement for this event.</p>
                            </div>
                        </div>
                    </div>
                </form>

                <section class="ce-section">
                    <div class="ce-section__head">
                        <h2 class="ce-h2">Timeline</h2>
                        <p>Fires on its own. You do not need to be online.</p>
                    </div>
                    <div class="ce-card">
                        <div class="ce-timeline">${triggerRows}</div>
                    </div>
                </section>
            </div>

            <aside class="ce-aside">
                <section class="ce-card">
                    <div class="ce-card__head"><h2>Roster</h2></div>
                    <dl class="ce-facts">
                        <div><dt>Host</dt><dd>${esc(shortId(event.hostId))}</dd></div>
                        <div><dt>Co-hosts</dt><dd>${
                            event.coHostIds.length ? esc(event.coHostIds.map(shortId).join(", ")) : "none"
                        }</dd></div>
                        <div><dt>Script writer</dt><dd>${esc(shortId(event.scriptWriterId))}</dd></div>
                        <div><dt>Created by</dt><dd>${esc(shortId(event.createdBy))}</dd></div>
                    </dl>

                    ${
                        canRoster
                            ? `
                                <form class="ce-section ce-stack-3 ce-mt-4"  data-ce-form
                                    action="/api/ce/events/${esc(event.id)}/roster" data-ce-reload>
                                    <div class="ce-field">
                                        <label for="hostId">Host id</label>
                                        <input class="ce-input" id="hostId" name="hostId" inputmode="numeric"
                                            value="${esc(event.hostId ?? "")}" />
                                    </div>
                                    <div class="ce-field">
                                        <label for="coHostIds">Co-host ids</label>
                                        <input class="ce-input" id="coHostIds" name="coHostIds"
                                            value="${esc(event.coHostIds.join(", "))}" placeholder="Comma separated" />
                                    </div>
                                    <div class="ce-field">
                                        <label for="scriptWriterId">Script writer id</label>
                                        <input class="ce-input" id="scriptWriterId" name="scriptWriterId" inputmode="numeric"
                                            value="${esc(event.scriptWriterId ?? "")}" />
                                    </div>
                                    <button class="ce-btn ce-btn--sm" type="submit">Save roster</button>
                                </form>
                            `
                            : `
                                <form class="ce-section ce-stack-3 ce-mt-4"  data-ce-form
                                    action="/api/ce/events/${esc(event.id)}/roster-request"
                                    data-ce-success="Host change request sent.">
                                    <p class="ce-caption">Your tier requests roster changes rather than making them. This goes to the management queue.</p>
                                    <div class="ce-field">
                                        <label for="hostId">Proposed host id</label>
                                        <input class="ce-input" id="hostId" name="hostId" inputmode="numeric" />
                                    </div>
                                    <div class="ce-field">
                                        <label for="reason">Why</label>
                                        <textarea class="ce-textarea ce-textarea--sm" id="reason" name="reason" required ></textarea>
                                    </div>
                                    <button class="ce-btn ce-btn--sm" type="submit">Request host change</button>
                                </form>
                            `
                    }
                </section>

                ${
                    live && editable
                        ? `
                            <section class="ce-card">
                                <div class="ce-card__head"><h2>Change request</h2></div>
                                <p class="ce-caption">For a time, prize or winner-count change while the event is live.</p>
                                <form class="ce-section ce-stack-3 ce-mt-3"  data-ce-form
                                    action="/api/ce/events/${esc(event.id)}/change-request"
                                    data-ce-success="Change request sent to management.">
                                    <div class="ce-field">
                                        <label for="changeSummary">What needs to change</label>
                                        <textarea class="ce-textarea ce-textarea--sm" id="changeSummary" name="summary" required ></textarea>
                                    </div>
                                    <button class="ce-btn ce-btn--sm" type="submit">Send change request</button>
                                </form>
                            </section>
                        `
                        : ""
                }

                <section class="ce-card">
                    <div class="ce-card__head"><h2>State</h2></div>
                    <dl class="ce-facts">
                        <div><dt>Current</dt><dd>${stateChip(event.state)}</dd></div>
                        <div><dt>Participants</dt><dd>${event.participantCount}</dd></div>
                        <div><dt>Pre-registered</dt><dd>${event.preRegisteredCount}</dd></div>
                        <div><dt>Submissions</dt><dd>${event.submissionCount}</dd></div>
                        <div><dt>Updated</dt><dd>${esc(formatRelative(event.updatedAt))}</dd></div>
                    </dl>
                    ${
                        canArchive && event.state === "ENDED"
                            ? `<button class="ce-btn ce-btn--sm ce-mt-3"  type="button"
                                    data-ce-action="/api/ce/events/${esc(event.id)}/state"
                                    data-ce-payload='{"state":"ARCHIVED"}'
                                    data-ce-confirm-title="Archive event" data-ce-confirm="Archiving locks the event. The page stays public as a permanent record."
                                    data-ce-confirm-label="Archive"
                                    data-ce-reload>${icon("archive")} Archive event</button>`
                            : ""
                    }
                    ${
                        canPublish && !["ARCHIVED", "CANCELLED"].includes(event.state)
                            ? `<button class="ce-btn ce-btn--sm ce-btn--danger ce-mt-2"  type="button"
                                    data-ce-action="/api/ce/events/${esc(event.id)}/state"
                                    data-ce-payload='{"state":"CANCELLED"}'
                                    data-ce-confirm-title="Cancel event" data-ce-confirm="Cancelling stops every pending trigger. Members who registered are not notified automatically."
                                    data-ce-confirm-label="Cancel event"
                                    data-ce-danger
                                    data-ce-reload>Cancel event</button>`
                            : ""
                    }
                </section>

                ${
                    event.state === "ENDED" || event.state === "ARCHIVED"
                        ? `
                            <section class="ce-card">
                                <div class="ce-card__head"><h2>Recap</h2></div>
                                <form class="ce-section ce-stack-3"  data-ce-form
                                    action="/api/ce/events/${esc(event.id)}/recap" data-ce-reload>
                                    <div class="ce-field">
                                        <label for="recapMarkdown">What happened</label>
                                        <textarea class="ce-textarea ce-textarea--lg" id="recapMarkdown" name="recapMarkdown"  placeholder="What happened, who hosted, who won, notable submissions.">${esc(
                                                event.recapMarkdown ?? "",
                                            )}</textarea>
                                    </div>
                                    <button class="ce-btn ce-btn--sm ce-btn--primary" type="submit">Publish recap</button>
                                </form>
                            </section>
                        `
                        : ""
                }
            </aside>
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: event.title,
            activePath: "/staff/events/all",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "Events", href: "/staff/events/all" },
                { label: event.title },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
