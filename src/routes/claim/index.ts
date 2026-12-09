import type { Request, Response } from "express";
import { escapeHtml, formatNumber, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadClaimView } from "@/views/claim";

// Every read and the superuser gate live in src/views/claim/index.ts.

const serializeJson = (value: unknown) =>
    JSON.stringify(value).replace(/</g, "\\u003c");

export async function GET(req: Request, res: Response) {
    const view = await loadClaimView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);
    if (view.kind !== "view")
        return res.status(view.status).send(view.message);

    const { shell, data } = view.envelope;
    const {
        superuser,
        balances,
        ownedDecorations,
        decorations,
        codes,
        logs,
    } = data;
    const vinTokens = balances.vinTokens;

    const adminCodeRows = codes.length
        ? codes
              .map(
                  (code) => `
                    <tr>
                        <td><code>${escapeHtml(code.code)}</code></td>
                        <td>${escapeHtml(code.title)}</td>
                        <td>${escapeHtml(code.rewards || "No rewards")}</td>
                        <td>${escapeHtml(code.usage)}</td>
                        <td>${escapeHtml(code.state)}</td>
                        <td>${code.allowRepeatRedemptions ? "Reusable" : "Once per user"}</td>
                        <td>${escapeHtml(code.expiresLabel)}</td>
                        <td>
                            <button class="secondary-button" type="button" data-claim-action="toggle-active" data-code="${escapeHtml(code.code)}" data-value="${String(!code.active)}">${code.active ? "Deactivate" : "Activate"}</button>
                            <button class="secondary-button" type="button" data-claim-action="toggle-repeat" data-code="${escapeHtml(code.code)}" data-value="${String(!code.allowRepeatRedemptions)}">${code.allowRepeatRedemptions ? "Single-use" : "Make reusable"}</button>
                        </td>
                    </tr>
                `,
              )
              .join("")
        : `<tr><td colspan="8">No claim codes yet.</td></tr>`;

    const adminLogRows = logs.length
        ? logs
              .map(
                  (log) => `
                    <tr>
                        <td>${escapeHtml(log.createdAtLabel)}</td>
                        <td><code>${escapeHtml(log.code)}</code></td>
                        <td><code>${escapeHtml(log.userId)}</code></td>
                        <td>${escapeHtml(log.outcome)}</td>
                        <td>${escapeHtml(log.reason)}</td>
                    </tr>
                `,
              )
              .join("")
        : `<tr><td colspan="5">No redemption attempts yet.</td></tr>`;

    const decorationOptions = decorations
        .map(
            (item) => `
                <option value="${escapeHtml(item.id)}">
                    ${escapeHtml(item.label)} (${escapeHtml(item.rarity)})
                </option>
            `
        )
        .join("");

    const adminPanel = superuser
        ? `
            <article class="panel claim-admin-panel">
                <div class="claim-panel-head">
                    <div>
                        <div class="subtle">Superuser</div>
                        <h2>Create claim code</h2>
                    </div>
                    <span class="claim-badge">Admin</span>
                </div>
                <form id="claim-code-create-form" class="claim-admin-form">
                    <label>
                        <span>Code</span>
                        <input name="code" autocomplete="off" placeholder="VIN-FREE-2026" maxlength="40" />
                    </label>
                    <label>
                        <span>Title</span>
                        <input name="title" autocomplete="off" placeholder="Spring style drop" maxlength="80" required />
                    </label>
                    <label class="claim-wide">
                        <span>Description</span>
                        <textarea name="description" rows="3" maxlength="240" placeholder="Optional note shown after redemption"></textarea>
                    </label>
                    <label>
                        <span>VinTokens</span>
                        <input name="vinTokens" type="number" min="0" step="1" value="0" />
                    </label>
                    <label>
                        <span>Max redemptions</span>
                        <input name="maxRedemptions" type="number" min="1" step="1" placeholder="Unlimited" />
                    </label>
                    <label>
                        <span>Expires</span>
                        <input name="expiresAt" type="datetime-local" />
                    </label>
                    <label class="claim-checkbox">
                        <input name="allowRepeatRedemptions" type="checkbox" />
                        <span>Allow repeated redemption by the same user</span>
                    </label>
                    <label class="claim-wide">
                        <span>Decorations</span>
                        <select name="decorationIds" multiple size="8">${decorationOptions}</select>
                    </label>
                    <div class="claim-wide claim-actions">
                        <button class="apply-button" type="submit">Create code</button>
                        <p class="form-status" id="claim-create-status" style="display:none;"></p>
                    </div>
                </form>
            </article>
            <article class="panel claim-admin-panel">
                <div class="claim-panel-head">
                    <div>
                        <div class="subtle">Superuser</div>
                        <h2>Recent codes</h2>
                    </div>
                </div>
                <div class="table-wrap claim-table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Code</th>
                                <th>Title</th>
                                <th>Rewards</th>
                                <th>Claims</th>
                                <th>Status</th>
                                <th>User limit</th>
                                <th>Expires</th>
                                <th>Controls</th>
                            </tr>
                        </thead>
                        <tbody id="claim-codes-body">${adminCodeRows}</tbody>
                    </table>
                </div>
                <p class="form-status" id="claim-admin-status" style="display:none;"></p>
            </article>
            <article class="panel claim-admin-panel">
                <div class="claim-panel-head">
                    <div>
                        <div class="subtle">Superuser</div>
                        <h2>Recent redemption attempts</h2>
                    </div>
                    <button class="secondary-button" id="claim-refresh-logs" type="button">Refresh</button>
                </div>
                <div class="table-wrap claim-table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Time</th>
                                <th>Code</th>
                                <th>User</th>
                                <th>Outcome</th>
                                <th>Reason</th>
                            </tr>
                        </thead>
                        <tbody id="claim-logs-body">${adminLogRows}</tbody>
                    </table>
                </div>
            </article>
        `
        : "";

    const body = `
        <style>
            body[data-page="claim"] .claim-shell {
                display: grid;
                gap: 22px;
            }
            body[data-page="claim"] .claim-grid {
                display: grid;
                grid-template-columns: minmax(0, 1.2fr) minmax(280px, 0.8fr);
                gap: 18px;
                align-items: stretch;
            }
            body[data-page="claim"] .claim-card {
                display: flex;
                flex-direction: column;
                gap: 16px;
            }
            body[data-page="claim"] .claim-form {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                gap: 12px;
            }
            body[data-page="claim"] .claim-form input,
            body[data-page="claim"] .claim-admin-form input,
            body[data-page="claim"] .claim-admin-form textarea,
            body[data-page="claim"] .claim-admin-form select {
                width: 100%;
                border: 1px solid rgba(255, 255, 255, 0.14);
                border-radius: 8px;
                background: rgba(255, 255, 255, 0.06);
                color: var(--text-strong);
                padding: 12px 13px;
                font: inherit;
                outline: none;
            }
            body[data-page="claim"] .claim-form input:focus,
            body[data-page="claim"] .claim-admin-form input:focus,
            body[data-page="claim"] .claim-admin-form textarea:focus,
            body[data-page="claim"] .claim-admin-form select:focus {
                border-color: color-mix(in srgb, var(--accent-primary) 70%, rgba(255, 255, 255, 0.24));
                box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-primary) 18%, transparent);
            }
            body[data-page="claim"] .claim-result {
                min-height: 96px;
                border: 1px solid rgba(255, 255, 255, 0.12);
                border-radius: 8px;
                padding: 14px;
                background: rgba(255, 255, 255, 0.04);
            }
            body[data-page="claim"] .claim-result[data-tone="success"] {
                border-color: rgba(104, 224, 168, 0.42);
                background: rgba(104, 224, 168, 0.08);
            }
            body[data-page="claim"] .claim-result[data-tone="error"] {
                border-color: rgba(255, 118, 118, 0.44);
                background: rgba(255, 118, 118, 0.08);
            }
            body[data-page="claim"] .claim-reward-list {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                margin-top: 10px;
            }
            body[data-page="claim"] .claim-badge {
                display: inline-flex;
                align-items: center;
                min-height: 28px;
                border-radius: var(--ds-radius-sm, 3px);
                border: 1px solid rgba(255, 255, 255, 0.14);
                padding: 4px 10px;
                color: var(--text-muted);
                font-size: 0.85rem;
            }
            body[data-page="claim"] .claim-panel-head {
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: 16px;
                margin-bottom: 16px;
            }
            body[data-page="claim"] .claim-admin-form {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 14px;
            }
            body[data-page="claim"] .claim-admin-form label {
                display: flex;
                flex-direction: column;
                gap: 7px;
                color: var(--text-muted);
                font-size: 0.92rem;
            }
            body[data-page="claim"] .claim-admin-form .claim-checkbox {
                flex-direction: row;
                align-items: center;
                align-self: end;
                padding-bottom: 12px;
            }
            body[data-page="claim"] .claim-admin-form .claim-checkbox input {
                width: auto;
            }
            body[data-page="claim"] .claim-wide {
                grid-column: 1 / -1;
            }
            body[data-page="claim"] .claim-actions {
                display: flex;
                align-items: center;
                gap: 12px;
                flex-wrap: wrap;
            }
            body[data-page="claim"] .claim-table-wrap {
                overflow-x: auto;
            }
            body[data-page="claim"] .claim-table-wrap table {
                min-width: 760px;
            }
            body[data-page="claim"] .claim-table-wrap td:last-child {
                display: flex;
                gap: 8px;
                min-width: 220px;
            }
            body[data-page="claim"] .claim-admin-form select option {
                background: rgb(18, 22, 30);
            }
            @media (max-width: 860px) {
                body[data-page="claim"] .claim-grid,
                body[data-page="claim"] .claim-admin-form {
                    grid-template-columns: 1fr;
                }
            }
            @media (max-width: 560px) {
                body[data-page="claim"] .claim-form {
                    grid-template-columns: 1fr;
                }
            }
        
            /* ── Light mode ──────────────────────────────────────────────
               The claim console styles its own inputs at
               body[data-page="claim"] specificity, which outranks the shell
               light theme, including the native <option> list, which
               inherits the select's fill and so rendered a dark dropdown
               with ink text (1.2:1). The form surfaces are restated at the
               same specificity the page used. */
            html[data-color-mode="light"] body[data-page="claim"] :is(.claim-card, .claim-form, .claim-admin-form) {
                background: var(--ds-surface);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body[data-page="claim"] :is(.claim-form input, .claim-admin-form input, .claim-admin-form textarea, .claim-admin-form select, .claim-admin-form option) {
                background: var(--ds-surface);
                border-color: var(--ds-border-strong);
                color: var(--ds-text);
            }
            html[data-color-mode="light"] body[data-page="claim"] .claim-result {
                background: var(--ds-canvas-raised);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
</style>
        <section class="hero">
            <div>
                <div class="subtle">Rewards</div>
                <h1>Claim free prizes</h1>
                <p>Redeem a code for VinTokens, style overlays, and limited drops.</p>
            </div>
            <div class="stat-cards">
                <div class="stat-card">
                    <strong id="claim-vintokens">${formatNumber(vinTokens)}</strong>
                    <span>VinTokens</span>
                </div>
                <div class="stat-card">
                    <strong id="claim-owned-decorations">${formatNumber(ownedDecorations)}</strong>
                    <span>Overlays owned</span>
                </div>
            </div>
        </section>
        <div class="claim-shell">
            <section class="claim-grid">
                <article class="panel claim-card">
                    <div>
                        <h2>Redeem code</h2>
                        <p class="subtle">Codes are tied to your signed-in Discord account.</p>
                    </div>
                    <form id="claim-redeem-form" class="claim-form">
                        <input id="claim-code-input" name="code" autocomplete="off" inputmode="latin" placeholder="VIN-FREE-2026" maxlength="40" required />
                        <button class="apply-button" type="submit">Claim</button>
                    </form>
                </article>
                <aside class="panel claim-card">
                    <div>
                        <div class="subtle">Result</div>
                        <h2 id="claim-result-title">Ready</h2>
                    </div>
                    <div class="claim-result" id="claim-result">
                        <p class="subtle" id="claim-result-copy">Enter a code to see rewards here.</p>
                        <div class="claim-reward-list" id="claim-reward-list"></div>
                    </div>
                </aside>
            </section>
            ${adminPanel}
        </div>
        <script type="application/json" id="claim-decoration-catalog">${serializeJson(decorations)}</script>
        <script>
            (() => {
                const redeemForm = document.getElementById("claim-redeem-form");
                const codeInput = document.getElementById("claim-code-input");
                const resultBox = document.getElementById("claim-result");
                const resultTitle = document.getElementById("claim-result-title");
                const resultCopy = document.getElementById("claim-result-copy");
                const rewardList = document.getElementById("claim-reward-list");
                const vinTokensStat = document.getElementById("claim-vintokens");
                const ownedDecorationsStat = document.getElementById("claim-owned-decorations");
                const createForm = document.getElementById("claim-code-create-form");
                const createStatus = document.getElementById("claim-create-status");
                const codesBody = document.getElementById("claim-codes-body");
                const adminStatus = document.getElementById("claim-admin-status");
                const logsBody = document.getElementById("claim-logs-body");
                const refreshLogsButton = document.getElementById("claim-refresh-logs");

                const formatNumber = (value) => {
                    const num = typeof value === "number" ? value : Number(value || 0);
                    return Number.isFinite(num) ? num.toLocaleString("en-US") : "0";
                };
                const setResult = (title, copy, tone, rewards = []) => {
                    if (resultTitle) resultTitle.textContent = title;
                    if (resultCopy) resultCopy.textContent = copy;
                    if (resultBox) resultBox.dataset.tone = tone || "";
                    if (!rewardList) return;
                    rewardList.innerHTML = rewards.map((reward) =>
                        '<span class="claim-badge">' + reward + '</span>'
                    ).join("");
                };
                const escapeHtml = (value) => String(value ?? "")
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")
                    .replace(/"/g, "&quot;")
                    .replace(/'/g, "&#039;");
                const setCreateStatus = (message, tone) => {
                    if (!createStatus) return;
                    createStatus.textContent = message || "";
                    createStatus.dataset.tone = tone || "";
                    createStatus.style.display = message ? "" : "none";
                };
                const setAdminStatus = (message, tone) => {
                    if (!adminStatus) return;
                    adminStatus.textContent = message || "";
                    adminStatus.dataset.tone = tone || "";
                    adminStatus.style.display = message ? "" : "none";
                };
                const renderCodeRows = (codes) => {
                    if (!codesBody) return;
                    if (!Array.isArray(codes) || !codes.length) {
                        codesBody.innerHTML = '<tr><td colspan="8">No claim codes yet.</td></tr>';
                        return;
                    }
                    codesBody.innerHTML = codes.map((code) => {
                        const rewards = [
                            Number(code.vinTokens) > 0 ? formatNumber(code.vinTokens) + " VinTokens" : "",
                            Array.isArray(code.decorationIds) && code.decorationIds.length
                                ? code.decorationIds.length + " overlay" + (code.decorationIds.length === 1 ? "" : "s")
                                : "",
                        ].filter(Boolean).join(", ") || "No rewards";
                        const usage = typeof code.maxRedemptions === "number"
                            ? formatNumber(code.claimedCount) + " / " + formatNumber(code.maxRedemptions)
                            : formatNumber(code.claimedCount) + " / unlimited";
                        const expiry = code.expiresAt ? new Date(code.expiresAt) : null;
                        const state = !code.active
                            ? "Inactive"
                            : expiry && Number.isFinite(expiry.getTime()) && expiry.getTime() <= Date.now()
                              ? "Expired"
                              : "Active";
                        const expiryLabel = expiry && Number.isFinite(expiry.getTime())
                            ? expiry.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                            : "No expiry";
                        return '<tr>' +
                            '<td><code>' + escapeHtml(code.code) + '</code></td>' +
                            '<td>' + escapeHtml(code.title) + '</td>' +
                            '<td>' + escapeHtml(rewards) + '</td>' +
                            '<td>' + escapeHtml(usage) + '</td>' +
                            '<td>' + escapeHtml(state) + '</td>' +
                            '<td>' + (code.allowRepeatRedemptions ? "Reusable" : "Once per user") + '</td>' +
                            '<td>' + escapeHtml(expiryLabel) + '</td>' +
                            '<td>' +
                                '<button class="secondary-button" type="button" data-claim-action="toggle-active" data-code="' + escapeHtml(code.code) + '" data-value="' + String(!code.active) + '">' + (code.active ? "Deactivate" : "Activate") + '</button>' +
                                '<button class="secondary-button" type="button" data-claim-action="toggle-repeat" data-code="' + escapeHtml(code.code) + '" data-value="' + String(!code.allowRepeatRedemptions) + '">' + (code.allowRepeatRedemptions ? "Single-use" : "Make reusable") + '</button>' +
                            '</td>' +
                            '</tr>';
                    }).join("");
                };
                const renderLogRows = (logs) => {
                    if (!logsBody) return;
                    if (!Array.isArray(logs) || !logs.length) {
                        logsBody.innerHTML = '<tr><td colspan="5">No redemption attempts yet.</td></tr>';
                        return;
                    }
                    logsBody.innerHTML = logs.map((log) => {
                        const createdAt = log.createdAt ? new Date(log.createdAt) : null;
                        const time = createdAt && Number.isFinite(createdAt.getTime())
                            ? createdAt.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                            : "Unknown";
                        return '<tr>' +
                            '<td>' + escapeHtml(time) + '</td>' +
                            '<td><code>' + escapeHtml(log.code) + '</code></td>' +
                            '<td><code>' + escapeHtml(log.userId) + '</code></td>' +
                            '<td>' + escapeHtml(log.outcome) + '</td>' +
                            '<td>' + escapeHtml(log.reason || "Rewards granted") + '</td>' +
                            '</tr>';
                    }).join("");
                };
                const refreshCodes = async () => {
                    if (!codesBody) return;
                    const response = await fetch("/api/claim/codes");
                    const data = await response.json().catch(() => null);
                    if (data?.success) renderCodeRows(data.codes);
                };
                const refreshLogs = async () => {
                    if (!logsBody) return;
                    const response = await fetch("/api/claim/logs?limit=50");
                    const data = await response.json().catch(() => null);
                    if (data?.success) renderLogRows(data.logs);
                };

                redeemForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const code = codeInput?.value || "";
                    const button = redeemForm.querySelector("button[type='submit']");
                    button.disabled = true;
                    button.textContent = "Claiming";
                    setResult("Checking", "Validating your code.", "info");
                    try {
                        const response = await fetch("/api/claim/redeem", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ code }),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Claim failed.");
                        }
                        const result = data.result || {};
                        const rewards = [];
                        if (Number(result.vinTokens) > 0) {
                            rewards.push(formatNumber(result.vinTokens) + " VinTokens");
                        }
                        if (Array.isArray(result.decorations)) {
                            result.decorations.forEach((item) => {
                                if (item?.label) rewards.push(escapeHtml(item.label));
                            });
                        }
                        if (vinTokensStat && result.experience?.vinTokens != null) {
                            vinTokensStat.textContent = formatNumber(result.experience.vinTokens);
                        }
                        if (ownedDecorationsStat && Array.isArray(result.experience?.decorations?.inventory)) {
                            ownedDecorationsStat.textContent = formatNumber(result.experience.decorations.inventory.length);
                        }
                        setResult(result.title || "Claimed", "Rewards added to your account.", "success", rewards);
                        if (codeInput) codeInput.value = "";
                    } catch (error) {
                        setResult("Could not claim", error?.message || "Claim failed.", "error");
                    } finally {
                        button.disabled = false;
                        button.textContent = "Claim";
                    }
                });

                createForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const formData = new FormData(createForm);
                    const selectedDecorations = Array.from(
                        createForm.querySelector('select[name="decorationIds"]')?.selectedOptions || []
                    ).map((option) => option.value);
                    const payload = {
                        code: formData.get("code"),
                        title: formData.get("title"),
                        description: formData.get("description"),
                        vinTokens: formData.get("vinTokens"),
                        maxRedemptions: formData.get("maxRedemptions"),
                        expiresAt: formData.get("expiresAt"),
                        decorationIds: selectedDecorations,
                        allowRepeatRedemptions: formData.get("allowRepeatRedemptions") === "on",
                    };
                    const button = createForm.querySelector("button[type='submit']");
                    button.disabled = true;
                    button.textContent = "Creating";
                    setCreateStatus("Creating code.", "info");
                    try {
                        const response = await fetch("/api/claim/codes", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(payload),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Code creation failed.");
                        }
                        setCreateStatus("Created " + data.code.code + ".", "success");
                        createForm.reset();
                        await refreshCodes();
                    } catch (error) {
                        setCreateStatus(error?.message || "Code creation failed.", "error");
                    } finally {
                        button.disabled = false;
                        button.textContent = "Create code";
                    }
                });

                codesBody?.addEventListener("click", async (event) => {
                    const button = event.target?.closest?.("button[data-claim-action]");
                    if (!button) return;
                    const code = button.dataset.code || "";
                    const action = button.dataset.claimAction;
                    const value = button.dataset.value === "true";
                    const payload = { code };
                    if (action === "toggle-active") payload.active = value;
                    if (action === "toggle-repeat") payload.allowRepeatRedemptions = value;
                    button.disabled = true;
                    setAdminStatus("Updating " + code + ".", "info");
                    try {
                        const response = await fetch("/api/claim/codes", {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(payload),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Code update failed.");
                        }
                        setAdminStatus("Updated " + code + ".", "success");
                        await refreshCodes();
                    } catch (error) {
                        setAdminStatus(error?.message || "Code update failed.", "error");
                    } finally {
                        button.disabled = false;
                    }
                });

                refreshLogsButton?.addEventListener("click", refreshLogs);
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            experienceFlags: {
                hypeEnabled: data.experience.hypeEnabled,
                marketplaceDecoration: data.experience.marketplaceDecoration,
                portfolioDecoration: data.experience.portfolioDecoration,
                premiumActive: data.experience.premiumActive,
                premiumExpiresAt: data.experience.premiumExpiresAt,
            },
            experienceBalances: {
                vinTokens,
                vinyls: balances.vinyls,
            },
        }),
    );
}
