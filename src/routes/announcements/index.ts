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
    load as loadAnnouncementsView,
    type ManageableGuild,
} from "@/views/announcements";

const DEFAULT_BRAND_COLOR = "#5865F2";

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
    // Reads and both gates live in src/views/announcements/index.ts.
    const view = await loadAnnouncementsView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Announcements are unavailable.");
    }
    const { shell } = view.envelope;
    const { canAccessAnnouncements, manageableGuilds } = view.envelope.data;
    const session = shell.sessionUser ? { user: shell.sessionUser } : null;

    const hero = renderHero({
        eyebrow: "Announcements",
        title: "Send branded updates",
        description:
            "Compose Discord embeds with consistent VinDevs styling, drop in a CTA button, and deliver to any channel where you have Manage Channels access.",
    });

    let composerSection = "";

    if (!session) {
        composerSection = renderSection({
            title: "Sign in to continue",
            subtitle:
                "We need your Discord identity to load guilds and verify Manage Channels permissions.",
            tone: "surface",
            body: `
                <div class="card" style="gap:16px;">
                    <p style="margin:0;color:var(--text-primary);">
                        Sign in with Discord, pick a server, then schedule or send announcements directly from this dashboard.
                    </p>
                    ${renderButton({
                        label: "Sign in with Discord",
                        href: "/login/start",
                        tone: "primary",
                    })}
                </div>
            `,
        });
    } else if (!canAccessAnnouncements) {
        composerSection = renderSection({
            title: "Announcements access required",
            subtitle:
                "Only Administration staff can send announcements.",
            tone: "surface",
            body: `
                <div class="card" style="gap:12px;">
                    <p style="margin:0;color:var(--text-primary);">
                        Ask an Administration staff member to send this announcement.
                    </p>
                </div>
            `,
        });
    } else if (!manageableGuilds.length) {
        composerSection = renderSection({
            title: "No guilds with Manage Channels",
            subtitle:
                "Ask a server admin to grant Manage Channels before sending announcements from this dashboard.",
            tone: "surface",
            body: `
                <div class="card" style="gap:12px;">
                    <p style="margin:0;color:var(--text-primary);">
                        We synced your Discord servers, but none grant Manage Channels. Once that permission is added, refresh this page to load the composer.
                    </p>
                    <ul style="margin:0 0 0 16px;padding:0;color:var(--text-primary);line-height:1.6;">
                        <li>Confirm the VinDevs bot is invited to your guild.</li>
                        <li>Grant Manage Channels to your role or user.</li>
                        <li>Reload this page to unlock channel targeting.</li>
                    </ul>
                </div>
            `,
        });
    } else {
        const guildOptions = buildGuildOptions(manageableGuilds);
        composerSection = renderSection({
            title: "Compose announcement",
            subtitle:
                "Select a guild and channel, customize the embed, and push it live instantly.",
            tone: "surface",
            body: `
                <div style="display:grid;gap:24px;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));align-items:flex-start;">
                    <form id="announcement-form" class="card announcement-form" style="display:flex;flex-direction:column;gap:16px;">
                        <label class="form-field">
                            <span>Guild</span>
                            <select id="announcement-guild" name="guildId" required data-select-panel>
                                <option value="">Select a guild</option>
                                ${guildOptions}
                            </select>
                        </label>
                        <label class="form-field">
                            <span>Channel</span>
                            <select id="announcement-channel" name="channelId" required data-select-panel disabled>
                                <option value="">Select a guild to load channels</option>
                            </select>
                        </label>
                        <label class="form-field">
                            <span>Title</span>
                            <input type="text" name="title" maxlength="256" placeholder="VinDevs Update" required />
                        </label>
                        <label class="form-field">
                            <span>Summary</span>
                            <textarea name="summary" rows="3" maxlength="1024" placeholder="Give partners a concise overview."></textarea>
                        </label>
                        <label class="form-field">
                            <span>Details</span>
                            <textarea name="details" rows="5" maxlength="4000" placeholder="Add milestones, eligibility, or timelines."></textarea>
                        </label>
                        <label class="form-field">
                            <span>Footer</span>
                            <input type="text" name="footer" maxlength="128" placeholder="VinDevs - #announcements" />
                        </label>
                        <label class="form-field">
                            <span>CTA Label</span>
                            <input type="text" name="ctaLabel" maxlength="80" placeholder="Apply Now" />
                        </label>
                        <label class="form-field">
                            <span>CTA URL</span>
                            <input type="url" name="ctaUrl" placeholder="https://vindevs.xyz" />
                        </label>
                        <label class="form-field">
                            <span>Accent colour</span>
                            <input type="color" name="color" value="${DEFAULT_BRAND_COLOR}" />
                        </label>
                        <button class="apply-button" type="submit">Send Announcement</button>
                        <p id="announcement-status" class="form-status" style="display:none;margin:0;"></p>
                    </form>
                    <div class="card" id="announcement-preview" style="border-left:4px solid ${DEFAULT_BRAND_COLOR};padding:20px;display:flex;flex-direction:column;gap:12px;">
                        <div>
                            <span class="subtle">Live preview</span>
                            <h3 id="announcement-preview-title" style="margin:4px 0 0;">Announcement title</h3>
                        </div>
                        <p id="announcement-preview-summary" style="margin:0;color:var(--text-primary);">
                            Your summary appears here. Keep it short and actionable.
                        </p>
                        <div id="announcement-preview-details" style="color:var(--text-primary);white-space:pre-wrap;">
                        </div>
                        <div id="announcement-preview-footer" style="margin-top:8px;color:var(--text-muted);font-size:0.85rem;">
                            Footer text anchors the announcement.
                        </div>
                        <a
                            id="announcement-preview-cta"
                            class="apply-button"
                            href="#"
                            target="_blank"
                            rel="noopener"
                            style="display:none;align-self:flex-start;"
                        >
                            Call to Action
                        </a>
                        <p style="margin-top:24px;font-size:0.85rem;color:var(--text-muted);">
                            Need changes later? Right click the Discord message, choose <strong>Apps → Edit Announcement</strong>, and update the embed inline.
                        </p>
                    </div>
                </div>
            `,
        });
    }

    const tipsSection = renderSection({
        title: "Workflow tips",
        tone: "surface",
        body: `
            <ul style="margin:0;padding-left:18px;color:var(--text-primary);line-height:1.6;">
                <li>Announcements respect Discord rate limits, so avoid posting identical embeds across many guilds within seconds.</li>
                <li>Choose announcement channels that mirror your community structure: welcome, hiring, patch notes, or partner alerts.</li>
                <li>Use the CTA button for forms, product drops, or resource links to keep embeds clean.</li>
                <li>For quick edits, right click the message inside Discord and use <em>Apps → Edit Announcement</em>.</li>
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
                const form = document.getElementById("announcement-form");
                if (!form) return;
                const statusEl = document.getElementById("announcement-status");
                const guildSelect = document.getElementById("announcement-guild");
                const channelSelect = document.getElementById("announcement-channel");
                const previewCard = document.getElementById("announcement-preview");
                const previewTitle = document.getElementById("announcement-preview-title");
                const previewSummary = document.getElementById("announcement-preview-summary");
                const previewDetails = document.getElementById("announcement-preview-details");
                const previewFooter = document.getElementById("announcement-preview-footer");
                const previewCta = document.getElementById("announcement-preview-cta");
                const colorInput = form.querySelector("input[name='color']");
                const DEFAULT_COLOR = "${DEFAULT_BRAND_COLOR}";
                const channelCache = new Map();

                const escapeHtml = (value) =>
                    String(value ?? "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");

                const refreshSelectPanels = () => {
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }
                };

                const setStatus = (message, tone = "error", options = {}) => {
                    if (!statusEl) return;
                    if (options.allowHtml) {
                        statusEl.innerHTML = message;
                    } else {
                        statusEl.textContent = message;
                    }
                    statusEl.style.color = tone === "success" ? "#16f59b" : "#ff5c5c";
                    statusEl.style.display = "block";
                };

                const clearStatus = () => {
                    if (!statusEl) return;
                    statusEl.style.display = "none";
                    statusEl.textContent = "";
                    statusEl.innerHTML = "";
                };

                const resetChannelSelect = (label = "Select a guild to load channels") => {
                    if (!channelSelect) return;
                    channelSelect.innerHTML = "";
                    const option = document.createElement("option");
                    option.value = "";
                    option.textContent = label;
                    channelSelect.appendChild(option);
                    channelSelect.disabled = true;
                    refreshSelectPanels();
                };

                const populateChannelSelect = (channels) => {
                    if (!channelSelect) return;
                    channelSelect.innerHTML = "";
                    const option = document.createElement("option");
                    option.value = "";
                    option.textContent = "Select a channel";
                    channelSelect.appendChild(option);
                    channels.forEach((channel) => {
                        const opt = document.createElement("option");
                        opt.value = channel.id;
                        opt.textContent = channel.name;
                        channelSelect.appendChild(opt);
                    });
                    channelSelect.disabled = false;
                    refreshSelectPanels();
                };

                const updatePreview = () => {
                    if (!previewCard) return;
                    const titleValue = form.title?.value?.trim() || "Announcement Title";
                    const summaryValue = form.summary?.value?.trim() || "";
                    const detailsValue = form.details?.value?.trim() || "";
                    const footerValue = form.footer?.value?.trim() || "";
                    const ctaLabel = form.ctaLabel?.value?.trim() || "";
                    const ctaUrl = form.ctaUrl?.value?.trim() || "";
                    const colour = colorInput?.value || DEFAULT_COLOR;

                    previewTitle && (previewTitle.textContent = titleValue);
                    if (previewSummary) {
                        if (summaryValue) {
                            previewSummary.textContent = summaryValue;
                            previewSummary.style.opacity = "1";
                        } else {
                            previewSummary.textContent = "Your summary appears here. Keep it short and actionable.";
                            previewSummary.style.opacity = "0.6";
                        }
                    }
                    if (previewDetails) {
                        previewDetails.textContent = detailsValue;
                        previewDetails.style.display = detailsValue ? "block" : "none";
                    }
                    if (previewFooter) {
                        previewFooter.textContent = footerValue || "Footer text anchors the announcement.";
                    }
                    if (previewCta) {
                        if (ctaLabel && ctaUrl) {
                            previewCta.textContent = ctaLabel;
                            previewCta.href = ctaUrl;
                            previewCta.style.display = "inline-flex";
                        } else {
                            previewCta.style.display = "none";
                        }
                    }
                    previewCard.style.borderLeftColor = colour;
                };

                updatePreview();

                ["title","summary","details","footer","ctaLabel","ctaUrl"].forEach((field) => {
                    const input = form.querySelector(\`[name="\${field}"]\`);
                    input && input.addEventListener("input", updatePreview);
                });
                colorInput && colorInput.addEventListener("input", updatePreview);

                guildSelect?.addEventListener("change", async () => {
                    if (!guildSelect) return;
                    const guildId = guildSelect.value;
                    resetChannelSelect(guildId ? "Loading channels..." : "Select a guild to load channels");
                    clearStatus();
                    if (!guildId) return;
                    if (channelCache.has(guildId)) {
                        populateChannelSelect(channelCache.get(guildId));
                        return;
                    }
                    try {
                        const response = await fetch(\`/api/announcements/targets?guildId=\${encodeURIComponent(guildId)}\`);
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error ?? "Failed to load channels.");
                        }
                        const channels = data.channels ?? [];
                        channelCache.set(guildId, channels);
                        populateChannelSelect(channels);
                    } catch (error) {
                        resetChannelSelect("Unable to load channels");
                        setStatus(error?.message ?? "Failed to load channels.");
                    }
                });

                form.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    clearStatus();
                    if (!guildSelect || !channelSelect) return;
                    const guildId = guildSelect.value;
                    const channelId = channelSelect.value;
                    if (!guildId || !channelId) {
                        setStatus("Select a guild and channel before sending.");
                        return;
                    }
                    const submitButton = form.querySelector("button[type='submit']");
                    if (submitButton) {
                        submitButton.disabled = true;
                        submitButton.textContent = "Sending...";
                    }
                    const payload = {
                        guildId,
                        channelId,
                        title: form.title?.value?.trim(),
                        summary: form.summary?.value?.trim(),
                        details: form.details?.value?.trim(),
                        footer: form.footer?.value?.trim(),
                        ctaLabel: form.ctaLabel?.value?.trim(),
                        ctaUrl: form.ctaUrl?.value?.trim(),
                        color: colorInput?.value || "${DEFAULT_BRAND_COLOR}",
                    };

                    try {
                        const response = await fetch("/api/announcements", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(payload),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error ?? "Failed to send announcement.");
                        }
                        const link = data?.messageUrl
                            ? \` <a href="\${escapeHtml(data.messageUrl)}" target="_blank" rel="noopener">View message</a>\`
                            : "";
                        setStatus(
                            \`Announcement sent successfully.\${link}\`,
                            "success",
                            { allowHtml: Boolean(link) }
                        );
                        form.reset();
                        if (colorInput) {
                            colorInput.value = "${DEFAULT_BRAND_COLOR}";
                        }
                        resetChannelSelect("Select a guild to load channels");
                        updatePreview();
                    } catch (error) {
                        setStatus(error?.message ?? "Failed to send announcement.");
                    } finally {
                        if (submitButton) {
                            submitButton.disabled = false;
                            submitButton.textContent = "Send Announcement";
                        }
                    }
                });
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
