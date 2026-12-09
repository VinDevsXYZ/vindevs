/**
 * Shortlist client behaviour.
 *
 * Compare selection lives in the URL (?compare=a,b,c) so the compare view is a
 * real navigation: shareable, back-button-correct, server-rendered. This file
 * only maintains the selection and performs the small PATCH mutations.
 *
 * Native alert/confirm/prompt are banned product-wide, everything user-facing
 * goes through window.VinDialog.
 */
(() => {
    "use strict";

    const COMPARE_MAX = 4;
    const ENDPOINT = "/api/marketplace/bookmarks";

    const csrfToken = () =>
        document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") ?? "";

    const notify = (title, body, tone) => {
        if (window.VinDialog?.alert) {
            void window.VinDialog.alert({ title, body, tone: tone || "danger" });
        }
    };

    const request = async (method, payload) => {
        const response = await fetch(ENDPOINT, {
            method,
            credentials: "same-origin",
            headers: {
                "Content-Type": "application/json",
                "x-csrf-token": csrfToken(),
            },
            body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.success) {
            throw new Error(data?.error || "That did not go through.");
        }
        return data;
    };

    /* ---------------- compare selection ---------------- */

    const readSelection = () => {
        const raw = new URLSearchParams(window.location.search).get("compare");
        return raw ? raw.split(",").filter(Boolean) : [];
    };

    const writeSelection = (ids) => {
        const url = new URL(window.location.href);
        if (ids.length) url.searchParams.set("compare", ids.join(","));
        else url.searchParams.delete("compare");
        window.history.replaceState({}, "", url);
        renderSelection(ids);
    };

    const renderSelection = (ids) => {
        const selected = new Set(ids);
        document.querySelectorAll('[data-action="sl-compare-toggle"]').forEach((button) => {
            const on = selected.has(button.getAttribute("data-id"));
            button.classList.toggle("is-on", on);
            button.setAttribute("aria-pressed", on ? "true" : "false");
            // At the cap, un-selected toggles are disabled rather than
            // silently doing nothing when pressed.
            const atCap = ids.length >= COMPARE_MAX && !on;
            button.disabled = atCap;
            button.setAttribute("aria-disabled", atCap ? "true" : "false");
            button.setAttribute(
                "data-vd-tip",
                atCap
                    ? `Compare up to ${COMPARE_MAX}. Deselect one first.`
                    : on
                      ? "Remove from compare"
                      : "Add to compare",
            );
        });

        const dock = document.querySelector(".sl-dock");
        if (!dock) return;
        if (!ids.length) {
            dock.hidden = true;
            return;
        }
        dock.hidden = false;
        dock.setAttribute("data-count", String(ids.length));
        const count = dock.querySelector(".sl-dock-count");
        if (count) count.textContent = `${ids.length} selected`;
        const go = dock.querySelector('[data-action="sl-compare-go"]');
        if (go) {
            go.setAttribute("href", `/shortlist?compare=${ids.join(",")}`);
            go.textContent = `Compare ${ids.length}`;
        }
    };

    /* ---------------- actions ---------------- */

    const handlers = {
        "sl-compare-toggle": (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            const ids = readSelection();
            const index = ids.indexOf(id);
            if (index >= 0) ids.splice(index, 1);
            else if (ids.length < COMPARE_MAX) ids.push(id);
            writeSelection(ids);
        },

        "sl-clear": () => writeSelection([]),

        "sl-toggle-identical": (button) => {
            const expanded = button.getAttribute("aria-expanded") === "true";
            document
                .querySelectorAll('.sl-compare-row[data-identical="true"]')
                .forEach((row) => {
                    row.hidden = expanded;
                });
            button.setAttribute("aria-expanded", expanded ? "false" : "true");
            button.textContent = button.textContent.replace(
                expanded ? "hide" : "show",
                expanded ? "show" : "hide",
            );
        },

        "sl-unsave": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            try {
                await request("DELETE", { postId: id });
                button.closest(".sl-entry")?.remove();
                writeSelection(readSelection().filter((value) => value !== id));
            } catch (error) {
                notify("Could not remove", error.message);
            }
        },

        "sl-note": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id || !window.VinDialog?.prompt) return;
            const entry = button.closest(".sl-entry");
            const existing = entry?.querySelector(".sl-entry-note")?.textContent ?? "";
            const value = await window.VinDialog.prompt({
                title: "Note on this listing",
                body: "Only you can see this. It shows up in compare.",
                value: existing,
                maxLength: 280,
            });
            if (value === null || value === undefined) return;
            try {
                const data = await request("PATCH", {
                    postId: id,
                    action: "note",
                    note: value,
                });
                let node = entry?.querySelector(".sl-entry-note");
                if (!data.note) {
                    node?.remove();
                } else if (node) {
                    node.textContent = data.note;
                } else if (entry) {
                    node = document.createElement("p");
                    node.className = "sl-entry-note";
                    node.textContent = data.note;
                    entry.querySelector(".sl-entry-tools")?.before(node);
                }
            } catch (error) {
                notify("Could not save the note", error.message);
            }
        },

        "sl-pass": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            try {
                await request("PATCH", { postId: id, action: "pass" });
                button.closest(".sl-entry")?.remove();
                writeSelection(readSelection().filter((value) => value !== id));
            } catch (error) {
                notify("Could not pass on this", error.message);
            }
        },

        "sl-unpass": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            try {
                await request("PATCH", { postId: id, action: "unpass" });
                window.location.reload();
            } catch (error) {
                notify("Could not undo", error.message);
            }
        },

        "sl-rebaseline": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            try {
                await request("PATCH", { postId: id, action: "rebaseline" });
                button.closest(".sl-change")?.remove();
            } catch (error) {
                notify("Could not update the baseline", error.message);
            }
        },

        "sl-save": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            try {
                await request("POST", { postId: id });
                button.textContent = "Saved";
                button.disabled = true;
            } catch (error) {
                notify("Could not save", error.message);
            }
        },

        "sl-dismiss": async (button) => {
            const id = button.getAttribute("data-id");
            if (!id) return;
            try {
                const response = await fetch(
                    "/api/marketplace/shortlist/suggestions/dismiss",
                    {
                        method: "POST",
                        credentials: "same-origin",
                        headers: {
                            "Content-Type": "application/json",
                            "x-csrf-token": csrfToken(),
                        },
                        body: JSON.stringify({ postId: id }),
                    },
                );
                if (!response.ok) throw new Error("Could not dismiss.");
                button.closest(".sl-suggest-row")?.remove();
            } catch (error) {
                notify("Could not dismiss", error.message);
            }
        },
    };

    document.addEventListener("click", (event) => {
        const target =
            event.target instanceof Element
                ? event.target.closest("[data-action]")
                : null;
        if (!target) return;
        const action = target.getAttribute("data-action");
        const handler = handlers[action];
        if (!handler) return;
        if (target.tagName !== "A") event.preventDefault();
        void handler(target);
    });

    renderSelection(readSelection());
})();
