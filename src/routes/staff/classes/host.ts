import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/classes/host";
import { respondStaffNonView } from "../_denied";

const fmtWhen = (d: Date) => {
    try {
        return `${new Date(d).toLocaleDateString(undefined, {
            weekday: "long",
            month: "short",
            day: "numeric",
        })} • ${new Date(d).toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
        })}`;
    } catch {
        return "";
    }
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    const { classRecord, attendeeSnapshot, ratingSummary, streamHealth, audioHealth, trialStreamUrl } = data;

    const attendeeRows = attendeeSnapshot?.attendees?.length
        ? attendeeSnapshot.attendees
              .map(
                  (attendee) => `<li>
                    <img src="${escapeHtml(attendee.avatarUrl)}" alt="" />
                    <span>${escapeHtml(attendee.displayName || attendee.username || attendee.id)}</span>
                </li>`
              )
              .join("")
        : `<li class="host-empty-line">No attendees detected yet.</li>`;
    const ratingAverage =
        ratingSummary?.average !== null && ratingSummary?.average !== undefined
            ? ratingSummary.average.toFixed(2)
            : "No ratings";
    const trialStreamFrame =
        trialStreamUrl
            ? `<iframe class="trial-frame" src="${escapeHtml(
                  trialStreamUrl
              )}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture"></iframe>`
            : `<div class="trial-placeholder">No stream preview URL is available yet.</div>`;

    const body = `
        <div class="container" style="max-width:980px;">
            <a href="/staff/classes" class="subtle" style="display:inline-block;margin-bottom:10px;">&larr; All classes</a>
            <header class="host-header">
                <span class="class-status class-status--${escapeHtml(
                    classRecord.status.toLowerCase()
                )}">${escapeHtml(classRecord.status)}</span>
                <h1>${escapeHtml(classRecord.title)}</h1>
                <p class="subtle">${escapeHtml(fmtWhen(classRecord.startsAt))}</p>
            </header>

            <section class="host-grid">
                <article class="disc-card">
                    <h2>Session controls</h2>
                    <p class="subtle" style="margin-top:4px;">Manage the class state. Going live announces it as active on the landing page.</p>
                    <div class="host-actions">
                        ${
                            classRecord.status === "SCHEDULED"
                                ? `<button class="apply-button" data-action="start">Go live</button>`
                                : ""
                        }
                        ${
                            classRecord.status === "LIVE"
                                ? `<button class="apply-button" data-action="end">End class</button>`
                                : ""
                        }
                        ${
                            classRecord.status === "SCHEDULED" || classRecord.status === "LIVE"
                                ? `<button class="button button-secondary" data-action="cancel">Cancel</button>`
                                : ""
                        }
                    </div>
                </article>

                <article class="disc-card">
                    <h2>Details</h2>
                    <dl class="host-details">
                        <dt>Topic</dt><dd>${escapeHtml(classRecord.topic ?? "—")}</dd>
                        <dt>Host</dt><dd>${escapeHtml(classRecord.hostName ?? classRecord.hostId)}</dd>
                        <dt>Visibility</dt><dd>${escapeHtml(classRecord.visibility)}</dd>
                        <dt>Location</dt><dd>${escapeHtml(classRecord.locationKind)}${
                            classRecord.locationRef
                                ? `, ${escapeHtml(classRecord.locationRef)}`
                                : ""
                        }</dd>
                        <dt>Capacity</dt><dd>${classRecord.capacity ?? "Open"}</dd>
                    </dl>
                </article>

                <article class="disc-card host-trial">
                    <h2>Trial monitor</h2>
                    <div class="trial-status-grid">
                        <div><span>Trial</span><strong>${escapeHtml(
                            classRecord.trialStatus ?? "IDLE"
                        )}</strong></div>
                        <div><span>Stream</span><strong>${escapeHtml(
                            streamHealth?.status ?? "idle"
                        )}</strong><em>${escapeHtml(streamHealth?.message ?? "")}</em></div>
                        <div><span>Audio</span><strong>${escapeHtml(
                            audioHealth?.status ?? "idle"
                        )}</strong><em>${escapeHtml(audioHealth?.message ?? "")}</em></div>
                    </div>
                    ${trialStreamFrame}
                </article>

                <article class="disc-card host-attendees">
                    <h2>Attendees</h2>
                    <p class="subtle" style="margin-top:4px;">${escapeHtml(
                        attendeeSnapshot
                            ? `${attendeeSnapshot.total} detected from ${attendeeSnapshot.source}.`
                            : "No attendee snapshot available."
                    )}</p>
                    <ul class="attendee-list">${attendeeRows}</ul>
                </article>

                <article class="disc-card host-ratings">
                    <h2>Ratings</h2>
                    <div class="rating-summary">
                        <strong>${escapeHtml(ratingAverage)}</strong>
                        <span>${escapeHtml(
                            ratingSummary?.count
                                ? `${ratingSummary.count} submitted`
                                : classRecord.status === "COMPLETED"
                                  ? "Ratings are open."
                                  : "Ratings unlock after ending."
                        )}</span>
                    </div>
                    ${
                        classRecord.status === "COMPLETED"
                            ? `<a class="button button-secondary" style="margin-top:10px;" href="/classes/rate?id=${encodeURIComponent(
                                  classRecord.id
                              )}">Open rating page</a>`
                            : ""
                    }
                </article>

                <article class="disc-card host-notes">
                    <h2>Host notes</h2>
                    <textarea id="host-notes" rows="10" placeholder="Notes only the host sees (saved automatically)…">${escapeHtml(
                        classRecord.notes ?? ""
                    )}</textarea>
                    <p class="subtle" id="host-notes-status" style="margin-top:6px;font-size:0.8rem;">Notes save when you click outside the field.</p>
                </article>
            </section>
        </div>
        <style>
            .host-header{display:flex;flex-direction:column;gap:6px;margin:10px 0 22px;}
            .host-header h1{font-family:var(--font-display);margin:0;font-size:clamp(1.6rem,3vw,2.4rem);}
            .host-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;}
            .host-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;}
            .host-details{margin:8px 0 0;display:grid;grid-template-columns:130px 1fr;gap:6px 12px;}
            .host-details dt{color:rgba(247,244,239,0.55);font-size:0.85rem;}
            .host-details dd{margin:0;color:#f6f7fb;font-size:0.92rem;}
            .host-notes{grid-column:1/-1;}
            .host-trial{grid-column:1/-1;}
            .trial-status-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px;}
            .trial-status-grid div{border:1px solid rgba(255,255,255,0.1);border-radius:12px;padding:10px;background:rgba(255,255,255,0.035);display:grid;gap:3px;}
            .trial-status-grid span,.trial-status-grid em{color:rgba(247,244,239,0.56);font-size:0.78rem;font-style:normal;}
            .trial-status-grid strong{color:#f6f7fb;font-size:0.92rem;text-transform:capitalize;}
            .trial-frame,.trial-placeholder{margin-top:12px;width:100%;aspect-ratio:16/9;border:1px solid rgba(255,255,255,0.12);border-radius:12px;background:#090c12;}
            .trial-frame{display:block;}
            .trial-placeholder{display:grid;place-items:center;color:rgba(247,244,239,0.52);font-size:0.9rem;}
            .attendee-list{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:8px;max-height:320px;overflow:auto;}
            .attendee-list li{display:flex;align-items:center;gap:9px;color:#f6f7fb;font-size:0.9rem;}
            .attendee-list img{width:28px;height:28px;border-radius:var(--ds-radius-sm, 3px);background:rgba(255,255,255,0.08);}
            .host-empty-line{color:rgba(247,244,239,0.52)!important;}
            .rating-summary{display:flex;align-items:baseline;gap:10px;margin-top:10px;}
            .rating-summary strong{font-size:1.8rem;color:var(--accent-primary);}
            .rating-summary span{color:rgba(247,244,239,0.62);}
            .host-notes textarea{width:100%;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.12);border-radius:12px;color:#f2f4f8;font:inherit;padding:12px;resize:vertical;}
            .class-status{font-size:0.72rem;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;padding:3px 8px;border-radius:var(--ds-radius-sm, 3px);background:rgba(255,255,255,0.06);color:rgba(247,244,239,0.7);align-self:flex-start;}
            .class-status--live{background:rgba(95,227,197,0.18);color:var(--accent-primary);}
            .class-status--canceled{background:rgba(255,107,107,0.18);color:var(--accent-danger);}
            @media(max-width:680px){.trial-status-grid{grid-template-columns:1fr;}}
        </style>
        <script>
            (() => {
                const CLASS_ID = ${JSON.stringify(classRecord.id)};
                const post = async (payload) => {
                    const r = await fetch("/api/classes", {
                        method:"POST",
                        headers:{"Content-Type":"application/json"},
                        credentials:"include",
                        body:JSON.stringify({ ...payload, id: CLASS_ID }),
                    });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok || !data.ok) {
                        void window.VinDialog.alert({ title: "Request failed", body: data.error || "Request failed.", tone: "danger" });
                        return false;
                    }
                    return true;
                };
                document.querySelectorAll("[data-action]").forEach((btn) => {
                    btn.addEventListener("click", async () => {
                        const action = btn.getAttribute("data-action");
                        // The dismiss button defaults to "Cancel", which reads as
                        // the same action as cancelling the class. Name both.
                        if (action === "cancel" && !(await window.VinDialog.confirm({ title: "Cancel class", body: "Registered learners keep their record but the session will not run. They are not notified automatically.", confirmLabel: "Cancel class", cancelLabel: "Keep class scheduled", danger: true }))) return;
                        if (action === "end" && !(await window.VinDialog.confirm({ title: "End live class", body: "Attendance is recorded as it stands now and learners lose access to the room.", confirmLabel: "End class" }))) return;
                        if (await post({ action })) location.reload();
                    });
                });
                const notes = document.getElementById("host-notes");
                const status = document.getElementById("host-notes-status");
                let saveTimer = null;
                const saveNow = async () => {
                    if (status) status.textContent = "Saving…";
                    const ok = await post({ action:"update", notes: notes.value });
                    if (status) status.textContent = ok ? "Saved." : "Save failed.";
                };
                notes?.addEventListener("blur", saveNow);
                notes?.addEventListener("input", () => {
                    if (saveTimer) clearTimeout(saveTimer);
                    saveTimer = setTimeout(saveNow, 2000);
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
