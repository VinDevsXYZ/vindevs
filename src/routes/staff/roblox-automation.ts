import type { Request, Response } from "express";
import { renderPage, escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/roblox-automation";
import { respondStaffNonView } from "./_denied";

const formatDate = (value: unknown) => {
    if (!value) return "Not set";
    const date = new Date(value as string | Date);
    if (Number.isNaN(date.getTime())) return "Not set";
    return date.toLocaleString("en-US");
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: `<section class="panel"><h1>Access required</h1><p>Only VinDevs superusers can configure Roblox automation credentials.</p></section>`,
            }),
        );
    }

    const { status, csrfToken } = data;
    const { required, scopes, previousKeys } = status;
    const permissionRows = required.length
        ? required.map(({ label, scopeName, operation, universeId, present }) => {
            const scope = scopeName + ":" + operation + (universeId ? ` - universe ${universeId}` : "");
            return `<li><span>${escapeHtml(label)}<small>${escapeHtml(scope)}</small></span><b class="${present ? "is-ok" : "is-missing"}">${present ? "Ready" : "Missing"}</b></li>`;
        }).join("")
        : `<li><span>Required permissions</span><b>Not checked yet</b></li>`;
    const scopeRows = scopes.length
        ? scopes.map(({ name, resources, operations }) =>
            `<li><span>${escapeHtml(name)}${resources ? `<small>${escapeHtml(resources)}</small>` : ""}</span><b>${escapeHtml(operations ?? "configured")}</b></li>`,
        ).join("")
        : `<li><span>No validated scopes yet</span><b>Save or test a key</b></li>`;
    const previousKeyRows = previousKeys.length
        ? previousKeys.map(({ keyFingerprint, replacedAt }) =>
            `<li><span>${escapeHtml(keyFingerprint)}</span><b>${escapeHtml(formatDate(replacedAt))}</b></li>`,
        ).join("")
        : `<li><span>No rotations recorded</span><b>First key active</b></li>`;

    const rotationTone =
        status.configured &&
        (!status.automationReady || !status.liveAutomationEnabled)
            ? "warning"
            : status.rotationState === "overdue"
              ? "danger"
              : status.rotationState === "due_soon"
                ? "warning"
                : status.configured
                  ? "good"
                  : "muted";
    const { missingPermissionText } = status;
    const automationHeadline = !status.configured
        ? "not configured"
        : !status.automationReady
          ? "blocked"
          : status.liveAutomationEnabled
            ? status.rotationState.replace(/_/g, " ")
            : "dry run";
    const automationSubtext = !status.configured
        ? "No rotation schedule"
        : missingPermissionText
          ? `Missing ${missingPermissionText}`
          : !status.liveAutomationEnabled
            ? "Set ROBLOX_PAYOUT_LIVE_AUTOMATION=true after validation passes"
            : status.daysUntilRotation == null
              ? "No rotation schedule"
              : `${status.daysUntilRotation} day${status.daysUntilRotation === 1 ? "" : "s"} until rotation`;

    return res.send(
        renderPage({
            ...shell,
            csrfToken,
            body: `
                <section class="roblox-automation-shell" data-roblox-automation>
                    <header class="roblox-automation-hero">
                        <div>
                            <span class="subtle">Open Cloud credential vault</span>
                            <h1>Roblox automation setup</h1>
                            <p>Store the Roblox Open Cloud API key encrypted at rest, validate scopes, and rotate it every 14 days without terminal access.</p>
                        </div>
                        <div class="roblox-automation-status" data-tone="${rotationTone}">
                            <span>${status.liveAutomationEnabled ? (status.enabled ? "Live" : "Disabled") : "Dry run"}</span>
                            <strong>${escapeHtml(automationHeadline)}</strong>
                            <small>${escapeHtml(automationSubtext)}</small>
                        </div>
                    </header>

                    <section class="roblox-automation-grid">
                        <form class="panel roblox-automation-card" data-roblox-key-form autocomplete="off">
                            <div class="roblox-automation-card-head">
                                <div>
                                    <span class="subtle">Rotate key</span>
                                    <h2>Save Open Cloud API key</h2>
                                </div>
                                <span class="roblox-key-fingerprint">${escapeHtml(status.keyFingerprint ?? "No key")}</span>
                            </div>
                            <label>
                                <span>Account label</span>
                                <input name="accountLabel" maxlength="120" value="${escapeHtml(status.accountLabel ?? "VinDevs Roblox Open Cloud")}" />
                            </label>
                            <label>
                                <span>Open Cloud API key</span>
                                <input name="apiKey" type="password" autocomplete="new-password" placeholder="Paste key only when rotating" required />
                            </label>
                            <div class="roblox-automation-actions">
                                <button class="ghost-button" type="button" data-roblox-test>Test key</button>
                                <button class="apply-button" type="submit">Encrypt and activate</button>
                            </div>
                            <p class="roblox-automation-note">The key is never rendered back to the browser. Rotation stores only the new encrypted key and keeps previous fingerprints for audit.</p>
                            ${status.configured && !status.automationReady && missingPermissionText ? `<p class="roblox-automation-warning">Automation is blocked until the key includes ${escapeHtml(missingPermissionText)}.</p>` : ""}
                            ${!status.liveAutomationEnabled ? `<p class="roblox-automation-warning">Live payout automation is off. After the key passes permission checks, set <code>ROBLOX_PAYOUT_LIVE_AUTOMATION=true</code> and restart the app.</p>` : ""}
                            <p class="case-form-note" data-roblox-status role="status" aria-live="polite"></p>
                        </form>

                        <aside class="panel roblox-automation-card">
                            <div class="roblox-automation-card-head">
                                <div>
                                    <span class="subtle">Current credential</span>
                                    <h2>Security state</h2>
                                </div>
                                <button class="ghost-button danger" type="button" data-roblox-disable ${status.enabled ? "" : "disabled"}>Disable</button>
                            </div>
                            <dl class="roblox-automation-facts">
                                <div><dt>Fingerprint</dt><dd>${escapeHtml(status.keyFingerprint ?? "Not set")}</dd></div>
                                <div><dt>Updated</dt><dd>${escapeHtml(formatDate(status.updatedAt))}</dd></div>
                                <div><dt>Validated</dt><dd>${escapeHtml(formatDate(status.validatedAt))}</dd></div>
                                <div><dt>Next rotation</dt><dd>${escapeHtml(formatDate(status.rotationDueAt))}</dd></div>
                                <div><dt>Roblox user</dt><dd>${escapeHtml(status.authorizedUserId ? String(status.authorizedUserId) : "Not validated")}</dd></div>
                                <div><dt>Encryption key</dt><dd>${status.dedicatedEncryption ? "Dedicated" : "Session fallback"}</dd></div>
                            </dl>
                            ${status.dedicatedEncryption ? "" : `<p class="roblox-automation-warning">Set <code>ROBLOX_OPEN_CLOUD_KEY_ENCRYPTION_KEY</code> to isolate this vault from session-secret rotation.</p>`}
                        </aside>
                    </section>

                    <section class="roblox-automation-grid">
                        <article class="panel roblox-automation-card">
                            <span class="subtle">Permission checks</span>
                            <h2>Required access</h2>
                            <ul class="roblox-automation-list" data-roblox-required-perms>${permissionRows}</ul>
                            <span class="subtle">Validated scopes</span>
                            <h2>Open Cloud scopes</h2>
                            <ul class="roblox-automation-list" data-roblox-scope-list>${scopeRows}</ul>
                        </article>
                        <article class="panel roblox-automation-card">
                            <span class="subtle">Rotation audit</span>
                            <h2>Previous fingerprints</h2>
                            <ul class="roblox-automation-list">${previousKeyRows}</ul>
                        </article>
                    </section>
                </section>
                <script>
                    (() => {
                        const root = document.querySelector("[data-roblox-automation]");
                        if (!root) return;
                        const form = root.querySelector("[data-roblox-key-form]");
                        const status = root.querySelector("[data-roblox-status]");
                        const setStatus = (text, isError) => {
                            if (!status) return;
                            status.textContent = text || "";
                            status.classList.toggle("is-error", Boolean(isError));
                        };
                        const summarizePermissions = (snapshot) => {
                            const required = Array.isArray(snapshot?.required) ? snapshot.required : [];
                            if (!required.length) return "No permission details returned.";
                            return required
                                .map((entry) => (entry.present ? "Ready " : "Missing ") + entry.scopeName + ":" + entry.operation)
                                .join(" | ");
                        };
                        const post = async (payload) => {
                            const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";
                            const response = await fetch("/api/integrations/roblox/automation", {
                                method: "POST",
                                credentials: "same-origin",
                                headers: {
                                    "Content-Type": "application/json",
                                    ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
                                },
                                body: JSON.stringify(payload),
                            });
                            const data = await response.json().catch(() => ({ success: false, error: "Request failed." }));
                            if (!response.ok || !data.success) throw new Error(data.error || "Request failed.");
                            return data;
                        };
                        root.querySelector("[data-roblox-test]")?.addEventListener("click", async () => {
                            const apiKey = form?.querySelector("[name='apiKey']")?.value || "";
                            if (!apiKey.trim()) {
                                setStatus("Paste a key to test.", true);
                                return;
                            }
                            setStatus("Testing key...");
                            try {
                                const data = await post({ action: "test", apiKey });
                                setStatus("Key validated. " + summarizePermissions(data.result?.permissionSnapshot), !data.result?.permissionSnapshot?.ready);
                            } catch (error) {
                                setStatus(error.message || "Could not validate key.", true);
                            }
                        });
                        form?.addEventListener("submit", async (event) => {
                            event.preventDefault();
                            const apiKey = form.querySelector("[name='apiKey']")?.value || "";
                            const accountLabel = form.querySelector("[name='accountLabel']")?.value || "";
                            if (!apiKey.trim()) {
                                setStatus("Paste the new key before rotating.", true);
                                return;
                            }
                            setStatus("Encrypting and saving key...");
                            try {
                                const data = await post({ action: "rotate", apiKey, accountLabel });
                                setStatus(
                                    "Key saved and activated. Reloading status...",
                                    false
                                );
                                window.location.reload();
                            } catch (error) {
                                setStatus(error.message || "Could not save key.", true);
                            }
                        });
                        root.querySelector("[data-roblox-disable]")?.addEventListener("click", async () => {
                            if (!(await window.VinDialog.confirm({
                                title: "Disable Roblox automation",
                                body: "Disable Roblox automation until a new key is saved?",
                                confirmLabel: "Disable",
                                danger: true
                            }))) return;
                            setStatus("Disabling automation...");
                            try {
                                await post({ action: "disable" });
                                window.location.reload();
                            } catch (error) {
                                setStatus(error.message || "Could not disable automation.", true);
                            }
                        });
                    })();
                </script>
            `,
        }),
    );
}
