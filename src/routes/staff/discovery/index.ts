import type { Request, Response } from "express";
import { renderPage, escapeHtml } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type StaffDiscoveryData } from "@/views/staff/discovery";
import { respondStaffNonView } from "../_denied";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    const { channels, news, socials, videoChannels, xAccounts, xApiConfigured } = data;

    const formatSyncStatus = (channel: StaffDiscoveryData["videoChannels"][number]) => {
        if (channel.lastError) {
            return `<span class="disc-sync disc-sync--err">${escapeHtml(
                channel.lastError
            )}</span>`;
        }
        if (channel.lastSyncedAt) {
            return `<span class="disc-sync disc-sync--ok">${escapeHtml(
                `${channel.lastVideoCount ?? 0} videos - ${new Date(
                    channel.lastSyncedAt
                ).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                })}`
            )}</span>`;
        }
        return `<span class="disc-sync">Not synced yet</span>`;
    };

    const videoRows = videoChannels.length
        ? videoChannels
              .map(
                  (v) => `<tr>
                    <td>${escapeHtml(v.label)}</td>
                    <td><code>${escapeHtml(v.channelRef || v.channelUrl)}</code></td>
                    <td>${formatSyncStatus(v)}</td>
                    <td class="disc-row-actions">
                        <button class="button button-secondary" data-sync="video" data-id="${escapeHtml(
                            v.id
                        )}">Sync now</button>
                        <button class="button button-secondary" data-del="video" data-id="${escapeHtml(
                            v.id
                        )}">Delete</button>
                    </td>
                </tr>`
              )
              .join("")
        : `<tr><td colspan="4" class="disc-empty">No video channels yet.</td></tr>`;

    const formatXSyncStatus = (account: StaffDiscoveryData["xAccounts"][number]) => {
        if (account.lastError) {
            return `<span class="disc-sync disc-sync--err">${escapeHtml(
                account.lastError
            )}</span>`;
        }
        if (account.lastSyncedAt) {
            return `<span class="disc-sync disc-sync--ok">${escapeHtml(
                `${account.lastPostCount ?? 0} posts - ${new Date(
                    account.lastSyncedAt
                ).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                })}`
            )}</span>`;
        }
        return `<span class="disc-sync">Not synced yet</span>`;
    };

    const xRows = xAccounts.length
        ? xAccounts
              .map(
                  (account) => `<tr>
                    <td class="disc-social-meta">
                        ${
                            account.profileImageUrl
                                ? `<img class="disc-social-thumb disc-social-thumb--round" src="${escapeHtml(
                                      account.profileImageUrl
                                  )}" alt="" />`
                                : ""
                        }
                        <div>
                            ${escapeHtml(account.label)}
                            <span class="disc-social-flags">@${escapeHtml(
                                account.username
                            )}</span>
                        </div>
                    </td>
                    <td><a href="${escapeHtml(
                        account.accountUrl
                    )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                      account.accountUrl
                  )}</a></td>
                    <td>${formatXSyncStatus(account)}</td>
                    <td class="disc-row-actions">
                        <button class="button button-secondary" data-sync="x" data-id="${escapeHtml(
                            account.id
                        )}">Sync now</button>
                        <button class="button button-secondary" data-del="x" data-id="${escapeHtml(
                            account.id
                        )}">Delete</button>
                    </td>
                </tr>`
              )
              .join("")
        : `<tr><td colspan="4" class="disc-empty">No X accounts tracked yet.</td></tr>`;

    const channelRows = channels.length
        ? channels
              .map(
                  (c) => `<tr>
                    <td>${escapeHtml(c.label)}</td>
                    <td><code>${escapeHtml(c.guildId)}</code></td>
                    <td><code>${escapeHtml(c.channelId)}</code></td>
                    <td>${c.enabled ? "On" : "Off"}</td>
                    <td><button class="button button-secondary" data-del="channel" data-id="${escapeHtml(
                        c.id
                    )}">Remove</button></td>
                </tr>`
              )
              .join("")
        : `<tr><td colspan="5" class="disc-empty">No channels configured.</td></tr>`;

    const newsRows = news.length
        ? news
              .map(
                  (n) => `<tr>
                    <td>${escapeHtml(n.title)}</td>
                    <td>${escapeHtml(n.category)}</td>
                    <td>${n.pinned ? "Pinned" : ""} ${
                      n.published ? "Published" : "Draft"
                  }</td>
                    <td class="disc-row-actions">${n.published ? "" : `<button class="button button-secondary" data-publish-news="${escapeHtml(n.id)}">Publish</button>`}<button class="button button-secondary" data-del="news" data-id="${escapeHtml(
                        n.id
                    )}">Delete</button></td>
                </tr>`
              )
              .join("")
        : `<tr><td colspan="4" class="disc-empty">No announcements yet.</td></tr>`;

    const socialRows = socials.length
        ? socials
              .map((s) => {
                  const flags =
                      [
                          s.avatarUrl ? "profile" : "",
                          s.bannerUrl ? "banner" : "",
                          s.description ? "about" : "",
                      ]
                          .filter(Boolean)
                          .join(" - ") || "—";
                  return `<tr>
                    <td>${escapeHtml(s.label)}</td>
                    <td>${escapeHtml(s.kind)}</td>
                    <td class="disc-social-meta">
                        ${
                            s.avatarUrl
                                ? `<img class="disc-social-thumb" src="${escapeHtml(
                                      s.avatarUrl
                                  )}" alt="" />`
                                : ""
                        }
                        <div>
                            <a href="${escapeHtml(
                                s.url
                            )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                      s.url
                  )}</a>
                            <span class="disc-social-flags">${escapeHtml(
                                flags
                            )}</span>
                        </div>
                    </td>
                    <td class="disc-row-actions">
                        <button class="button button-secondary" data-edit-social
                            data-id="${escapeHtml(s.id)}"
                            data-platform="${escapeHtml(s.platform ?? "")}"
                            data-label="${escapeHtml(s.label ?? "")}"
                            data-url="${escapeHtml(s.url ?? "")}"
                            data-handle="${escapeHtml(s.handle ?? "")}"
                            data-kind="${escapeHtml(s.kind ?? "SOCIAL")}"
                            data-metricvalue="${escapeHtml(s.metricValue ?? "")}"
                            data-metriclabel="${escapeHtml(s.metricLabel ?? "")}"
                            data-accent="${escapeHtml(s.accent ?? "")}"
                            data-avatarurl="${escapeHtml(s.avatarUrl ?? "")}"
                            data-bannerurl="${escapeHtml(s.bannerUrl ?? "")}"
                            data-description="${escapeHtml(
                                s.description ?? ""
                            )}">Edit</button>
                        <button class="button button-secondary" data-del="social" data-id="${escapeHtml(
                            s.id
                        )}">Delete</button>
                    </td>
                </tr>`;
              })
              .join("")
        : `<tr><td colspan="4" class="disc-empty">No social links yet.</td></tr>`;

    const body = `
        <div class="container" style="max-width:980px;">
            <h1 style="font-family:var(--font-display);">Discovery manager</h1>
            <p class="subtle">Configure mirrored community channels, announcements, tracked social content, and links shown on the home discovery page.</p>
            <a class="button button-secondary" href="/staff/feed-reports">Review feed reports</a>

            <section class="disc-card" style="margin-top:20px;">
                <h2>Spectator channels</h2>
                <p class="subtle">Add a community Discord channel to mirror read-only on the home page.</p>
                <form data-form="channel" class="staff-discovery-form">
                    <input name="label" placeholder="Tab label (e.g. Announcements)" required maxlength="80" />
                    <input name="guildId" placeholder="Guild ID" required pattern="\\d{5,25}" />
                    <input name="channelId" placeholder="Channel ID" required pattern="\\d{5,25}" />
                    <input name="position" type="number" value="0" style="max-width:90px;" />
                    <button class="apply-button" type="submit">Add channel</button>
                </form>
                <table class="staff-discovery-table"><thead><tr><th>Label</th><th>Guild</th><th>Channel</th><th>State</th><th></th></tr></thead><tbody>${channelRows}</tbody></table>
            </section>

            <section class="disc-card" style="margin-top:20px;">
                <h2>Announcements &amp; update logs</h2>
                <form data-form="news" class="staff-discovery-form">
                    <input name="title" placeholder="Title" required maxlength="140" />
                    <select name="category">
                        <option value="NEWS">News</option>
                        <option value="UPDATE">Update log</option>
                        <option value="EVENT">Event</option>
                    </select>
                    <label class="staff-discovery-check"><input type="checkbox" name="pinned" /> Pin</label>
                    <input name="sourceName" aria-label="Source name" placeholder="Source name (optional)" maxlength="100" />
                    <input name="sourceUrl" aria-label="Original update link" placeholder="Original update link (HTTPS)" type="url" maxlength="1000" />
                    <textarea name="body" placeholder="Body" required maxlength="4000" rows="3" style="flex:1 1 100%;"></textarea>
                    <textarea name="highlights" placeholder="Highlights, one per line, optional. Use &quot;Heading :: description&quot; for a bold heading plus detail. Shown as the numbered list on the home hub." maxlength="1600" rows="4" style="flex:1 1 100%;"></textarea>
                    <button class="apply-button" type="submit" value="publish">Publish</button>
                    <button class="button button-secondary" type="submit" value="draft">Save draft</button>
                </form>
                <p class="subtle" style="margin:-6px 0 0;">Published updates appear in Developer news and on Home. Add a source when covering someone else’s update.</p>
                <table class="staff-discovery-table"><thead><tr><th>Title</th><th>Type</th><th>State</th><th></th></tr></thead><tbody>${newsRows}</tbody></table>
            </section>

            <section class="disc-card" style="margin-top:20px;">
                <h2>Video channels</h2>
                <p class="subtle">Follow a YouTube channel and its latest uploads are pulled in automatically (no API key) and played inline on the home hub. Paste the channel URL, an @handle, or a /channel/UC… link.</p>
                <form data-form="video" class="staff-discovery-form">
                    <input name="label" placeholder="Display label (e.g. VinDevs)" required maxlength="60" />
                    <input name="channelUrl" placeholder="https://www.youtube.com/@vindevs" required maxlength="400" style="flex:1 1 260px;" />
                    <input name="accent" placeholder="#hex accent (optional)" maxlength="24" style="max-width:150px;" />
                    <input name="position" type="number" value="0" style="max-width:90px;" />
                    <button class="apply-button" type="submit">Add channel</button>
                </form>
                <div class="disc-video-actions">
                    <button class="button button-secondary" data-sync="video">Sync all channels now</button>
                </div>
                <table class="staff-discovery-table"><thead><tr><th>Label</th><th>Channel</th><th>Last sync</th><th></th></tr></thead><tbody>${videoRows}</tbody></table>
            </section>

            <section class="disc-card" style="margin-top:20px;">
                <h2>X account</h2>
                <p class="subtle">Track VinDevs on X and pull its latest authored posts, media, and public engagement into the home hub, using the same automatic 30-minute sync pattern as YouTube.</p>
                <p class="disc-api-state ${
                    xApiConfigured
                        ? "disc-api-state--ok"
                        : "disc-api-state--warn"
                }">${
                    xApiConfigured
                        ? "X API read access is configured."
                        : "X_BEARER_TOKEN is not configured yet. You can save the account now, then add the token and sync."
                }</p>
                <form data-form="x" class="staff-discovery-form">
                    <input name="label" value="VinDevs" placeholder="Display label" required maxlength="60" />
                    <input name="account" value="@VinDevsHQ" placeholder="@VinDevsHQ or https://x.com/VinDevsHQ" required maxlength="400" style="flex:1 1 280px;" />
                    <input name="accent" placeholder="#hex accent (optional)" maxlength="24" style="max-width:150px;" />
                    <input name="position" type="number" value="0" style="max-width:90px;" />
                    <button class="apply-button" type="submit">Track account</button>
                </form>
                <div class="disc-video-actions">
                    <button class="button button-secondary" data-sync="x">Sync all X accounts now</button>
                </div>
                <table class="staff-discovery-table"><thead><tr><th>Label</th><th>Account</th><th>Last sync</th><th></th></tr></thead><tbody>${xRows}</tbody></table>
            </section>

            <section class="disc-card" style="margin-top:20px;">
                <h2>Socials &amp; sponsors</h2>
                <form data-form="social" class="staff-discovery-form">
                    <input type="hidden" name="id" value="" />
                    <input name="platform" placeholder="Platform (e.g. YouTube)" required maxlength="40" />
                    <input name="label" placeholder="Display label" required maxlength="60" />
                    <input name="url" placeholder="https://..." required maxlength="400" />
                    <input name="handle" placeholder="@handle (optional)" maxlength="60" />
                    <select name="kind">
                        <option value="SOCIAL">Social</option>
                        <option value="SPONSOR">Sponsor</option>
                    </select>
                    <input name="metricValue" placeholder="Metric (e.g. 12K)" maxlength="30" style="max-width:120px;" />
                    <input name="metricLabel" placeholder="Metric label" maxlength="30" style="max-width:130px;" />
                    <input name="accent" placeholder="#hex accent" maxlength="24" style="max-width:120px;" />
                    <input name="avatarUrl" placeholder="Profile image URL (sponsors)" maxlength="400" style="flex:1 1 220px;" />
                    <input name="bannerUrl" placeholder="Banner image URL (sponsors)" maxlength="400" style="flex:1 1 220px;" />
                    <textarea name="description" placeholder="About this sponsor, shown in the enclosed sponsor card on the home hub (optional)." maxlength="400" rows="2" style="flex:1 1 100%;"></textarea>
                    <button class="apply-button" type="submit" data-social-submit>Add</button>
                    <button class="button button-secondary" type="button" data-social-cancel hidden>Cancel edit</button>
                </form>
                <p class="subtle" style="margin:-6px 0 0;">For sponsors, add a profile image, banner, and description, clicking a sponsor on the home hub opens an enclosed card with those details instead of leaving straight to their link.</p>
                <table class="staff-discovery-table"><thead><tr><th>Label</th><th>Kind</th><th>URL</th><th></th></tr></thead><tbody>${socialRows}</tbody></table>
            </section>
        </div>
        <style>
            .staff-discovery-form{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 16px;}
            .staff-discovery-form input,.staff-discovery-form select,.staff-discovery-form textarea{
                padding:9px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.12);
                background:rgba(255,255,255,0.04);color:#f2f4f8;font:inherit;}
            .staff-discovery-check{display:flex;align-items:center;gap:6px;color:rgba(236,240,248,0.7);}
            .staff-discovery-table{width:100%;border-collapse:collapse;margin-top:8px;font-size:0.88rem;}
            .staff-discovery-table th,.staff-discovery-table td{text-align:left;padding:8px 10px;border-bottom:1px solid rgba(255,255,255,0.06);}
            .staff-discovery-table code{font-size:0.78rem;color:rgba(236,240,248,0.6);word-break:break-all;}
            .disc-row-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;}
            .disc-video-actions{display:flex;justify-content:flex-end;margin:-6px 0 10px;}
            .disc-sync{font-size:0.78rem;color:rgba(236,240,248,0.55);}
            .disc-sync--ok{color:rgba(120,220,180,0.9);}
            .disc-sync--err{color:rgba(240,150,150,0.95);}
            .disc-social-meta{display:flex;align-items:center;gap:10px;}
            .disc-social-meta a{color:rgba(236,240,248,0.72);word-break:break-all;}
            .disc-social-thumb{width:34px;height:34px;border-radius:8px;object-fit:cover;flex:0 0 auto;background:rgba(255,255,255,0.06);}
            .disc-social-thumb--round{border-radius:var(--ds-radius-sm, 3px);}
            .disc-social-flags{display:block;margin-top:2px;font-size:0.72rem;color:rgba(236,240,248,0.45);text-transform:uppercase;letter-spacing:0.04em;}
            .disc-api-state{display:inline-flex;margin:2px 0 0;padding:6px 10px;border-radius:var(--ds-radius-sm, 3px);font-size:0.76rem;font-weight:700;}
            .disc-api-state--ok{color:rgba(145,235,195,0.96);background:rgba(72,190,135,0.12);border:1px solid rgba(72,190,135,0.24);}
            .disc-api-state--warn{color:rgba(247,194,120,0.96);background:rgba(224,151,65,0.1);border:1px solid rgba(224,151,65,0.22);}
        </style>
        <script>
            (() => {
                const post = async (url, payload) => {
                    const r = await fetch(url, {
                        method:"POST",
                        headers:{"Content-Type":"application/json"},
                        credentials:"include",
                        body:JSON.stringify(payload),
                    });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok || !data.ok) { void window.VinDialog.alert({ title: "Request failed", body: data.error || "Request failed.", tone: "danger" }); return false; }
                    return true;
                };
                const ENDPOINT = { channel:"/api/staff/discovery/channel", news:"/api/staff/discovery/news", social:"/api/staff/discovery/social", video:"/api/staff/discovery/video", x:"/api/staff/discovery/x" };
                document.querySelectorAll("[data-form]").forEach((form) => {
                    form.addEventListener("submit", async (e) => {
                        e.preventDefault();
                        const kind = form.getAttribute("data-form");
                        const fd = new FormData(form);
                        const payload = {};
                        fd.forEach((v, k) => { payload[k] = v; });
                        payload.pinned = form.querySelector('[name="pinned"]')?.checked === true;
                        if (kind === "news") payload.published = e.submitter?.value !== "draft";
                        // A non-empty hidden id (the socials form in edit mode)
                        // switches the request from create to update.
                        if (payload.id) { payload.action = "update"; }
                        else { delete payload.id; payload.action = "create"; }
                        const buttons = form.querySelectorAll('[type="submit"]');
                        buttons.forEach((button) => { button.disabled = true; });
                        const ok = await post(ENDPOINT[kind], payload);
                        buttons.forEach((button) => { button.disabled = false; });
                        if (ok) location.reload();
                    });
                });
                document.querySelectorAll("[data-publish-news]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        button.disabled = true;
                        const ok = await post(ENDPOINT.news, { action: "publish", id: button.dataset.publishNews });
                        if (ok) location.reload();
                        else button.disabled = false;
                    });
                });
                document.querySelectorAll("[data-del]").forEach((btn) => {
                    btn.addEventListener("click", async () => {
                        const kind = btn.getAttribute("data-del");
                        if (!(await window.VinDialog.confirm({ title: "Remove item", body: "This takes the item off the discovery surface straight away. The underlying record is not deleted.", confirmLabel: "Remove item", danger: true }))) return;
                        if (await post(ENDPOINT[kind], { action:"delete", id: btn.getAttribute("data-id") })) location.reload();
                    });
                });
                document.querySelectorAll("[data-sync]").forEach((btn) => {
                    btn.addEventListener("click", async () => {
                        const kind = btn.getAttribute("data-sync");
                        const id = btn.getAttribute("data-id");
                        const label = btn.textContent;
                        btn.textContent = "Syncing…";
                        btn.disabled = true;
                        const payload = { action:"sync" };
                        if (id) payload.id = id;
                        const ok = await post(ENDPOINT[kind], payload);
                        btn.disabled = false;
                        btn.textContent = label;
                        if (ok) location.reload();
                    });
                });
                // Inline edit for socials/sponsors: load a row into the form,
                // which then saves as an update instead of creating a duplicate.
                const socialForm = document.querySelector('[data-form="social"]');
                const socialSubmit = socialForm && socialForm.querySelector('[data-social-submit]');
                const socialCancel = socialForm && socialForm.querySelector('[data-social-cancel]');
                const setField = (name, val) => {
                    const el = socialForm && socialForm.querySelector('[name="'+name+'"]');
                    if (el) el.value = val || "";
                };
                const resetSocialForm = () => {
                    if (!socialForm) return;
                    socialForm.reset();
                    setField("id", "");
                    if (socialSubmit) socialSubmit.textContent = "Add";
                    if (socialCancel) socialCancel.hidden = true;
                };
                document.querySelectorAll("[data-edit-social]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        if (!socialForm) return;
                        setField("id", btn.getAttribute("data-id"));
                        setField("platform", btn.getAttribute("data-platform"));
                        setField("label", btn.getAttribute("data-label"));
                        setField("url", btn.getAttribute("data-url"));
                        setField("handle", btn.getAttribute("data-handle"));
                        setField("kind", btn.getAttribute("data-kind"));
                        setField("metricValue", btn.getAttribute("data-metricvalue"));
                        setField("metricLabel", btn.getAttribute("data-metriclabel"));
                        setField("accent", btn.getAttribute("data-accent"));
                        setField("avatarUrl", btn.getAttribute("data-avatarurl"));
                        setField("bannerUrl", btn.getAttribute("data-bannerurl"));
                        setField("description", btn.getAttribute("data-description"));
                        if (socialSubmit) socialSubmit.textContent = "Update";
                        if (socialCancel) socialCancel.hidden = false;
                        socialForm.scrollIntoView({ behavior: "smooth", block: "center" });
                    });
                });
                if (socialCancel) socialCancel.addEventListener("click", resetSocialForm);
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
