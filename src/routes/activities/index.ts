import type { Request, Response } from "express";
import {
    renderButton,
    renderHero,
    renderPage,
    renderSection,
    escapeHtml,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import {
    load as loadActivitiesView,
    type ManageableGuild,
} from "@/views/activities";

const buildGuildOptions = (guilds: ManageableGuild[]) =>
    guilds
        .map(
            (guild) =>
                `<option value="${escapeHtml(guild.id)}">${escapeHtml(
                    guild.name
                )}</option>`
        )
        .join("");

export async function GET(req: Request, res: Response) {
    // Reads and both gates live in src/views/activities/index.ts.
    const view = await loadActivitiesView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Activities are unavailable.");
    }
    const { shell } = view.envelope;
    const { canAccessActivities, manageableGuilds, experimentalEnabled } =
        view.envelope.data;
    const sessionUser = shell.sessionUser;
    const showStaffNav = Boolean(shell.showStaffNav);
    const session = sessionUser ? { user: sessionUser } : null;

    const hero = renderHero({
        title: "Create giveaways and events",
        description:
            "Create a giveaway or event once and post it to this server, to every server, or to servers above a member count. The web forms and the Discord commands create the same records.",
        actions: showStaffNav
            ? [
                  renderButton({
                      label: "Open staff setup",
                      href: "/staff/setup",
                      tone: "ghost",
                      size: "sm",
                  }),
              ]
            : [],
    });

    let composerSection = "";

    if (!session) {
        composerSection = renderSection({
            title: "Sign in to continue",
            subtitle:
                "We need your Discord identity to load guilds and verify permissions.",
            tone: "surface",
            body: `
                <div class="card activity-callout">
                    <p style="margin:0;color:var(--text-primary);">
                        Sign in with Discord to create giveaways and events from the web dashboard.
                    </p>
                    ${renderButton({
                        label: "Sign in with Discord",
                        href: "/login/start",
                        tone: "primary",
                    })}
                </div>
            `,
        });
    } else if (!canAccessActivities) {
        composerSection = renderSection({
            title: "Activities access required",
            subtitle:
                "Only Community Representatives or Administration staff can create activities.",
            tone: "surface",
            body: `
                <div class="card activity-callout">
                    <p style="margin:0;color:var(--text-primary);">
                        Reach out to the Community Representatives team if you need an activity scheduled.
                    </p>
                </div>
            `,
        });
    } else if (!manageableGuilds.length) {
        composerSection = renderSection({
            title: "No guilds with Manage Channels",
            subtitle:
                "Ask a server admin to grant Manage Channels before creating activities.",
            tone: "surface",
            body: `
                <div class="card activity-callout">
                    <p style="margin:0;color:var(--text-primary);">
                        We synced your Discord servers, but none grant Manage Channels. Once a server admin grants it, reload this page and the forms appear.
                    </p>
                    <ul style="margin:0 0 0 16px;padding:0;color:var(--text-primary);line-height:1.6;">
                        <li>Confirm the VinDevs bot is invited to your guild.</li>
                        <li>Grant Manage Channels to your role or user.</li>
                    </ul>
                </div>
            `,
        });
    } else {
        const guildOptions = buildGuildOptions(manageableGuilds);
        const experimentalTemplatePanel = experimentalEnabled
            ? `
                <article class="card activity-form">
                    <div class="activity-form-header">
                        <div>
                            <h3>Giveaway and event presets</h3>
                            <p>Fills the title, prize, duration and winner count. You still pick the guild, scope and dates, and nothing is sent until you publish.</p>
                        </div>
                        <div class="activity-pill">Beta features</div>
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button
                            class="ghost-button"
                            type="button"
                            data-activity-template="event"
                            data-template-title="Asset Drop Friday"
                            data-template-prize=""
                            data-template-event-type="promotional"
                            data-template-duration="2d"
                        >Asset Drop Friday</button>
                        <button
                            class="ghost-button"
                            type="button"
                            data-activity-template="event"
                            data-template-title="Flash Commission Hour"
                            data-template-prize=""
                            data-template-event-type="gamenight"
                            data-template-duration="3h"
                        >Flash Commission Hour</button>
                        <button
                            class="ghost-button"
                            type="button"
                            data-activity-template="event"
                            data-template-title="Theme Creation Week"
                            data-template-prize=""
                            data-template-event-type="game_jam"
                            data-template-duration="7d"
                        >Theme Creation Week</button>
                    </div>
                </article>
            `
            : "";
        composerSection = renderSection({
            title: "Create activities",
            subtitle:
                "Announcements post to each guild's Activities announcements channel, set in staff setup.",
            tone: "surface",
            body: `
                ${experimentalTemplatePanel}
                <div class="activities-grid">
                    <form id="giveaway-form" class="card activity-form" data-activity-form="giveaway">
                        <div class="activity-form-header">
                            <div>
                                <h3>Create a giveaway</h3>
                                <p>Posts one giveaway announcement to the guild and scope you choose below.</p>
                            </div>
                            <div class="activity-pill">Uses Activities channel</div>
                        </div>
                        <div class="activity-form-grid">
                            <label class="form-field">
                                <span>Guild</span>
                                <select name="guildId" required data-select-panel>
                                    <option value="">Select a guild</option>
                                    ${guildOptions}
                                </select>
                            </label>
                            <label class="form-field">
                                <span>Scope</span>
                                <select name="scope" required data-select-panel data-scope-select>
                                    <option value="local">Local (this server)</option>
                                    <option value="global">Global (all servers)</option>
                                    <option value="limit_to">Limit to member count</option>
                                </select>
                            </label>
                            <label class="form-field" data-scope-limit style="display:none;">
                                <span>Minimum members</span>
                                <input type="number" name="minMembers" min="1" placeholder="1500" />
                            </label>
                            <label class="form-field">
                                <span>Giveaway title</span>
                                <input type="text" name="title" required placeholder="Creator Bundle" pattern="[A-Za-z0-9][A-Za-z0-9 \-]*" title="Letters, numbers, spaces and dashes only." />
                            </label>
                            <label class="form-field">
                                <span>Prize</span>
                                <input type="text" name="prize" required placeholder="10000 Robux" pattern="[A-Za-z0-9][A-Za-z0-9 \-]*" title="Letters, numbers, spaces and dashes only." />
                            </label>
                            <label class="form-field">
                                <span>Number of winners</span>
                                <input type="number" name="winnersCount" min="1" required />
                            </label>
                            <label class="form-field checkbox-field">
                                <input type="checkbox" name="splitWinners" />
                                <span>Split prize among winners</span>
                            </label>
                            <label class="form-field">
                                <span>Premium entries (1-5)</span>
                                <input type="number" name="entriesPerPremium" min="1" max="5" value="1" />
                            </label>
                            <label class="form-field">
                                <span>Start date (DD/MM/YYYY)</span>
                                <input type="text" name="startDate" placeholder="25/12/2026" />
                            </label>
                            <label class="form-field">
                                <span>End date (DD/MM/YYYY)</span>
                                <input type="text" name="endDate" placeholder="01/01/2027" />
                            </label>
                            <label class="form-field">
                                <span>Duration (ex: 3h, 2d, 1w)</span>
                                <input type="text" name="duration" placeholder="2d" />
                            </label>
                            <label class="form-field">
                                <span>Thumbnail URL</span>
                                <input type="url" name="thumbnailUrl" placeholder="https://..." />
                            </label>
                        </div>
                        <div class="activity-preview">
                            <div class="activity-thumbnail" data-thumbnail-preview>
                                <img alt="Giveaway thumbnail preview" loading="lazy" />
                                <span class="activity-thumbnail-placeholder">Thumbnail preview</span>
                            </div>
                            <div class="activity-preview-meta u-stack-6">
                                <strong data-preview-title>Giveaway title</strong>
                                <span data-preview-subtitle>Prize details</span>
                            </div>
                        </div>
                        <button class="apply-button" type="submit">Publish giveaway</button>
                        <p class="form-status" id="giveaway-status" style="display:none;margin:0;"></p>
                    </form>
                    <form id="event-form" class="card activity-form" data-activity-form="event">
                        <div class="activity-form-header">
                            <div>
                                <h3>Create an event</h3>
                                <p>Posts one event announcement. Use Scope to choose this server, every server, or servers above a member count.</p>
                            </div>
                            <div class="activity-pill">Uses Activities channel</div>
                        </div>
                        <div class="activity-form-grid">
                            <label class="form-field">
                                <span>Guild</span>
                                <select name="guildId" required data-select-panel>
                                    <option value="">Select a guild</option>
                                    ${guildOptions}
                                </select>
                            </label>
                            <label class="form-field">
                                <span>Scope</span>
                                <select name="scope" required data-select-panel data-scope-select>
                                    <option value="local">Local (this server)</option>
                                    <option value="global">Global (all servers)</option>
                                    <option value="limit_to">Limit to member count</option>
                                </select>
                            </label>
                            <label class="form-field" data-scope-limit style="display:none;">
                                <span>Minimum members</span>
                                <input type="number" name="minMembers" min="1" placeholder="1500" />
                            </label>
                            <label class="form-field">
                                <span>Event title</span>
                                <input type="text" name="title" required placeholder="Build Jam Week" pattern="[A-Za-z0-9][A-Za-z0-9 \-]*" title="Letters, numbers, spaces and dashes only." />
                            </label>
                            <label class="form-field">
                                <span>Event type</span>
                                <select name="eventType" required data-select-panel data-event-type>
                                    <option value="game_jam">Game Jam</option>
                                    <option value="gamenight">Gamenight</option>
                                    <option value="promotional">Promotional</option>
                                    <option value="other">Other</option>
                                </select>
                            </label>
                            <label class="form-field" data-event-custom style="display:none;">
                                <span>Custom event type</span>
                                <input type="text" name="eventTypeCustom" placeholder="Workshop" />
                            </label>
                            <label class="form-field">
                                <span>Prize</span>
                                <input type="text" name="prize" required placeholder="Role and rewards" pattern="[A-Za-z0-9][A-Za-z0-9 \-]*" title="Letters, numbers, spaces and dashes only." />
                            </label>
                            <label class="form-field">
                                <span>Number of winners</span>
                                <input type="number" name="winnersCount" min="1" required />
                            </label>
                            <label class="form-field checkbox-field">
                                <input type="checkbox" name="splitWinners" />
                                <span>Split prize among winners</span>
                            </label>
                            <label class="form-field">
                                <span>Start date (DD/MM/YYYY)</span>
                                <input type="text" name="startDate" placeholder="25/12/2026" />
                            </label>
                            <label class="form-field">
                                <span>End date (DD/MM/YYYY)</span>
                                <input type="text" name="endDate" placeholder="01/01/2027" />
                            </label>
                            <label class="form-field">
                                <span>Duration (ex: 3h, 2d, 1w)</span>
                                <input type="text" name="duration" placeholder="2d" />
                            </label>
                            <label class="form-field">
                                <span>Thumbnail URL</span>
                                <input type="url" name="thumbnailUrl" placeholder="https://..." />
                            </label>
                        </div>
                        <div class="activity-preview">
                            <div class="activity-thumbnail" data-thumbnail-preview>
                                <img alt="Event thumbnail preview" loading="lazy" />
                                <span class="activity-thumbnail-placeholder">Thumbnail preview</span>
                            </div>
                            <div class="activity-preview-meta u-stack-6">
                                <strong data-preview-title>Event title</strong>
                                <span data-preview-subtitle>Prize details</span>
                            </div>
                        </div>
                        <button class="apply-button" type="submit">Publish event</button>
                        <p class="form-status" id="event-status" style="display:none;margin:0;"></p>
                    </form>
                </div>
            `,
        });
    }

    const tipsSection = renderSection({
        title: "Before you publish",
        tone: "surface",
        body: `
            <ul style="margin:0;padding-left:18px;color:var(--text-primary);line-height:1.6;">
                <li>Use only letters, numbers, spaces, and dashes in titles and prizes.</li>
                <li>Provide either an end date or a duration, not both.</li>
                <li>Custom event types require approval before sending notifications.</li>
                <li>Announcements post to each guild's Activities announcements channel, set in staff setup. Guilds that have not set one are skipped, so a Global activity reaches only guilds that configured a channel.</li>
            </ul>
        `,
    });

    const body = `
        ${hero}
        ${composerSection}
        ${tipsSection}
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                    window.VinDevsSelectPanel.refresh();
                }

                const toggleScopeLimit = (form) => {
                    const scopeSelect = form.querySelector("[data-scope-select]");
                    const limitField = form.querySelector("[data-scope-limit]");
                    if (!scopeSelect || !limitField) return;
                    const update = () => {
                        const isLimit = scopeSelect.value === "limit_to";
                        limitField.style.display = isLimit ? "flex" : "none";
                    };
                    scopeSelect.addEventListener("change", update);
                    update();
                };

                const refreshEventCustom = (form) => {
                    const typeSelect = form.querySelector("[data-event-type]");
                    const customField = form.querySelector("[data-event-custom]");
                    if (!typeSelect || !customField) return;
                    const update = () => {
                        const isOther = typeSelect.value === "other";
                        customField.style.display = isOther ? "flex" : "none";
                    };
                    typeSelect.addEventListener("change", update);
                    update();
                };

                const attachPreview = (form) => {
                    const titleInput = form.querySelector('input[name="title"]');
                    const prizeInput = form.querySelector('input[name="prize"]');
                    const thumbnailInput = form.querySelector('input[name="thumbnailUrl"]');
                    const previewTitle = form.querySelector("[data-preview-title]");
                    const previewSubtitle = form.querySelector("[data-preview-subtitle]");
                    const previewShell = form.querySelector("[data-thumbnail-preview]");
                    const previewImage = previewShell?.querySelector("img");
                    const previewPlaceholder = previewShell?.querySelector(
                        ".activity-thumbnail-placeholder"
                    );
                    const updateText = () => {
                        if (previewTitle && titleInput) {
                            previewTitle.textContent =
                                titleInput.value.trim() || "Activity title";
                        }
                        if (previewSubtitle && prizeInput) {
                            previewSubtitle.textContent =
                                prizeInput.value.trim() || "Prize details";
                        }
                    };
                    const updateThumbnail = () => {
                        if (!previewImage || !previewPlaceholder || !thumbnailInput) return;
                        const value = thumbnailInput.value.trim();
                        if (value) {
                            previewImage.src = value;
                            previewImage.style.display = "block";
                            previewPlaceholder.style.display = "none";
                        } else {
                            previewImage.removeAttribute("src");
                            previewImage.style.display = "none";
                            previewPlaceholder.style.display = "flex";
                        }
                    };
                    if (!form.dataset.previewBound) {
                        titleInput?.addEventListener("input", updateText);
                        prizeInput?.addEventListener("input", updateText);
                        thumbnailInput?.addEventListener("input", updateThumbnail);
                        form.dataset.previewBound = "true";
                    }
                    updateText();
                    updateThumbnail();
                };

                document.querySelectorAll(".activity-form").forEach((form) => {
                    toggleScopeLimit(form);
                    if (form.querySelector("[data-event-type]")) {
                        refreshEventCustom(form);
                    }
                    attachPreview(form);
                });

                document.querySelectorAll("[data-activity-template]").forEach((button) => {
                    button.addEventListener("click", () => {
                        const target =
                            button.getAttribute("data-activity-template");
                        const formId =
                            target === "giveaway"
                                ? "giveaway-form"
                                : "event-form";
                        const form = document.getElementById(formId);
                        if (!form) return;

                        const title = button.getAttribute("data-template-title");
                        const prize = button.getAttribute("data-template-prize");
                        const duration = button.getAttribute(
                            "data-template-duration"
                        );
                        const winners = button.getAttribute("data-template-winners");
                        const eventType = button.getAttribute(
                            "data-template-event-type"
                        );

                        const titleInput = form.querySelector(
                            'input[name="title"]'
                        );
                        const prizeInput = form.querySelector(
                            'input[name="prize"]'
                        );
                        const durationInput = form.querySelector(
                            'input[name="duration"]'
                        );
                        const winnersInput = form.querySelector(
                            'input[name="winnersCount"]'
                        );
                        const eventTypeSelect = form.querySelector(
                            'select[name="eventType"]'
                        );

                        if (titleInput && title) {
                            titleInput.value = title;
                        }
                        if (prizeInput && prize) {
                            prizeInput.value = prize;
                        }
                        if (durationInput && duration) {
                            durationInput.value = duration;
                        }
                        if (winnersInput && winners) {
                            winnersInput.value = winners;
                        }
                        if (eventTypeSelect && eventType) {
                            eventTypeSelect.value = eventType;
                        }

                        toggleScopeLimit(form);
                        if (form.querySelector("[data-event-type]")) {
                            refreshEventCustom(form);
                        }
                        attachPreview(form);
                        form.scrollIntoView({ behavior: "smooth", block: "center" });
                    });
                });

                const postForm = async (form, endpoint, statusEl) => {
                    const formData = new FormData(form);
                    const payload = Object.fromEntries(formData.entries());
                    if (!payload.scope) payload.scope = "local";
                    if (!payload.guildId) {
                        statusEl.textContent = "Select a guild before submitting.";
                        statusEl.style.display = "block";
                        statusEl.style.color = "#ff6b6b";
                        return;
                    }
                    statusEl.textContent = "Publishing…";
                    statusEl.style.display = "block";
                    statusEl.style.color = "rgba(242,242,242,0.75)";

                    try {
                        const response = await fetch(endpoint, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(payload),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Submission failed.");
                        }
                        statusEl.textContent = "Published.";
                        statusEl.style.color = "#5fe3c5";
                        form.reset();
                        toggleScopeLimit(form);
                        if (form.querySelector("[data-event-type]")) {
                            refreshEventCustom(form);
                        }
                        attachPreview(form);
                    } catch (error) {
                        statusEl.textContent = error?.message || "Submission failed.";
                        statusEl.style.color = "#ff6b6b";
                    }
                };

                const giveawayForm = document.getElementById("giveaway-form");
                const giveawayStatus = document.getElementById("giveaway-status");
                if (giveawayForm && giveawayStatus) {
                    giveawayForm.addEventListener("submit", (event) => {
                        event.preventDefault();
                        postForm(giveawayForm, "/api/activities/giveaway", giveawayStatus);
                    });
                }

                const eventForm = document.getElementById("event-form");
                const eventStatus = document.getElementById("event-status");
                if (eventForm && eventStatus) {
                    eventForm.addEventListener("submit", (event) => {
                        event.preventDefault();
                        postForm(eventForm, "/api/activities/event", eventStatus);
                    });
                }
            });
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
