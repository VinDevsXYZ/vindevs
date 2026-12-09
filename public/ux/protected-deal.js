/*
 * Protected Deal controller.
 * Two modes:
 *  - Stage screens (body.protected-deal-page, [data-protected-deal] shell):
 *    offer waiting / offer decision / agreement funding / recovery / completion.
 *  - Deal room (body.deal-room-page): Delivery + Agreement panels, protection
 *    banner, live stage watching.
 * All state comes from the JSON island [data-protected-deal-state] plus the
 * GET /api/middleman/case/:id/deal endpoint. textContent-only DOM building.
 */
(() => {
    "use strict";

    const stateEl = document.querySelector("[data-protected-deal-state]");
    if (!stateEl) return;
    let state;
    try {
        state = JSON.parse(stateEl.textContent || "{}");
    } catch {
        return;
    }
    if (!state || !state.caseId) return;

    const shell = document.querySelector("[data-protected-deal]");
    const roomMode = !shell;
    const caseId = state.caseId;
    const apiBase = `/api/middleman/case/${encodeURIComponent(caseId)}`;

    const csrfToken = (() => {
        const meta = document.querySelector('meta[name="csrf-token"]');
        return (meta && meta.getAttribute("content")) || state.csrfToken || "";
    })();

    const headers = () => {
        const base = { "Content-Type": "application/json" };
        if (csrfToken) base["x-csrf-token"] = csrfToken;
        return base;
    };

    const api = async (path, options) => {
        const response = await fetch(path, {
            credentials: "same-origin",
            ...options,
            headers: { ...headers(), ...((options && options.headers) || {}) },
        });
        let data = null;
        try {
            data = await response.json();
        } catch {
            /* no body */
        }
        if (!response.ok || (data && data.success === false)) {
            const message =
                (data && data.error) || `Request failed (${response.status})`;
            const error = new Error(message);
            error.status = response.status;
            throw error;
        }
        return data || {};
    };

    const dealAction = (action, extra) =>
        api(`${apiBase}/deal`, {
            method: "POST",
            body: JSON.stringify({ action, ...(extra || {}) }),
        });

    // Resolved lazily: runtime.js (which registers VinDialog) may execute
    // after this bundle on first paint.
    const getDialog = () => window.VinDialog || null;
    const confirmBox = (options) => {
        const dialog = getDialog();
        return dialog ? dialog.confirm(options) : Promise.resolve(true);
    };
    const alertBox = (options) => {
        const dialog = getDialog();
        return dialog ? dialog.alert(options) : Promise.resolve();
    };

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };

    const fmtUsd = (value) =>
        typeof value === "number" && isFinite(value)
            ? `$${value.toFixed(2).replace(/\.00$/, "")}`
            : null;

    const fmtBytes = (value) => {
        if (!value || !isFinite(value)) return "";
        if (value > 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
        if (value > 1024) return `${Math.round(value / 1024)} KB`;
        return `${value} B`;
    };

    const fmtDate = (iso) => {
        if (!iso) return "";
        const date = new Date(iso);
        return date.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
        });
    };

    const busy = new Set();
    const runAction = async (key, fn) => {
        if (busy.has(key)) return;
        busy.add(key);
        try {
            await fn();
        } catch (error) {
            await alertBox({
                title: "That didn't work",
                body: (error && error.message) || "Please try again.",
                tone: "danger",
            });
        } finally {
            busy.delete(key);
        }
    };

    /* ------------------------------------------------------------------ */
    /* Stage watching: reload when the deal moves to a different stage.    */
    /* ------------------------------------------------------------------ */
    let lastDeal = null;
    let lastDealJson = "";
    const fetchDeal = async () => {
        try {
            const data = await api(`${apiBase}/deal`, { method: "GET" });
            if (!data.deal) return null;
            lastDeal = data.deal;
            if (data.deal.stage !== state.stage) {
                window.location.reload();
                return null;
            }
            // Keep the offer window fresh (clarification messages extend it).
            if (data.deal.offer && data.deal.offer.expiresAt) {
                state.offerExpiresAt = data.deal.offer.expiresAt;
            }
            // Same-stage changes (new proposal, submitted delivery, review)
            // must appear without a manual reload.
            const snapshot = JSON.stringify({
                a: data.deal.agreements,
                d: data.deal.deliverables,
                f: data.deal.funded,
            });
            if (roomMode && snapshot !== lastDealJson && lastDealJson) {
                renderDelivery(data.deal);
                renderAgreement(data.deal);
            }
            lastDealJson = snapshot;
            return data.deal;
        } catch {
            return null;
        }
    };
    const pollMs = roomMode ? 12000 : 8000;
    setInterval(() => {
        if (document.visibilityState === "visible") void fetchDeal();
    }, pollMs);
    window.addEventListener("focus", () => void fetchDeal());

    /* ------------------------------------------------------------------ */
    /* Countdown (offer response window)                                   */
    /* ------------------------------------------------------------------ */
    const countdownEl = document.querySelector("[data-pd-countdown]");
    if (countdownEl && state.offerExpiresAt) {
        const valueEl = countdownEl.querySelector("[data-pd-countdown-value]");
        const tick = () => {
            const remaining = new Date(state.offerExpiresAt).getTime() - Date.now();
            if (remaining <= 0) {
                if (valueEl) valueEl.textContent = "Expired";
                if (document.visibilityState === "visible") void fetchDeal();
                return;
            }
            const hours = Math.floor(remaining / 3600000);
            const minutes = Math.floor((remaining % 3600000) / 60000);
            if (valueEl) {
                valueEl.textContent =
                    hours > 0 ? `${hours}h ${minutes}m remaining` : `${minutes}m remaining`;
            }
        };
        countdownEl.hidden = false;
        tick();
        setInterval(tick, 30000);
    }

    /* ------------------------------------------------------------------ */
    /* Stage-screen actions                                                */
    /* ------------------------------------------------------------------ */
    const bindStageActions = () => {
        document.addEventListener("click", (event) => {
            const target = event.target instanceof Element ? event.target.closest("[data-pd-action]") : null;
            if (!target) return;
            const action = target.getAttribute("data-pd-action");
            if (!action) return;
            event.preventDefault();

            if (action === "accept") {
                void runAction("accept", async () => {
                    const ok = await confirmBox({
                        title: "Accept this offer?",
                        body: "The terms lock as Agreement v1 and VinDevs protects the deal end-to-end.",
                        confirmLabel: "Accept offer",
                    });
                    if (!ok) return;
                    await dealAction("accept");
                    window.location.reload();
                });
            } else if (action === "decline") {
                void runAction("decline", async () => {
                    const ok = await confirmBox({
                        title: "Mark yourself unavailable?",
                        body: "No hard feelings, they'll be shown similar developers instead.",
                        confirmLabel: "I'm unavailable",
                    });
                    if (!ok) return;
                    await dealAction("decline");
                    window.location.reload();
                });
            } else if (action === "cancel") {
                void runAction("cancel", async () => {
                    const ok = await confirmBox({
                        title: "Cancel this offer?",
                        body: "The other side will be told the offer was withdrawn.",
                        danger: true,
                        confirmLabel: "Cancel offer",
                    });
                    if (!ok) return;
                    await dealAction("cancel");
                    window.location.reload();
                });
            } else if (action === "clarify") {
                const discussion = document.querySelector("[data-pd-discussion]");
                if (discussion) {
                    discussion.scrollIntoView({ behavior: "smooth", block: "center" });
                    const input = discussion.querySelector("input[name=message]");
                    if (input) setTimeout(() => input.focus(), 350);
                }
            } else if (action === "secure") {
                void runAction("secure", async () => {
                    const result = await dealAction("secure_payment");
                    if (result.checkoutUrl) {
                        window.location.href = result.checkoutUrl;
                        return;
                    }
                    window.location.reload();
                });
            } else if (action === "release-now") {
                void runAction("release", async () => {
                    const ok = await confirmBox({
                        title: "Release the payment now?",
                        body: "This finishes the deal immediately, the developer is paid and the deal is archived.",
                        confirmLabel: "Release payment",
                    });
                    if (!ok) return;
                    await dealAction("release_now");
                    window.location.reload();
                });
            } else if (action === "protected-dispute") {
                void runAction("dispute", async () => {
                    const dialog = getDialog();
                    if (!dialog || !dialog.open) return;
                    const result = await dialog.open({
                        title: "Open a protected dispute",
                        body: "Release pauses immediately. Dispute staff review against the locked agreement.",
                        size: "md",
                        fields: [
                            {
                                name: "category",
                                label: "What happened?",
                                type: "select",
                                options: [
                                    { value: "obligations", label: "The work doesn't match what was agreed" },
                                    { value: "unauthorized_assets", label: "Stolen or unauthorized assets were used" },
                                    { value: "agreement_changes", label: "The agreement was changed without my approval" },
                                ],
                            },
                            {
                                name: "reason",
                                label: "Describe it (12+ characters)",
                                type: "textarea",
                                rows: 4,
                                required: true,
                            },
                        ],
                        buttons: [
                            { id: "cancel", label: "Back", variant: "ghost", dismiss: true },
                            { id: "open", label: "Open dispute", variant: "danger" },
                        ],
                    });
                    if (!result || result.id !== "open") return;
                    const reason = (result.values && result.values.reason) || "";
                    if (reason.trim().length < 12) {
                        await alertBox({
                            title: "A little more detail",
                            body: "Describe the problem in at least 12 characters so staff can review it.",
                        });
                        return;
                    }
                    await api(`${apiBase}/dispute`, {
                        method: "POST",
                        body: JSON.stringify({
                            reason,
                            category: (result.values && result.values.category) || null,
                        }),
                    });
                    window.location.reload();
                });
            } else if (action === "rate") {
                void submitRating();
            } else if (action === "skip-rate") {
                const section = document.querySelector("[data-pd-rate]");
                if (section) section.hidden = true;
            }
        });
    };
    bindStageActions();

    /* ------------------------------------------------------------------ */
    /* Rating (moons + chips)                                              */
    /* ------------------------------------------------------------------ */
    let moonScore = 0;
    const chipSet = new Set();
    document.addEventListener("click", (event) => {
        const source = event.target instanceof Element ? event.target : null;
        if (!source) return;
        const moon = source.closest("[data-pd-moon]");
        if (moon) {
            moonScore = Number(moon.getAttribute("data-pd-moon")) || 0;
            document.querySelectorAll("[data-pd-moon]").forEach((node) => {
                const value = Number(node.getAttribute("data-pd-moon")) || 0;
                node.classList.toggle("is-on", value <= moonScore);
                node.setAttribute("aria-checked", value === moonScore ? "true" : "false");
            });
            return;
        }
        const chip = source.closest("[data-pd-chip]");
        if (chip) {
            const label = chip.getAttribute("data-pd-chip") || "";
            if (chipSet.has(label)) chipSet.delete(label);
            else chipSet.add(label);
            chip.classList.toggle("is-on", chipSet.has(label));
        }
    });

    const submitRating = () =>
        runAction("rate", async () => {
            const section = document.querySelector("[data-pd-rate]");
            if (!section) return;
            const statusEl = section.querySelector("[data-pd-rate-status]");
            if (!moonScore) {
                await alertBox({
                    title: "Pick a moon phase",
                    body: "Choose 1–5 moons for the collaboration first.",
                });
                return;
            }
            const noteEl = section.querySelector("[data-pd-rate-note]");
            const note = noteEl && noteEl.value ? noteEl.value.trim() : "";
            const chips = Array.from(chipSet);
            const feedback = [chips.join(", "), note]
                .filter(Boolean)
                .join(", ")
                .trim();
            await api(`${apiBase}/rating`, {
                method: "POST",
                body: JSON.stringify({
                    targetId: section.getAttribute("data-pd-rate-target-id"),
                    score: moonScore,
                    feedback:
                        feedback.length >= 6
                            ? feedback
                            : `${moonScore}/5 moons for this collaboration.`,
                }),
            });
            section
                .querySelectorAll("button, textarea")
                .forEach((node) => (node.disabled = true));
            if (statusEl) {
                statusEl.hidden = false;
                statusEl.textContent =
                    "Thank you! Your feedback is being verified by the VinDevs team and will appear on their profile shortly.";
            }
        });

    /* ------------------------------------------------------------------ */
    /* Lightweight discussion thread (offer/agreement stages)              */
    /* ------------------------------------------------------------------ */
    const discussion = document.querySelector("[data-pd-discussion]");
    if (discussion) {
        const thread = discussion.querySelector("[data-pd-thread]");
        const form = discussion.querySelector("[data-pd-composer]");
        let lastMessageId = null;

        const renderMessages = (messages) => {
            if (!thread) return;
            thread.textContent = "";
            if (!messages.length) {
                thread.appendChild(
                    el("p", "pd-note", "No messages yet, say hi or ask a question.")
                );
                return;
            }
            for (const message of messages.slice(-30)) {
                const mine = message.authorRole === state.viewerRole;
                const wrap = el("div", `pd-msg${mine ? " is-mine" : ""}`);
                wrap.appendChild(
                    el("span", "pd-msg-author", message.authorName || message.authorRole)
                );
                wrap.appendChild(
                    el("div", "pd-msg-body", message.text || message.excerpt || "…")
                );
                thread.appendChild(wrap);
            }
            thread.scrollTop = thread.scrollHeight;
        };

        let threadCache = [];
        const loadThread = async () => {
            try {
                const since = threadCache.length
                    ? threadCache[threadCache.length - 1].createdAt
                    : null;
                const data = await api(
                    `${apiBase}/message${since ? `?since=${encodeURIComponent(since)}` : ""}`,
                    { method: "GET" }
                );
                const messages = Array.isArray(data.messages) ? data.messages : [];
                if (since) {
                    const known = new Set(threadCache.map((m) => m.id));
                    const fresh = messages.filter((m) => !known.has(m.id));
                    if (!fresh.length) return;
                    threadCache = threadCache.concat(fresh);
                } else {
                    threadCache = messages;
                }
                const newest = threadCache.length
                    ? threadCache[threadCache.length - 1].id
                    : null;
                if (newest !== lastMessageId) {
                    lastMessageId = newest;
                    renderMessages(threadCache);
                }
            } catch {
                /* transient */
            }
        };
        void loadThread();
        setInterval(() => {
            if (document.visibilityState === "visible") void loadThread();
        }, 8000);

        if (form) {
            form.addEventListener("submit", (event) => {
                event.preventDefault();
                const input = form.querySelector("input[name=message]");
                const value = input && input.value ? input.value.trim() : "";
                if (!value) return;
                void runAction("send", async () => {
                    await api(`${apiBase}/message`, {
                        method: "POST",
                        body: JSON.stringify({ content: value }),
                    });
                    if (input) input.value = "";
                    await loadThread();
                });
            });
        }
    }

    /* ------------------------------------------------------------------ */
    /* Smart recovery: similar developers                                   */
    /* ------------------------------------------------------------------ */
    const similar = document.querySelector("[data-pd-similar]");
    if (similar) {
        const list = similar.querySelector("[data-pd-similar-list]");
        const params = new URLSearchParams();
        if (state.budgetUsd) params.set("budget", String(state.budgetUsd));
        params.set("scope", document.title || "development");
        fetch(`/api/marketplace/hiring/candidates?${params.toString()}`, {
            credentials: "same-origin",
        })
            .then((response) => response.json())
            .then((data) => {
                const candidates = Array.isArray(data.candidates)
                    ? data.candidates.filter(
                          (candidate) => candidate.authorId !== state.counterpartyId
                      )
                    : [];
                if (!candidates.length || !list) return;
                for (const candidate of candidates.slice(0, 4)) {
                    const card = el("a", "pd-similar-card");
                    card.href = `/marketplace?post=${encodeURIComponent(candidate.postId)}`;
                    const copy = el("div", "pd-similar-copy u-stack-2");
                    copy.appendChild(el("strong", null, candidate.label || "Developer"));
                    const bits = [];
                    if (candidate.role) bits.push(candidate.role);
                    if (candidate.stats && candidate.stats.deals) {
                        bits.push(`${candidate.stats.deals} completed deals`);
                    }
                    if (candidate.budgetUsd) bits.push(fmtUsd(candidate.budgetUsd));
                    copy.appendChild(el("span", null, bits.join(" - ") || candidate.title || ""));
                    card.appendChild(copy);
                    card.appendChild(el("span", "pd-similar-cta", "View profile →"));
                    list.appendChild(card);
                }
                similar.hidden = false;
            })
            .catch(() => null);
    }

    /* ------------------------------------------------------------------ */
    /* Deal-room panels: Delivery + Agreement                              */
    /* ------------------------------------------------------------------ */
    if (!roomMode) return;

    const protection = document.querySelector("[data-pd-protection]");
    if (protection) {
        const ends = protection.getAttribute("data-protection-ends");
        const dateEl = protection.querySelector("[data-pd-protection-date]");
        if (ends && dateEl) {
            const endDate = new Date(ends);
            const days = Math.max(
                0,
                Math.ceil((endDate.getTime() - Date.now()) / 86400000)
            );
            dateEl.textContent = `${endDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })} (${days} day${days === 1 ? "" : "s"})`;
        }
    }

    const deliveryHost = document.querySelector("[data-pd-delivery]");
    const agreementHost = document.querySelector("[data-pd-agreement]");
    const isClient = state.viewerRole === "CLIENT";
    const isDeveloper = state.viewerRole === "DEVELOPER";
    const pendingFiles = [];

    const uploadFile = async (file) => {
        const response = await fetch(
            `${apiBase}/file?filename=${encodeURIComponent(file.name)}`,
            {
                method: "POST",
                credentials: "same-origin",
                headers: {
                    "Content-Type": file.type || "application/octet-stream",
                    "X-Middleman-Filename": file.name,
                    ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
                },
                body: file,
            }
        );
        const data = await response.json().catch(() => null);
        if (!response.ok || !data || data.success === false || !data.file) {
            throw new Error((data && data.error) || "Upload failed.");
        }
        return data.file;
    };

    function renderDelivery(deal) {
        if (!deliveryHost) return;
        deliveryHost.textContent = "";
        const block = el("div", "pd-panel-block");
        const deliverables = Array.isArray(deal.deliverables) ? deal.deliverables : [];
        const open = deliverables.find((row) => row.status === "PENDING_REVIEW");

        const appendHistory = () => {
            for (const row of deliverables) {
                if (open && row.id === open.id) continue;
                const card = el("div", "pd-agree-version");
                const head = el("div", "pd-agree-head u-row-10");
                head.appendChild(el("strong", null, `Delivery - ${fmtDate(row.submittedAt)}`));
                head.appendChild(
                    el(
                        "span",
                        `pd-arch-status is-${String(row.status).toLowerCase()}`,
                        String(row.status).replace(/_/g, " ").toLowerCase()
                    )
                );
                card.appendChild(head);
                if (row.reviewNote) {
                    card.appendChild(el("p", "pd-agree-summary", row.reviewNote));
                }
                block.appendChild(card);
            }
        };

        if (deal.stage === "WORKING" && isDeveloper) {
            const form = el("div", "pd-deliv-form");
            const noteLabel = el("label");
            noteLabel.appendChild(el("span", null, "What are you delivering?"));
            const note = document.createElement("textarea");
            note.rows = 3;
            note.placeholder = "Short summary of what's included…";
            noteLabel.appendChild(note);
            form.appendChild(noteLabel);

            const drop = el(
                "div",
                "pd-drop",
                "Click to add files, ZIP, RBXL, Blend, PSD, images, docs (max 20 MB each)"
            );
            const input = document.createElement("input");
            input.type = "file";
            input.multiple = true;
            input.hidden = true;
            const fileList = el("div", "pd-file-list u-stack-8");
            drop.addEventListener("click", () => input.click());
            input.addEventListener("change", () => {
                const files = Array.from(input.files || []);
                input.value = "";
                for (const file of files) {
                    void runAction(`upload:${file.name}`, async () => {
                        const row = el("div", "pd-file-row");
                        row.appendChild(el("span", null, `⏳ ${file.name}`));
                        fileList.appendChild(row);
                        try {
                            const uploaded = await uploadFile(file);
                            pendingFiles.push(uploaded.id);
                            row.textContent = "";
                            const link = el("a", null, uploaded.fileName || file.name);
                            if (uploaded.url) {
                                link.href = uploaded.url;
                                link.target = "_blank";
                                link.rel = "noopener";
                            }
                            row.appendChild(link);
                            row.appendChild(
                                el("span", "pd-file-size", fmtBytes(uploaded.fileSize))
                            );
                        } catch (error) {
                            row.remove();
                            throw error;
                        }
                    });
                }
            });
            form.appendChild(drop);
            form.appendChild(input);
            form.appendChild(fileList);

            const linkLabel = el("label");
            linkLabel.appendChild(el("span", null, "Links (optional, one per line)"));
            const links = document.createElement("textarea");
            links.rows = 2;
            links.placeholder = "https://…";
            linkLabel.appendChild(links);
            form.appendChild(linkLabel);

            const submit = el("button", "apply-button", "Submit Deliverables");
            submit.type = "button";
            submit.addEventListener("click", () => {
                void runAction("submit-deliverable", async () => {
                    const linkValues = links.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter((line) => /^https?:\/\//i.test(line));
                    if (!pendingFiles.length && !linkValues.length) {
                        await alertBox({
                            title: "Nothing attached",
                            body: "Add at least one file or link before submitting.",
                        });
                        return;
                    }
                    await dealAction("submit_deliverable", {
                        note: note.value.trim(),
                        fileIds: pendingFiles.slice(),
                        links: linkValues,
                    });
                    window.location.reload();
                });
            });
            form.appendChild(submit);
            block.appendChild(form);
            appendHistory();
        } else if (deal.stage === "DELIVERY_REVIEW" && open) {
            const card = el("div", "pd-agree-version is-proposed");
            const head = el("div", "pd-agree-head u-row-10");
            head.appendChild(el("strong", null, "Deliverables submitted"));
            head.appendChild(el("span", "pd-agree-meta", fmtDate(open.submittedAt)));
            card.appendChild(head);
            if (open.note) card.appendChild(el("p", "pd-agree-summary", open.note));
            const files = el("div", "pd-file-list u-stack-8");
            for (const file of open.files || []) {
                const row = el("div", "pd-file-row");
                const link = el("a", null, file.fileName || "file");
                if (file.url) {
                    link.href = file.url;
                    link.target = "_blank";
                    link.rel = "noopener";
                }
                row.appendChild(link);
                row.appendChild(el("span", "pd-file-size", fmtBytes(file.fileSize)));
                files.appendChild(row);
            }
            for (const linkUrl of open.links || []) {
                const row = el("div", "pd-file-row");
                const link = el("a", null, linkUrl);
                link.href = linkUrl;
                link.target = "_blank";
                link.rel = "noopener";
                row.appendChild(link);
                files.appendChild(row);
            }
            card.appendChild(files);
            block.appendChild(card);

            if (isClient) {
                const checklist = el("div", "pd-checklist");
                const checks = [
                    "Files received",
                    "Files open correctly",
                    "Matches agreement",
                    "Ready for approval",
                ].map((label) => {
                    const wrap = el("label");
                    const box = document.createElement("input");
                    box.type = "checkbox";
                    wrap.appendChild(box);
                    wrap.appendChild(el("span", null, label));
                    checklist.appendChild(wrap);
                    return box;
                });
                block.appendChild(checklist);

                const actions = el("div", "pd-review-actions");
                const approve = el("button", "apply-button", "Approve");
                approve.type = "button";
                approve.disabled = true;
                const syncApprove = () => {
                    approve.disabled = !checks.every((box) => box.checked);
                };
                checks.forEach((box) => box.addEventListener("change", syncApprove));
                approve.addEventListener("click", () => {
                    void runAction("approve", async () => {
                        const ok = await confirmBox({
                            title: "Approve the delivery?",
                            body: state.funded
                                ? "Protected release starts, payment goes to the developer automatically after the protection period."
                                : "This completes the deal.",
                            confirmLabel: "Approve",
                        });
                        if (!ok) return;
                        await dealAction("review_deliverable", {
                            deliverableId: open.id,
                            outcome: "approve",
                        });
                        window.location.reload();
                    });
                });
                const changes = el("button", "pd-secondary", "Request Changes");
                changes.type = "button";
                changes.addEventListener("click", () => {
                    void runAction("changes", async () => {
                        const dialog = getDialog();
                        const note = dialog
                            ? await dialog.prompt({
                                  title: "What should change?",
                                  label: "Tell the developer exactly what to fix",
                                  multiline: true,
                                  rows: 4,
                                  required: true,
                              })
                            : window.prompt && null;
                        if (!note) return;
                        await dealAction("review_deliverable", {
                            deliverableId: open.id,
                            outcome: "request_changes",
                            note,
                        });
                        window.location.reload();
                    });
                });
                actions.appendChild(approve);
                actions.appendChild(changes);
                block.appendChild(actions);
            } else {
                block.appendChild(
                    el(
                        "p",
                        "pd-status-line",
                        "Waiting for the client to review. You'll be notified the moment they respond."
                    )
                );
            }
            appendHistory();
        } else if (deal.stage === "PROTECTION") {
            block.appendChild(
                el(
                    "p",
                    "pd-status-line",
                    `Delivery approved, payment is protected and releases automatically${deal.protectionEndsAt ? ` on ${fmtDate(deal.protectionEndsAt)}` : ""}.`
                )
            );
            appendHistory();
        } else {
            block.appendChild(
                el(
                    "p",
                    "pd-status-line",
                    isDeveloper
                        ? "Submit deliverables from here once the work is ready."
                        : "Deliverables will appear here for review."
                )
            );
            appendHistory();
        }
        deliveryHost.appendChild(block);
    }

    function renderAgreement(deal) {
        if (!agreementHost) return;
        agreementHost.textContent = "";
        const block = el("div", "pd-panel-block");
        const versions = Array.isArray(deal.agreements) ? deal.agreements : [];
        const proposed = versions.find((row) => row.status === "PROPOSED");

        for (const version of [...versions].reverse()) {
            const card = el(
                "div",
                `pd-agree-version is-${String(version.status).toLowerCase()}`
            );
            const head = el("div", "pd-agree-head u-row-10");
            head.appendChild(el("strong", null, `Version ${version.version}`));
            head.appendChild(
                el(
                    "span",
                    `pd-arch-status is-${String(version.status).toLowerCase()}`,
                    version.status === "ACTIVE"
                        ? "Active"
                        : String(version.status).toLowerCase()
                )
            );
            card.appendChild(head);
            card.appendChild(el("p", "pd-agree-summary", version.summary));
            const meta = [];
            if (version.budgetUsd) meta.push(fmtUsd(version.budgetUsd));
            if (version.deadlineAt) meta.push(`Deadline ${fmtDate(version.deadlineAt)}`);
            if (version.revisionPolicy) meta.push(version.revisionPolicy);
            if (meta.length) card.appendChild(el("span", "pd-agree-meta", meta.join(" - ")));

            if (version.status === "PROPOSED") {
                const mineConfirmed = isClient
                    ? Boolean(version.clientConfirmedAt)
                    : isDeveloper
                      ? Boolean(version.developerConfirmedAt)
                      : true;
                if (!mineConfirmed && (isClient || isDeveloper)) {
                    const confirm = el("button", "apply-button", "I Understand, confirm");
                    confirm.type = "button";
                    confirm.addEventListener("click", () => {
                        void runAction("confirm-agreement", async () => {
                            await dealAction("confirm_agreement", {
                                version: version.version,
                            });
                            window.location.reload();
                        });
                    });
                    card.appendChild(confirm);
                } else {
                    card.appendChild(
                        el(
                            "span",
                            "pd-status-line",
                            "Waiting for the other side to confirm this version."
                        )
                    );
                }
            }
            block.appendChild(card);
        }

        if (!proposed && (isClient || isDeveloper) && deal.stage === "WORKING") {
            const details = document.createElement("details");
            const summary = document.createElement("summary");
            summary.className = "pd-status-line";
            summary.textContent = "Propose a change to the agreement";
            details.appendChild(summary);
            const form = el("div", "pd-agree-form");
            const text = document.createElement("textarea");
            text.rows = 4;
            text.placeholder = "Describe the full updated agreement (it replaces the current version once both confirm)…";
            form.appendChild(text);
            const budget = document.createElement("input");
            budget.type = "text";
            budget.inputMode = "decimal";
            budget.placeholder = state.funded
                ? "Budget locked (payment already secured)"
                : "Budget USD (optional)";
            budget.disabled = Boolean(state.funded);
            form.appendChild(budget);
            const send = el("button", "pd-secondary", "Propose version");
            send.type = "button";
            send.addEventListener("click", () => {
                void runAction("propose", async () => {
                    await dealAction("propose_agreement", {
                        summary: text.value.trim(),
                        budgetUsd: budget.value
                            ? Number(budget.value.replace(/[$,\s]/g, ""))
                            : null,
                    });
                    window.location.reload();
                });
            });
            form.appendChild(send);
            details.appendChild(form);
            block.appendChild(details);
        }
        agreementHost.appendChild(block);
    }

    const hydrateRoom = async () => {
        const deal = lastDeal || (await fetchDeal());
        if (!deal) return;
        renderDelivery(deal);
        renderAgreement(deal);
    };
    void hydrateRoom();
})();
