import type { Request, Response } from "express";
import {
    renderButton,
    renderHero,
    renderPage,
    renderSection,
    escapeHtml,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffServer } from "@/views/staff/server";

type ChannelOption = { id: string; name: string };

const PAGE_STYLE = `
    <style>
        .staff-server-status {
            display: flex;
            flex-wrap: wrap;
            gap: 18px;
            align-items: flex-start;
        }
        .staff-server-status__facts {
            display: grid;
            gap: 6px;
            min-width: 240px;
            flex: 1;
        }
        .staff-server-status__facts dt {
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            opacity: 0.65;
        }
        .staff-server-status__facts dd {
            margin: 0 0 10px;
            font-weight: 600;
        }
        .staff-server-warning {
            border: 1px solid rgba(255, 180, 84, 0.35);
            background: rgba(255, 180, 84, 0.08);
            border-radius: 12px;
            padding: 10px 14px;
            font-size: 0.85rem;
        }
        .staff-server-table td,
        .staff-server-table th {
            vertical-align: top;
        }
        .staff-server-table .channel-cell {
            display: flex;
            gap: 8px;
            align-items: center;
            flex-wrap: wrap;
        }
        .staff-server-table select,
        .staff-server-table input[type="text"] {
            min-width: 190px;
        }
        .staff-server-row-status {
            font-size: 0.78rem;
            min-height: 1em;
            display: block;
            margin-top: 4px;
        }
        .staff-server-row-status[data-tone="ok"] { color: #7ee2a8; }
        .staff-server-row-status[data-tone="error"] { color: #ff9d9d; }
        .staff-server-chip {
            display: inline-block;
            border: 1px solid rgba(255, 180, 84, 0.35);
            background: rgba(255, 180, 84, 0.08);
            border-radius: var(--ds-radius-sm, 3px);
            padding: 2px 10px;
            font-size: 0.72rem;
            margin-left: 6px;
            white-space: nowrap;
        }
        .staff-server-danger {
            border: 1px solid rgba(255, 99, 99, 0.35);
            border-radius: 12px;
            padding: 16px;
            display: grid;
            gap: 10px;
        }
        .staff-server-danger input[type="text"] {
            max-width: 280px;
        }
        .staff-server-feedback {
            margin-top: 10px;
            font-size: 0.85rem;
            white-space: pre-line;
        }
        .staff-server-feedback[data-tone="ok"] { color: #7ee2a8; }
        .staff-server-feedback[data-tone="error"] { color: #ff9d9d; }
    </style>
`;

const PAGE_SCRIPT = `
    <script>
        (function () {
            const postJson = async (url, method, payload) => {
                const response = await fetch(url, {
                    method: method,
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload),
                });
                let data = null;
                try { data = await response.json(); } catch (error) { data = null; }
                if (!data || data.success !== true) {
                    throw new Error((data && data.error) || "Request failed.");
                }
                return data;
            };

            document.querySelectorAll("[data-log-save]").forEach((button) => {
                button.addEventListener("click", async () => {
                    const row = button.closest("tr");
                    if (!row) return;
                    const category = button.getAttribute("data-log-save");
                    const control = row.querySelector("[data-log-channel]");
                    const status = row.querySelector("[data-log-status]");
                    const channelId = control ? String(control.value || "").trim() : "";
                    button.disabled = true;
                    if (status) { status.textContent = "Saving…"; status.removeAttribute("data-tone"); }
                    try {
                        await postJson("/api/staff/server/channels", "POST", {
                            category: category,
                            channelId: channelId,
                        });
                        if (status) {
                            status.textContent = channelId ? "Saved." : "Cleared.";
                            status.setAttribute("data-tone", "ok");
                        }
                    } catch (error) {
                        if (status) {
                            status.textContent = error && error.message ? error.message : "Failed.";
                            status.setAttribute("data-tone", "error");
                        }
                    } finally {
                        button.disabled = false;
                    }
                });
            });

            const saveDepartmentServer = async (button, department, guildId) => {
                const row = button.closest("tr");
                if (!row) return;
                const control = row.querySelector("[data-dept-guild]");
                const status = row.querySelector("[data-dept-status]");
                button.disabled = true;
                if (status) { status.textContent = "Saving…"; status.removeAttribute("data-tone"); }
                try {
                    await postJson("/api/staff/server/departments", "POST", {
                        department: department,
                        guildId: guildId,
                    });
                    if (!guildId && control) control.value = "";
                    if (status) {
                        status.textContent = guildId ? "Saved." : "Cleared.";
                        status.setAttribute("data-tone", "ok");
                    }
                } catch (error) {
                    if (status) {
                        status.textContent = error && error.message ? error.message : "Failed.";
                        status.setAttribute("data-tone", "error");
                    }
                } finally {
                    button.disabled = false;
                }
            };

            document.querySelectorAll("[data-dept-save]").forEach((button) => {
                button.addEventListener("click", async () => {
                    const row = button.closest("tr");
                    if (!row) return;
                    const control = row.querySelector("[data-dept-guild]");
                    const guildId = control ? String(control.value || "").trim() : "";
                    await saveDepartmentServer(button, button.getAttribute("data-dept-save"), guildId);
                });
            });

            document.querySelectorAll("[data-dept-clear]").forEach((button) => {
                button.addEventListener("click", async () => {
                    await saveDepartmentServer(button, button.getAttribute("data-dept-clear"), "");
                });
            });

            const provisionButton = document.querySelector("[data-provision-button]");
            const provisionFeedback = document.querySelector("[data-provision-feedback]");
            if (provisionButton) {
                provisionButton.addEventListener("click", async () => {
                    provisionButton.disabled = true;
                    if (provisionFeedback) {
                        provisionFeedback.textContent = "Provisioning missing channels…";
                        provisionFeedback.removeAttribute("data-tone");
                    }
                    try {
                        const data = await postJson("/api/staff/server/provision", "POST", {});
                        const provisioned = Array.isArray(data.provisioned) ? data.provisioned : [];
                        const warnings = Array.isArray(data.warnings) ? data.warnings : [];
                        if (provisionFeedback) {
                            const lines = [];
                            lines.push(provisioned.length
                                ? "Provisioned: " + provisioned.join(", ")
                                : "All categories already had channels.");
                            warnings.forEach((warning) => lines.push("Warning: " + warning));
                            provisionFeedback.textContent = lines.join("\\n");
                            provisionFeedback.setAttribute("data-tone", warnings.length ? "error" : "ok");
                        }
                        window.setTimeout(() => window.location.reload(), 1400);
                    } catch (error) {
                        if (provisionFeedback) {
                            provisionFeedback.textContent = error && error.message ? error.message : "Provisioning failed.";
                            provisionFeedback.setAttribute("data-tone", "error");
                        }
                        provisionButton.disabled = false;
                    }
                });
            }

            const unregisterButton = document.querySelector("[data-unregister-button]");
            const unregisterInput = document.querySelector("[data-unregister-confirm]");
            const unregisterFeedback = document.querySelector("[data-unregister-feedback]");
            if (unregisterButton && unregisterInput) {
                unregisterButton.addEventListener("click", async () => {
                    const expected = unregisterButton.getAttribute("data-expected-id") || "";
                    const typed = String(unregisterInput.value || "").trim();
                    if (typed !== expected) {
                        if (unregisterFeedback) {
                            unregisterFeedback.textContent = "Type the registered server ID exactly to confirm.";
                            unregisterFeedback.setAttribute("data-tone", "error");
                        }
                        return;
                    }
                    unregisterButton.disabled = true;
                    try {
                        await postJson("/api/staff/server/provision", "DELETE", { confirm: typed });
                        window.location.reload();
                    } catch (error) {
                        if (unregisterFeedback) {
                            unregisterFeedback.textContent = error && error.message ? error.message : "Unregister failed.";
                            unregisterFeedback.setAttribute("data-tone", "error");
                        }
                        unregisterButton.disabled = false;
                    }
                });
            }
        })();
    </script>
`;

const renderChannelControl = (
    categoryKey: string,
    currentChannelId: string | null,
    options: ChannelOption[],
    botAvailable: boolean,
) => {
    if (!botAvailable) {
        return `<input
            type="text"
            data-log-channel
            value="${escapeHtml(currentChannelId ?? "")}"
            placeholder="Channel ID"
            inputmode="numeric"
            autocomplete="off"
            aria-label="${escapeHtml(categoryKey)} channel ID"
        />`;
    }
    const known = options.some((option) => option.id === currentChannelId);
    const optionMarkup = [
        `<option value="">-- Not mapped --</option>`,
        ...(currentChannelId && !known
            ? [
                  `<option value="${escapeHtml(currentChannelId)}" selected>Unknown channel (${escapeHtml(currentChannelId)})</option>`,
              ]
            : []),
        ...options.map(
            (option) =>
                `<option value="${escapeHtml(option.id)}"${option.id === currentChannelId ? " selected" : ""}>#${escapeHtml(option.name)}</option>`,
        ),
    ].join("");
    return `<select data-log-channel aria-label="${escapeHtml(categoryKey)} channel">${optionMarkup}</select>`;
};

export async function GET(req: Request, res: Response) {
    const result = await loadStaffServer(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.location);
    const { shell, data } = result.envelope;

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Staff server",
                    title: "Administration access required",
                    description:
                        "Only superusers or administration staff can manage the VinDevs staff server console.",
                    actions: [
                        renderButton({
                            label: "Back to staff hub",
                            href: "/staff",
                            tone: "ghost",
                        }),
                    ],
                }),
            }),
        );
    }

    const { record, isSuperuser, botReady, staffGuildName,
        channelOptions, registeredByName, categories, departments } = data;
    const channelNameById = new Map(
        channelOptions.map((option) => [option.id, option.name]),
    );

    const hero = renderHero({
        eyebrow: "Staff server",
        title: "Staff server console",
        description:
            "The registered staff server receives every routed VinDevs log. Map each log category to a channel or re-provision the defaults.",
        actions: [
            renderButton({
                label: "Back to staff hub",
                href: "/staff",
                tone: "ghost",
            }),
            renderButton({
                label: "Staff org",
                href: "/staff/org",
                tone: "ghost",
            }),
        ],
    });

    const sections: string[] = [];

    if (!record) {
        sections.push(
            renderSection({
                title: "No staff server registered",
                tone: "surface",
                body: `
                    <p>
                        There is no active staff server registration. Registration happens exclusively through the
                        <code>/staffserver register</code> Discord command (superuser only): invite the bot to the
                        staff server, then run <code>/staffserver register server_id:&lt;server ID&gt;</code>.
                    </p>
                    <p class="subtle">
                        Registration auto-provisions a "VinDevs Command" category with one text channel per log
                        category. Once registered, this console manages the category-to-channel mappings.
                    </p>
                    <p class="subtle">
                        Department servers cannot be configured yet either, they require a registered staff
                        server first.
                    </p>
                `,
            }),
        );
    } else {
        const mappedCount = categories.filter(
            (definition) => Boolean(definition.currentChannelId),
        ).length;
        const botWarning = !botReady
            ? `<div class="staff-server-warning">The Discord bot is offline right now. Channel names cannot be resolved, paste raw channel IDs instead.</div>`
            : staffGuildName === null
              ? `<div class="staff-server-warning">The bot could not access the registered server (${escapeHtml(record.guildId)}). It may have been kicked, re-invite it or unregister below.</div>`
              : "";

        sections.push(
            renderSection({
                title: "Registration",
                subtitle: "Current staff server registration status.",
                tone: "surface",
                body: `
                    <div class="staff-server-status">
                        <dl class="staff-server-status__facts">
                            <dt>Server</dt>
                            <dd>${escapeHtml(staffGuildName ?? "Unknown server")} <code>${escapeHtml(record.guildId)}</code></dd>
                            <dt>Registered by</dt>
                            <dd>${registeredByName ? escapeHtml(registeredByName) : ""} <code>${escapeHtml(record.registeredById)}</code></dd>
                            <dt>Last provisioned</dt>
                            <dd>${record.provisionedAt ? escapeHtml(new Date(record.provisionedAt).toLocaleString()) : "Never"}</dd>
                            <dt>Mapped categories</dt>
                            <dd>${mappedCount}/${categories.length}</dd>
                        </dl>
                    </div>
                    ${botWarning}
                    <p class="subtle">
                        Department servers can also be managed from Discord with
                        <code>/staffserver department</code> (superuser only).
                    </p>
                `,
            }),
        );

        const tableRows = categories.map((definition) => {
            const currentChannelId = definition.currentChannelId;
            const currentLabel = currentChannelId
                ? channelNameById.has(currentChannelId)
                    ? `#${escapeHtml(channelNameById.get(currentChannelId) ?? "")}`
                    : `<code>${escapeHtml(currentChannelId)}</code>`
                : `<span class="subtle">Not mapped</span>`;
            return `
                <tr>
                    <td>
                        <strong>${escapeHtml(definition.label)}</strong><br />
                        <span class="subtle">${escapeHtml(definition.description)}</span>
                    </td>
                    <td><code>#${escapeHtml(definition.defaultChannelName)}</code></td>
                    <td>${currentLabel}</td>
                    <td>
                        <div class="channel-cell">
                            ${renderChannelControl(definition.key, currentChannelId, channelOptions, staffGuildName !== null)}
                            ${renderButton({
                                label: "Save",
                                tone: "ghost",
                                size: "sm",
                                attributes: {
                                    type: "button",
                                    "data-log-save": definition.key,
                                },
                            })}
                        </div>
                        <span class="staff-server-row-status" data-log-status></span>
                    </td>
                </tr>
            `;
        }).join("");

        sections.push(
            renderSection({
                title: "Log channel mappings",
                subtitle:
                    "Each category routes its logs to one channel in the staff server. Clear a mapping to fall back to legacy per-guild delivery.",
                tone: "surface",
                body: `
                    <div class="table-wrapper">
                        <table class="staff-server-table">
                            <thead>
                                <tr>
                                    <th>Category</th>
                                    <th>Default channel</th>
                                    <th>Current</th>
                                    <th>Change</th>
                                </tr>
                            </thead>
                            <tbody>${tableRows}</tbody>
                        </table>
                    </div>
                    <div class="staff-server-feedback" data-provision-feedback></div>
                `,
                actions: [
                    renderButton({
                        label: "Provision missing channels",
                        tone: "primary",
                        attributes: {
                            type: "button",
                            "data-provision-button": "true",
                        },
                    }),
                ],
            }),
        );

        const departmentRows = departments.map(
            (definition) => {
                const { currentGuildId, resolvedName } = definition;
                const membershipChip =
                    currentGuildId && botReady && !resolvedName
                        ? `<span class="staff-server-chip">Bot is not in this server</span>`
                        : "";
                const currentLabel = currentGuildId
                    ? `${resolvedName ? `${escapeHtml(resolvedName)} ` : ""}<code>${escapeHtml(currentGuildId)}</code>${membershipChip}`
                    : `<span class="subtle">Not set</span>`;
                return `
                <tr>
                    <td><strong>${escapeHtml(definition.label)}</strong></td>
                    <td>${currentLabel}</td>
                    <td>
                        <div class="channel-cell">
                            <input
                                type="text"
                                data-dept-guild
                                value="${escapeHtml(currentGuildId ?? "")}"
                                placeholder="Server ID"
                                inputmode="numeric"
                                autocomplete="off"
                                aria-label="${escapeHtml(definition.label)} server ID"
                            />
                            ${renderButton({
                                label: "Save",
                                tone: "ghost",
                                size: "sm",
                                attributes: {
                                    type: "button",
                                    "data-dept-save": definition.key,
                                },
                            })}
                            ${renderButton({
                                label: "Clear",
                                tone: "ghost",
                                size: "sm",
                                attributes: {
                                    type: "button",
                                    "data-dept-clear": definition.key,
                                },
                            })}
                        </div>
                        <span class="staff-server-row-status" data-dept-status></span>
                    </td>
                </tr>
            `;
            },
        ).join("");

        sections.push(
            renderSection({
                title: "Department servers",
                subtitle:
                    "Each department can run its own Discord server. Enrollment welcome DMs include an invite button for the department's server when one is set here.",
                tone: "surface",
                body: `
                    <div class="table-wrapper">
                        <table class="staff-server-table">
                            <thead>
                                <tr>
                                    <th>Department</th>
                                    <th>Current</th>
                                    <th>Change</th>
                                </tr>
                            </thead>
                            <tbody>${departmentRows}</tbody>
                        </table>
                    </div>
                `,
            }),
        );

        if (isSuperuser) {
            sections.push(
                renderSection({
                    title: "Danger zone",
                    subtitle:
                        "Unregistering stops all central log routing immediately. Senders fall back to their legacy per-guild channels.",
                    tone: "surface",
                    body: `
                        <div class="staff-server-danger">
                            <label>
                                <span class="subtle">Type the server ID <code>${escapeHtml(record.guildId)}</code> to confirm:</span><br />
                                <input type="text" data-unregister-confirm placeholder="${escapeHtml(record.guildId)}" inputmode="numeric" autocomplete="off" />
                            </label>
                            ${renderButton({
                                label: "Unregister staff server",
                                tone: "danger",
                                attributes: {
                                    type: "button",
                                    "data-unregister-button": "true",
                                    "data-expected-id": record.guildId,
                                },
                            })}
                            <span class="staff-server-feedback" data-unregister-feedback></span>
                        </div>
                    `,
                }),
            );
        }
    }

    const body = `
        ${PAGE_STYLE}
        <div class="section-group">
            ${hero}
            ${sections.join("")}
        </div>
        ${PAGE_SCRIPT}
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
