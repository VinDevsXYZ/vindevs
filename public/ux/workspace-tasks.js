/* VinDevs Developer OS, task distributor.
   SSR renders the board; this adds drag-drop between columns, a task
   detail slide-over (create + edit), checklists, labels, assignees, and
   persistence via /api/workspaces/tasks. Read-only in the aggregate view. */
(function () {
    "use strict";
    const root = document.querySelector(".hq-main");
    const cfgEl = document.querySelector("[data-tb-config]");
    if (!cfgEl) return;
    let cfg;
    try {
        cfg = JSON.parse(cfgEl.textContent || "{}");
    } catch (_) {
        return;
    }
    const ENDPOINT = "/api/workspaces/tasks";
    const csrfToken = (
        document.querySelector('meta[name="csrf-token"]') || {}
    ).content;
    const tasksById = new Map((cfg.tasks || []).map((t) => [t.id, t]));
    const members = cfg.members || [];
    const LABELS = cfg.labels || [];
    const LABEL_COLORS = {
        blue: "oklch(63% 0.19 260)",
        green: "var(--ds-success, #4ade9d)",
        amber: "var(--ds-warning, #f5a524)",
        red: "var(--ds-danger, #ff6b6b)",
        purple: "oklch(64% 0.19 300)",
        slate: "oklch(70% 0.02 252)",
    };
    const COLUMNS = cfg.columns || [
        { key: "todo", label: "To do" },
        { key: "doing", label: "In progress" },
        { key: "done", label: "Done" },
    ];
    // Shared UI glyphs (runtime.js). Fallback to empty strings so cards
    // still paint if the shell script failed to register.
    const ICO = window.VinIcons || {};
    const prioTip = (p) => p.charAt(0).toUpperCase() + p.slice(1) + " priority";

    const api = async (method, body) => {
        const headers = { "Content-Type": "application/json" };
        if (csrfToken) headers["x-csrf-token"] = csrfToken;
        const res = await fetch(ENDPOINT, {
            method,
            headers,
            body: JSON.stringify(Object.assign({ caseId: cfg.caseId }, body)),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.success) {
            throw new Error((data && data.error) || "Request failed");
        }
        return data;
    };

    const initials = (s) =>
        (s || "?")
            .split(/\s+/)
            .map((p) => p[0])
            .join("")
            .slice(0, 2)
            .toUpperCase();

    const fmtDue = (iso) => {
        if (!iso) return null;
        const t = new Date(iso).getTime();
        if (!Number.isFinite(t)) return null;
        return {
            overdue: t < Date.now(),
            label: new Date(t).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
            }),
        };
    };

    /* ---- Card rendering (for cards created/updated client-side) ---- */
    const renderCard = (task) => {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "tb-card";
        el.dataset.taskId = task.id;
        el.dataset.status = task.status;
        if (cfg.canWrite) el.draggable = true;
        paintCard(el, task);
        return el;
    };
    const paintCard = (el, task) => {
        const due = fmtDue(task.dueAt);
        const assignee = (task.assignedToIds || [])
            .map((id) => members.find((m) => m.id === id))
            .find(Boolean);
        const checkTotal = (task.checklist || []).length;
        const checkDone = (task.checklist || []).filter((c) => c.done).length;
        el.dataset.status = task.status;
        el.innerHTML =
            ((task.labels || []).length
                ? `<div class="tb-card__labels">${task.labels
                      .map(
                          (l) =>
                              `<span class="tb-label" style="--label-color:${LABEL_COLORS[l] || "var(--accent-primary)"}"></span>`
                      )
                      .join("")}</div>`
                : "") +
            `<div class="tb-card__title"></div>` +
            `<div class="tb-card__meta">` +
            (task.priority && task.priority !== "normal"
                ? `<span class="tb-card__prio tb-prio-${task.priority}" data-vd-tip="${escapeAttr(prioTip(task.priority))}"></span>`
                : "") +
            (due
                ? `<span class="tb-card__due${due.overdue ? " is-overdue" : ""}" data-vd-tip="${due.overdue ? "Overdue" : "Due date"}">${ICO.calendar || ""}${due.label}</span>`
                : "") +
            (checkTotal
                ? `<span class="tb-card__check" data-vd-tip="Checklist">${ICO.check || ""}${checkDone}/${checkTotal}</span>`
                : "") +
            (assignee
                ? `<span class="tb-card__assignee" data-vd-tip="${escapeAttr(assignee.name)}">${
                      assignee.avatarUrl
                          ? `<img src="${escapeHtml(assignee.avatarUrl)}" alt="" />`
                          : escapeHtml(initials(assignee.name))
                  }</span>`
                : "") +
            `</div>`;
        el.querySelector(".tb-card__title").textContent = task.title;
    };

    const columnListEl = (status) =>
        document.querySelector(`[data-col-list="${status}"]`);
    const refreshCounts = () => {
        document.querySelectorAll(".tb-col").forEach((col) => {
            const list = col.querySelector("[data-col-list]");
            const count = col.querySelector("[data-col-count]");
            if (list && count)
                count.textContent = list.querySelectorAll(".tb-card").length;
        });
    };

    /* ---- Drag & drop ---- */
    let dragEl = null;
    if (cfg.canWrite) {
        document.addEventListener("dragstart", (e) => {
            const card = e.target.closest(".tb-card");
            if (!card) return;
            dragEl = card;
            card.classList.add("is-dragging");
            e.dataTransfer.effectAllowed = "move";
        });
        document.addEventListener("dragend", () => {
            if (dragEl) dragEl.classList.remove("is-dragging");
            document
                .querySelectorAll(".tb-col.is-drop")
                .forEach((c) => c.classList.remove("is-drop"));
            dragEl = null;
        });
        document.addEventListener("dragover", (e) => {
            const col = e.target.closest(".tb-col");
            if (!col || !dragEl) return;
            e.preventDefault();
            document
                .querySelectorAll(".tb-col.is-drop")
                .forEach((c) => c.classList.remove("is-drop"));
            col.classList.add("is-drop");
            const list = col.querySelector("[data-col-list]");
            const after = cardAfter(list, e.clientY);
            if (after == null) list.appendChild(dragEl);
            else list.insertBefore(dragEl, after);
        });
        document.addEventListener("drop", (e) => {
            const col = e.target.closest(".tb-col");
            if (!col || !dragEl) return;
            e.preventDefault();
            col.classList.remove("is-drop");
            persistColumn(col);
        });
    }
    const cardAfter = (list, y) => {
        const cards = [
            ...list.querySelectorAll(".tb-card:not(.is-dragging)"),
        ];
        return cards.reduce(
            (closest, child) => {
                const box = child.getBoundingClientRect();
                const offset = y - box.top - box.height / 2;
                if (offset < 0 && offset > closest.offset)
                    return { offset, element: child };
                return closest;
            },
            { offset: Number.NEGATIVE_INFINITY, element: null }
        ).element;
    };
    // After a drop, renumber the target column so DB order == visual order,
    // and persist the moved card's new status.
    const persistColumn = (col) => {
        const status = col.getAttribute("data-col");
        const cards = [...col.querySelectorAll(".tb-card")];
        cards.forEach((card, index) => {
            const id = card.dataset.taskId;
            const task = tasksById.get(id);
            if (!task) return;
            const statusChanged = task.status !== status;
            const orderChanged = task.order !== index;
            if (!statusChanged && !orderChanged) return;
            // Send status ONLY when the column actually changed, passing
            // status re-derives checkedByIds/completedAt server-side, so a
            // pure reorder must not touch it (would corrupt attribution).
            const patch = { taskId: id, order: index };
            if (statusChanged) {
                patch.status = status;
                card.dataset.status = status;
                task.status = status;
            }
            task.order = index;
            api("PATCH", patch)
                .then((d) => {
                    tasksById.set(id, d.task);
                    paintCard(card, d.task);
                })
                .catch(() => {});
        });
        refreshCounts();
    };

    /* ---- Detail slide-over ---- */
    const scrim = document.querySelector("[data-tb-scrim]");
    const panel = document.querySelector("[data-tb-detail]");
    let current = null; // task being edited, or null
    let saveTimer = null;

    const closeDetail = () => {
        // Cancel any queued field save so a debounced edit doesn't fire after
        // the drawer is gone.
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        panel.classList.remove("is-open");
        scrim.classList.remove("is-open");
        panel.setAttribute("aria-hidden", "true");
        current = null;
    };
    if (scrim) scrim.addEventListener("click", closeDetail);

    const scheduleFieldSave = (patch) => {
        if (!current) return;
        // Bind this save to the task open RIGHT NOW; if the drawer switches
        // before the debounce fires, the patch still lands on the right task
        // and never on whichever task the drawer moved to.
        const target = current;
        Object.assign(current, patch);
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => commit(patch, target), 500);
    };
    let committing = false;
    const commit = async (patch, target) => {
        // Capture the task this save belongs to on first entry (direct
        // status/priority changes pass none, they mean "the open task").
        target = target || current;
        if (!target) return;
        // Serialize saves: a create in flight must finish (assigning an id)
        // before any follow-up fires, or rapid edits spawn duplicate tasks.
        if (committing) {
            if (saveTimer) clearTimeout(saveTimer);
            saveTimer = setTimeout(() => commit(patch, target), 250);
            return;
        }
        committing = true;
        const stillOpen = () => current === target;
        try {
            if (target.id) {
                const d = await api("PATCH", {
                    taskId: target.id,
                    ...patch,
                });
                tasksById.set(target.id, d.task);
                if (stillOpen()) {
                    current = d.task;
                    syncCardFromCurrent();
                } else {
                    paintCardById(target.id, d.task);
                }
            } else {
                if (!patch.title && !target.title) {
                    committing = false;
                    return;
                }
                const d = await api("POST", {
                    title: target.title || "Untitled task",
                    description: target.description,
                    status: target.status,
                    priority: target.priority,
                    assignedToIds: target.assignedToIds,
                    dueAt: target.dueAt,
                    labels: target.labels,
                    checklist: target.checklist,
                });
                // Stamp the new id onto the captured task so a follow-up edit
                // of the SAME still-open task PATCHes instead of creating a
                // duplicate, without repointing the drawer if it moved on.
                target.id = d.task.id;
                tasksById.set(d.task.id, target);
                addCardToBoard(target);
            }
            if (stillOpen()) setStatusPill("Saved");
        } catch (e) {
            if (stillOpen()) setStatusPill("Save failed");
        } finally {
            committing = false;
        }
    };
    const paintCardById = (id, task) => {
        const card = document.querySelector(
            `.tb-card[data-task-id="${cssEscape(id)}"]`
        );
        if (!card) return;
        paintCard(card, task);
        const list = columnListEl(task.status);
        if (list && card.parentElement !== list) {
            list.appendChild(card);
            refreshCounts();
        }
    };
    const setStatusPill = (text) => {
        const el = panel.querySelector("[data-tb-status]");
        if (el) el.textContent = text;
    };
    const syncCardFromCurrent = () => {
        const card = document.querySelector(
            `.tb-card[data-task-id="${cssEscape(current.id)}"], .tb-list__row[data-task-id="${cssEscape(current.id)}"]`
        );
        if (card && card.classList.contains("tb-card"))
            paintCard(card, current);
        // Move card to its column if status changed and it's a board card
        if (card && card.classList.contains("tb-card")) {
            const list = columnListEl(current.status);
            if (list && card.parentElement !== list) {
                list.appendChild(card);
                refreshCounts();
            }
        }
    };
    const addCardToBoard = (task) => {
        const list = columnListEl(task.status);
        if (!list) {
            window.location.reload();
            return;
        }
        list.appendChild(renderCard(task));
        refreshCounts();
    };
    const cssEscape = (s) =>
        window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/"/g, '\\"');

    const field = (label, inner) =>
        `<div class="tb-field u-stack-6"><label>${label}</label>${inner}</div>`;

    const openDetail = (task) => {
        // A pending save from the previously-open task is already bound to
        // that task (captured target), but cancel its timer so it doesn't
        // fire needlessly against this fresh drawer.
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        current = task;
        const isNew = !task.id;
        panel.innerHTML = `
            <div class="tb-detail__bar">
                <span class="tb-status-pill" data-tb-status>${isNew ? "New task" : "Editing"}</span>
                <button class="vd-iconbtn tb-detail__close" type="button" data-tb-close aria-label="Close" data-vd-tip="Close" data-vd-tip-kbd="Esc">${ICO.close || "×"}</button>
            </div>
            <div class="tb-detail__body">
                <input class="tb-detail__title" data-f="title" placeholder="Task title" value="${escapeAttr(task.title || "")}" />
                ${field(
                    "Description",
                    `<textarea data-f="description" placeholder="Add detail…">${escapeHtml(task.description || "")}</textarea>`
                )}
                <div class="tb-grid2">
                    ${field(
                        "Status",
                        `<select data-f="status">${COLUMNS.map((c) => `<option value="${c.key}"${task.status === c.key ? " selected" : ""}>${c.label}</option>`).join("")}</select>`
                    )}
                    ${field(
                        "Priority",
                        `<select data-f="priority">${["low", "normal", "high"].map((p) => `<option value="${p}"${(task.priority || "normal") === p ? " selected" : ""}>${p[0].toUpperCase() + p.slice(1)}</option>`).join("")}</select>`
                    )}
                </div>
                <div class="tb-grid2">
                    ${field(
                        "Assigned to",
                        `<select data-f="assignee"><option value="">Unassigned</option>${members.map((m) => `<option value="${escapeAttr(m.id)}"${(task.assignedToIds || []).includes(m.id) ? " selected" : ""}>${escapeHtml(m.name)}</option>`).join("")}</select>`
                    )}
                    ${field(
                        "Due date",
                        `<input type="date" data-f="dueAt" value="${task.dueAt ? new Date(task.dueAt).toISOString().slice(0, 10) : ""}" />`
                    )}
                </div>
                ${field(
                    "Labels",
                    `<div class="tb-labels-edit" data-labels>${LABELS.map((l) => `<span class="tb-label-opt${(task.labels || []).includes(l) ? " is-on" : ""}" data-label="${l}" style="background:${LABEL_COLORS[l] || "var(--accent-primary)"}" aria-label="${escapeAttr(l.charAt(0).toUpperCase() + l.slice(1))} label" data-vd-tip="${escapeAttr(l.charAt(0).toUpperCase() + l.slice(1))} label"></span>`).join("")}</div>`
                )}
                ${field(
                    "Checklist",
                    `<div class="tb-checklist u-stack-6" data-checklist></div>
                     <div class="tb-check-progress"><i data-check-bar style="width:0%"></i></div>
                     <input type="text" data-check-add placeholder="Add checklist item + Enter" />`
                )}
                ${
                    // Living Documents: docs shared into this workspace that
                    // relate to the task. New tasks have no id to look up, so
                    // they get no section at all. Hidden until the fetch in
                    // wireDetail() finds at least one doc (no spinner).
                    isNew
                        ? ""
                        : `<div class="tb-docs" data-tb-docs hidden><div class="tb-docs__head">Documents</div><div class="tb-docs__list" data-tb-docs-list></div></div>`
                }
            </div>
            <div class="tb-detail__foot">
                ${isNew ? "" : `<button class="vd-iconbtn vd-iconbtn--box vd-iconbtn--danger" type="button" data-tb-delete aria-label="Delete task" data-vd-tip="Delete task">${ICO.trash || "Delete"}</button>`}
                <button class="apply-button button-primary" type="button" data-tb-done style="margin-left:auto">Done</button>
            </div>`;
        wireDetail();
        renderChecklist();
        panel.classList.add("is-open");
        scrim.classList.add("is-open");
        panel.setAttribute("aria-hidden", "false");
        panel.querySelector('[data-f="title"]').focus();
    };

    const renderChecklist = () => {
        const wrap = panel.querySelector("[data-checklist]");
        const list = current.checklist || (current.checklist = []);
        wrap.innerHTML = list
            .map(
                (item, i) =>
                    `<label class="tb-check-item${item.done ? " is-done" : ""}"><input type="checkbox" data-check-i="${i}"${item.done ? " checked" : ""} /><span>${escapeHtml(item.text)}</span><button class="vd-iconbtn vd-iconbtn--sm vd-iconbtn--danger" type="button" data-check-del="${i}" aria-label="Remove item" data-vd-tip="Remove item">${ICO.close || "×"}</button></label>`
            )
            .join("");
        const done = list.filter((c) => c.done).length;
        const bar = panel.querySelector("[data-check-bar]");
        if (bar)
            bar.style.width = list.length
                ? `${(done / list.length) * 100}%`
                : "0%";
    };

    /* ---- Living Documents section (task drawer) ---- */
    const DOC_STATUS_LABELS = {
        draft: "Draft",
        in_review: "In review",
        approved: "Approved",
        deprecated: "Deprecated",
        archived: "Archived",
    };
    // All server strings (title, decisions) land via textContent, they are
    // user data and must never travel through innerHTML.
    const renderDocRow = (doc) => {
        const row = document.createElement("a");
        row.className = "tb-docs__row";
        row.href = "/workspaces/documents/" + encodeURIComponent(doc.id);
        const icon = document.createElement("span");
        icon.className = "tb-docs__icon";
        icon.textContent = doc.icon || "📄";
        row.appendChild(icon);
        const title = document.createElement("span");
        title.className = "tb-docs__title";
        title.textContent = doc.title || "Untitled document";
        row.appendChild(title);
        if (doc.status) {
            const status = document.createElement("span");
            status.className = "tb-docs__status";
            status.dataset.state = doc.status;
            status.textContent = DOC_STATUS_LABELS[doc.status] || doc.status;
            row.appendChild(status);
        }
        if (doc.linked) {
            const badge = document.createElement("span");
            badge.className = "tb-docs__linked";
            badge.textContent = "linked";
            row.appendChild(badge);
            const decisions = Array.isArray(doc.decisions)
                ? doc.decisions
                : [];
            if (decisions.length) {
                const line = document.createElement("span");
                line.className = "tb-docs__decision";
                line.textContent = String(decisions[0]);
                row.appendChild(line);
            }
        }
        return row;
    };
    const loadTaskDocs = () => {
        if (!current || !current.id) return;
        const section = panel.querySelector("[data-tb-docs]");
        if (!section) return;
        // Aggregate view has no cfg.caseId, fall back to the task's own.
        const caseId = cfg.caseId || current.caseId;
        if (!caseId) return;
        const taskId = current.id;
        fetch(
            "/api/workspaces/task-docs?w=" +
                encodeURIComponent(caseId) +
                "&taskId=" +
                encodeURIComponent(taskId)
        )
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (!data || !data.success || !Array.isArray(data.docs))
                    return;
                // Drawer may have been rebuilt for another task (or closed)
                // while this was in flight, the old section is detached
                // then; never paint a stale response.
                if (!section.isConnected) return;
                if (!current || current.id !== taskId) return;
                if (!data.docs.length) {
                    section.hidden = true;
                    return;
                }
                const list = section.querySelector("[data-tb-docs-list]");
                if (!list) return;
                list.textContent = "";
                data.docs.forEach((doc) => list.appendChild(renderDocRow(doc)));
                section.hidden = false;
            })
            .catch(() => {});
    };

    const wireDetail = () => {
        loadTaskDocs();
        panel
            .querySelector("[data-tb-close]")
            .addEventListener("click", closeDetail);
        panel
            .querySelector("[data-tb-done]")
            .addEventListener("click", closeDetail);
        const del = panel.querySelector("[data-tb-delete]");
        if (del)
            del.addEventListener("click", async () => {
                if (!current || !current.id) return closeDetail();
                // Destructive + now icon-only: always confirm through the
                // platform dialog (native confirm is banned).
                const approved = window.VinDialog
                    ? await window.VinDialog.confirm({
                          title: "Delete this task?",
                          body: "The task, its checklist, and its assignments are removed for everyone in the workspace.",
                          confirmLabel: "Delete task",
                          danger: true,
                      })
                    : true;
                if (!approved) return;
                try {
                    await api("DELETE", { taskId: current.id });
                    const card = document.querySelector(
                        `[data-task-id="${cssEscape(current.id)}"]`
                    );
                    if (card) card.remove();
                    tasksById.delete(current.id);
                    refreshCounts();
                    closeDetail();
                } catch (_) {}
            });
        panel.querySelector('[data-f="title"]').addEventListener("input", (e) =>
            scheduleFieldSave({ title: e.target.value })
        );
        panel
            .querySelector('[data-f="description"]')
            .addEventListener("input", (e) =>
                scheduleFieldSave({ description: e.target.value })
            );
        panel
            .querySelector('[data-f="status"]')
            .addEventListener("change", (e) =>
                commit({ status: e.target.value })
            );
        panel
            .querySelector('[data-f="priority"]')
            .addEventListener("change", (e) =>
                commit({ priority: e.target.value })
            );
        panel
            .querySelector('[data-f="assignee"]')
            .addEventListener("change", (e) =>
                commit({ assignedToIds: e.target.value ? [e.target.value] : [] })
            );
        panel
            .querySelector('[data-f="dueAt"]')
            .addEventListener("change", (e) =>
                commit({ dueAt: e.target.value || null })
            );
        panel.querySelectorAll("[data-label]").forEach((chip) =>
            chip.addEventListener("click", () => {
                const l = chip.getAttribute("data-label");
                const set = new Set(current.labels || []);
                if (set.has(l)) set.delete(l);
                else set.add(l);
                chip.classList.toggle("is-on");
                commit({ labels: [...set] });
            })
        );
        const addInput = panel.querySelector("[data-check-add]");
        addInput.addEventListener("keydown", (e) => {
            if (e.key !== "Enter" || !e.target.value.trim()) return;
            e.preventDefault();
            current.checklist = current.checklist || [];
            current.checklist.push({ text: e.target.value.trim(), done: false });
            e.target.value = "";
            renderChecklist();
            commit({ checklist: current.checklist });
        });
        panel
            .querySelector("[data-checklist]")
            .addEventListener("change", (e) => {
                const i = e.target.getAttribute("data-check-i");
                if (i == null) return;
                current.checklist[+i].done = e.target.checked;
                renderChecklist();
                commit({ checklist: current.checklist });
            });
        panel
            .querySelector("[data-checklist]")
            .addEventListener("click", (e) => {
                // closest(): the delete button now wraps an SVG, so the
                // event target can be the icon rather than the button.
                const btn = e.target.closest && e.target.closest("[data-check-del]");
                if (!btn) return;
                const i = btn.getAttribute("data-check-del");
                if (i == null) return;
                e.preventDefault();
                current.checklist.splice(+i, 1);
                renderChecklist();
                commit({ checklist: current.checklist });
            });
    };

    /* ---- Open / create wiring ---- */
    document.addEventListener("click", (e) => {
        const card = e.target.closest(".tb-card, .tb-list__row");
        if (card && card.dataset.taskId && !e.target.closest("[data-tb-detail]")) {
            const t = tasksById.get(card.dataset.taskId);
            if (t) {
                // Read-only aggregate view: cards aren't editable here (no
                // caseId to gate the save), so jump into that workspace's
                // board instead of opening a detail that would fail every save.
                if (!cfg.canWrite) {
                    if (t.caseId)
                        window.location.href =
                            "/workspaces/tasks?w=" + encodeURIComponent(t.caseId);
                    return;
                }
                openDetail(JSON.parse(JSON.stringify(t)));
                return;
            }
        }
        const add = e.target.closest("[data-add-col]");
        if (add && cfg.canWrite) {
            openDetail({
                title: "",
                status: add.getAttribute("data-add-col"),
                priority: "normal",
                assignedToIds: [],
                labels: [],
                checklist: [],
            });
            return;
        }
        const nw = e.target.closest("[data-tb-new]");
        if (nw && cfg.canWrite) {
            openDetail({
                title: "",
                status: "todo",
                priority: "normal",
                assignedToIds: [],
                labels: [],
                checklist: [],
            });
        }
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && current) closeDetail();
    });

    function escapeHtml(s) {
        return String(s == null ? "" : s).replace(
            /[&<>"']/g,
            (c) =>
                ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;",
                })[c]
        );
    }
    function escapeAttr(s) {
        return escapeHtml(s);
    }
    void root;
})();
