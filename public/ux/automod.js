/* Automod tuning & review console, /staff/automod
 *
 * Every row this file renders is built with createElement + textContent, never
 * innerHTML. The payloads it renders include flagged message bodies and
 * attacker-authored domains; string-assembling that markup is how a moderation
 * console becomes the delivery vector.
 */
(() => {
    "use strict";

    const root = document.querySelector("[data-automod-console]");
    if (!(root instanceof HTMLElement)) return;

    const bootstrapNode = document.querySelector("[data-automod-bootstrap]");
    let bootstrap = { guilds: [], categories: [], rungs: [], allowAllGuilds: false };
    try {
        bootstrap = JSON.parse(bootstrapNode?.textContent || "{}") || bootstrap;
    } catch {
        bootstrap = { guilds: [], categories: [], rungs: [], allowAllGuilds: false };
    }
    const CATEGORIES = Array.isArray(bootstrap.categories) ? bootstrap.categories : [];
    const RUNGS = Array.isArray(bootstrap.rungs) ? bootstrap.rungs : [];

    const csrfToken =
        document
            .querySelector('meta[name="csrf-token"]')
            ?.getAttribute("content")
            ?.trim() || "";

    const $ = (selector) => root.querySelector(selector);

    const guildSelect = $("[data-guild-select]");
    const globalStatus = $("[data-global-status]");

    /* ---------------------------------------------------------------------- */
    /* Primitives                                                             */
    /* ---------------------------------------------------------------------- */

    const el = (tag, className, textContent) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (textContent !== undefined && textContent !== null) {
            node.textContent = String(textContent);
        }
        return node;
    };

    const setStatus = (node, message, tone) => {
        if (!node) return;
        node.textContent = message || "";
        if (tone) node.setAttribute("data-tone", tone);
        else node.removeAttribute("data-tone");
    };

    const clear = (node) => {
        while (node && node.firstChild) node.removeChild(node.firstChild);
    };

    const emptyRow = (body, columns, message) => {
        clear(body);
        const row = el("tr");
        const cell = el("td", "amd-empty", message);
        cell.colSpan = columns;
        row.appendChild(cell);
        body.appendChild(row);
    };

    const chip = (label, attribute, value) => {
        const node = el("span", "amd-chip", label);
        if (attribute) node.setAttribute(attribute, value ?? label);
        return node;
    };

    const percent = (value) =>
        value === null || value === undefined
            ? "—"
            : `${Math.round(value * 100)}%`;

    const stamp = (iso) => {
        if (!iso) return "—";
        const date = new Date(iso);
        return Number.isFinite(date.getTime()) ? date.toLocaleString() : "—";
    };

    /** Breaker latches carry an epoch-ms number, not an ISO string. */
    const stampMs = (ms) => {
        const value = Number(ms);
        if (!Number.isFinite(value) || value <= 0) return "—";
        return new Date(value).toLocaleString();
    };

    const readJson = async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload || payload.success !== true) {
            throw new Error(payload?.error || `Request failed (${response.status}).`);
        }
        return payload;
    };

    const getJson = (path, params) => {
        const url = new URL(path, window.location.origin);
        Object.entries(params || {}).forEach(([key, value]) => {
            if (value === undefined || value === null || value === "") return;
            url.searchParams.set(key, String(value));
        });
        return fetch(url.toString(), {
            credentials: "same-origin",
            headers: { accept: "application/json" },
        }).then(readJson);
    };

    const postJson = (path, payload) =>
        fetch(path, {
            method: "POST",
            credentials: "same-origin",
            headers: {
                "content-type": "application/json",
                accept: "application/json",
                // Same-origin requests also pass the server's origin check, but
                // the signed token is what keeps this working when the page is
                // served from the apex and the API from www.
                ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
            },
            body: JSON.stringify(payload || {}),
        }).then(readJson);

    const currentGuild = () => guildSelect?.value || "";
    const hasSingleGuild = () => {
        const value = currentGuild();
        return Boolean(value) && value !== "all";
    };

    /* ---------------------------------------------------------------------- */
    /* Panel 1, test bench                                                   */
    /* ---------------------------------------------------------------------- */

    const benchForm = $("[data-bench-form]");
    const benchContent = $("[data-bench-content]");
    const benchStatus = $("[data-bench-status]");
    const benchResult = $("[data-bench-result]");
    const benchVerdict = $("[data-bench-verdict]");
    const benchHighlight = $("[data-bench-highlight]");
    const benchSignals = $("[data-bench-signals]");
    const benchCategories = $("[data-bench-categories]");
    const benchRun = $("[data-bench-run]");

    const readToggles = () => {
        const toggles = {};
        root.querySelectorAll("[data-bench-toggle]").forEach((input) => {
            toggles[input.getAttribute("data-bench-toggle")] = input.checked === true;
        });
        return toggles;
    };

    /**
     * Merge every signal's spans into non-overlapping ranges.
     *
     * Signals overlap constantly (a lexicon hit inside a scam phrase inside a
     * link), and nesting <mark> elements would render as compounding highlight
     * bands rather than "this is the matched text".
     */
    const mergeSpans = (signals, length) => {
        const spans = [];
        (signals || []).forEach((signal) => {
            (signal?.spans || []).forEach((span) => {
                if (!Array.isArray(span) || span.length < 2) return;
                const start = Math.max(0, Math.min(length, Number(span[0])));
                const end = Math.max(0, Math.min(length, Number(span[1])));
                if (!Number.isFinite(start) || !Number.isFinite(end)) return;
                if (end > start) spans.push([start, end]);
            });
        });
        spans.sort((left, right) => left[0] - right[0]);

        const merged = [];
        spans.forEach((span) => {
            const last = merged[merged.length - 1];
            if (last && span[0] <= last[1]) {
                last[1] = Math.max(last[1], span[1]);
                return;
            }
            merged.push([span[0], span[1]]);
        });
        return merged;
    };

    const renderHighlight = (content, signals) => {
        clear(benchHighlight);
        const merged = mergeSpans(signals, content.length);
        if (!merged.length) {
            benchHighlight.appendChild(el("span", null, content));
            return;
        }
        let cursor = 0;
        merged.forEach(([start, end]) => {
            if (start > cursor) {
                benchHighlight.appendChild(
                    document.createTextNode(content.slice(cursor, start)),
                );
            }
            benchHighlight.appendChild(el("mark", null, content.slice(start, end)));
            cursor = end;
        });
        if (cursor < content.length) {
            benchHighlight.appendChild(document.createTextNode(content.slice(cursor)));
        }
    };

    const verdictCell = (label, value, hint) => {
        const cell = el("div", "amd-verdict__cell");
        cell.appendChild(el("span", null, label));
        cell.appendChild(el("strong", null, value));
        if (hint) cell.appendChild(el("small", null, hint));
        return cell;
    };

    const renderBench = (payload, content) => {
        const verdict = payload.verdict || {};
        clear(benchVerdict);
        benchVerdict.appendChild(
            verdictCell("Category", verdict.categoryLabel || "None", null),
        );
        benchVerdict.appendChild(
            verdictCell("Score", `${verdict.score ?? 0}`, `confidence ${(verdict.confidence ?? 0).toFixed(2)}`),
        );
        benchVerdict.appendChild(
            verdictCell(
                "Action taken",
                verdict.action || "none",
                verdict.shadow ? "shadowed, nothing would be touched" : "enforced",
            ),
        );
        benchVerdict.appendChild(
            verdictCell(
                "Planned action",
                verdict.plannedAction || "none",
                "what full enforcement would do",
            ),
        );
        benchVerdict.appendChild(
            verdictCell("Guild mode", payload.mode || "off", null),
        );
        benchVerdict.appendChild(
            verdictCell(
                "Latency",
                `${(verdict.latencyMs ?? 0).toFixed(1)} ms`,
                "synchronous layers only",
            ),
        );

        renderHighlight(content, payload.signals);

        const signals = Array.isArray(payload.signals) ? payload.signals : [];
        if (!signals.length) {
            emptyRow(benchSignals, 7, "No detector produced a signal.");
        } else {
            clear(benchSignals);
            signals.forEach((signal) => {
                const row = el("tr");
                row.appendChild(el("td", "amd-nowrap", signal.detector || "—"));
                row.appendChild(el("td", "amd-nowrap", signal.category || "—"));
                row.appendChild(el("td", "amd-mono", signal.family || "—"));
                row.appendChild(el("td", "amd-num", signal.score ?? 0));
                row.appendChild(
                    el("td", "amd-num", (signal.confidence ?? 0).toFixed(2)),
                );
                row.appendChild(el("td", null, signal.evidence || "—"));
                row.appendChild(el("td", "amd-mono", signal.match || "—"));
                benchSignals.appendChild(row);
            });
        }

        const categories = Array.isArray(payload.categories) ? payload.categories : [];
        if (!categories.length) {
            emptyRow(benchCategories, 7, "Nothing scored.");
        } else {
            clear(benchCategories);
            categories.forEach((entry) => {
                const row = el("tr");
                const name = el("td");
                const stack = el("div", "amd-catname");
                stack.appendChild(el("strong", null, entry.label || entry.category));
                if (!entry.enabled) {
                    stack.appendChild(el("small", null, "disabled for this guild"));
                }
                name.appendChild(stack);
                row.appendChild(name);
                row.appendChild(el("td", "amd-num", entry.score ?? 0));
                row.appendChild(el("td", "amd-num", entry.families ?? 0));
                row.appendChild(
                    el("td", "amd-num", (entry.confidence ?? 0).toFixed(2)),
                );

                const gate = el("td");
                gate.appendChild(
                    chip(
                        entry.corroborated ? "yes" : "needs another family",
                        "data-flag",
                        entry.corroborated ? "yes" : "no",
                    ),
                );
                row.appendChild(gate);

                const action = el("td");
                action.appendChild(chip(entry.action || "none", "data-action", entry.action));
                row.appendChild(action);

                const thresholds = el("td");
                const chips = el("div", "amd-chips");
                RUNGS.forEach((rung) => {
                    const value = entry.thresholds?.[rung];
                    if (value === undefined || value === null) return;
                    chips.appendChild(el("span", "amd-chip", `${rung} ${value}`));
                });
                thresholds.appendChild(chips);
                row.appendChild(thresholds);

                benchCategories.appendChild(row);
            });
        }

        benchResult.hidden = false;
    };

    benchForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const content = benchContent?.value ?? "";
        if (!content.trim().length) {
            setStatus(benchStatus, "Paste a message to test.", "error");
            return;
        }
        if (!hasSingleGuild()) {
            setStatus(benchStatus, "Pick one server to test against.", "error");
            return;
        }

        if (benchRun) benchRun.disabled = true;
        setStatus(benchStatus, "Evaluating…");
        try {
            const payload = await postJson("/api/staff/automod/test", {
                guildId: currentGuild(),
                content,
                ...readToggles(),
            });
            // Highlight against the exact string that was sent: span offsets
            // index this text, and the textarea may have been edited since.
            renderBench(payload, content);
            setStatus(benchStatus, "");
        } catch (error) {
            setStatus(benchStatus, error.message || "Evaluation failed.", "error");
        } finally {
            if (benchRun) benchRun.disabled = false;
        }
    });

    /* ---------------------------------------------------------------------- */
    /* Panel 2, decision feed                                                */
    /* ---------------------------------------------------------------------- */

    const feedFilters = $("[data-feed-filters]");
    const feedBody = $("[data-feed-body]");
    const feedStatus = $("[data-feed-status]");
    const feedCount = $("[data-feed-count]");
    const feedAccess = $("[data-feed-access]");

    const readFeedFilters = () => {
        const filters = {};
        root.querySelectorAll("[data-feed-filter]").forEach((input) => {
            const key = input.getAttribute("data-feed-filter");
            const value = (input.value || "").trim();
            if (value) filters[key] = value;
        });
        return filters;
    };

    const renderFeed = (payload) => {
        const decisions = Array.isArray(payload.decisions) ? payload.decisions : [];
        if (feedCount) {
            feedCount.textContent = `${decisions.length} decision${
                decisions.length === 1 ? "" : "s"
            }`;
        }
        if (feedAccess && payload.canSeeContent === false) {
            feedAccess.textContent =
                "Message bodies are hidden for your access level; the signals and scores are not.";
        }
        if (!decisions.length) {
            emptyRow(feedBody, 7, "No decisions in this window.");
            return;
        }

        clear(feedBody);
        decisions.forEach((decision) => {
            const row = el("tr");
            row.setAttribute("data-decision-row", decision.id);

            const when = el("td", "amd-nowrap");
            when.appendChild(el("div", null, stamp(decision.createdAt)));
            if (decision.jumpUrl) {
                const link = el("a", null, "Open message");
                link.href = decision.jumpUrl;
                link.target = "_blank";
                link.rel = "noreferrer noopener";
                when.appendChild(link);
            }
            row.appendChild(when);

            const category = el("td");
            category.appendChild(el("div", null, decision.categoryLabel));
            category.appendChild(el("small", "amd-mono", decision.authorId));
            row.appendChild(category);

            row.appendChild(el("td", "amd-num", decision.score ?? 0));

            const action = el("td");
            const actionChips = el("div", "amd-chips");
            actionChips.appendChild(
                chip(decision.action || "none", "data-action", decision.action),
            );
            if (decision.plannedAction && decision.plannedAction !== decision.action) {
                actionChips.appendChild(
                    chip(
                        `planned ${decision.plannedAction}`,
                        "data-action",
                        decision.plannedAction,
                    ),
                );
            }
            actionChips.appendChild(
                chip(decision.shadow ? "shadow" : "enforced", "data-flag", decision.shadow ? "no" : "yes"),
            );
            action.appendChild(actionChips);
            row.appendChild(action);

            const families = el("td");
            const familyChips = el("div", "amd-chips");
            (decision.families || []).forEach((family) => {
                familyChips.appendChild(el("span", "amd-chip", family));
            });
            if (!decision.families?.length) {
                familyChips.appendChild(el("span", "amd-chip", "no families recorded"));
            }
            families.appendChild(familyChips);
            row.appendChild(families);

            const content = el("td");
            if (decision.contentWithheld === "category") {
                content.appendChild(
                    el(
                        "span",
                        "amd-content amd-content--withheld",
                        "Content is never stored or shown for this category.",
                    ),
                );
            } else if (decision.contentWithheld === "sensitive") {
                content.appendChild(
                    el("span", "amd-content amd-content--withheld", decision.content || ""),
                );
            } else {
                content.appendChild(
                    el("span", "amd-content", decision.content || "(no text)"),
                );
            }
            if (decision.attachmentCount) {
                content.appendChild(
                    el("small", null, `${decision.attachmentCount} attachment(s)`),
                );
            }
            row.appendChild(content);

            const review = el("td");
            if (decision.reviewOutcome) {
                const label =
                    decision.reviewOutcome === "confirmed" ? "Confirmed" : "Dismissed";
                review.appendChild(chip(label, "data-review", decision.reviewOutcome));
                review.appendChild(el("small", null, stamp(decision.reviewedAt)));
            }
            const actions = el("div", "amd-rowactions");
            const confirmButton = el("button", "amd-button amd-button--tiny", "Confirm");
            confirmButton.type = "button";
            confirmButton.setAttribute("data-review-id", decision.id);
            confirmButton.setAttribute("data-review-outcome", "confirmed");
            const dismissButton = el(
                "button",
                "amd-button amd-button--tiny amd-button--danger",
                "Dismiss",
            );
            dismissButton.type = "button";
            dismissButton.setAttribute("data-review-id", decision.id);
            dismissButton.setAttribute("data-review-outcome", "false_positive");
            actions.appendChild(confirmButton);
            actions.appendChild(dismissButton);
            review.appendChild(actions);
            row.appendChild(review);

            feedBody.appendChild(row);
        });
    };

    const loadFeed = async () => {
        if (!feedBody) return;
        setStatus(feedStatus, "Loading decisions…");
        try {
            const payload = await getJson("/api/staff/automod/decisions", {
                guildId: currentGuild(),
                ...readFeedFilters(),
            });
            renderFeed(payload);
            setStatus(feedStatus, "");
        } catch (error) {
            emptyRow(feedBody, 7, "Could not load decisions.");
            setStatus(feedStatus, error.message || "Could not load decisions.", "error");
        }
    };

    feedFilters?.addEventListener("submit", (event) => {
        event.preventDefault();
        void loadFeed();
    });

    feedBody?.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-review-id]");
        if (!button) return;
        button.disabled = true;
        setStatus(feedStatus, "Recording verdict…");
        try {
            await postJson("/api/staff/automod/review", {
                decisionId: button.getAttribute("data-review-id"),
                outcome: button.getAttribute("data-review-outcome"),
            });
            setStatus(feedStatus, "Verdict recorded.", "success");
            // Precision is derived from these rows, so it is stale the moment
            // one changes.
            await Promise.all([loadFeed(), loadPrecision()]);
        } catch (error) {
            button.disabled = false;
            setStatus(feedStatus, error.message || "Could not save verdict.", "error");
        }
    });

    /* ---------------------------------------------------------------------- */
    /* Panel 3, precision                                                    */
    /* ---------------------------------------------------------------------- */

    const precisionBody = $("[data-precision-body]");

    const precisionCells = (row, bucket) => {
        row.appendChild(el("td", "amd-num", bucket.total ?? 0));
        row.appendChild(el("td", "amd-num", bucket.confirmed ?? 0));
        row.appendChild(el("td", "amd-num", bucket.dismissed ?? 0));
        row.appendChild(el("td", "amd-num", bucket.pending ?? 0));
        const cell = el("td", "amd-num", percent(bucket.precision));
        if (bucket.reviewed === 0) {
            cell.title = "No reviewed decisions in this window.";
        }
        row.appendChild(cell);
    };

    const loadPrecision = async () => {
        if (!precisionBody) return;
        try {
            const payload = await getJson("/api/staff/automod/decisions", {
                view: "precision",
                guildId: currentGuild(),
            });
            const rows = (payload.categories || []).filter(
                (entry) => (entry.d30?.total ?? 0) > 0 || (entry.d7?.total ?? 0) > 0,
            );
            if (!rows.length) {
                emptyRow(
                    precisionBody,
                    11,
                    "No decisions recorded in the last 30 days.",
                );
                return;
            }
            clear(precisionBody);
            rows.forEach((entry) => {
                const row = el("tr");
                row.appendChild(el("td", null, entry.label || entry.category));
                precisionCells(row, entry.d7 || {});
                precisionCells(row, entry.d30 || {});
                precisionBody.appendChild(row);
            });
        } catch (error) {
            emptyRow(precisionBody, 11, error.message || "Could not load precision.");
        }
    };

    /* ---------------------------------------------------------------------- */
    /* Panel 4, thresholds                                                   */
    /* ---------------------------------------------------------------------- */

    const configForm = $("[data-config-form]");
    const configBody = $("[data-config-body]");
    const configMode = $("[data-config-mode]");
    const configModeNote = $("[data-config-mode-note]");
    const configStatus = $("[data-config-status]");
    const configUpdated = $("[data-config-updated]");
    const configReset = $("[data-config-reset]");

    const MODE_NOTES = {
        off: "The engine scores nothing at all in this server.",
        shadow:
            "Every layer runs and every decision is recorded; nothing is deleted and nobody is timed out.",
        enforce:
            "The ladder is live. Read the precision panel before leaving shadow mode.",
    };

    const describeMode = () => {
        if (configModeNote) {
            configModeNote.textContent = MODE_NOTES[configMode?.value] || "";
        }
    };

    const renderConfig = (payload) => {
        const config = payload.config || {};
        if (configMode) configMode.value = config.mode || "off";
        describeMode();
        if (configUpdated) {
            configUpdated.textContent = config.updatedAt
                ? `Last changed ${stamp(config.updatedAt)}`
                : "Never configured";
        }

        clear(configBody);
        CATEGORIES.forEach((meta) => {
            const settings = config.categories?.[meta.key] || {};
            const row = el("tr");
            row.setAttribute("data-config-row", meta.key);

            const name = el("td");
            const stack = el("div", "amd-catname");
            stack.appendChild(el("strong", null, meta.label));
            if (meta.alwaysRemoves) {
                stack.appendChild(
                    el("small", null, "always escalates, thresholds are ignored"),
                );
            } else if (meta.neverPunishes) {
                stack.appendChild(
                    el("small", null, "never punishes, escalates to staff instead"),
                );
            }
            name.appendChild(stack);
            row.appendChild(name);

            const enabledCell = el("td");
            const enabled = document.createElement("input");
            enabled.type = "checkbox";
            enabled.checked = settings.enabled !== false;
            enabled.setAttribute("data-config-enabled", meta.key);
            enabledCell.appendChild(enabled);
            row.appendChild(enabledCell);

            RUNGS.forEach((rung) => {
                const cell = el("td");
                const wrapper = el("div", "amd-thresholdcell");
                const input = document.createElement("input");
                input.type = "number";
                input.min = "0";
                input.max = "100";
                input.step = "1";
                input.setAttribute("data-config-threshold", rung);
                const value = settings.thresholds?.[rung];
                input.value = value === undefined || value === null ? "" : String(value);
                const shipped = meta.defaults?.[rung];
                input.setAttribute(
                    "aria-label",
                    `${meta.label} ${rung} threshold`,
                );
                wrapper.appendChild(input);
                wrapper.appendChild(
                    el(
                        "small",
                        null,
                        shipped === undefined || shipped === null
                            ? "no default"
                            : `default ${shipped}`,
                    ),
                );
                // Marks "this guild has moved off the shipped default", not
                // "unsaved edit", the point of the panel is that a diverged
                // threshold is visible without reading every number.
                if (
                    shipped !== undefined &&
                    value !== undefined &&
                    value !== null &&
                    Number(value) !== Number(shipped)
                ) {
                    wrapper.setAttribute("data-changed", "true");
                }
                cell.appendChild(wrapper);
                row.appendChild(cell);
            });

            configBody.appendChild(row);
        });
    };

    const loadConfig = async () => {
        if (!configBody) return;
        if (!hasSingleGuild()) {
            emptyRow(
                configBody,
                RUNGS.length + 2,
                "Pick one server to read and edit its configuration.",
            );
            if (configUpdated) configUpdated.textContent = "";
            return;
        }
        setStatus(configStatus, "Loading configuration…");
        try {
            const payload = await getJson("/api/staff/automod/config", {
                guildId: currentGuild(),
            });
            renderConfig(payload);
            setStatus(configStatus, "");
        } catch (error) {
            emptyRow(configBody, RUNGS.length + 2, "Could not load configuration.");
            setStatus(configStatus, error.message || "Could not load configuration.", "error");
        }
    };

    configMode?.addEventListener("change", describeMode);
    configReset?.addEventListener("click", () => {
        void loadConfig();
    });

    configForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!hasSingleGuild()) {
            setStatus(configStatus, "Pick one server to configure.", "error");
            return;
        }

        const categories = {};
        configBody?.querySelectorAll("[data-config-row]").forEach((row) => {
            const key = row.getAttribute("data-config-row");
            const enabled = row.querySelector("[data-config-enabled]");
            const thresholds = {};
            row.querySelectorAll("[data-config-threshold]").forEach((input) => {
                const rung = input.getAttribute("data-config-threshold");
                const raw = (input.value || "").trim();
                // Empty means "fall back to the shipped default", that is what
                // the config normalizer does with a missing rung, and the label
                // under the field says so.
                thresholds[rung] = raw === "" ? null : Number(raw);
            });
            categories[key] = {
                enabled: enabled ? enabled.checked === true : true,
                thresholds,
            };
        });

        setStatus(configStatus, "Saving…");
        try {
            const payload = await postJson("/api/staff/automod/config", {
                guildId: currentGuild(),
                mode: configMode?.value,
                categories,
            });
            renderConfig(payload);
            setStatus(configStatus, "Saved.", "success");
        } catch (error) {
            setStatus(configStatus, error.message || "Could not save.", "error");
        }
    });

    /* ---------------------------------------------------------------------- */
    /* Panel 5, domains                                                      */
    /* ---------------------------------------------------------------------- */

    const domainForm = $("[data-domain-form]");
    const domainBody = $("[data-domain-body]");
    const domainStatus = $("[data-domain-status]");
    const domainCount = $("[data-domain-count]");
    const domainSearch = $("[data-domain-search]");
    const domainFilter = $("[data-domain-filter]");

    const renderDomains = (payload) => {
        const domains = Array.isArray(payload.domains) ? payload.domains : [];
        if (domainCount) {
            domainCount.textContent = `${domains.length} domain${
                domains.length === 1 ? "" : "s"
            }`;
        }
        if (!domains.length) {
            emptyRow(domainBody, 8, "No curated domains match.");
            return;
        }
        clear(domainBody);
        domains.forEach((entry) => {
            const row = el("tr");
            row.appendChild(el("td", "amd-mono", entry.domain));

            const verdict = el("td");
            verdict.appendChild(chip(entry.verdict, "data-verdict", entry.verdict));
            row.appendChild(verdict);

            row.appendChild(el("td", null, entry.categoryLabel || entry.category));
            row.appendChild(el("td", "amd-num", entry.hits ?? 0));
            row.appendChild(el("td", "amd-nowrap", stamp(entry.firstSeenAt)));
            row.appendChild(el("td", "amd-nowrap", stamp(entry.lastSeenAt)));
            row.appendChild(el("td", null, entry.notes || "—"));

            const actions = el("td");
            const remove = el(
                "button",
                "amd-button amd-button--tiny amd-button--danger",
                "Remove",
            );
            remove.type = "button";
            remove.setAttribute("data-domain-remove", entry.domain);
            actions.appendChild(remove);
            row.appendChild(actions);

            domainBody.appendChild(row);
        });
    };

    const loadDomains = async () => {
        if (!domainBody) return;
        setStatus(domainStatus, "Loading domains…");
        try {
            const payload = await getJson("/api/staff/automod/domains", {
                search: domainSearch?.value || "",
                verdict: domainFilter?.value || "",
            });
            renderDomains(payload);
            setStatus(domainStatus, "");
        } catch (error) {
            emptyRow(domainBody, 8, "Could not load domains.");
            setStatus(domainStatus, error.message || "Could not load domains.", "error");
        }
    };

    domainForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = $("[data-domain-input]");
        setStatus(domainStatus, "Saving domain…");
        try {
            await postJson("/api/staff/automod/domains", {
                action: "upsert",
                domain: input?.value || "",
                verdict: $("[data-domain-verdict]")?.value,
                category: $("[data-domain-category]")?.value,
                notes: $("[data-domain-notes]")?.value,
            });
            if (input) input.value = "";
            setStatus(domainStatus, "Saved.", "success");
            await loadDomains();
        } catch (error) {
            setStatus(domainStatus, error.message || "Could not save domain.", "error");
        }
    });

    domainBody?.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-domain-remove]");
        if (!button) return;
        button.disabled = true;
        setStatus(domainStatus, "Removing…");
        try {
            await postJson("/api/staff/automod/domains", {
                action: "remove",
                domain: button.getAttribute("data-domain-remove"),
            });
            setStatus(domainStatus, "Removed.", "success");
            await loadDomains();
        } catch (error) {
            button.disabled = false;
            setStatus(domainStatus, error.message || "Could not remove domain.", "error");
        }
    });

    domainSearch?.addEventListener("change", () => void loadDomains());
    domainFilter?.addEventListener("change", () => void loadDomains());

    /* ---------------------------------------------------------------------- */
    /* Panel 6, health                                                       */
    /* ---------------------------------------------------------------------- */

    const healthTiles = $("[data-health-tiles]");
    const healthTripped = $("[data-health-tripped]");
    const healthLexicon = $("[data-health-lexicon]");
    const healthStatus = $("[data-health-status]");
    const reloadLexiconButton = $("[data-health-reload-lexicon]");

    const tile = (label, value, hint) => {
        const node = el("div", "amd-tile");
        node.appendChild(el("span", null, label));
        node.appendChild(el("strong", null, value));
        if (hint) node.appendChild(el("small", null, hint));
        return node;
    };

    const renderHealth = (payload) => {
        const latency = payload.latency || {};
        clear(healthTiles);
        healthTiles.appendChild(
            tile(
                "Evaluations sampled",
                latency.count ?? 0,
                "rolling 512-sample window",
            ),
        );
        healthTiles.appendChild(
            tile("p50 latency", `${(latency.p50 ?? 0).toFixed(1)} ms`),
        );
        healthTiles.appendChild(
            tile("p95 latency", `${(latency.p95 ?? 0).toFixed(1)} ms`),
        );
        healthTiles.appendChild(
            tile("p99 latency", `${(latency.p99 ?? 0).toFixed(1)} ms`),
        );

        const circuit = payload.aiCircuit || {};
        healthTiles.appendChild(
            tile(
                "AI circuit",
                circuit.open ? "open" : "closed",
                payload.aiDisabledByEnv
                    ? "AI disabled by AUTOMOD_AI_DISABLED"
                    : `${circuit.consecutiveFailures ?? 0} consecutive failures`,
            ),
        );

        const budget = payload.budget;
        if (budget) {
            healthTiles.appendChild(
                tile(
                    "AI text calls this hour",
                    `${budget.text?.consumed ?? 0}${
                        budget.text?.limit ? ` / ${budget.text.limit}` : ""
                    }`,
                    budget.text?.limit ? null : "budget not yet observed this hour",
                ),
            );
            healthTiles.appendChild(
                tile(
                    "AI vision calls this hour",
                    `${budget.vision?.consumed ?? 0}${
                        budget.vision?.limit ? ` / ${budget.vision.limit}` : ""
                    }`,
                    budget.vision?.limit ? null : "budget not yet observed this hour",
                ),
            );
        }

        const domainCache = payload.domainCache || {};
        healthTiles.appendChild(
            tile(
                "Domain cache",
                domainCache.size ?? 0,
                `${domainCache.seedCount ?? 0} seeded allow entries`,
            ),
        );

        clear(healthTripped);
        const tripped = Array.isArray(payload.tripped) ? payload.tripped : [];
        if (!tripped.length) {
            healthTripped.appendChild(
                el("p", "amd-empty", "No guild breaker is latched in this process."),
            );
        } else {
            const list = el("ul", "amd-list");
            tripped.forEach((entry) => {
                const item = el("li");
                item.setAttribute("data-tone", "error");
                item.appendChild(
                    el(
                        "span",
                        null,
                        `${entry.guildName || entry.guildId}, ${entry.actionCount} actions against a limit of ${entry.limit} in ${Math.round(
                            (entry.windowMs || 0) / 60000,
                        )} min, latched ${stampMs(entry.trippedAt)}`,
                    ),
                );
                const button = el("button", "amd-button amd-button--tiny", "Re-arm");
                button.type = "button";
                button.setAttribute("data-rearm", entry.guildId);
                item.appendChild(button);
                list.appendChild(item);
            });
            healthTripped.appendChild(list);
        }

        clear(healthLexicon);
        const lexicon = payload.lexicon;
        if (!lexicon) {
            healthLexicon.appendChild(
                el("p", "amd-empty", "The lexicons could not be read."),
            );
        } else {
            const summary = el("div", "amd-tiles");
            summary.appendChild(tile("Terms compiled", lexicon.terms ?? 0));
            summary.appendChild(tile("Allow phrases", lexicon.allowTerms ?? 0));
            summary.appendChild(
                tile(
                    "Files",
                    (lexicon.sources || []).length,
                    (lexicon.sources || []).join(", ") || "none found",
                ),
            );
            summary.appendChild(tile("Loaded", stamp(lexicon.loadedAt)));
            healthLexicon.appendChild(summary);

            const errors = lexicon.errors || [];
            if (errors.length) {
                const list = el("ul", "amd-list");
                errors.forEach((message) => {
                    const item = el("li", null, message);
                    item.setAttribute("data-tone", "error");
                    list.appendChild(item);
                });
                healthLexicon.appendChild(list);
            }
        }
    };

    const loadHealth = async () => {
        if (!healthTiles) return;
        try {
            const payload = await getJson("/api/staff/automod/health", {
                guildId: currentGuild(),
            });
            renderHealth(payload);
            setStatus(healthStatus, "");
        } catch (error) {
            clear(healthTiles);
            healthTiles.appendChild(
                el("p", "amd-empty", "Could not read runtime health."),
            );
            setStatus(healthStatus, error.message || "Could not read runtime health.", "error");
        }
    };

    healthTripped?.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-rearm]");
        if (!button) return;
        button.disabled = true;
        setStatus(healthStatus, "Re-arming…");
        try {
            await postJson("/api/staff/automod/health", {
                action: "rearm",
                guildId: button.getAttribute("data-rearm"),
            });
            setStatus(healthStatus, "Breaker re-armed.", "success");
            await loadHealth();
        } catch (error) {
            button.disabled = false;
            setStatus(healthStatus, error.message || "Could not re-arm.", "error");
        }
    });

    reloadLexiconButton?.addEventListener("click", async () => {
        reloadLexiconButton.disabled = true;
        setStatus(healthStatus, "Reloading lexicons…");
        try {
            await postJson("/api/staff/automod/health", { action: "reload_lexicon" });
            setStatus(healthStatus, "Lexicons reloaded.", "success");
            await loadHealth();
        } catch (error) {
            setStatus(healthStatus, error.message || "Could not reload lexicons.", "error");
        } finally {
            reloadLexiconButton.disabled = false;
        }
    });

    /* ---------------------------------------------------------------------- */
    /* Wiring                                                                 */
    /* ---------------------------------------------------------------------- */

    const loadAll = async () => {
        setStatus(globalStatus, "");
        await Promise.all([loadFeed(), loadPrecision(), loadConfig(), loadDomains(), loadHealth()]);
    };

    guildSelect?.addEventListener("change", () => {
        // The bench result belongs to the server it was run against.
        if (benchResult) benchResult.hidden = true;
        void loadAll();
    });

    $("[data-reload-all]")?.addEventListener("click", () => void loadAll());

    if (!bootstrap.guilds?.length) {
        setStatus(
            globalStatus,
            "No servers resolved for your staff enrollment.",
            "error",
        );
    }

    void loadAll();
})();
