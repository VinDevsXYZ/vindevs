import type { Request, Response } from "express";
import {
    renderButton,
    renderHero,
    renderPage,
} from "@utils/render";
import { DREAMERS_SECRET_GUILD_ID } from "@/services/DreamersCompanionService";
import { buildViewContext } from "@/views/_context";
import { load as loadDreamersView } from "@/views/staff/dreamers-companion";

const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

export async function GET(req: Request, res: Response) {
    // Reads, the runtime gate and the secret-guild check live in
    // src/views/staff/dreamers-companion.ts.
    const view = await loadDreamersView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("This setup page is unavailable.");
    }
    const { shell } = view.envelope;
    const {
        canConfigure,
        hasSecretGuildManageChannels,
        runtimeEnabled,
        envGateEnabled,
        clientGate,
        instanceGate,
        botReady,
        usingDedicatedClient,
    } = view.envelope.data;
    const access = shell.staffAccess;

    const hero = renderHero({
        eyebrow: "Staff Setup",
        title: "A Dreamer's Companion",
        description:
            "Configure dream channels, timed promise reminders, and tomorrow planning flows.",
        actions: [
            renderButton({
                label: "Back",
                href: "/staff/apps",
                tone: "ghost",
            }),
        ],
    });

    let body = `
        ${hero}
        <section class="section-block section-surface">
            <div class="card" style="padding:16px;">
                <strong>Runtime:</strong> <code>A Dreamer's Companion</code><br />
                <span style="color:${runtimeEnabled ? "#5fe3c5" : "#ff7a7a"}">
                    ${runtimeEnabled ? "Active" : "Paused by gate mismatch."}
                </span>
                <br />
                <strong>Bot mode:</strong> <code>${usingDedicatedClient ? "Dedicated (SECRET_BOT_TOKEN)" : "Primary (DISCORD_TOKEN)"}</code><br />
                <span style="color:${botReady ? "#5fe3c5" : "#ff7a7a"}">
                    ${botReady ? "Connected" : "Not connected yet."}
                </span>
                <br />
                <strong>Runtime env:</strong> <code>SECRET_BOT_ENV</code><br />
                <span style="color:${envGateEnabled ? "#5fe3c5" : "#ff7a7a"}">
                    ${envGateEnabled ? "Active" : "Not set. Bot logic is paused until env is set."}
                </span>
                <br />
                <strong>Client gate:</strong> <code>SECRET_CLIENT_ID</code><br />
                <span style="color:${clientGate.clientMatches ? "#5fe3c5" : "#ff7a7a"}">
                    ${
                        clientGate.runningPrimaryFallback
                            ? `Primary bot is active, but Dreamer's Companion needs secret bot ${clientGate.expectedClientId ?? "unset"} (currently ${clientGate.activeClientId ?? "unknown"}).`
                            : clientGate.clientMatches
                            ? `Active${clientGate.expectedClientId ? ` (${clientGate.expectedClientId})` : ""}`
                            : `Mismatch (expected ${clientGate.expectedClientId ?? "unset"}, running ${clientGate.activeClientId ?? "unknown"})`
                    }
                </span>
                <br />
                <strong>Instance gate:</strong> <code>SECRET_INSTANCE_ID</code> vs <code>INSTANCE_ID</code><br />
                <span style="color:${instanceGate.instanceMatches ? "#5fe3c5" : "#ff7a7a"}">
                    ${
                        instanceGate.instanceMatches
                            ? `Active${instanceGate.expectedInstanceId ? ` (${instanceGate.expectedInstanceId})` : ""}`
                            : `Mismatch (expected ${instanceGate.expectedInstanceId ?? "unset"}, running ${instanceGate.activeInstanceId ?? "unknown"})`
                    }
                </span>
            </div>
        </section>
    `;

    if (!canConfigure) {
        body += `
            <section class="section-block section-surface">
                <div class="card" style="padding:16px;">
                    <h2>Administration access required</h2>
                    <p class="subtle">Only Administration staff can configure this page.</p>
                </div>
            </section>
        `;

        return res.send(
            renderPage({
                ...shell,
                body,
            })
        );
    }

    if (!hasSecretGuildManageChannels) {
        body += `
            <section class="section-block section-surface">
                <div class="card" style="padding:16px;">
                    <h2>Missing Secret Guild Access</h2>
                    <p class="subtle">You need Manage Channels in the secret guild to configure this.</p>
                </div>
            </section>
        `;

        return res.send(
            renderPage({
                ...shell,
                body,
            })
        );
    }

    const seedJson = serializeJsonForScript({
        guildId: DREAMERS_SECRET_GUILD_ID,
    });

    body += `
        <section class="section-block section-surface">
            <article class="panel">
                <h2 style="margin-top:0;">Configuration</h2>
                <p class="subtle">Set channels for dreams, achievements, talk-out-loud reminders, and tomorrow planning.</p>
                <form id="dreamers-config-form" style="display:flex;flex-direction:column;gap:14px;">
                    <label style="display:flex;align-items:center;gap:8px;">
                        <input type="checkbox" id="dreamers-enabled" checked />
                        <span>Enable A Dreamer's Companion</span>
                    </label>

                    <div class="card-grid tight-grid">
                        <label style="display:flex;flex-direction:column;gap:6px;">
                            <span>Talk Out Loud Channel</span>
                            <select id="dreamers-talk" data-select-panel></select>
                            <small class="subtle">Promises tracked here will get 6h, 12h, and 24h reminders.</small>
                        </label>

                        <label style="display:flex;flex-direction:column;gap:6px;">
                            <span>Achievements Channel</span>
                            <select id="dreamers-achievements" data-select-panel></select>
                            <small class="subtle">Posts trigger the "New Achievement Acquired!" response.</small>
                        </label>

                        <label style="display:flex;flex-direction:column;gap:6px;">
                            <span>Tomorrow Channel</span>
                            <select id="dreamers-tomorrow" data-select-panel></select>
                            <small class="subtle">Daily "What am I doing tomorrow?" prompts are posted here.</small>
                        </label>

                        <label style="display:flex;flex-direction:column;gap:6px;">
                            <span>Dreams Channel</span>
                            <select id="dreamers-dreams" data-select-panel></select>
                            <small class="subtle">Dream entries are stored for <code>/whoami</code> pages.</small>
                        </label>
                    </div>

                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button class="apply-button" type="submit" id="dreamers-save">Save configuration</button>
                        <button class="ghost-button" type="button" id="dreamers-reload">Reload</button>
                    </div>

                    <p id="dreamers-status" class="subtle" style="margin:0;display:none;"></p>
                </form>
            </article>
        </section>

        <script type="application/json" id="dreamers-seed">${seedJson}</script>
        <script>
            (() => {
                const seedNode = document.getElementById("dreamers-seed");
                let seed = { guildId: "" };
                try {
                    seed = seedNode ? JSON.parse(seedNode.textContent || "{}") : seed;
                } catch {}

                const enabledInput = document.getElementById("dreamers-enabled");
                const talkSelect = document.getElementById("dreamers-talk");
                const achievementsSelect = document.getElementById("dreamers-achievements");
                const tomorrowSelect = document.getElementById("dreamers-tomorrow");
                const dreamsSelect = document.getElementById("dreamers-dreams");
                const form = document.getElementById("dreamers-config-form");
                const statusEl = document.getElementById("dreamers-status");
                const reloadBtn = document.getElementById("dreamers-reload");
                const saveBtn = document.getElementById("dreamers-save");

                const channelSelects = [talkSelect, achievementsSelect, tomorrowSelect, dreamsSelect];

                const setStatus = (message, tone = "info") => {
                    if (!statusEl) return;
                    if (!message) {
                        statusEl.style.display = "none";
                        return;
                    }
                    statusEl.textContent = message;
                    statusEl.style.display = "block";
                    statusEl.style.color =
                        tone === "error"
                            ? "#ff7a7a"
                            : tone === "success"
                            ? "#5fe3c5"
                            : "#c5c7ce";
                };

                const buildChannelOptions = (channels, selected) => {
                    const rows = ['<option value="">-- Not set --</option>'];
                    (channels || []).forEach((channel) => {
                        const isSelected = channel.id === selected ? " selected" : "";
                        rows.push(
                            '<option value="' +
                                String(channel.id || "").replace(/"/g, "&quot;") +
                                '"' +
                                isSelected +
                                '>' +
                                String(channel.name || channel.id || "")
                                    .replace(/&/g, "&amp;")
                                    .replace(/</g, "&lt;")
                                    .replace(/>/g, "&gt;") +
                                "</option>"
                        );
                    });
                    return rows.join("");
                };

                const applyConfig = (channels, config) => {
                    const resolved = config || {};
                    if (enabledInput) enabledInput.checked = resolved.enabled !== false;

                    if (talkSelect) {
                        talkSelect.innerHTML = buildChannelOptions(
                            channels,
                            resolved.talkOutLoudChannelId || ""
                        );
                    }
                    if (achievementsSelect) {
                        achievementsSelect.innerHTML = buildChannelOptions(
                            channels,
                            resolved.achievementsChannelId || ""
                        );
                    }
                    if (tomorrowSelect) {
                        tomorrowSelect.innerHTML = buildChannelOptions(
                            channels,
                            resolved.tomorrowChannelId || ""
                        );
                    }
                    if (dreamsSelect) {
                        dreamsSelect.innerHTML = buildChannelOptions(
                            channels,
                            resolved.dreamsChannelId || ""
                        );
                    }
                };

                const loadConfig = async () => {
                    setStatus("Loading config...");
                    if (saveBtn) saveBtn.disabled = true;
                    channelSelects.forEach((select) => {
                        if (select) {
                            select.innerHTML = '<option value="">Loading...</option>';
                            select.disabled = true;
                        }
                    });

                    try {
                        const response = await fetch('/api/staff/dreamers-companion');
                        const data = await response.json();
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Failed to load config.");
                        }

                        applyConfig(data.channels || [], data.config || null);
                        channelSelects.forEach((select) => {
                            if (select) select.disabled = false;
                        });

                        if (!data.botHasAccess) {
                            const botLabel = data?.botIdentity?.id
                                ? " (bot id: " + data.botIdentity.id + ")"
                                : "";
                            const detail = data?.accessHint
                                ? " " + data.accessHint
                                : "";
                            const state = data?.accessState || "";
                            const baseMessage =
                                state === "client_mismatch"
                                    ? "Loaded, but this process is using the wrong bot client for Dreamer's Companion."
                                    : state === "instance_mismatch"
                                      ? "Loaded, but this process is using the wrong app instance for Dreamer's Companion."
                                      : "Loaded, but bot is missing access to this guild/channels.";
                            setStatus(
                                baseMessage +
                                    botLabel +
                                    detail,
                                "error"
                            );
                            return;
                        }

                        setStatus(
                            data.runtimeEnabled
                                ? "Loaded. Runtime gates are active."
                                : data?.envEnabled
                                  ? data?.botReady === false
                                    ? "Loaded. Runtime is paused until the Dreamer's bot client is connected."
                                    : "Loaded. Runtime is paused by client/instance gate."
                                  : "Loaded. Runtime env is not set yet.",
                            data.runtimeEnabled ? "success" : "info"
                        );
                    } catch (error) {
                        setStatus(error?.message || "Failed to load config.", "error");
                    } finally {
                        if (saveBtn) saveBtn.disabled = false;
                    }
                };

                if (reloadBtn) {
                    reloadBtn.addEventListener("click", () => {
                        loadConfig();
                    });
                }

                if (form) {
                    form.addEventListener("submit", async (event) => {
                        event.preventDefault();

                        setStatus("Saving configuration...");
                        if (saveBtn) saveBtn.disabled = true;

                        const payload = {
                            guildId: seed.guildId,
                            enabled: Boolean(enabledInput?.checked),
                            talkOutLoudChannelId: talkSelect?.value || null,
                            achievementsChannelId: achievementsSelect?.value || null,
                            tomorrowChannelId: tomorrowSelect?.value || null,
                            dreamsChannelId: dreamsSelect?.value || null,
                        };

                        try {
                            const response = await fetch("/api/staff/dreamers-companion", {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json",
                                },
                                body: JSON.stringify(payload),
                            });
                            const data = await response.json();
                            if (!response.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to save config.");
                            }

                            setStatus(
                                data.runtimeEnabled
                                    ? "Configuration saved. Runtime gates are active."
                                    : "Configuration saved. Runtime is paused by env/client/instance gate.",
                                data.runtimeEnabled ? "success" : "info"
                            );
                        } catch (error) {
                            setStatus(error?.message || "Failed to save config.", "error");
                        } finally {
                            if (saveBtn) saveBtn.disabled = false;
                        }
                    });
                }

                loadConfig();
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
