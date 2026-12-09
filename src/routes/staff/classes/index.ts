import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/classes";
import { respondStaffNonView } from "../_denied";

const formatDayName = (value: Date) =>
    new Date(value).toLocaleDateString(undefined, {
        weekday: "short",
    });

const formatDayNumber = (value: Date) =>
    new Date(value).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
    });

const formatTime = (value: Date) =>
    new Date(value).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
    });

const resolveClassEnd = (startsAt: Date, endsAt: Date | null, durationMin: number | null) => {
    if (endsAt) return endsAt;
    const minutes = durationMin && durationMin > 0 ? durationMin : 60;
    return new Date(new Date(startsAt).getTime() + minutes * 60_000);
};

const formatTimeRange = (startsAt: Date, endsAt: Date | null, durationMin: number | null) =>
    `${formatTime(startsAt)} - ${formatTime(resolveClassEnd(startsAt, endsAt, durationMin))}`;

const formatDuration = (durationMin: number | null) => {
    if (!durationMin) return "Open length";
    if (durationMin < 60) return `${durationMin} min`;
    const hours = Math.floor(durationMin / 60);
    const minutes = durationMin % 60;
    return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
};

const renderClassActions = (id: string, status: string) => `
    ${
        status === "SCHEDULED"
            ? `<button class="button button-secondary" data-action="start" data-id="${escapeHtml(
                  id
              )}">Go live</button>`
            : ""
    }
    ${
        status === "LIVE"
            ? `<a class="apply-button" href="/staff/classes/host?id=${encodeURIComponent(
                  id
              )}">Host</a>
               <button class="button button-secondary" data-action="end" data-id="${escapeHtml(
                   id
               )}">End</button>`
            : ""
    }
    ${
        status === "SCHEDULED" || status === "LIVE"
            ? `<button class="button button-secondary" data-action="cancel" data-id="${escapeHtml(
                  id
              )}">Cancel</button>`
            : ""
    }
    <button class="button button-secondary" data-action="delete" data-id="${escapeHtml(
        id
    )}">Delete</button>
`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    const { classes, guilds, schedulerDays, weekClassCount, liveCount, upcomingCount, publicCount } = data;
    const hostingGuildOptions = guilds
        .map(
            (guild) =>
                `<option value="${escapeHtml(guild.id)}">${escapeHtml(
                    guild.name ?? guild.id
                )}</option>`
        )
        .join("");

    const schedulerColumns = schedulerDays
        .map(({ date, isToday, classes: dayClasses }) => {
            const dayCards = dayClasses.length
                ? dayClasses
                      .map(
                          (c) => `<article class="scheduler-event scheduler-event--${escapeHtml(
                              c.status.toLowerCase()
                          )}">
                    <div class="scheduler-event__top">
                        <span class="class-status class-status--${escapeHtml(
                            c.status.toLowerCase()
                        )}">${escapeHtml(c.status)}</span>
                        <time>${escapeHtml(formatTimeRange(c.startsAt, c.endsAt, c.durationMin))}</time>
                    </div>
                    <h3>${escapeHtml(c.title)}</h3>
                    <div class="scheduler-event__meta">
                        ${
                            c.topic
                                ? `<span>${escapeHtml(c.topic)}</span>`
                                : `<span>${escapeHtml(c.visibility)}</span>`
                        }
                        <span>${escapeHtml(formatDuration(c.durationMin))}</span>
                    </div>
                    ${
                        c.summary
                            ? `<p>${escapeHtml(c.summary)}</p>`
                            : `<p class="scheduler-event__muted">No summary added.</p>`
                    }
                    <div class="scheduler-event__footer">
                        <span>${escapeHtml(c.hostName ?? c.hostId)}</span>
                        <span>${escapeHtml(c.locationKind)}</span>
                    </div>
                    ${
                        c.trialStatus && c.trialStatus !== "IDLE"
                            ? `<div class="scheduler-event__meta"><span>Trial ${escapeHtml(
                                  c.trialStatus
                              )}</span></div>`
                            : ""
                    }
                    <div class="class-actions">${renderClassActions(c.id, c.status)}</div>
                </article>`
                      )
                      .join("")
                : `<div class="scheduler-empty">
                    <strong>Open day</strong>
                    <span>No classes scheduled.</span>
                </div>`;
            return `<section class="scheduler-day${isToday ? " is-today" : ""}">
                <header class="scheduler-day__head">
                    <span>${escapeHtml(formatDayName(date))}${
                        isToday
                            ? ` <em class="scheduler-day__today">Today</em>`
                            : ""
                    }</span>
                    <strong>${escapeHtml(formatDayNumber(date))}</strong>
                    <em>${dayClasses.length} ${dayClasses.length === 1 ? "class" : "classes"}</em>
                </header>
                <div class="scheduler-day__events">${dayCards}</div>
            </section>`;
        })
        .join("");

    const agendaRows = classes.length
        ? classes
              .map(
                  (c) => `<article class="agenda-row" data-class="${escapeHtml(c.id)}">
                <div class="agenda-row__date">
                    <strong>${escapeHtml(formatDayNumber(c.startsAt))}</strong>
                    <span>${escapeHtml(formatTime(c.startsAt))}</span>
                </div>
                <div class="agenda-row__main">
                    <div class="agenda-row__title">
                        <h3>${escapeHtml(c.title)}</h3>
                        <span class="class-status class-status--${escapeHtml(
                            c.status.toLowerCase()
                        )}">${escapeHtml(c.status)}</span>
                    </div>
                    <p>${escapeHtml(
                        [
                            c.topic,
                            c.hostName ?? c.hostId,
                            c.visibility,
                            c.hostGuildId ? `Guild: ${c.hostGuildId}` : null,
                            c.locationRef ? `${c.locationKind}: ${c.locationRef}` : c.locationKind,
                        ]
                            .filter(Boolean)
                            .join(" / ")
                    )}</p>
                </div>
                <div class="class-actions">${renderClassActions(c.id, c.status)}</div>
            </article>`
              )
              .join("")
        : `<div class="scheduler-empty scheduler-empty--wide">
            <strong>No classes scheduled</strong>
            <span>Create the first class from the scheduler panel.</span>
        </div>`;

    const body = `
        <div class="container class-scheduler-page">
            <header class="class-scheduler-hero">
                <div>
                    <span class="scheduler-kicker">Class operations</span>
                    <h1>Class scheduling</h1>
                    <p>Plan the next week, open live sessions, and keep public classes visible from one scheduler.</p>
                </div>
                <div class="class-scheduler-hero__actions">
                    <a class="button button-secondary" href="/classes">Public schedule</a>
                    <a class="apply-button" href="#schedule-form">New class</a>
                </div>
            </header>

            <section class="scheduler-stat-strip" aria-label="Class schedule summary">
                <div><span>Live now</span><strong>${liveCount}</strong></div>
                <div><span>Upcoming</span><strong>${upcomingCount}</strong></div>
                <div><span>This week</span><strong>${weekClassCount}</strong></div>
                <div><span>Public</span><strong>${publicCount}</strong></div>
            </section>

            <div class="scheduler-workspace">
                <aside class="scheduler-create-panel" id="schedule-form">
                    <div class="scheduler-panel-head">
                        <span class="scheduler-kicker">Create</span>
                        <h2>Schedule a new class</h2>
                    </div>
                    <form data-form="class">
                        <label>
                            <span>Title</span>
                            <input name="title" placeholder="Portfolio review workshop" required maxlength="120" />
                        </label>
                        <label>
                            <span>Topic</span>
                            <input name="topic" placeholder="Track or focus" maxlength="80" />
                        </label>
                        <div class="scheduler-form-grid">
                            <label>
                                <span>Starts</span>
                                <input name="startsAt" type="datetime-local" required />
                            </label>
                            <label>
                                <span>Duration</span>
                                <input name="durationMin" type="number" placeholder="60" min="5" max="600" />
                            </label>
                        </div>
                        <div class="scheduler-form-grid">
                            <label>
                                <span>Visibility</span>
                                <select name="visibility">
                                    <option value="PUBLIC">Public</option>
                                    <option value="STAFF">Staff only</option>
                                </select>
                            </label>
                            <label>
                                <span>Seats</span>
                                <input name="capacity" type="number" placeholder="Open" min="1" max="999" />
                            </label>
                        </div>
                        <label>
                            <span>Hosting guild</span>
                            <select name="hostGuildId">
                                <option value="">Primary setup guild</option>
                                ${hostingGuildOptions}
                            </select>
                        </label>
                        <label>
                            <span>Location</span>
                            <select name="locationKind">
                                <option value="DISCORD">Discord channel</option>
                                <option value="STAGE">Discord stage</option>
                                <option value="VOICE">Voice channel</option>
                                <option value="EXTERNAL">External link</option>
                            </select>
                        </label>
                        <label>
                            <span>Channel or URL</span>
                            <input name="locationRef" placeholder="Channel ID or https://..." maxlength="400" />
                        </label>
                        <label>
                            <span>Summary</span>
                            <textarea name="summary" placeholder="What attendees should expect" maxlength="500" rows="4"></textarea>
                        </label>
                        <button class="apply-button" type="submit">Schedule class</button>
                    </form>
                </aside>

                <main class="scheduler-main" aria-label="Weekly class scheduler">
                    <div class="scheduler-toolbar">
                        <div>
                            <span class="scheduler-kicker">Next 7 days</span>
                            <h2>Weekly scheduler</h2>
                        </div>
                        <div class="scheduler-toolbar__legend">
                            <span><i class="legend-dot legend-dot--live"></i> Live</span>
                            <span><i class="legend-dot legend-dot--scheduled"></i> Scheduled</span>
                            <span><i class="legend-dot legend-dot--closed"></i> Closed</span>
                        </div>
                    </div>
                    <div class="scheduler-board">${schedulerColumns}</div>
                </main>
            </div>

            <section class="agenda-panel" aria-label="All classes agenda">
                <div class="scheduler-toolbar">
                    <div>
                        <span class="scheduler-kicker">Agenda</span>
                        <h2>All classes</h2>
                    </div>
                </div>
                <div class="agenda-list">${agendaRows}</div>
            </section>
        </div>
        <style>
            .class-scheduler-page{max-width:1280px;}
            .class-scheduler-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;margin:20px 0 18px;}
            .class-scheduler-hero h1{font-family:var(--font-display);font-size:2.2rem;line-height:1.05;margin:4px 0 0;color:oklch(0.96 0.012 255);}
            .class-scheduler-hero p{max-width:62ch;margin:8px 0 0;color:rgba(236,241,248,0.7);line-height:1.55;}
            .class-scheduler-hero__actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end;}
            .scheduler-kicker{display:inline-flex;color:oklch(0.77 0.11 186);font-size:0.76rem;font-weight:800;text-transform:uppercase;letter-spacing:0;}
            .scheduler-stat-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;overflow:hidden;border:1px solid rgba(203,213,225,0.14);border-radius:16px;background:rgba(203,213,225,0.12);margin-bottom:18px;}
            .scheduler-stat-strip div{background:linear-gradient(180deg,rgba(21,27,36,0.92),rgba(15,19,27,0.92));padding:16px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;}
            .scheduler-stat-strip span{color:rgba(236,241,248,0.62);font-size:0.86rem;}
            .scheduler-stat-strip strong{color:oklch(0.94 0.018 245);font-size:1.5rem;line-height:1;}
            .scheduler-workspace{display:grid;grid-template-columns:minmax(280px,340px) minmax(0,1fr);gap:18px;align-items:start;}
            .scheduler-create-panel,.scheduler-main,.agenda-panel{border:1px solid rgba(203,213,225,0.14);background:rgba(15,19,27,0.78);box-shadow:0 18px 44px rgba(4,8,14,0.26);border-radius:16px;}
            .scheduler-create-panel{position:sticky;top:96px;padding:18px;}
            .scheduler-panel-head h2,.scheduler-toolbar h2{font-family:var(--font-display);margin:3px 0 0;color:oklch(0.95 0.014 245);font-size:1.2rem;}
            form[data-form="class"]{display:grid;gap:12px;margin-top:16px;}
            form[data-form="class"] label{display:grid;gap:6px;color:rgba(236,241,248,0.72);font-size:0.82rem;font-weight:700;}
            form[data-form="class"] input,form[data-form="class"] select,form[data-form="class"] textarea{width:100%;padding:10px 12px;border-radius:10px;border:1px solid rgba(203,213,225,0.16);background:rgba(236,241,248,0.055);color:oklch(0.94 0.014 245);font:inherit;outline:none;}
            form[data-form="class"] textarea{resize:vertical;min-height:104px;}
            form[data-form="class"] input:focus,form[data-form="class"] select:focus,form[data-form="class"] textarea:focus{border-color:rgba(95,227,197,0.58);box-shadow:0 0 0 3px rgba(95,227,197,0.12);}
            .scheduler-form-grid{display:grid;grid-template-columns:1fr 0.72fr;gap:10px;}
            .scheduler-main{overflow:hidden;}
            .scheduler-toolbar{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding:16px 18px;border-bottom:1px solid rgba(203,213,225,0.12);}
            .scheduler-toolbar__legend{display:flex;align-items:center;gap:12px;flex-wrap:wrap;color:rgba(236,241,248,0.62);font-size:0.82rem;}
            .legend-dot{display:inline-block;width:8px;height:8px;border-radius:var(--ds-radius-sm, 3px);margin-right:6px;}
            .legend-dot--live{background:oklch(0.78 0.13 174);}
            .legend-dot--scheduled{background:oklch(0.72 0.13 254);}
            .legend-dot--closed{background:oklch(0.62 0.018 250);}
            .scheduler-board{display:grid;grid-template-columns:repeat(7,minmax(150px,1fr));gap:1px;background:rgba(203,213,225,0.1);overflow-x:auto;}
            .scheduler-day{min-width:150px;background:rgba(13,17,24,0.95);display:flex;flex-direction:column;min-height:560px;}
            .scheduler-day__head{position:sticky;top:0;z-index:2;display:grid;gap:3px;padding:14px;border-bottom:1px solid rgba(203,213,225,0.1);min-height:84px;background:rgba(13,17,24,0.98);}
            .scheduler-day__head span{display:flex;align-items:center;gap:7px;color:rgba(236,241,248,0.58);font-size:0.78rem;font-weight:800;text-transform:uppercase;}
            .scheduler-day__head strong{color:oklch(0.95 0.014 245);font-size:1.12rem;}
            .scheduler-day__head em{color:rgba(236,241,248,0.48);font-style:normal;font-size:0.78rem;}
            .scheduler-day__today{font-size:0.6rem;letter-spacing:0.04em;color:#06131a;background:oklch(0.82 0.13 174);padding:2px 6px;border-radius:var(--ds-radius-sm, 3px);}
            .scheduler-day.is-today{background:rgba(18,26,32,0.98);}
            .scheduler-day.is-today .scheduler-day__head{background:rgba(20,30,36,0.99);box-shadow:inset 0 2px 0 oklch(0.82 0.13 174);}
            .scheduler-day.is-today .scheduler-day__head span{color:oklch(0.9 0.06 174);}
            .scheduler-day__events{display:grid;align-content:start;gap:10px;padding:12px;min-height:476px;}
            .scheduler-event{display:grid;gap:9px;border:1px solid rgba(203,213,225,0.13);border-radius:12px;background:rgba(27,35,47,0.86);padding:11px;box-shadow:0 10px 24px rgba(2,6,12,0.18);}
            .scheduler-event--live{border-color:rgba(95,227,197,0.48);background:linear-gradient(180deg,rgba(24,48,48,0.88),rgba(18,34,38,0.88));}
            .scheduler-event--completed,.scheduler-event--canceled{opacity:0.66;}
            .scheduler-event__top{display:flex;align-items:center;justify-content:space-between;gap:8px;}
            .scheduler-event time{color:rgba(236,241,248,0.64);font-size:0.76rem;white-space:nowrap;}
            .scheduler-event h3{font-family:var(--font-display);font-size:1rem;line-height:1.18;margin:0;color:oklch(0.96 0.012 245);}
            .scheduler-event p{margin:0;color:rgba(236,241,248,0.66);font-size:0.82rem;line-height:1.38;}
            .scheduler-event__muted{color:rgba(236,241,248,0.44)!important;}
            .scheduler-event__meta,.scheduler-event__footer{display:flex;gap:7px;flex-wrap:wrap;color:rgba(236,241,248,0.54);font-size:0.76rem;}
            .scheduler-event__meta span,.scheduler-event__footer span{border:1px solid rgba(203,213,225,0.1);background:rgba(236,241,248,0.045);border-radius:var(--ds-radius-sm, 3px);padding:3px 7px;}
            .scheduler-empty{min-height:120px;border:1px dashed rgba(203,213,225,0.18);border-radius:12px;display:grid;place-content:center;gap:4px;text-align:center;color:rgba(236,241,248,0.5);padding:16px;}
            .scheduler-empty strong{color:rgba(236,241,248,0.72);font-size:0.9rem;}
            .scheduler-empty span{font-size:0.82rem;}
            .scheduler-empty--wide{min-height:160px;}
            .class-status{display:inline-flex;align-items:center;width:max-content;font-size:0.68rem;font-weight:800;text-transform:uppercase;letter-spacing:0;padding:3px 8px;border-radius:var(--ds-radius-sm, 3px);background:rgba(236,241,248,0.08);color:rgba(236,241,248,0.72);}
            .class-status--live{background:rgba(95,227,197,0.17);color:oklch(0.82 0.13 174);}
            .class-status--scheduled{background:rgba(124,169,255,0.15);color:oklch(0.78 0.12 254);}
            .class-status--completed{background:rgba(236,241,248,0.06);color:rgba(236,241,248,0.48);}
            .class-status--canceled{background:rgba(255,107,107,0.16);color:oklch(0.72 0.15 25);}
            .class-actions{display:flex;flex-wrap:wrap;gap:6px;}
            .class-actions button,.class-actions a{font-size:0.76rem;padding:5px 9px;min-height:30px;}
            .agenda-panel{margin-top:18px;overflow:hidden;}
            .agenda-list{display:grid;}
            .agenda-row{display:grid;grid-template-columns:110px minmax(0,1fr) auto;align-items:center;gap:14px;padding:14px 18px;border-top:1px solid rgba(203,213,225,0.1);}
            .agenda-row:first-child{border-top:0;}
            .agenda-row__date{display:grid;gap:3px;color:rgba(236,241,248,0.58);}
            .agenda-row__date strong{color:oklch(0.94 0.014 245);}
            .agenda-row__date span{font-size:0.82rem;}
            .agenda-row__main{min-width:0;}
            .agenda-row__title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
            .agenda-row h3{font-family:var(--font-display);font-size:1rem;margin:0;color:oklch(0.95 0.014 245);}
            .agenda-row p{margin:5px 0 0;color:rgba(236,241,248,0.58);font-size:0.84rem;line-height:1.4;overflow-wrap:anywhere;}
            @media(max-width:1080px){
                .scheduler-workspace{grid-template-columns:1fr;}
                .scheduler-create-panel{position:static;}
                .scheduler-board{grid-template-columns:repeat(7,minmax(190px,1fr));}
            }
            @media(max-width:720px){
                .class-scheduler-hero{align-items:flex-start;flex-direction:column;}
                .class-scheduler-hero__actions{justify-content:flex-start;width:100%;}
                .scheduler-stat-strip{grid-template-columns:repeat(2,minmax(0,1fr));}
                .scheduler-form-grid{grid-template-columns:1fr;}
                .scheduler-toolbar{align-items:flex-start;flex-direction:column;}
                .agenda-row{grid-template-columns:1fr;align-items:start;}
            }
        
            /* ── Light mode ──────────────────────────────────────────────
               The scheduler is built from five stacked dark rgba fills
               (.78 / .95 / .98 / .99 alpha) whose only job on the dark
               canvas is to separate today's column from the rest of the
               week. On a light page that separation has to come from the
               same ladder read upward: the grid is the sunken step, a day
               is a white card, today is the selected tint. */
            html[data-color-mode="light"] body :is(.scheduler-create-panel, .scheduler-main, .agenda-panel) {
                background: var(--ds-surface);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body .scheduler-day {
                background: var(--ds-surface);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body .scheduler-day__head {
                background: var(--ds-canvas-raised);
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body .scheduler-day.is-today {
                background: var(--ds-surface-selected);
                border-color: var(--ds-accent);
            }
            html[data-color-mode="light"] body .scheduler-day.is-today .scheduler-day__head {
                background: var(--ds-accent);
                color: var(--ds-accent-ink);
            }

            /* Same story as the setup console one level down: the scheduler
               prints rgba(236,241,248,α) at five alphas for its day labels,
               stat strip and "today" marker. Those all sit on surfaces this
               file has already made light. */
            html[data-color-mode="light"] body :is(.scheduler-day__head span, .scheduler-stat-strip span, .scheduler-day span, .agenda-panel span) {
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body :is(.scheduler-day__head em, .scheduler-day em) {
                color: var(--ds-text-subtle);
            }
            /* Today's column head is the accent fill, so its label and marker
               are ink ON the accent, white, not muted. */
            html[data-color-mode="light"] body .scheduler-day.is-today .scheduler-day__head :is(span, em, strong) {
                color: var(--ds-accent-ink);
            }
            html[data-color-mode="light"] body :is(.scheduler-create-panel, .scheduler-main, .agenda-panel, .scheduler-day) :is(h1, h2, h3, h4, strong, b) {
                color: var(--ds-text);
            }

            html[data-color-mode="light"] body :is(.scheduler-toolbar__legend span, .scheduler-toolbar label span, .scheduler-form label span) {
                color: var(--ds-text-muted);
            }

            /* The legend sets its colour on the container and the spans
               inherit, so colouring the spans alone left the inherited value
               in place wherever a span was not matched. */
            html[data-color-mode="light"] body .scheduler-toolbar__legend,
            html[data-color-mode="light"] body .scheduler-toolbar label,
            html[data-color-mode="light"] body .scheduler-form label {
                color: var(--ds-text-muted);
            }

            /* The form is selected as form[data-form="class"], not by a
               .scheduler-* class, so the earlier label rule never matched it
               and eleven field labels stayed near-white on white. */
            html[data-color-mode="light"] body form[data-form="class"] label,
            html[data-color-mode="light"] body .scheduler-empty strong {
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body .class-status {
                background: var(--ds-canvas-raised);
                color: var(--ds-text-muted);
            }
</style>
        <script>
            (() => {
                const post = async (payload) => {
                    const r = await fetch("/api/classes", {
                        method:"POST",
                        headers:{"Content-Type":"application/json"},
                        credentials:"include",
                        body:JSON.stringify(payload),
                    });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok || !data.ok) { void window.VinDialog.alert({ title: "Request failed", body: data.error || "Request failed.", tone: "danger" }); return false; }
                    return true;
                };
                const form = document.querySelector('form[data-form="class"]');
                form?.addEventListener("submit", async (e) => {
                    e.preventDefault();
                    const fd = new FormData(form);
                    const payload = { action:"create" };
                    fd.forEach((v, k) => { payload[k] = v; });
                    if (await post(payload)) location.reload();
                });
                document.querySelectorAll("[data-action]").forEach((btn) => {
                    btn.addEventListener("click", async () => {
                        const action = btn.getAttribute("data-action");
                        const id = btn.getAttribute("data-id");
                        if (action === "delete" && !(await window.VinDialog.confirm({ title: "Delete class", body: "This removes the class and its attendance record permanently. Cancel it instead if learners have already registered.", confirmLabel: "Delete class", cancelLabel: "Keep class", danger: true }))) return;
                        // The dismiss button defaults to "Cancel", which reads as
                        // the same action as cancelling the class. Name both.
                        if (action === "cancel" && !(await window.VinDialog.confirm({ title: "Cancel class", body: "Registered learners keep their record but the session will not run. They are not notified automatically.", confirmLabel: "Cancel class", cancelLabel: "Keep class scheduled", danger: true }))) return;
                        if (await post({ action, id })) location.reload();
                    });
                });
            })();
        </script>
    `;

    res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
