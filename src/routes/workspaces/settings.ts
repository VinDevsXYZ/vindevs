import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/workspaces/settings";
import { renderWorkspaceOs, HQ_ICONS } from "./_shell";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces, csrfToken } } = result.envelope;

    const row = (
        icon: keyof typeof HQ_ICONS,
        title: string,
        desc: string,
        action: string
    ) => `
        <div class="hq-setting">
            <span class="hq-setting__icon">${HQ_ICONS[icon]}</span>
            <div class="hq-setting__body">
                <strong>${title}</strong>
                <small>${desc}</small>
            </div>
            ${action}
        </div>`;

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Settings</span>
                <h1>Workspace settings</h1>
                <p>Tune how your headquarters looks and behaves. Account-level controls live in your profile.</p>
            </div>
        </div>
        <section class="hq-settings">
            ${row(
                "settings",
                "Appearance",
                "Theme mode, accent, and background for the whole workspace OS.",
                `<button type="button" class="ghost-button" data-appearance-open>Customize</button>`
            )}
            ${row(
                "documents",
                "Retention policy",
                "Marketplace posts are removed 7 days after posting; inactive workspaces are flagged after 14 days.",
                `<a class="ghost-button" href="/legal">Read policy</a>`
            )}
            ${row(
                "chat",
                "Notifications",
                "Manage DMs and web alerts for deals, deliveries, and payments.",
                `<a class="ghost-button" href="/profile/settings">Manage</a>`
            )}
            ${row(
                "ai",
                "AI assistant",
                "Choose which AI provider Astral uses for you. Default follows the server's routing.",
                `<select class="hq-setting__select" data-ai-provider disabled><option>Loading…</option></select>`
            )}
            ${row(
                "developers",
                "Account &amp; profile",
                "Your public profile, verification, and premium status.",
                `<a class="ghost-button" href="/profile">Open profile</a>`
            )}
        </section>
        <script>
        (function () {
            "use strict";
            var select = document.querySelector("[data-ai-provider]");
            if (!select) return;
            var csrf =
                (document.querySelector('meta[name="csrf-token"]') || {})
                    .content || "";
            var lastValue = "";
            var fail = function () {
                // GET failed (404 = endpoint not deployed, 401, 500, network)
                // or nothing is configured: degrade to a muted static line.
                var note = document.createElement("small");
                note.className = "hq-setting__note";
                note.textContent = "AI is not configured on this server.";
                select.replaceWith(note);
            };
            var paint = function (provider, providers) {
                select.textContent = "";
                var def = document.createElement("option");
                def.value = "";
                def.textContent = "Default (recommended)";
                select.appendChild(def);
                providers.forEach(function (p) {
                    var opt = document.createElement("option");
                    opt.value = p.key;
                    opt.textContent = p.label;
                    select.appendChild(opt);
                });
                select.value = provider || "";
                if (select.selectedIndex < 0) select.value = "";
                lastValue = select.value;
                select.disabled = false;
            };
            var load = function () {
                return fetch("/api/profile/ai-provider")
                    .then(function (res) {
                        return res.ok ? res.json() : null;
                    })
                    .then(function (data) {
                        if (
                            !data ||
                            !data.success ||
                            !Array.isArray(data.providers) ||
                            !data.providers.length
                        ) {
                            fail();
                            return;
                        }
                        paint(data.provider, data.providers);
                    })
                    .catch(fail);
            };
            select.addEventListener("change", function () {
                var value = select.value;
                select.disabled = true;
                fetch("/api/profile/ai-provider", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-csrf-token": csrf,
                    },
                    body: JSON.stringify({ provider: value || null }),
                })
                    .then(function (res) {
                        return res
                            .json()
                            .catch(function () {
                                return null;
                            })
                            .then(function (data) {
                                if (!res.ok || !data || !data.success) {
                                    throw new Error("save failed");
                                }
                                lastValue = value;
                                select.disabled = false;
                            });
                    })
                    .catch(function () {
                        // Optimistic revert (same pattern as profile settings
                        // toggles): put the old value back, then re-sync from
                        // the server in case the truth moved underneath us.
                        select.value = lastValue;
                        select.disabled = false;
                        load();
                    });
            });
            load();
        })();
        </script>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "settings",
            title: shell.title,
            description: shell.description,
            sessionUser: shell.sessionUser,
            workspaces,
            main,
            csrfToken,
        })
    );
}
