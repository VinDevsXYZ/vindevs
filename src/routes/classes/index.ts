import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadClassesView } from "@/views/classes";

const escapeHtml = (value: string | number | null | undefined) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const dayKey = (value: Date) => {
    const date = new Date(value);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const formatDayLabel = (value: Date) =>
    new Date(value).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
    });

const formatLongDay = (value: Date) =>
    new Date(value).toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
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

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/classes/index.ts.
    const view = await loadClassesView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("The class schedule is unavailable.");
    }
    const { shell } = view.envelope;
    const { classes, liveAttendance, isHost } = view.envelope.data;
    const liveSnapshots = new Map(Object.entries(liveAttendance));
    const hostLink = isHost
        ? `<a class="apply-button" href="/staff/classes" style="margin-left:auto;">Open hosting console</a>`
        : "";

    // Align the two-week grid to the start of the current week (Monday) so the
    // weekday columns line up under a fixed Mon–Sun header row.
    const calendarStart = new Date();
    calendarStart.setHours(0, 0, 0, 0);
    const mondayOffset = (calendarStart.getDay() + 6) % 7;
    calendarStart.setDate(calendarStart.getDate() - mondayOffset);
    const calendarDays = Array.from({ length: 14 }, (_, index) => {
        const date = new Date(calendarStart);
        date.setDate(calendarStart.getDate() + index);
        return date;
    });
    const todayKey = dayKey(new Date());
    const weekdayHeaderMarkup = [
        "Mon",
        "Tue",
        "Wed",
        "Thu",
        "Fri",
        "Sat",
        "Sun",
    ]
        .map((label) => `<span>${label}</span>`)
        .join("");
    const classMap = new Map<string, typeof classes>();
    for (const c of classes) {
        const key = dayKey(c.startsAt);
        classMap.set(key, [...(classMap.get(key) ?? []), c]);
    }
    const activeDays = calendarDays.filter((date) => (classMap.get(dayKey(date)) ?? []).length);
    const nextClass = classes[0] ?? null;
    const rangeLabel = `${formatDayLabel(calendarDays[0])} - ${formatDayLabel(
        calendarDays[calendarDays.length - 1]
    )}`;
    const nextClassPanel = nextClass
        ? `<aside class="class-next-panel">
            <span class="class-kicker">Next up</span>
            <h2>${escapeHtml(nextClass.title)}</h2>
            <p>${escapeHtml(formatLongDay(nextClass.startsAt))}</p>
            <time>${escapeHtml(
                formatTimeRange(nextClass.startsAt, nextClass.endsAt, nextClass.durationMin)
            )}</time>
            ${
                nextClass.summary
                    ? `<p class="class-next-panel__summary">${escapeHtml(nextClass.summary)}</p>`
                    : ""
            }
            <dl>
                <div><dt>Host</dt><dd>${escapeHtml(nextClass.hostName ?? "Class host")}</dd></div>
                <div><dt>Location</dt><dd>${escapeHtml(nextClass.locationKind)}</dd></div>
                <div><dt>Capacity</dt><dd>${nextClass.capacity ?? "Open"}</dd></div>
            </dl>
            ${
                nextClass.locationKind === "EXTERNAL" && nextClass.locationRef
                    ? `<a class="apply-button" href="${escapeHtml(
                          nextClass.locationRef
                      )}" target="_blank" rel="noopener noreferrer">Join class</a>`
                    : nextClass.locationKind === "DISCORD" && nextClass.locationRef
                      ? `<span class="class-next-panel__join">Discord: #${escapeHtml(
                            nextClass.locationRef
                        )}</span>`
                      : ""
            }
        </aside>`
        : `<aside class="class-next-panel class-next-panel--empty">
            <span class="class-kicker">Next up</span>
            <h2>No classes scheduled</h2>
            <p>New workshops and study halls will appear here when hosts publish them.</p>
        </aside>`;
    const rows = classes.length
        ? calendarDays
              .map((date) => {
                  const key = dayKey(date);
                  const dayClasses = classMap.get(key) ?? [];
                  const isToday = key === todayKey;
                  const isPast = key < todayKey;
                  return `<section class="class-day${dayClasses.length ? "" : " is-empty"}${
                      isToday ? " is-today" : ""
                  }${isPast ? " is-past" : ""}">
                <header>
                    <span>${escapeHtml(formatDayLabel(date))}${
                        isToday
                            ? ` <em class="class-day__today">Today</em>`
                            : ""
                    }</span>
                    <strong>${dayClasses.length ? `${dayClasses.length}` : ""}</strong>
                </header>
                <div class="class-day__items">
                    ${
                        dayClasses
                            .map(
                                (c) => `<article class="class-card${
                                    c.status === "LIVE" ? " is-live" : ""
                                }">
                <header>
                    ${
                        c.status === "LIVE"
                            ? `<span class="class-card__pill">Live now</span>`
                            : ""
                    }
                    <h3>${escapeHtml(c.title)}</h3>
                    <time>${escapeHtml(formatTimeRange(c.startsAt, c.endsAt, c.durationMin))}</time>
                </header>
                ${
                    c.hostName
                        ? `<p class="class-card__host">Hosted by ${escapeHtml(
                              c.hostName
                          )}</p>`
                        : ""
                }
                ${
                    c.summary
                        ? `<p class="class-card__summary">${escapeHtml(
                              c.summary
                          )}</p>`
                        : ""
                }
                ${
                    c.status === "LIVE" && c.trialStreamUrl
                        ? `<iframe class="class-card__stream" src="${escapeHtml(
                              c.trialStreamUrl
                          )}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture"></iframe>`
                        : ""
                }
                ${
                    c.status === "LIVE"
                        ? `<span class="class-card__attendees">${escapeHtml(
                              `${liveSnapshots.get(c.id) ?? 0} attending now`
                          )}</span>`
                        : ""
                }
                ${
                    c.locationKind === "EXTERNAL" && c.locationRef
                        ? `<a class="class-card__link" href="${escapeHtml(
                              c.locationRef
                          )}" target="_blank" rel="noopener noreferrer">Join class</a>`
                        : c.locationKind === "DISCORD" && c.locationRef
                          ? `<span class="class-card__link">Discord: #${escapeHtml(
                                c.locationRef
                            )}</span>`
                          : ""
                }
            </article>`
                            )
                            .join("") || `<span class="class-day__empty">No classes</span>`
                    }
                </div>
            </section>`;
              })
              .join("")
        : `<div class="class-empty-state">
            <strong>No public classes are scheduled</strong>
            <span>Check back soon.</span>
        </div>`;

    const body = `
        <div class="container public-class-schedule">
            <header class="class-schedule-hero">
                <div>
                    <span class="class-kicker">VinDevs learning</span>
                    <h1>Class schedule</h1>
                    <p>Live workshops, study halls, and host-led sessions across the network.</p>
                </div>
                ${hostLink}
            </header>
            <div class="class-schedule-shell">
                ${nextClassPanel}
                <section class="class-calendar-panel">
                    <div class="class-calendar-toolbar">
                        <div>
                            <span class="class-kicker">Two-week view</span>
                            <h2>${escapeHtml(rangeLabel)}</h2>
                        </div>
                        <div class="class-calendar-count">
                            <strong>${activeDays.length}</strong>
                            <span>${activeDays.length === 1 ? "active day" : "active days"}</span>
                        </div>
                    </div>
                    <div class="class-calendar-scroll">
                        <div class="class-weekbar" aria-hidden="true">${weekdayHeaderMarkup}</div>
                        <div class="class-calendar">${rows}</div>
                    </div>
                </section>
            </div>
        </div>
        <style>
            .public-class-schedule{max-width:1240px;}
            .class-kicker{display:inline-flex;color:oklch(0.77 0.11 186);font-size:0.76rem;font-weight:600;letter-spacing:0;}
            .class-schedule-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin:20px 0 22px;}
            .class-schedule-hero h1{font-family:var(--font-display);font-size:2.35rem;line-height:1.05;margin:4px 0 0;color:oklch(0.96 0.012 255);}
            .class-schedule-hero p{max-width:58ch;margin:8px 0 0;color:rgba(236,241,248,0.7);line-height:1.55;}
            .class-schedule-shell{display:grid;grid-template-columns:minmax(270px,330px) minmax(0,1fr);gap:18px;align-items:start;}
            .class-next-panel,.class-calendar-panel{border:1px solid rgba(203,213,225,0.14);background:rgba(15,19,27,0.78);box-shadow:0 18px 44px rgba(4,8,14,0.26);border-radius:16px;}
            .class-next-panel{position:sticky;top:96px;padding:18px;display:grid;gap:12px;}
            .class-next-panel h2{font-family:var(--font-display);font-size:1.45rem;line-height:1.15;margin:0;color:oklch(0.96 0.012 255);}
            .class-next-panel p{margin:0;color:rgba(236,241,248,0.68);line-height:1.45;}
            .class-next-panel time{color:oklch(0.82 0.13 174);font-weight:600;}
            .class-next-panel__summary{padding-top:2px;}
            .class-next-panel dl{display:grid;gap:1px;margin:2px 0 0;overflow:hidden;border:1px solid rgba(203,213,225,0.1);border-radius:12px;background:rgba(203,213,225,0.1);}
            .class-next-panel dl div{display:flex;justify-content:space-between;gap:12px;background:rgba(13,17,24,0.88);padding:10px 12px;}
            .class-next-panel dt{color:rgba(236,241,248,0.52);font-size:0.82rem;}
            .class-next-panel dd{margin:0;color:rgba(236,241,248,0.84);font-size:0.86rem;text-align:right;}
            .class-next-panel__join{display:inline-flex;color:oklch(0.82 0.13 174);font-weight:600;overflow-wrap:anywhere;}
            .class-next-panel--empty{min-height:260px;align-content:start;}
            .class-calendar-panel{overflow:hidden;}
            .class-calendar-toolbar{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;padding:16px 18px;border-bottom:1px solid rgba(203,213,225,0.12);}
            .class-calendar-toolbar h2{font-family:var(--font-display);font-size:1.2rem;margin:3px 0 0;color:oklch(0.95 0.014 245);}
            .class-calendar-count{display:flex;align-items:baseline;gap:7px;color:rgba(236,241,248,0.58);}
            .class-calendar-count strong{color:oklch(0.94 0.018 245);font-size:1.5rem;}
            .class-calendar-count span{font-size:0.82rem;}
            .class-calendar-scroll{overflow-x:auto;}
            .class-weekbar{display:grid;grid-template-columns:repeat(7,minmax(135px,1fr));gap:1px;background:rgba(203,213,225,0.1);}
            .class-weekbar span{background:rgba(10,14,20,0.96);padding:9px 12px;color:rgba(236,241,248,0.5);font-size:0.72rem;font-weight:600;letter-spacing:0;}
            .class-calendar{display:grid;grid-template-columns:repeat(7,minmax(135px,1fr));gap:1px;background:rgba(203,213,225,0.1);}
            .class-empty-state{grid-column:1/-1;min-height:220px;padding:26px;display:grid;place-content:center;gap:6px;text-align:center;background:rgba(13,17,24,0.88);color:rgba(236,241,248,0.54);}
            .class-empty-state strong{color:rgba(236,241,248,0.82);font-size:1rem;}
            .class-empty-state span{font-size:0.9rem;}
            .class-day{position:relative;min-width:135px;min-height:250px;background:rgba(13,17,24,0.95);padding:12px;display:flex;flex-direction:column;gap:10px;}
            .class-day>header{display:flex;align-items:center;justify-content:space-between;gap:8px;color:rgba(236,241,248,0.62);font-size:0.82rem;min-height:32px;}
            .class-day>header span{display:inline-flex;align-items:center;gap:7px;font-weight:600;}
            .class-day>header strong{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:var(--ds-radius-sm, 3px);background:rgba(95,227,197,0.16);font-size:0.72rem;color:oklch(0.82 0.13 174);font-weight:600;}
            .class-day__today{font-style:normal;font-size:0.6rem;letter-spacing:0;color:#06131a;background:oklch(0.82 0.13 174);padding:2px 6px;border-radius:var(--ds-radius-sm, 3px);}
            .class-day__items{display:grid;gap:8px;}
            .class-day__empty{border:1px dashed rgba(203,213,225,0.16);border-radius:12px;color:rgba(236,241,248,0.42);font-size:0.82rem;padding:16px 10px;text-align:center;}
            .class-day.is-empty{background-color:rgba(13,17,24,0.74);}
            .class-day.is-empty>header strong{background:rgba(236,241,248,0.06);color:rgba(236,241,248,0.4);}
            .class-day.is-past{background-color:rgba(11,14,20,0.86);}
            .class-day.is-past>header{opacity:0.5;}
            .class-day.is-today{background-color:rgba(18,26,32,0.98);box-shadow:inset 0 2px 0 oklch(0.82 0.13 174);}
            .class-day.is-today>header span{color:oklch(0.9 0.06 174);}
            .class-card{background:rgba(27,35,47,0.86);border:1px solid rgba(203,213,225,0.13);border-radius:12px;padding:10px 11px;display:flex;flex-direction:column;gap:7px;box-shadow:0 10px 24px rgba(2,6,12,0.18);}
            .class-card.is-live{border-color:rgba(95,227,197,0.45);box-shadow:0 0 0 1px rgba(95,227,197,0.18);}
            .class-card__pill{display:inline-block;align-self:flex-start;font-size:0.68rem;font-weight:600;letter-spacing:0;color:rgba(236,241,248,0.72);background:rgba(236,241,248,0.08);padding:3px 8px;border-radius:var(--ds-radius-sm, 3px);}
            .class-card.is-live .class-card__pill{background:rgba(95,227,197,0.18);color:oklch(0.82 0.13 174);}
            .class-card h3{font-family:var(--font-display);margin:0;font-size:1rem;line-height:1.2;color:oklch(0.96 0.012 245);}
            .class-card time{color:rgba(236,241,248,0.65);font-size:0.8rem;}
            .class-card__host{margin:0;color:rgba(236,241,248,0.72);font-size:0.84rem;}
            .class-card__summary{margin:0;color:rgba(236,241,248,0.62);font-size:0.86rem;line-height:1.4;}
            .class-card__stream{width:100%;aspect-ratio:16/9;border:1px solid rgba(255,255,255,0.12);border-radius:10px;background:#090c12;}
            .class-card__attendees{color:rgba(236,241,248,0.68);font-size:0.82rem;font-weight:600;}
            .class-card__link{color:oklch(0.82 0.13 174);text-decoration:none;font-weight:600;font-size:0.86rem;}
            .class-card__link:hover{text-decoration:underline;}
            @media(max-width:980px){
                .class-schedule-shell{grid-template-columns:1fr;}
                .class-next-panel{position:static;}
                .class-calendar,.class-weekbar{grid-template-columns:repeat(7,minmax(190px,1fr));}
            }
            @media(max-width:620px){
                .class-schedule-hero{align-items:flex-start;flex-direction:column;}
                .class-calendar-toolbar{align-items:flex-start;flex-direction:column;}
            }
        
            /* ── Light mode ──────────────────────────────────────────────
               /classes measured ten runs of unreadable text: the panels are
               rgba(15,19,27,.78) and rgba(13,17,24,.88), and the headings
               inside them were being coloured ink by the shell default, so
               the page rendered as three grey slabs with nothing on them.
               Fill and ink are restated together. */
            html[data-color-mode="light"] body :is(.class-next-panel, .class-calendar-panel) {
                background: var(--ds-surface);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body .class-empty-state {
                background: var(--ds-canvas-raised);
                border-color: var(--ds-border);
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body :is(.class-next-panel, .class-calendar-panel, .class-empty-state) :is(h2, h3, strong) {
                color: var(--ds-text);
            }
            html[data-color-mode="light"] body :is(.class-next-panel, .class-calendar-panel) :is(p, span) {
                color: var(--ds-text-muted);
            }

            /* The week bar keeps a dark fill (it is the calendar's own
               contrast device) but its labels were taking the light muted
               step, at 2.78:1 on it. Fill and ink stated together. */
            html[data-color-mode="light"] body .class-weekbar {
                background: var(--ds-canvas-raised);
                border-color: var(--ds-border);
            }
            /* The dark fill is on the span, not on .class-weekbar, colouring
               the container alone left the labels on rgba(10,14,20,.96). */
            html[data-color-mode="light"] body .class-weekbar span {
                background: var(--ds-canvas-raised);
                color: var(--ds-text-muted);
            }
</style>
    `;

    res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
