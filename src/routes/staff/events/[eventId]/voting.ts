/**
 * Voting control.
 *
 * Shows the live tally, which staff can see and members cannot until the host
 * closes voting, plus the two controls that move the rounds along: cutting the
 * shortlist, and confirming winners.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventVotingView } from "@/views/staff/events/[eventId]/voting";
import {
    emptyState,
    esc,
    formatCount,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    stateChip,
    statusChip,
} from "../_shell";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/[eventId]/voting.ts.
    const result = await loadEventVotingView(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const {
        ce,
        notFound,
        event,
        phase,
        tally,
        shortlisted,
        canConfirm,
        inPublicRound,
    } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    if (notFound || !event) {
        res.status(404).send(
            renderCeWorkspace({
                title: "Event not found",
                activePath: "/staff/events/all",
                crumbs: [{ label: "Community Events", href: "/staff/events" }, { label: "Not found" }],
                access,
                sessionUser,
                sessionId,
                counts,
                body: emptyState({
                    title: "That event does not exist",
                    body: "It may have been cancelled, or the link is out of date.",
                }),
            }),
        );
        return;
    }

    const phaseLabel =
        phase === "STAFF_PREMIUM"
            ? "Staff and premium round"
            : phase === "JUDGE"
              ? "Judge panel"
              : phase === "PUBLIC"
                ? "Public round"
                : "Voting is closed";

    const rows = tally.length
        ? tally
              .map(
                  (row, index) => `
                    <tr>
                        <td class="ce-num">${index + 1}</td>
                        <td>
                            <strong>${esc(row.title)}</strong>
                            <small>${esc(shortId(row.userId))}</small>
                        </td>
                        <td>${statusChip(row.status)}</td>
                        <td class="ce-num">${formatCount(row.staffScore)}</td>
                        <td class="ce-num">${formatCount(row.publicScore)}</td>
                        <td>
                            ${
                                canConfirm && inPublicRound && row.status !== "WINNER"
                                    ? `<button class="ce-btn ce-btn--sm" type="button"
                                            data-ce-action="/api/ce/events/${esc(event.id)}/winners"
                                            data-ce-payload='{"placements":[{"submissionId":"${esc(
                                                row.submissionId,
                                            )}","placement":${index + 1}}]}'
                                            data-ce-confirm="Confirming a winner releases their prize immediately and announces the result."
                                            data-ce-confirm-title="Confirm winner"
                                            data-ce-confirm-label="Confirm and release prize"
                                            data-ce-reload>Confirm place ${index + 1}</button>`
                                    : row.placement
                                      ? `<span class="ce-chip" data-state="DELIVERED">place ${row.placement}</span>`
                                      : ""
                            }
                        </td>
                    </tr>
                  `,
              )
              .join("")
        : "";

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <div class="ce-hero__meta">
                    ${stateChip(event.state)}
                    <span class="ce-chip ce-chip--plain">${esc(phaseLabel)}</span>
                </div>
                <h1 class="ce-h1">Voting</h1>
                <p class="ce-lede">${esc(event.title)}</p>
            </div>
            <div class="ce-pagehead__actions">
                <a class="ce-btn" href="/staff/events/${esc(event.id)}">Back to builder</a>
                <a class="ce-btn" href="/staff/events/${esc(event.id)}/submissions">Submissions</a>
            </div>
        </div>

        ${
            event.resultsRevealedAt
                ? note("Results are visible to everyone. This tally is the published one.", "accent")
                : note(
                      "Members cannot see these numbers. Tallies stay hidden until the host closes voting, because a visible score turns the second half of a contest into a bandwagon.",
                  )
        }
        ${
            event.judgePanelOnly
                ? note("This event skips the staff and premium round: the judge panel scores it directly.")
                : ""
        }

        <div class="ce-stats ce-mb-5">
            <article class="ce-stat">
                <span class="ce-stat__value">${formatCount(tally.length)}</span>
                <span class="ce-stat__label">Entries in the running</span>
            </article>
            <article class="ce-stat">
                <span class="ce-stat__value">${formatCount(shortlisted.length)}</span>
                <span class="ce-stat__label">Shortlisted</span>
                <span class="ce-stat__note">Target ${event.shortlistSize}</span>
            </article>
            <article class="ce-stat">
                <span class="ce-stat__value">${formatCount(event.voteCount)}</span>
                <span class="ce-stat__label">Votes cast</span>
            </article>
            <article class="ce-stat">
                <span class="ce-stat__value">${formatCount(event.winnersCount)}</span>
                <span class="ce-stat__label">Winners to confirm</span>
            </article>
        </div>

        ${
            canConfirm && (phase === "STAFF_PREMIUM" || phase === "JUDGE")
                ? `
                    <div class="ce-card ce-mb-5">
                        <div class="ce-card__head">
                            <h2>Close round 1</h2>
                        </div>
                        <p class="ce-body ce-muted">Cuts the pool to the top ${
                            event.shortlistSize
                        } and opens the public vote. Entries tied at the cut line are all kept.</p>
                        <button class="ce-btn ce-btn--primary ce-mt-3"  type="button"
                            data-ce-action="/api/ce/events/${esc(event.id)}/shortlist"
                            data-ce-confirm-title="Publish shortlist" data-ce-confirm="This publishes the shortlist and starts the public round."
                            data-ce-confirm-label="Close round 1"
                            data-ce-reload>${icon("check")} Close and shortlist</button>
                    </div>
                `
                : ""
        }

        ${
            rows
                ? `
                    <div class="ce-tablewrap">
                        <table class="ce-table">
                            <thead>
                                <tr>
                                    <th scope="col" class="ce-num">#</th>
                                    <th scope="col">Entry</th>
                                    <th scope="col">Status</th>
                                    <th scope="col" class="ce-num">Round 1</th>
                                    <th scope="col" class="ce-num">Public</th>
                                    <th scope="col"></th>
                                </tr>
                            </thead>
                            <tbody>${rows}</tbody>
                        </table>
                    </div>
                `
                : emptyState({
                      title: "Nothing to tally yet",
                      body: "Approved entries appear here once submissions close and voting opens.",
                  })
        }
    `;

    res.send(
        renderCeWorkspace({
            title: `Voting for ${event.title}`,
            activePath: "/staff/events/all",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: event.title, href: `/staff/events/${event.id}` },
                { label: "Voting" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
