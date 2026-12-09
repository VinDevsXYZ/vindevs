import type { Request, Response } from "express";
import { renderButton, renderPage, escapeHtml } from "@utils/render";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import { renderProfileNavigation } from "@/utils/profileShell";
import { buildViewContext } from "@/views/_context";
import { load as loadPremiumManagementView } from "@/views/profile/premium-management";

// The reads, the guild-membership filters and the premium state live in
// src/views/profile/premium-management.ts.

export async function GET(req: Request, res: Response) {
    const view = await loadPremiumManagementView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);
    if (view.kind !== "view")
        return res.status(view.status).send(view.message);

    const { shell, data } = view.envelope;
    const premiumActive = data.premium.active;
    const premiumExpiryLabel = data.premium.expiryLabel;
    const hostOptions = data.hosts;
    const roomOptions = data.rooms;
    const defaultBitrate = data.defaultBitrateKbps;
    const voiceHostLabel = data.voiceHostLabel;
    const joinVinDevsHref = data.joinVinDevsHref;

    const premiumContent = `
        <section class="hero">
            <div>
                <div class="subtle">Profile</div>
                <h1>Premium management</h1>
                <p>Control your private voice room, access lists, and visibility presets.</p>
                <div style="margin-top:12px;display:flex;gap:12px;flex-wrap:wrap;">
                    ${renderButton({
                        label: "Open Growth Studio (WIP)",
                        href: "/profile/growth-studio",
                        size: "sm",
                        tone: "primary",
                    })}
                    ${renderButton({
                        label: "Marketplace analytics",
                        href: "/profile/marketplace-analytics",
                        size: "sm",
                        tone: "ghost",
                    })}
                    ${renderButton({
                        label: "Join VinDevs",
                        href: joinVinDevsHref,
                        size: "sm",
                        tone: "secondary",
                        newTab: joinVinDevsHref.startsWith("http"),
                    })}
                    ${
                        premiumActive
                            ? ""
                            : renderButton({
                                  label: "Compare Premium",
                                  href: "/premium",
                                  size: "sm",
                                  tone: "ghost",
                              })
                    }
                </div>
            </div>
            <div class="stat-cards">
                <div class="stat-card decorated" style="--decoration-accent:var(--accent-primary);">
                    <strong id="premium-status">${premiumActive ? "Active" : "Inactive"}</strong>
                    <span>Premium</span>
                </div>
                <div class="stat-card">
                    <strong id="premium-expiry">${escapeHtml(premiumExpiryLabel)}</strong>
                    <span>Expires</span>
                </div>
            </div>
        </section>
        <article class="panel">
            <h2>Premium command center</h2>
            <p class="subtle">Premium now bundles workspace upgrades for marketplace browsing, creator operations, portfolio publishing, and private rooms.</p>
            <div class="card-grid">
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Workspace</small>
                        <h3>Focus Mode</h3>
                    </div>
                    <div class="card-body">
                        <p>Switch into a premium app dock for profile, tickets, marketplace, skills, admissions, and settings without the full site chrome.</p>
                    </div>
                    <div class="card-actions">
                        <button type="button" class="ghost-button" data-focus-mode-toggle>Open Focus Mode</button>
                    </div>
                </div>
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Creator growth</small>
                        <h3>Growth Studio (WIP)</h3>
                    </div>
                    <div class="card-body">
                        <p>Review creator score, listing performance, asset sales, portfolio completeness, and the next best actions in one dashboard.</p>
                    </div>
                    <div class="card-actions">
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/profile/growth-studio" aria-label="Open Growth Studio" data-vd-tip="Open Growth Studio">${STREAMLINE_ICONS.start}</a>
                    </div>
                </div>
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Marketplace</small>
                        <h3>Marketplace analytics</h3>
                    </div>
                    <div class="card-body">
                        <p>Measure views, clicks, saves, responses, deals, conversion, and listing performance across rolling periods.</p>
                    </div>
                    <div class="card-actions">
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/profile/marketplace-analytics" aria-label="Open analytics" data-vd-tip="Open analytics">${UI_ICONS.chart}</a>
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace" aria-label="Browse marketplace" data-vd-tip="Browse marketplace">${STREAMLINE_ICONS.marketplace}</a>
                    </div>
                </div>
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Portfolio</small>
                        <h3>Larger portfolios</h3>
                    </div>
                    <div class="card-body">
                        <p>Premium doubles portfolio media, links, and custom block limits, plus unlocks hosted video publishing where supported.</p>
                    </div>
                    <div class="card-actions">
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/portfolios/create" aria-label="Edit portfolio" data-vd-tip="Edit portfolio">${UI_ICONS.edit}</a>
                    </div>
                </div>
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Assets</small>
                        <h3>Seller economics</h3>
                    </div>
                    <div class="card-body">
                        <p>Premium asset sellers keep more from each sale with the reduced platform fee shown across asset marketplace checkout.</p>
                    </div>
                    <div class="card-actions">
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace/assets/create" aria-label="List asset" data-vd-tip="List asset">${UI_ICONS.tag}</a>
                    </div>
                </div>
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Community</small>
                        <h3>VinDevs server role</h3>
                    </div>
                    <div class="card-body">
                        <p>Join the VinDevs server to receive the premium role, access live community flows, and keep private room access in sync.</p>
                    </div>
                    <div class="card-actions">
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="${escapeHtml(joinVinDevsHref)}"${joinVinDevsHref.startsWith("http") ? ' target="_blank" rel="noopener"' : ""} aria-label="Join the VinDevs server" data-vd-tip="Join the VinDevs server">${UI_ICONS.external}</a>
                    </div>
                </div>
            </div>
        </article>
        <article class="panel">
            <h2>Voice room status</h2>
            <p class="subtle">Manage your premium voice room. Archive moves it to the archive category and blocks new connections.</p>
            <p class="subtle">Hosting guilds: ${escapeHtml(voiceHostLabel)}.</p>
            <p class="subtle">Expired premium rooms auto-archive during the next sweep.</p>
            <div class="card-grid tight-grid">
                <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                    <span>Room selection</span>
                    <select id="premium-voice-room-select" data-select-panel></select>
                    <small class="subtle">Pick a room you own or control.</small>
                </label>
                <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                    <span>Create in guild</span>
                    <select id="premium-voice-guild-select" data-select-panel></select>
                    <small class="subtle">Used when creating a new room.</small>
                </label>
            </div>
            <div class="card-grid tight-grid">
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Room</small>
                        <h3 id="premium-voice-room-title">Loading...</h3>
                    </div>
                    <div class="card-body">
                        <div>Channel ID: <code id="premium-voice-room-id">-</code></div>
                        <div>Visibility: <span id="premium-voice-room-visibility">-</span></div>
                        <div>User limit: <span id="premium-voice-room-limit">-</span></div>
                        <div>Bitrate: <span id="premium-voice-room-bitrate">-</span></div>
                    </div>
                    <div class="card-footer" id="premium-voice-room-warning" style="display:none;"></div>
                </div>
                <div class="card">
                    <div class="card-header">
                        <small class="subtle">Access lists</small>
                        <h3>Members</h3>
                    </div>
                    <div class="card-body">
                        <div>Whitelist: <span id="premium-voice-room-whitelist">0</span></div>
                        <div>Blacklist: <span id="premium-voice-room-blacklist">0</span></div>
                        <div>Controllers: <span id="premium-voice-room-controllers">0</span></div>
                        <p class="subtle">Whitelist members can always join. Controllers can manage this room.</p>
                    </div>
                </div>
            </div>
        </article>
        <article class="panel">
            <h2>Voice room configuration</h2>
            <p class="subtle">Set up room basics, then add access lists for invite-only sessions.</p>
            <form id="premium-voice-form" class="builder-form" style="display:flex;flex-direction:column;gap:18px;">
                <div class="card-grid tight-grid">
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>Room name</span>
                        <input type="text" id="premium-voice-name" placeholder="Premium Lounge" maxlength="90" />
                        <small class="subtle">Shown in Discord. Keep it tight.</small>
                    </label>
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>Visibility</span>
                        <select id="premium-voice-visibility" data-select-panel>
                            <option value="private">Private (invite-only)</option>
                            <option value="listed">Listed (view-only)</option>
                            <option value="public">Public (open)</option>
                        </select>
                        <small class="subtle">Listed rooms are visible but locked.</small>
                    </label>
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>User limit</span>
                        <input type="number" id="premium-voice-limit" min="0" max="99" placeholder="12" />
                        <small class="subtle">Set 0 for unlimited seats.</small>
                    </label>
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>Bitrate (kbps)</span>
                        <input type="number" id="premium-voice-bitrate" min="8" max="96" placeholder="${defaultBitrate}" />
                        <small class="subtle">Typical is 64-96 kbps.</small>
                    </label>
                </div>
                <div class="card-grid">
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>Whitelist (allowed)</span>
                        <textarea id="premium-voice-whitelist" rows="4" placeholder="User IDs, separated by commas or new lines"></textarea>
                        <small class="subtle">Always allowed to join.</small>
                    </label>
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>Blacklist (blocked)</span>
                        <textarea id="premium-voice-blacklist" rows="4" placeholder="User IDs, separated by commas or new lines"></textarea>
                        <small class="subtle">Always blocked from joining.</small>
                    </label>
                    <label class="card" style="display:flex;flex-direction:column;gap:8px;">
                        <span>Controllers (max 3)</span>
                        <textarea id="premium-voice-controllers" rows="4" placeholder="User IDs, separated by commas or new lines"></textarea>
                        <small class="subtle">Controllers must have access to the room.</small>
                    </label>
                </div>
                <div class="card-grid tight-grid">
                    <div class="card">
                        <div class="card-header">
                            <small class="subtle">Quick actions</small>
                            <h3>Visibility presets</h3>
                        </div>
                        <div class="card-body">
                            <p>One click to lock, list, or open your room.</p>
                            <div class="card-actions">
                                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" data-quick-visibility="private" aria-label="Lock room" data-vd-tip="Lock room">${UI_ICONS.lock}</button>
                                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" data-quick-visibility="listed" aria-label="List room" data-vd-tip="List room">${STREAMLINE_ICONS.eye}</button>
                                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" data-quick-visibility="public" aria-label="Open room" data-vd-tip="Open room">${UI_ICONS.globe}</button>
                            </div>
                        </div>
                    </div>
                    <div class="card">
                        <div class="card-header">
                            <small class="subtle">Room controls</small>
                            <h3>Apply changes</h3>
                        </div>
                        <div class="card-body">
                            <p>Save updates, refresh the snapshot, or archive the room.</p>
                            <div class="card-actions">
                                <button type="submit" class="apply-button" id="premium-voice-save">Save settings</button>
                                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" id="premium-voice-refresh" aria-label="Refresh room" data-vd-tip="Refresh room">${UI_ICONS.refresh}</button>
                                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box vd-iconbtn--danger" id="premium-voice-archive" aria-label="Archive room" data-vd-tip="Archive room">${UI_ICONS.archive}</button>
                            </div>
                        </div>
                    </div>
                </div>
                <p class="form-status" id="premium-voice-status" style="display:none;"></p>
            </form>
        </article>
        <article class="panel">
            <h2>Live voice controls</h2>
            <p class="subtle">See who is in the room and apply room-only mute/deafen states.</p>
            <div class="card-actions" style="margin-bottom:12px;">
                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" id="premium-voice-participants-refresh" aria-label="Refresh roster" data-vd-tip="Refresh roster">${UI_ICONS.refresh}</button>
            </div>
            <p class="form-status" id="premium-voice-participants-status" style="display:none;"></p>
            <div class="card-grid tight-grid" id="premium-voice-participants"></div>
        </article>
        <script>
            (() => {
                const premiumActive = ${premiumActive ? "true" : "false"};
                const defaultBitrate = ${defaultBitrate};
                const roomOptions = ${JSON.stringify(roomOptions)};
                const hostOptions = ${JSON.stringify(hostOptions)};
                const statusEl = document.getElementById("premium-voice-status");
                const form = document.getElementById("premium-voice-form");
                const nameInput = document.getElementById("premium-voice-name");
                const limitInput = document.getElementById("premium-voice-limit");
                const bitrateInput = document.getElementById("premium-voice-bitrate");
                const visibilitySelect = document.getElementById("premium-voice-visibility");
                const whitelistInput = document.getElementById("premium-voice-whitelist");
                const blacklistInput = document.getElementById("premium-voice-blacklist");
                const controllersInput = document.getElementById("premium-voice-controllers");
                const saveButton = document.getElementById("premium-voice-save");
                const refreshButton = document.getElementById("premium-voice-refresh");
                const archiveButton = document.getElementById("premium-voice-archive");
                const summaryTitle = document.getElementById("premium-voice-room-title");
                const summaryId = document.getElementById("premium-voice-room-id");
                const summaryVisibility = document.getElementById("premium-voice-room-visibility");
                const summaryLimit = document.getElementById("premium-voice-room-limit");
                const summaryBitrate = document.getElementById("premium-voice-room-bitrate");
                const summaryWhitelist = document.getElementById("premium-voice-room-whitelist");
                const summaryBlacklist = document.getElementById("premium-voice-room-blacklist");
                const summaryControllers = document.getElementById("premium-voice-room-controllers");
                const summaryWarning = document.getElementById("premium-voice-room-warning");
                const roomSelect = document.getElementById("premium-voice-room-select");
                const guildSelect = document.getElementById("premium-voice-guild-select");
                const participantsContainer = document.getElementById("premium-voice-participants");
                const participantsStatus = document.getElementById("premium-voice-participants-status");
                const participantsRefreshButton = document.getElementById("premium-voice-participants-refresh");
                const quickButtons = Array.from(document.querySelectorAll("[data-quick-visibility]"));
                let currentAccess = null;

                const setStatus = (message, tone = "info") => {
                    if (!statusEl) return;
                    if (!message) {
                        statusEl.style.display = "none";
                        return;
                    }
                    statusEl.textContent = message;
                    statusEl.style.display = "block";
                    statusEl.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#5fe3c5" : "#c5c7ce";
                };

                const setParticipantsStatus = (message, tone = "info") => {
                    if (!participantsStatus) return;
                    if (!message) {
                        participantsStatus.style.display = "none";
                        return;
                    }
                    participantsStatus.textContent = message;
                    participantsStatus.style.display = "block";
                    participantsStatus.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#5fe3c5" : "#c5c7ce";
                };

                const escapeHtml = (value) =>
                    String(value || "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");

                const buildSelectOptions = (selectEl, options, placeholder) => {
                    if (!selectEl) return;
                    const entries = [];
                    if (placeholder) {
                        entries.push({ value: "", label: placeholder });
                    }
                    options.forEach((option) => {
                        entries.push({
                            value: option.id,
                            label: option.label || option.name || option.id,
                        });
                    });
                    selectEl.innerHTML = entries
                        .map(
                            (entry) =>
                                '<option value="' +
                                escapeHtml(entry.value) +
                                '">' +
                                escapeHtml(entry.label) +
                                "</option>"
                        )
                        .join("");
                };

                const roomMap = new Map(roomOptions.map((room) => [room.id, room]));
                const getSelectedRoomId = () => (roomSelect ? roomSelect.value : "");
                const getSelectedGuildId = () => (guildSelect ? guildSelect.value : "");

                const parseList = (value) =>
                    String(value || "")
                        .split(/[\\n,]+/)
                        .map((entry) => entry.trim())
                        .filter(Boolean);
                const listToText = (list) => (Array.isArray(list) ? list.join("\\n") : "");

                const normalizeBitrate = (value) => {
                    const num = Number(value);
                    if (!Number.isFinite(num)) return undefined;
                    const resolved = num <= 200 ? Math.round(num * 1000) : Math.round(num);
                    return resolved;
                };

                const setAccess = ({ allowManage, allowOwner }) => {
                    [nameInput, limitInput, visibilitySelect].forEach((input) => {
                        if (input) input.disabled = !allowManage;
                    });
                    [bitrateInput, whitelistInput, blacklistInput, controllersInput].forEach((input) => {
                        if (input) input.disabled = !allowOwner;
                    });
                    if (saveButton) saveButton.disabled = !allowManage;
                    if (refreshButton) refreshButton.disabled = !allowManage;
                    if (archiveButton) archiveButton.disabled = !allowOwner;
                    if (participantsRefreshButton) participantsRefreshButton.disabled = !allowManage;
                    quickButtons.forEach((button) => {
                        button.disabled = !allowManage;
                    });
                };

                const applyRoom = (room, access) => {
                    if (!summaryTitle) return;
                    currentAccess = access || null;
                    if (!room) {
                        summaryTitle.textContent = "No room yet";
                        if (summaryId) summaryId.textContent = "Not created";
                        if (summaryVisibility) summaryVisibility.textContent = "-";
                        if (summaryLimit) summaryLimit.textContent = "-";
                        if (summaryBitrate) summaryBitrate.textContent = "-";
                        if (summaryWhitelist) summaryWhitelist.textContent = "0";
                        if (summaryBlacklist) summaryBlacklist.textContent = "0";
                        if (summaryControllers) summaryControllers.textContent = "0";
                        if (summaryWarning) summaryWarning.style.display = "none";
                        if (nameInput) nameInput.value = "";
                        if (limitInput) limitInput.value = "12";
                        if (bitrateInput) bitrateInput.value = String(defaultBitrate);
                        if (visibilitySelect) visibilitySelect.value = "private";
                        if (whitelistInput) whitelistInput.value = "";
                        if (blacklistInput) blacklistInput.value = "";
                        if (controllersInput) controllersInput.value = "";
                        if (saveButton) saveButton.textContent = "Create room";
                        if (guildSelect) guildSelect.disabled = !premiumActive;
                        setAccess({ allowManage: premiumActive, allowOwner: premiumActive });
                        if (participantsContainer) participantsContainer.innerHTML = "";
                        setParticipantsStatus("");
                        return;
                    }

                    if (summaryId) summaryId.textContent = room.channelId || "-";
                    summaryTitle.textContent = room.name || "Premium room";
                    if (summaryVisibility) summaryVisibility.textContent = room.visibility || "private";
                    if (summaryLimit) {
                        const limitValue =
                            room.userLimit === null || room.userLimit === 0
                                ? "Unlimited"
                                : String(room.userLimit);
                        summaryLimit.textContent = limitValue;
                    }
                    if (summaryBitrate) {
                        summaryBitrate.textContent = room.bitrate ? Math.round(room.bitrate / 1000) + " kbps" : "-";
                    }
                    if (summaryWhitelist) summaryWhitelist.textContent = String(room.whitelist?.length ?? 0);
                    if (summaryBlacklist) summaryBlacklist.textContent = String(room.blacklist?.length ?? 0);
                    if (summaryControllers) summaryControllers.textContent = String(room.controllers?.length ?? 0);
                    if (summaryWarning) {
                        if (room.channelMissing) {
                            summaryWarning.textContent = "Room channel missing. Save to recreate.";
                            summaryWarning.style.display = "block";
                        } else if (room.archivedAt) {
                            summaryWarning.textContent = "Room archived. Join Create VC or save to reactivate.";
                            summaryWarning.style.display = "block";
                        } else {
                            summaryWarning.style.display = "none";
                        }
                    }

                    if (nameInput) nameInput.value = room.name || "";
                    if (limitInput) limitInput.value = String(room.userLimit ?? 0);
                    if (bitrateInput) bitrateInput.value = room.bitrate ? String(Math.round(room.bitrate / 1000)) : String(defaultBitrate);
                    if (visibilitySelect) visibilitySelect.value = room.visibility || "private";
                    if (whitelistInput) whitelistInput.value = listToText(room.whitelist || []);
                    if (blacklistInput) blacklistInput.value = listToText(room.blacklist || []);
                    if (controllersInput) controllersInput.value = listToText(room.controllers || []);
                    if (saveButton) saveButton.textContent = "Save settings";
                    if (guildSelect) {
                        guildSelect.value = room.guildId || "";
                        guildSelect.disabled = true;
                    }

                    const allowManage = Boolean(access && (access.isOwner || access.isController));
                    const allowOwner = Boolean(access && access.isOwner);
                    setAccess({ allowManage, allowOwner });
                };

                const fetchRoom = async () => {
                    const roomId = getSelectedRoomId();
                    if (!roomId) {
                        applyRoom(null, null);
                        return;
                    }
                    setStatus("Loading room...", "info");
                    try {
                        const response = await fetch(
                            "/api/premium/voice?roomId=" + encodeURIComponent(roomId),
                            { method: "GET" }
                        );
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(payload?.error || "Failed to load room.");
                        }
                        applyRoom(payload?.room ?? null, payload?.access ?? null);
                        setStatus("", "info");
                        if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                            window.VinDevsSelectPanel.refresh();
                        }
                        if (roomId) {
                            fetchParticipants();
                        }
                    } catch (error) {
                        setStatus(error?.message || "Unable to load room.", "error");
                    }
                };

                const saveRoom = async () => {
                    const roomId = getSelectedRoomId();
                    const guildId = getSelectedGuildId();
                    const isOwner = roomId ? Boolean(currentAccess && currentAccess.isOwner) : true;
                    if (!roomId && !premiumActive) {
                        setStatus("Premium subscription required to create a room.", "error");
                        return;
                    }
                    if (!roomId && !guildId) {
                        setStatus("Select a hosting guild before creating a room.", "error");
                        return;
                    }
                    const userLimit =
                        limitInput && limitInput.value !== ""
                            ? Number(limitInput.value)
                            : undefined;
                    const bitrate =
                        bitrateInput && bitrateInput.value !== ""
                            ? normalizeBitrate(bitrateInput.value)
                            : undefined;
                    const payload = {
                        roomId: roomId || undefined,
                        guildId: roomId ? undefined : guildId,
                        name: nameInput?.value?.trim() || undefined,
                        userLimit,
                        visibility: visibilitySelect?.value || "private",
                    };
                    if (isOwner) {
                        payload.bitrate = bitrate;
                        payload.whitelist = whitelistInput ? parseList(whitelistInput.value) : [];
                        payload.blacklist = blacklistInput ? parseList(blacklistInput.value) : [];
                        payload.controllers = controllersInput ? parseList(controllersInput.value) : [];
                    }
                    setStatus("Saving room...", "info");
                    try {
                        const response = await fetch("/api/premium/voice", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(payload),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(data?.error || "Failed to save room.");
                        }
                        if (data?.room?.id && roomSelect) {
                            const hostMatch = hostOptions.find((host) => host.id === data.room.guildId);
                            const guildLabel = hostMatch ? hostMatch.name : data.room.guildId;
                            const existingEntry = roomMap.get(data.room.id);
                            if (existingEntry) {
                                const ownerSuffix = existingEntry.isOwner ? " - You" : "";
                                existingEntry.name = data.room.name;
                                existingEntry.guildId = data.room.guildId;
                                existingEntry.label =
                                    data.room.name + " (" + (guildLabel || "") + ")" + ownerSuffix;
                                existingEntry.archivedAt = data.room.archivedAt || null;
                            } else {
                                const ownerSuffix = " - You";
                                roomOptions.push({
                                    id: data.room.id,
                                    guildId: data.room.guildId,
                                    ownerId: data.room.ownerId,
                                    name: data.room.name,
                                    archivedAt: data.room.archivedAt || null,
                                    label:
                                        data.room.name + " (" + (guildLabel || "") + ")" + ownerSuffix,
                                    isOwner: true,
                                });
                                roomMap.set(data.room.id, roomOptions[roomOptions.length - 1]);
                            }
                            buildSelectOptions(
                                roomSelect,
                                roomOptions,
                                premiumActive ? "Create new room" : "Select a room"
                            );
                            refreshSelectPanels();
                            roomSelect.value = data.room.id;
                        }
                        applyRoom(data?.room ?? null, data?.access ?? null);
                        setStatus("Room updated.", "success");
                        fetchParticipants();
                    } catch (error) {
                        setStatus(error?.message || "Unable to save room.", "error");
                    }
                };

                const archiveRoom = async () => {
                    const roomId = getSelectedRoomId();
                    if (!roomId) {
                        setStatus("Select a room to archive.", "error");
                        return;
                    }
                    if (!currentAccess || !currentAccess.isOwner) {
                        setStatus("Only the room owner can archive this room.", "error");
                        return;
                    }
                    const confirmed = await window.VinDialog.confirm({
                        title: "Archive room",
                        body: "Archive this room? It will be moved to the archive category and locked.",
                        confirmLabel: "Archive",
                        danger: true,
                    });
                    if (!confirmed) return;
                    setStatus("Archiving room...", "info");
                    try {
                        const response = await fetch("/api/premium/voice", {
                            method: "DELETE",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ roomId }),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(data?.error || "Failed to archive room.");
                        }
                        fetchRoom();
                        setStatus("Room archived.", "success");
                    } catch (error) {
                        setStatus(error?.message || "Unable to archive room.", "error");
                    }
                };

                const renderParticipants = (participants, allowManage) => {
                    if (!participantsContainer) return;
                    if (!allowManage) {
                        participantsContainer.innerHTML = "";
                        return;
                    }
                    if (!participants.length) {
                        participantsContainer.innerHTML =
                            '<div class="card"><div class="card-body">No one is in the room right now.</div></div>';
                        return;
                    }

                    participantsContainer.innerHTML = participants
                        .map((participant) => {
                            const displayName = participant.displayName || participant.username;
                            const muteLabel = participant.muted ? "Unmute" : "Mute";
                            const muteClass = participant.muted ? "apply-button" : "ghost-button";
                            const deafLabel = participant.deafened ? "Undeafen" : "Deafen";
                            const deafClass = participant.deafened ? "apply-button" : "ghost-button";
                            return (
                                '<div class="card" style="display:flex;flex-direction:column;gap:12px;">' +
                                '<div style="display:flex;gap:12px;align-items:center;">' +
                                '<img src="' +
                                escapeHtml(participant.avatarUrl) +
                                '" alt="" style="width:40px;height:40px;border-radius:12px;object-fit:cover;" />' +
                                '<div>' +
                                '<strong>' +
                                escapeHtml(displayName) +
                                "</strong>" +
                                '<div class="subtle" style="font-size:0.85rem;">' +
                                escapeHtml(participant.username) +
                                "</div>" +
                                '<div class="subtle" style="font-size:0.75rem;">' +
                                escapeHtml(participant.id) +
                                "</div>" +
                                "</div>" +
                                "</div>" +
                                '<div class="card-actions">' +
                                '<button type="button" class="' +
                                muteClass +
                                '" data-voice-action="mute" data-user="' +
                                escapeHtml(participant.id) +
                                '" data-muted="' +
                                (!participant.muted).toString() +
                                '" data-deafened="' +
                                participant.deafened.toString() +
                                '">' +
                                muteLabel +
                                "</button>" +
                                '<button type="button" class="' +
                                deafClass +
                                '" data-voice-action="deaf" data-user="' +
                                escapeHtml(participant.id) +
                                '" data-muted="' +
                                participant.muted.toString() +
                                '" data-deafened="' +
                                (!participant.deafened).toString() +
                                '">' +
                                deafLabel +
                                "</button>" +
                                "</div>" +
                                "</div>"
                            );
                        })
                        .join("");

                    participantsContainer
                        .querySelectorAll("[data-voice-action]")
                        .forEach((button) => {
                            button.addEventListener("click", async () => {
                                const targetId = button.getAttribute("data-user");
                                const muted = button.getAttribute("data-muted") === "true";
                                const deafened = button.getAttribute("data-deafened") === "true";
                                if (!targetId) return;
                                const roomId = getSelectedRoomId();
                                if (!roomId) return;
                                setParticipantsStatus("Updating voice controls...", "info");
                                try {
                                    const response = await fetch("/api/premium/voice/participants", {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ roomId, targetId, muted, deafened }),
                                    });
                                    const payload = await response.json().catch(() => null);
                                    if (!response.ok) {
                                        throw new Error(payload?.error || "Failed to update voice controls.");
                                    }
                                    setParticipantsStatus("Updated.", "success");
                                    fetchParticipants();
                                } catch (error) {
                                    setParticipantsStatus(
                                        error?.message || "Unable to update voice controls.",
                                        "error"
                                    );
                                }
                            });
                        });
                };

                const fetchParticipants = async () => {
                    const roomId = getSelectedRoomId();
                    const allowManage = Boolean(currentAccess && (currentAccess.isOwner || currentAccess.isController));
                    if (!roomId || !allowManage) {
                        renderParticipants([], false);
                        return;
                    }
                    setParticipantsStatus("Loading roster...", "info");
                    try {
                        const response = await fetch(
                            "/api/premium/voice/participants?roomId=" + encodeURIComponent(roomId),
                            { method: "GET" }
                        );
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(payload?.error || "Failed to load voice roster.");
                        }
                        renderParticipants(payload?.participants ?? [], true);
                        setParticipantsStatus("", "info");
                    } catch (error) {
                        setParticipantsStatus(error?.message || "Unable to load voice roster.", "error");
                    }
                };

                const refreshSelectPanels = () => {
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }
                };

                const updateBitratePlaceholder = () => {
                    if (!bitrateInput || !guildSelect) return;
                    const selected = hostOptions.find((host) => host.id === guildSelect.value);
                    const bitrateValue = selected ? selected.bitrateKbps : defaultBitrate;
                    bitrateInput.placeholder = String(bitrateValue);
                };

                buildSelectOptions(
                    roomSelect,
                    roomOptions,
                    premiumActive ? "Create new room" : "Select a room"
                );
                buildSelectOptions(guildSelect, hostOptions, "-- Select Guild --");

                const defaultRoom =
                    roomOptions.find((room) => room.isOwner) || roomOptions[0];
                if (roomSelect) {
                    roomSelect.value = defaultRoom ? defaultRoom.id : "";
                }
                if (guildSelect) {
                    guildSelect.value = defaultRoom
                        ? defaultRoom.guildId
                        : hostOptions[0]?.id || "";
                    guildSelect.disabled = Boolean(defaultRoom);
                }
                updateBitratePlaceholder();
                refreshSelectPanels();

                if (form) {
                    form.addEventListener("submit", (event) => {
                        event.preventDefault();
                        saveRoom();
                    });
                }
                if (refreshButton) {
                    refreshButton.addEventListener("click", () => {
                        fetchRoom();
                    });
                }
                if (archiveButton) {
                    archiveButton.addEventListener("click", () => {
                        archiveRoom();
                    });
                }
                if (participantsRefreshButton) {
                    participantsRefreshButton.addEventListener("click", () => {
                        fetchParticipants();
                    });
                }
                if (roomSelect) {
                    roomSelect.addEventListener("change", () => {
                        const roomId = getSelectedRoomId();
                        if (!roomId) {
                            if (guildSelect) {
                                guildSelect.disabled = !premiumActive;
                                if (!guildSelect.value) {
                                    guildSelect.value = hostOptions[0]?.id || "";
                                }
                            }
                            updateBitratePlaceholder();
                            applyRoom(null, null);
                            return;
                        }
                        const selectedRoom = roomMap.get(roomId);
                        if (selectedRoom && guildSelect) {
                            guildSelect.value = selectedRoom.guildId || guildSelect.value;
                            guildSelect.disabled = true;
                        }
                        updateBitratePlaceholder();
                        fetchRoom();
                    });
                }
                if (guildSelect) {
                    guildSelect.addEventListener("change", () => {
                        updateBitratePlaceholder();
                    });
                }

                document.querySelectorAll("[data-quick-visibility]").forEach((button) => {
                    button.addEventListener("click", () => {
                        const visibility = button.getAttribute("data-quick-visibility");
                        if (visibilitySelect && visibility) {
                            visibilitySelect.value = visibility;
                        }
                        saveRoom();
                    });
                });

                if (premiumActive && !hostOptions.length) {
                    setStatus("No hosting guilds configured for premium voice.", "error");
                }

                if (defaultRoom) {
                    fetchRoom();
                } else {
                    applyRoom(null, null);
                    if (!premiumActive && !roomOptions.length) {
                        setAccess({ allowManage: false, allowOwner: false });
                        setStatus("Premium subscription required to manage voice rooms.", "error");
                    }
                }
            })();
        </script>
    `;

    const body = `
        ${renderProfileNavigation("premium")}
        <div class="guild-setup-tabs profile-system-body">
            <div class="guild-panels">
                <div class="guild-setup-panel is-active">
                    ${premiumContent}
                </div>
            </div>
        </div>
    `;


    return res.send(
        renderPage({
            ...shell,
            body,
            experienceFlags: {
                premiumActive,
                premiumExpiresAt: data.premium.expiresAt,
            },
            experienceBalances: data.balances,
        })
    );
}
