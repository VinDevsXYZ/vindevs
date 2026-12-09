/* =====================================================================
   Community Events, client behaviour
   ---------------------------------------------------------------------
   Progressive enhancement only. Every form on the CE surface works as a
   plain POST if this file never loads; what it adds is the loading state,
   the toast, the confirmation, and not throwing away scroll position.
   ===================================================================== */

(() => {
    "use strict";

    const CE_MODE_KEY = "vindevs-ce-mode";

    // ------------------------------------------------------------------
    // Colour mode
    //
    // The workspace runs in immersive chrome, so it owns the page and keeps
    // its own preference: light by default, dark when someone asks for it.
    // ------------------------------------------------------------------

    const readMode = () => {
        try {
            const stored = window.localStorage.getItem(CE_MODE_KEY);
            return stored === "dark" ? "dark" : "light";
        } catch (error) {
            return "light";
        }
    };

    const applyMode = (mode) => {
        document.documentElement.setAttribute("data-ce-mode", mode);
        document.documentElement.style.colorScheme = mode;
        document.querySelectorAll("[data-ce-mode-toggle]").forEach((button) => {
            button.setAttribute("aria-pressed", mode === "dark" ? "true" : "false");
            const label = button.querySelector("[data-ce-mode-label]");
            if (label) label.textContent = mode === "dark" ? "Dark" : "Light";
        });
    };

    const setupMode = () => {
        if (!document.querySelector(".ce-app")) return;
        applyMode(readMode());

        document.addEventListener("click", (event) => {
            const toggle = event.target.closest("[data-ce-mode-toggle]");
            if (!toggle) return;
            const next = readMode() === "dark" ? "light" : "dark";
            try {
                window.localStorage.setItem(CE_MODE_KEY, next);
            } catch (error) {
                /* storage disabled; the mode still applies for this page */
            }
            applyMode(next);
        });
    };

    // ------------------------------------------------------------------
    // Toasts
    // ------------------------------------------------------------------

    let toastHost = null;

    const toast = (message, tone = "info") => {
        if (!toastHost) {
            toastHost = document.createElement("div");
            toastHost.className = "ce-toasts";
            toastHost.setAttribute("role", "status");
            toastHost.setAttribute("aria-live", "polite");
            document.body.appendChild(toastHost);
        }

        const node = document.createElement("div");
        node.className = "ce-toast";
        node.dataset.tone = tone;

        const text = document.createElement("span");
        text.textContent = message;
        node.appendChild(text);

        const close = document.createElement("button");
        close.type = "button";
        close.setAttribute("aria-label", "Dismiss");
        close.textContent = "×";
        close.addEventListener("click", () => node.remove());
        node.appendChild(close);

        toastHost.appendChild(node);
        window.setTimeout(() => node.remove(), tone === "error" ? 8000 : 4500);
    };

    window.CeToast = toast;

    // ------------------------------------------------------------------
    // Requests
    // ------------------------------------------------------------------

    const csrfToken = () => {
        const meta = document.querySelector('meta[name="csrf-token"]');
        if (meta) return meta.getAttribute("content") || "";
        const input = document.querySelector('input[name="_csrf"]');
        return input ? input.value : "";
    };

    const postJson = async (url, payload, method = "POST") => {
        const response = await fetch(url, {
            method,
            credentials: "same-origin",
            headers: {
                "content-type": "application/json",
                "x-csrf-token": csrfToken(),
                accept: "application/json",
            },
            body: JSON.stringify(payload || {}),
        });

        let data = null;
        try {
            data = await response.json();
        } catch (error) {
            data = null;
        }

        if (!response.ok || (data && data.success === false)) {
            const message =
                (data && (data.error || data.message)) ||
                `Request failed (${response.status}).`;
            throw new Error(message);
        }

        return data || {};
    };

    const withLoading = async (element, run) => {
        if (element) element.dataset.loading = "true";
        try {
            return await run();
        } finally {
            if (element) delete element.dataset.loading;
        }
    };

    const confirmAction = async (element) => {
        const question = element.getAttribute("data-ce-confirm");
        if (!question) return true;

        if (window.VinDialog && typeof window.VinDialog.confirm === "function") {
            return window.VinDialog.confirm({
                title: element.getAttribute("data-ce-confirm-title") || "Please confirm",
                body: question,
                confirmLabel: element.getAttribute("data-ce-confirm-label") || "Continue",
                danger: element.hasAttribute("data-ce-danger"),
            });
        }

        // VinDialog is part of the shell; on the off chance it has not loaded
        // yet, the action proceeds rather than silently doing nothing.
        return true;
    };

    const afterAction = (element, data) => {
        const redirect =
            (data && data.redirect) || element.getAttribute("data-ce-redirect") || null;
        if (redirect) {
            window.location.href = redirect;
            return;
        }
        if (element.hasAttribute("data-ce-reload")) {
            window.location.reload();
            return;
        }
        const message =
            (data && data.message) || element.getAttribute("data-ce-success") || "Saved.";
        toast(message, "success");
    };

    // ------------------------------------------------------------------
    // Declarative actions
    //
    //   <button data-ce-action="/api/ce/..." data-ce-payload='{"x":1}'>
    // ------------------------------------------------------------------

    const setupActions = () => {
        document.addEventListener("click", async (event) => {
            const button = event.target.closest("[data-ce-action]");
            if (!button) return;

            event.preventDefault();
            if (button.dataset.loading === "true") return;
            if (!(await confirmAction(button))) return;

            let payload = {};
            const raw = button.getAttribute("data-ce-payload");
            if (raw) {
                try {
                    payload = JSON.parse(raw);
                } catch (error) {
                    payload = {};
                }
            }

            const prompt = button.getAttribute("data-ce-prompt");
            if (prompt && window.VinDialog && typeof window.VinDialog.prompt === "function") {
                const value = await window.VinDialog.prompt({
                    title: button.getAttribute("data-ce-confirm-title") || "Add a note",
                    body: prompt,
                });
                if (value === null) return;
                payload[button.getAttribute("data-ce-prompt-key") || "note"] = value;
            }

            try {
                const data = await withLoading(button, () =>
                    postJson(
                        button.getAttribute("data-ce-action"),
                        payload,
                        button.getAttribute("data-ce-method") || "POST",
                    ),
                );
                afterAction(button, data);
            } catch (error) {
                toast(error.message, "error");
            }
        });
    };

    // ------------------------------------------------------------------
    // Declarative forms
    //
    //   <form data-ce-form action="/api/ce/...">
    // ------------------------------------------------------------------

    const formPayload = (form) => {
        const payload = {};
        new FormData(form).forEach((value, key) => {
            if (key === "_csrf") return;
            if (key.endsWith("[]")) {
                const listKey = key.slice(0, -2);
                payload[listKey] = payload[listKey] || [];
                payload[listKey].push(value);
                return;
            }
            payload[key] = value;
        });

        form.querySelectorAll('input[type="checkbox"]').forEach((input) => {
            if (!input.name || input.name === "_csrf") return;
            payload[input.name] = input.checked;
        });

        return payload;
    };

    const setupForms = () => {
        document.addEventListener("submit", async (event) => {
            const form = event.target.closest("[data-ce-form]");
            if (!form) return;

            event.preventDefault();
            if (!form.reportValidity()) return;

            const submitButton = form.querySelector('[type="submit"]');
            if (submitButton && submitButton.dataset.loading === "true") return;
            if (!(await confirmAction(form))) return;

            try {
                const data = await withLoading(submitButton, () =>
                    postJson(
                        form.getAttribute("action"),
                        formPayload(form),
                        form.getAttribute("data-ce-method") || form.method || "POST",
                    ),
                );
                afterAction(form, data);
            } catch (error) {
                toast(error.message, "error");
                const region = form.querySelector("[data-ce-form-error]");
                if (region) {
                    region.textContent = error.message;
                    region.hidden = false;
                }
            }
        });
    };

    // ------------------------------------------------------------------
    // Autosave, the event builder saves as you type.
    // ------------------------------------------------------------------

    const setupAutosave = () => {
        document.querySelectorAll("[data-ce-autosave]").forEach((form) => {
            const status = form.querySelector("[data-ce-autosave-status]");
            let timer = null;
            let inFlight = false;

            const save = async () => {
                if (inFlight) return;
                inFlight = true;
                if (status) status.textContent = "Saving…";
                try {
                    await postJson(
                        form.getAttribute("data-ce-autosave"),
                        formPayload(form),
                        "PATCH",
                    );
                    if (status) {
                        status.textContent = `Saved ${new Date().toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                        })}`;
                    }
                } catch (error) {
                    if (status) status.textContent = "Not saved";
                    toast(error.message, "error");
                } finally {
                    inFlight = false;
                }
            };

            const queue = () => {
                if (status) status.textContent = "Unsaved changes";
                window.clearTimeout(timer);
                timer = window.setTimeout(save, 900);
            };

            form.addEventListener("input", queue);
            form.addEventListener("change", queue);

            // A page unload with a pending edit would lose it silently.
            window.addEventListener("beforeunload", (event) => {
                if (!status || status.textContent !== "Unsaved changes") return;
                event.preventDefault();
                event.returnValue = "";
            });
        });
    };

    // ------------------------------------------------------------------
    // Filtering, debounced, and mirrored into the URL so a filtered view
    // survives a refresh and can be shared.
    // ------------------------------------------------------------------

    const setupFilter = () => {
        document.querySelectorAll("[data-ce-filter]").forEach((input) => {
            const scope = document.querySelector(input.getAttribute("data-ce-filter"));
            if (!scope) return;

            const emptyState = document.querySelector(
                input.getAttribute("data-ce-filter-empty") || "",
            );
            let timer = null;

            const run = () => {
                const term = input.value.trim().toLowerCase();
                let visible = 0;

                scope.querySelectorAll("[data-ce-filter-key]").forEach((row) => {
                    const key = (row.getAttribute("data-ce-filter-key") || "").toLowerCase();
                    const match = !term || key.includes(term);
                    row.hidden = !match;
                    if (match) visible += 1;
                });

                if (emptyState) emptyState.hidden = visible !== 0;

                const url = new URL(window.location.href);
                if (term) url.searchParams.set("q", term);
                else url.searchParams.delete("q");
                window.history.replaceState({}, "", url);
            };

            input.addEventListener("input", () => {
                window.clearTimeout(timer);
                timer = window.setTimeout(run, 180);
            });

            const initial = new URL(window.location.href).searchParams.get("q");
            if (initial) {
                input.value = initial;
                run();
            }
        });
    };

    // ------------------------------------------------------------------
    // Sortable tables
    // ------------------------------------------------------------------

    const setupSort = () => {
        document.querySelectorAll("[data-ce-sortable]").forEach((table) => {
            table.querySelectorAll("th[data-ce-sort]").forEach((header, index) => {
                header.setAttribute("aria-sort", "none");
                header.tabIndex = 0;

                const sort = () => {
                    const body = table.tBodies[0];
                    if (!body) return;
                    const ascending = header.getAttribute("aria-sort") !== "ascending";
                    const numeric = header.getAttribute("data-ce-sort") === "number";

                    table.querySelectorAll("th[data-ce-sort]").forEach((other) => {
                        other.setAttribute("aria-sort", "none");
                    });
                    header.setAttribute("aria-sort", ascending ? "ascending" : "descending");

                    const rows = Array.from(body.rows);
                    rows.sort((a, b) => {
                        const left = (a.cells[index]?.textContent || "").trim();
                        const right = (b.cells[index]?.textContent || "").trim();
                        const result = numeric
                            ? (parseFloat(left) || 0) - (parseFloat(right) || 0)
                            : left.localeCompare(right);
                        return ascending ? result : -result;
                    });
                    rows.forEach((row) => body.appendChild(row));
                };

                header.addEventListener("click", sort);
                header.addEventListener("keydown", (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        sort();
                    }
                });
            });
        });
    };

    // ------------------------------------------------------------------
    // Countdowns
    // ------------------------------------------------------------------

    const formatRemaining = (ms) => {
        if (ms <= 0) return "Closed";
        const minutes = Math.floor(ms / 60000);
        const days = Math.floor(minutes / 1440);
        const hours = Math.floor((minutes % 1440) / 60);
        if (days > 0) return `${days}d ${hours}h left`;
        if (hours > 0) return `${hours}h ${minutes % 60}m left`;
        return `${Math.max(1, minutes)}m left`;
    };

    const setupCountdowns = () => {
        const nodes = Array.from(document.querySelectorAll("[data-ce-countdown]"));
        if (!nodes.length) return;

        const tick = () => {
            nodes.forEach((node) => {
                const target = Date.parse(node.getAttribute("data-ce-countdown") || "");
                if (!Number.isFinite(target)) return;
                node.textContent = formatRemaining(target - Date.now());
            });
        };

        tick();
        // Minute resolution is enough for a multi-hour window and costs
        // nothing; a per-second timer here would just burn battery.
        window.setInterval(tick, 30000);
    };

    // ------------------------------------------------------------------
    // Sticky top bar
    // ------------------------------------------------------------------

    const setupTopbar = () => {
        const topbar = document.querySelector(".ce-topbar");
        if (!topbar) return;

        const onScroll = () => {
            topbar.classList.toggle("is-stuck", window.scrollY > 4);
        };

        onScroll();
        window.addEventListener("scroll", onScroll, { passive: true });
    };

    // ------------------------------------------------------------------
    // Voting, optimistic, because the round trip is the only thing
    // between a click and a filled-in card.
    // ------------------------------------------------------------------

    const setupVoting = () => {
        document.addEventListener("click", async (event) => {
            const button = event.target.closest("[data-ce-vote]");
            if (!button) return;
            event.preventDefault();

            const card = button.closest("[data-voted]");
            const scoreNode = card ? card.querySelector("[data-ce-score]") : null;
            const wasVoted = card ? card.getAttribute("data-voted") === "true" : false;
            const previousScore = scoreNode ? parseInt(scoreNode.textContent || "0", 10) : 0;

            if (card) card.setAttribute("data-voted", wasVoted ? "false" : "true");
            if (scoreNode) {
                scoreNode.textContent = String(previousScore + (wasVoted ? -1 : 1));
            }
            button.textContent = wasVoted ? "Vote" : "Voted";

            try {
                const data = await postJson(button.getAttribute("data-ce-vote"), {
                    submissionId: button.getAttribute("data-ce-submission"),
                });
                if (card) card.setAttribute("data-voted", data.voted ? "true" : "false");
                button.textContent = data.voted ? "Voted" : "Vote";
            } catch (error) {
                if (card) card.setAttribute("data-voted", wasVoted ? "true" : "false");
                if (scoreNode) scoreNode.textContent = String(previousScore);
                button.textContent = wasVoted ? "Voted" : "Vote";
                toast(error.message, "error");
            }
        });
    };

    // ------------------------------------------------------------------
    // Submission form builder
    // ------------------------------------------------------------------

    const setupFormBuilder = () => {
        const builder = document.querySelector("[data-ce-builder]");
        if (!builder) return;

        const list = builder.querySelector("[data-ce-builder-list]");
        const template = builder.querySelector("template");
        if (!list || !template) return;

        const serialize = () => {
            const fields = Array.from(list.querySelectorAll("[data-ce-field]")).map((row) => ({
                label: row.querySelector('[name="label"]').value,
                type: row.querySelector('[name="type"]').value,
                required: row.querySelector('[name="required"]').checked,
                maxLength: Number(row.querySelector('[name="maxLength"]').value) || 500,
            }));
            const target = builder.querySelector('[name="submissionFormJson"]');
            if (target) target.value = JSON.stringify(fields);
            return fields;
        };

        builder.addEventListener("click", (event) => {
            if (event.target.closest("[data-ce-builder-add]")) {
                event.preventDefault();
                list.appendChild(template.content.cloneNode(true));
                serialize();
                return;
            }
            const remove = event.target.closest("[data-ce-builder-remove]");
            if (remove) {
                event.preventDefault();
                remove.closest("[data-ce-field]").remove();
                serialize();
            }
        });

        builder.addEventListener("input", serialize);
        builder.addEventListener("change", serialize);
        serialize();
    };

    // ------------------------------------------------------------------

    const boot = () => {
        setupMode();
        setupTopbar();
        setupActions();
        setupForms();
        setupAutosave();
        setupFilter();
        setupSort();
        setupCountdowns();
        setupVoting();
        setupFormBuilder();
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot, { once: true });
    } else {
        boot();
    }
})();
