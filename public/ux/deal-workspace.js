/**
 * Deal room workspace controller.
 *
 * Owns the three rebuilt systems in src/routes/cases/[caseId].ts:
 *  - Tasks tab: status-grouped task board (todo / doing / done).
 *  - Milestones tab: Uber-style delivery review flow (submit -> approve/needs work).
 *  - Focus workspace tab: shared notes, plans, and design docs.
 *
 * The server renders the initial markup; this script re-renders each section
 * from local state after a mutation. All user text is inserted via textContent,
 * never innerHTML, so rendering stays XSS-safe. Chat + tab switching live in
 * case-room.js, this file deliberately uses its own data-* attributes so the
 * two controllers never double-handle an event.
 */
/* global document, fetch, window */
(function () {
    "use strict";

    var root = document.querySelector("[data-case-room]");
    if (!root) return;
    var caseId = root.getAttribute("data-case-id") || "";
    if (!caseId) return;

    var viewerId = root.getAttribute("data-viewer-id") || "";
    var viewerRole = root.getAttribute("data-viewer-role") || "";
    var flags = {
        isClient: viewerRole === "CLIENT",
        isDeveloper: viewerRole === "DEVELOPER",
        isAdmin: viewerRole === "MIDDLEMAN",
    };

    var API_BASE = "/api/middleman/case/" + encodeURIComponent(caseId);
    var TASKS_URL = API_BASE + "/tasks";
    var MILESTONES_URL = API_BASE + "/milestones";
    var MS_TRANSITION_URL = API_BASE + "/milestone-transition";
    var MS_REVIEW_URL = API_BASE + "/milestone-review";
    var DOCS_URL = API_BASE + "/workspace-docs";

    var STATUS_LABELS = {
        PENDING: "Pending",
        FUNDED: "Funded",
        SUBMITTED: "Submitted",
        IN_REVIEW: "In review",
        RELEASED: "Released",
        CANCELLED: "Cancelled",
    };
    var TASK_COLUMNS = [
        { key: "todo", label: "To do" },
        { key: "doing", label: "In progress" },
        { key: "done", label: "Done" },
    ];
    var TASK_ADVANCE = {
        todo: { next: "doing", label: "Start", primary: false },
        doing: { next: "done", label: "Mark done", primary: true },
        done: { next: "todo", label: "Reopen", primary: false },
    };
    var ASSIGNEE_LABELS = { client: "Client", developer: "Developer", both: "Both" };
    var KIND_LABELS = { note: "Note", plan: "Plan", design: "Design", spec: "Spec" };
    var DOC_PRESETS = {
        note: {
            title: "Untitled note",
            kind: "note",
            placeholder:
                "Write anything worth keeping: decisions, agreements, reminders, links…",
        },
        plan: {
            title: "Project plan",
            kind: "plan",
            placeholder:
                "Goal\n\nScope\n- \n\nMilestones\n- \n\nRisks\n- \n\nHandover checklist\n- ",
        },
        design: {
            title: "Design brief",
            kind: "design",
            placeholder:
                "Overview\n\nAudience & references\n\nArt direction\n\nScreens / assets\n- \n\nOut of scope\n- ",
        },
    };

    var state = { tasks: [], milestones: [], docs: [], activeDocId: null, dirtyDoc: false, dealStage: null };

    var bootstrap = document.querySelector("[data-deal-workspace-state]");
    if (bootstrap) {
        try {
            var parsed = JSON.parse(bootstrap.textContent || "{}");
            state.tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
            state.milestones = Array.isArray(parsed.milestones) ? parsed.milestones : [];
            state.docs = Array.isArray(parsed.docs) ? parsed.docs : [];
            state.dealStage = typeof parsed.dealStage === "string" ? parsed.dealStage : null;
        } catch (error) {
            /* keep empty state; API calls will refill */
        }
    }
    state.activeDocId = state.docs.length ? state.docs[0].id : null;

    /* ---------- helpers ---------- */

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function fmtShortDate(iso) {
        if (!iso) return "";
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    function toast(title, body, tone) {
        window.dispatchEvent(
            new window.CustomEvent("vindevs:toast", {
                detail: { title: title, body: body || "", tone: tone || "info" },
            })
        );
    }

    function requestJson(method, url, payload) {
        return fetch(url, {
            method: method,
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: payload ? JSON.stringify(payload) : undefined,
        }).then(function (res) {
            return res.json().catch(function () {
                return { success: false, error: "Unexpected server response." };
            });
        });
    }

    /* ---------- tasks board ---------- */

    function isOverdue(task) {
        return Boolean(task.dueAt) && task.status !== "done" && new Date(task.dueAt).getTime() < Date.now();
    }

    function buildTaskCard(task) {
        var card = el("article", "deal-task-card" + (task.status === "done" ? " is-done" : ""));
        card.setAttribute("data-task-card", "");
        card.setAttribute("data-task-id", task.id || "");
        card.setAttribute("data-task-status", task.status || "todo");

        var top = el("div", "deal-task-card-top");
        top.appendChild(el("strong", "deal-task-card-title", task.title || "Task"));
        if (task.createdById === viewerId || flags.isAdmin) {
            var del = el("button", "deal-task-del", "×");
            del.type = "button";
            del.setAttribute("data-task-delete", "");
            del.setAttribute("aria-label", "Delete task");
            top.appendChild(del);
        }
        card.appendChild(top);

        if (task.description) {
            card.appendChild(el("p", "deal-task-card-desc", task.description));
        }

        var meta = el("div", "deal-task-card-meta");
        meta.appendChild(
            el(
                "span",
                "deal-task-chip is-assignee is-assignee-" + (task.assignee || "both"),
                ASSIGNEE_LABELS[task.assignee] || "Both"
            )
        );
        if (task.dueAt) {
            var overdue = isOverdue(task);
            meta.appendChild(
                el(
                    "span",
                    "deal-task-chip is-due" + (overdue ? " is-overdue" : ""),
                    (overdue ? "Overdue - " : "Due ") + fmtShortDate(task.dueAt)
                )
            );
        }
        if (task.priority && task.priority !== "normal") {
            meta.appendChild(el("span", "deal-task-chip is-priority-" + task.priority, task.priority));
        }
        card.appendChild(meta);

        if (flags.isClient || flags.isDeveloper || flags.isAdmin) {
            var advance = TASK_ADVANCE[task.status] || TASK_ADVANCE.todo;
            var actions = el("div", "deal-task-card-actions");
            var btn = el("button", "deal-mini-btn" + (advance.primary ? " is-primary" : ""), advance.label);
            btn.type = "button";
            btn.setAttribute("data-task-advance", "");
            btn.setAttribute("data-next", advance.next);
            actions.appendChild(btn);
            card.appendChild(actions);
        }
        return card;
    }

    function renderTaskBoard() {
        var board = root.querySelector("[data-task-board]");
        if (!board) return;
        board.textContent = "";
        TASK_COLUMNS.forEach(function (column) {
            var items = state.tasks.filter(function (task) {
                return (task.status || "todo") === column.key;
            });
            var col = el("div", "deal-task-col");
            col.setAttribute("data-task-col", column.key);
            var head = el("div", "deal-task-col-head");
            head.appendChild(el("b", null, column.label));
            var count = el("i", null, String(items.length));
            count.setAttribute("data-task-col-count", "");
            head.appendChild(count);
            col.appendChild(head);
            var list = el("div", "deal-task-col-list");
            list.setAttribute("data-task-col-list", column.key);
            if (items.length) {
                items.forEach(function (task) {
                    list.appendChild(buildTaskCard(task));
                });
            } else {
                list.appendChild(el("div", "deal-task-col-empty", "Nothing here yet"));
            }
            col.appendChild(list);
            board.appendChild(col);
        });
        updateTaskProgress();
    }

    function updateTaskProgress() {
        var done = state.tasks.filter(function (task) {
            return task.status === "done";
        }).length;
        var label = done + "/" + state.tasks.length;
        var chip = root.querySelector("[data-task-progress]");
        if (chip) chip.textContent = label + " done";
        var badge = root.querySelector("[data-task-count]");
        if (badge) badge.textContent = label;
    }

    function upsertTask(task) {
        if (!task || !task.id) return;
        var index = state.tasks.findIndex(function (item) {
            return item.id === task.id;
        });
        if (index >= 0) state.tasks[index] = task;
        else state.tasks.push(task);
        renderTaskBoard();
    }

    function submitTaskForm(form) {
        var title = form.querySelector("[data-tb-title]");
        var desc = form.querySelector("[data-tb-desc]");
        var assignee = form.querySelector("[data-tb-assignee]");
        var due = form.querySelector("[data-tb-due]");
        var cleanTitle = title && title.value ? title.value.trim() : "";
        if (!cleanTitle) {
            toast("Task title required", "Give the task a short name first.", "error");
            return;
        }
        var submit = form.querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        requestJson("POST", TASKS_URL, {
            title: cleanTitle,
            description: desc && desc.value ? desc.value.trim() : "",
            assignee: assignee ? assignee.value : "both",
            dueAt: due && due.value ? due.value : "",
        })
            .then(function (data) {
                if (data && data.success && data.task) {
                    upsertTask(data.task);
                    form.reset();
                    toast("Task added", data.task.title, "info");
                } else {
                    toast("Could not add task", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not add task", "Check your connection and try again.", "error");
            })
            .then(function () {
                if (submit) submit.disabled = false;
            });
    }

    function advanceTask(taskId, next, btn) {
        btn.disabled = true;
        requestJson("PATCH", TASKS_URL, { taskId: taskId, status: next })
            .then(function (data) {
                if (data && data.success && data.task) {
                    upsertTask(data.task);
                } else {
                    toast("Could not update task", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not update task", "Check your connection and try again.", "error");
            })
            .then(function () {
                btn.disabled = false;
            });
    }

    /* Permanent, shared, and previously one un-guarded click. The equivalent
       control in workspace-tasks.js already confirms; this surface was the
       outlier. Native confirm() is banned product-wide, so route through
       VinDialog and fall back to proceeding only when it is unavailable. */
    function confirmDestructive(options) {
        var dialog = window.VinDialog;
        if (!dialog || typeof dialog.confirm !== "function") {
            return Promise.resolve(true);
        }
        return dialog.confirm(options);
    }

    function deleteTask(taskId, btn) {
        var task = null;
        for (var i = 0; i < state.tasks.length; i++) {
            if (state.tasks[i].id === taskId) task = state.tasks[i];
        }
        confirmDestructive({
            title: task && task.title ? 'Delete "' + task.title + '"?' : "Delete this task?",
            body: "The task is removed for everyone in this deal. This cannot be undone.",
            confirmLabel: "Delete task",
            danger: true,
        }).then(function (ok) {
            if (!ok) return;
            deleteTaskConfirmed(taskId, btn);
        });
    }

    function deleteTaskConfirmed(taskId, btn) {
        btn.disabled = true;
        requestJson("DELETE", TASKS_URL, { taskId: taskId })
            .then(function (data) {
                if (data && data.success) {
                    state.tasks = state.tasks.filter(function (task) {
                        return task.id !== taskId;
                    });
                    renderTaskBoard();
                    toast("Task deleted", "", "info");
                } else {
                    toast("Could not delete task", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not delete task", "Check your connection and try again.", "error");
            })
            .then(function () {
                btn.disabled = false;
            });
    }

    /* ---------- milestones ---------- */

    function amountLabel(milestone) {
        if (milestone.amountRobux) {
            return Number(milestone.amountRobux).toLocaleString("en-US") + " Robux";
        }
        if (milestone.amountUsd != null) {
            return "$" + Number(milestone.amountUsd).toLocaleString("en-US");
        }
        return "Amount TBD";
    }

    function finalMilestoneId() {
        if (!state.milestones.length) return null;
        var flagged = state.milestones.find(function (milestone) {
            return milestone.isFinalDelivery;
        });
        return flagged ? flagged.id : state.milestones[state.milestones.length - 1].id;
    }

    function buildTimeline(milestone) {
        var beyondFunded = ["SUBMITTED", "IN_REVIEW", "RELEASED"].indexOf(milestone.status) >= 0;
        var steps = [
            { label: "Funded", date: fmtShortDate(milestone.fundedAt), done: Boolean(milestone.fundedAt) || beyondFunded },
            { label: "Submitted", date: fmtShortDate(milestone.submittedAt), done: Boolean(milestone.submittedAt) },
            milestone.reviewOutcome === "approved"
                ? { label: "Approved", date: fmtShortDate(milestone.reviewedAt), done: true, tone: "ok" }
                : milestone.reviewOutcome === "needs_work"
                  ? { label: "Changes requested", date: fmtShortDate(milestone.reviewedAt), done: true, tone: "warn" }
                  : { label: "Review", date: "", done: false },
            { label: "Released", date: fmtShortDate(milestone.releasedAt), done: milestone.status === "RELEASED" },
        ];
        var firstPending = -1;
        steps.some(function (step, index) {
            if (!step.done) {
                firstPending = index;
                return true;
            }
            return false;
        });
        var list = el("ol", "deal-ms-timeline");
        steps.forEach(function (step, index) {
            var stepState = step.done
                ? "is-done"
                : index === firstPending && milestone.status !== "CANCELLED"
                  ? "is-current"
                  : "is-pending";
            var item = el("li", "deal-ms-step " + stepState + (step.tone ? " is-" + step.tone : ""));
            item.appendChild(el("b", null, step.label));
            if (step.date) item.appendChild(el("span", null, step.date));
            list.appendChild(item);
        });
        return list;
    }

    function buildQuote(labelText, bodyText, href, extraClass) {
        var quote = el("blockquote", "deal-ms-quote " + extraClass);
        quote.appendChild(el("span", null, labelText));
        if (bodyText) quote.appendChild(el("p", null, bodyText));
        if (href) {
            var link = el("a", null, "Open delivery link");
            link.href = href;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            quote.appendChild(link);
        }
        return quote;
    }

    function buildInlineForm(kind) {
        var form = el("form", "deal-ms-inline-form");
        form.hidden = true;
        if (kind === "submit") {
            form.setAttribute("data-ms-submit-form", "");
            var note = el("textarea");
            note.setAttribute("data-ms-note", "");
            note.rows = 3;
            note.maxLength = 2000;
            note.placeholder = "What did you deliver? Where should the client look first?";
            form.appendChild(note);
            var url = el("input");
            url.setAttribute("data-ms-url", "");
            url.type = "url";
            url.maxLength = 500;
            url.placeholder = "Delivery link (optional)";
            form.appendChild(url);
        } else {
            form.setAttribute("data-ms-review-form", "");
            var comment = el("textarea");
            comment.setAttribute("data-ms-comment", "");
            comment.rows = 3;
            comment.maxLength = 2000;
            comment.required = true;
            comment.placeholder = "What needs work before you can approve this?";
            form.appendChild(comment);
        }
        var actions = el("div", "deal-ms-inline-actions");
        var cancel = el("button", "deal-mini-btn", "Cancel");
        cancel.type = "button";
        cancel.setAttribute("data-ms-cancel-form", "");
        actions.appendChild(cancel);
        var send = el(
            "button",
            kind === "submit" ? "deal-mini-btn is-primary" : "deal-mini-btn is-danger",
            kind === "submit" ? "Submit for review" : "Request changes"
        );
        send.type = "submit";
        actions.appendChild(send);
        form.appendChild(actions);
        return form;
    }

    function buildMilestoneCard(milestone, isFinal, releasedMilestones) {
        var card = el("article", "deal-milestone deal-ms-card" + (isFinal ? " is-final" : ""));
        card.setAttribute("data-ms-card", "");
        card.setAttribute("data-ms-id", milestone.id || "");
        card.setAttribute("data-ms-status", milestone.status || "PENDING");

        var head = el("div", "deal-milestone-head");
        head.appendChild(
            el(
                "span",
                "deal-milestone-index" + (isFinal ? " is-final" : ""),
                isFinal ? "★" : String((milestone.orderIndex || 0) + 1)
            )
        );
        var copy = el("div", "deal-milestone-copy");
        var title = el("strong", null, milestone.title || "Milestone");
        if (isFinal) {
            title.appendChild(document.createTextNode(" "));
            title.appendChild(el("span", "deal-ms-final-tag", "Final delivery"));
        }
        copy.appendChild(title);
        if (milestone.description) copy.appendChild(el("p", null, milestone.description));
        head.appendChild(copy);
        var pill = el(
            "span",
            "deal-milestone-status",
            milestone.statusLabel || STATUS_LABELS[milestone.status] || milestone.status
        );
        pill.setAttribute("data-status", milestone.status || "PENDING");
        head.appendChild(pill);
        card.appendChild(head);

        card.appendChild(buildTimeline(milestone));

        if (milestone.submissionNote || milestone.submissionUrl) {
            card.appendChild(
                buildQuote(
                    "Delivery note" + (milestone.submittedAt ? " - " + fmtShortDate(milestone.submittedAt) : ""),
                    milestone.submissionNote || "",
                    milestone.submissionUrl || "",
                    "is-submission"
                )
            );
        }
        if (milestone.reviewComment) {
            var needsWork = milestone.reviewOutcome === "needs_work";
            card.appendChild(
                buildQuote(
                    (needsWork ? "Client review - needs work" : "Client review") +
                        (milestone.reviewedAt ? " - " + fmtShortDate(milestone.reviewedAt) : ""),
                    milestone.reviewComment,
                    "",
                    "is-review" + (needsWork ? " is-needs-work" : "")
                )
            );
        }

        var foot = el("div", "deal-milestone-foot");
        foot.appendChild(el("span", "deal-milestone-amount", amountLabel(milestone)));
        foot.appendChild(
            el(
                "span",
                "deal-milestone-due",
                milestone.dueAt ? "Due " + new Date(milestone.dueAt).toLocaleDateString("en-US") : "No due date"
            )
        );
        var actions = el("div", "deal-milestone-actions");
        actions.setAttribute("data-ms-actions", "");
        var status = milestone.status || "PENDING";
        var dealFlowCase = Boolean(state.dealStage);
        if (!dealFlowCase && status === "PENDING" && (flags.isClient || flags.isAdmin)) {
            actions.appendChild(msActionButton("Fund escrow", "deal-mini-btn is-primary", "data-ms-transition", "FUNDED"));
        }
        if (!dealFlowCase && status === "FUNDED" && (flags.isDeveloper || flags.isAdmin)) {
            actions.appendChild(msActionButton("Submit for review", "deal-mini-btn is-primary", "data-ms-open-submit", ""));
        }
        if (!dealFlowCase && (status === "SUBMITTED" || status === "IN_REVIEW") && (flags.isClient || flags.isAdmin)) {
            actions.appendChild(msActionButton("Approve & release", "deal-mini-btn is-primary", "data-ms-approve", ""));
            actions.appendChild(msActionButton("Request changes", "deal-mini-btn", "data-ms-open-review", ""));
        }
        if (flags.isAdmin && status !== "RELEASED" && status !== "CANCELLED") {
            actions.appendChild(msActionButton("Cancel", "deal-mini-btn is-danger", "data-ms-transition", "CANCELLED"));
        }
        foot.appendChild(actions);
        card.appendChild(foot);

        if (status === "FUNDED" && (flags.isDeveloper || flags.isAdmin)) {
            card.appendChild(buildInlineForm("submit"));
        }
        if ((status === "SUBMITTED" || status === "IN_REVIEW") && (flags.isClient || flags.isAdmin)) {
            card.appendChild(buildInlineForm("review"));
        }

        if (isFinal) {
            var summary = el("div", "deal-ms-final-summary");
            summary.appendChild(el("span", "deal-ms-final-summary-label", "Released so far"));
            if (releasedMilestones.length) {
                var list = el("ul");
                releasedMilestones.forEach(function (released) {
                    var item = el("li");
                    item.appendChild(el("b", null, released.title));
                    item.appendChild(
                        el(
                            "span",
                            null,
                            amountLabel(released) +
                                (released.releasedAt ? " - " + fmtShortDate(released.releasedAt) : "")
                        )
                    );
                    list.appendChild(item);
                });
                summary.appendChild(list);
            } else {
                summary.appendChild(
                    el(
                        "p",
                        null,
                        "No milestones released yet. Everything above must be approved before the final handover."
                    )
                );
            }
            card.appendChild(summary);
        }
        return card;
    }

    function msActionButton(label, className, attr, value) {
        var btn = el("button", className, label);
        btn.type = "button";
        btn.setAttribute(attr, value);
        return btn;
    }

    function renderMilestones() {
        var stack = root.querySelector("[data-ms-stack]");
        if (!stack) return;
        stack.textContent = "";
        if (!state.milestones.length) {
            var empty = el("div", "deal-empty");
            empty.appendChild(el("strong", null, "No milestones yet"));
            empty.appendChild(
                el("span", null, "Break the deal into funded, reviewable steps to protect both sides.")
            );
            stack.appendChild(empty);
        } else {
            var finalId = finalMilestoneId();
            var released = state.milestones.filter(function (milestone) {
                return milestone.status === "RELEASED";
            });
            state.milestones
                .filter(function (milestone) {
                    return milestone.id !== finalId;
                })
                .concat(
                    state.milestones.filter(function (milestone) {
                        return milestone.id === finalId;
                    })
                )
                .forEach(function (milestone) {
                    stack.appendChild(buildMilestoneCard(milestone, milestone.id === finalId, released));
                });
        }
        var releasedCount = state.milestones.filter(function (milestone) {
            return milestone.status === "RELEASED";
        }).length;
        var summary = root.querySelector("[data-ms-summary]");
        if (summary) summary.textContent = releasedCount + "/" + state.milestones.length + " released";
        var badge = root.querySelector('[data-tab="milestones"] i');
        if (badge) badge.textContent = String(state.milestones.length);
    }

    function upsertMilestone(milestone) {
        if (!milestone || !milestone.id) return;
        var index = state.milestones.findIndex(function (item) {
            return item.id === milestone.id;
        });
        if (index >= 0) state.milestones[index] = milestone;
        else state.milestones.push(milestone);
        state.milestones.sort(function (a, b) {
            return (a.orderIndex || 0) - (b.orderIndex || 0);
        });
        renderMilestones();
    }

    function milestoneIdFor(target) {
        var card = target.closest("[data-ms-card]");
        return card ? card.getAttribute("data-ms-id") || "" : "";
    }

    function submitMilestoneCreate(form) {
        var title = form.querySelector("[data-ms2-title]");
        var usd = form.querySelector("[data-ms2-usd]");
        var robux = form.querySelector("[data-ms2-robux]");
        var due = form.querySelector("[data-ms2-due]");
        var isFinal = form.querySelector("[data-ms2-final]");
        var cleanTitle = title && title.value ? title.value.trim() : "";
        if (!cleanTitle) {
            toast("Milestone title required", "Give the milestone a short name first.", "error");
            return;
        }
        var submit = form.querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        requestJson("POST", MILESTONES_URL, {
            title: cleanTitle,
            amountUsd: usd && usd.value ? usd.value : "",
            amountRobux: robux && robux.value ? robux.value : "",
            dueAt: due && due.value ? due.value : "",
            isFinalDelivery: Boolean(isFinal && isFinal.checked),
        })
            .then(function (data) {
                if (data && data.success && data.milestone) {
                    upsertMilestone(data.milestone);
                    form.reset();
                    toast("Milestone added", data.milestone.title, "info");
                } else {
                    toast("Could not add milestone", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not add milestone", "Check your connection and try again.", "error");
            })
            .then(function () {
                if (submit) submit.disabled = false;
            });
    }

    function transitionMilestoneStatus(milestoneId, status, btn) {
        btn.disabled = true;
        requestJson("POST", MS_TRANSITION_URL, { milestoneId: milestoneId, status: status })
            .then(function (data) {
                if (data && data.success && data.milestone) {
                    var existing = state.milestones.find(function (item) {
                        return item.id === milestoneId;
                    });
                    if (existing) {
                        existing.status = data.milestone.status;
                        existing.statusLabel = data.milestone.statusLabel || STATUS_LABELS[data.milestone.status];
                        if (data.milestone.status === "FUNDED" && !existing.fundedAt) {
                            existing.fundedAt = new Date().toISOString();
                        }
                    }
                    renderMilestones();
                    toast("Milestone updated", existing ? existing.title : "", "info");
                } else {
                    toast("Could not update milestone", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not update milestone", "Check your connection and try again.", "error");
            })
            .then(function () {
                btn.disabled = false;
            });
    }

    function sendMilestoneReview(milestoneId, payload, form) {
        var submit = form ? form.querySelector('[type="submit"]') : null;
        if (submit) submit.disabled = true;
        return requestJson("POST", MS_REVIEW_URL, Object.assign({ milestoneId: milestoneId }, payload))
            .then(function (data) {
                if (data && data.success && data.milestone) {
                    upsertMilestone(data.milestone);
                    return data.milestone;
                }
                toast("Could not update milestone", (data && data.error) || "", "error");
                return null;
            })
            .catch(function () {
                toast("Could not update milestone", "Check your connection and try again.", "error");
                return null;
            })
            .then(function (milestone) {
                if (submit) submit.disabled = false;
                return milestone;
            });
    }

    /* ---------- focus workspace ---------- */

    var wsTitle = root.querySelector("[data-ws-title]");
    var wsKind = root.querySelector("[data-ws-kind]");
    var wsBody = root.querySelector("[data-ws-body]");
    var wsSave = root.querySelector("[data-ws-save]");
    var wsDelete = root.querySelector("[data-ws-delete]");
    var wsHint = root.querySelector("[data-ws-hint]");

    function activeDoc() {
        return (
            state.docs.find(function (doc) {
                return doc.id === state.activeDocId;
            }) || null
        );
    }

    function renderDocList() {
        var listEl = root.querySelector("[data-ws-items]");
        if (!listEl) return;
        listEl.textContent = "";
        if (!state.docs.length) {
            var empty = el(
                "div",
                "deal-ws-empty",
                "No documents yet. Start with a note, plan, or design brief."
            );
            empty.setAttribute("data-ws-empty", "");
            listEl.appendChild(empty);
        } else {
            state.docs.forEach(function (doc) {
                var item = el(
                    "button",
                    "deal-ws-item" + (doc.id === state.activeDocId ? " is-active" : "")
                );
                item.type = "button";
                item.setAttribute("data-ws-item", "");
                item.setAttribute("data-doc-id", doc.id);
                item.appendChild(el("strong", null, doc.title || "Untitled"));
                var small = el("small");
                small.appendChild(
                    el("span", "deal-task-chip is-kind-" + (doc.kind || "note"), KIND_LABELS[doc.kind] || "Note")
                );
                small.appendChild(el("span", null, "Updated " + fmtShortDate(doc.updatedAt)));
                item.appendChild(small);
                listEl.appendChild(item);
            });
        }
        var count = root.querySelector("[data-doc-count]");
        if (count) count.textContent = String(state.docs.length);
    }

    function loadEditor(doc, preset) {
        if (!wsTitle || !wsBody || !wsKind) return;
        if (doc) {
            wsTitle.value = doc.title || "";
            wsKind.value = doc.kind || "note";
            wsBody.value = doc.body || "";
            wsBody.placeholder = "Write here…";
            if (wsDelete) wsDelete.hidden = false;
            if (wsHint) wsHint.textContent = "Last saved " + fmtShortDate(doc.updatedAt) + ".";
        } else if (preset) {
            wsTitle.value = preset.title;
            wsKind.value = preset.kind;
            wsBody.value = "";
            wsBody.placeholder = preset.placeholder;
            if (wsDelete) wsDelete.hidden = true;
            if (wsHint) wsHint.textContent = "Unsaved draft, save it to share with the room.";
        } else {
            wsTitle.value = "";
            wsKind.value = "note";
            wsBody.value = "";
            wsBody.placeholder = "Pick a document on the left, or start a new one.";
            if (wsDelete) wsDelete.hidden = true;
            if (wsHint) wsHint.textContent = "Docs are shared with everyone in this deal room.";
        }
    }

    function saveDoc() {
        if (!wsTitle || !wsBody || !wsKind || !wsSave) return;
        var title = wsTitle.value.trim();
        if (!title) {
            toast("Title required", "Give the document a title before saving.", "error");
            return;
        }
        wsSave.disabled = true;
        requestJson("POST", DOCS_URL, {
            id: state.activeDocId || "",
            title: title,
            body: wsBody.value,
            kind: wsKind.value,
        })
            .then(function (data) {
                if (data && data.success && data.doc) {
                    var index = state.docs.findIndex(function (doc) {
                        return doc.id === data.doc.id;
                    });
                    if (index >= 0) state.docs[index] = data.doc;
                    else state.docs.unshift(data.doc);
                    state.activeDocId = data.doc.id;
                    renderDocList();
                    loadEditor(data.doc, null);
                    toast("Document saved", data.doc.title, "info");
                } else {
                    toast("Could not save document", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not save document", "Check your connection and try again.", "error");
            })
            .then(function () {
                wsSave.disabled = false;
            });
    }

    function deleteDoc() {
        var doc = activeDoc();
        if (!doc || !wsDelete) return;
        confirmDestructive({
            title: doc.title ? 'Delete "' + doc.title + '"?' : "Delete this document?",
            body: "The document is removed for everyone in this deal. This cannot be undone.",
            confirmLabel: "Delete document",
            danger: true,
        }).then(function (ok) {
            if (ok) deleteDocConfirmed(doc);
        });
    }

    function deleteDocConfirmed(doc) {
        wsDelete.disabled = true;
        requestJson("DELETE", DOCS_URL, { id: doc.id })
            .then(function (data) {
                if (data && data.success) {
                    state.docs = state.docs.filter(function (item) {
                        return item.id !== doc.id;
                    });
                    state.activeDocId = state.docs.length ? state.docs[0].id : null;
                    renderDocList();
                    loadEditor(activeDoc(), null);
                    toast("Document deleted", doc.title, "info");
                } else {
                    toast("Could not delete document", (data && data.error) || "", "error");
                }
            })
            .catch(function () {
                toast("Could not delete document", "Check your connection and try again.", "error");
            })
            .then(function () {
                wsDelete.disabled = false;
            });
    }

    /* ---------- events ---------- */

    root.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

        var advance = target.closest("[data-task-advance]");
        if (advance) {
            var advanceCard = advance.closest("[data-task-card]");
            if (advanceCard) {
                advanceTask(
                    advanceCard.getAttribute("data-task-id") || "",
                    advance.getAttribute("data-next") || "doing",
                    advance
                );
            }
            return;
        }
        var taskDelete = target.closest("[data-task-delete]");
        if (taskDelete) {
            var deleteCard = taskDelete.closest("[data-task-card]");
            if (deleteCard) deleteTask(deleteCard.getAttribute("data-task-id") || "", taskDelete);
            return;
        }

        var transition = target.closest("[data-ms-transition]");
        if (transition) {
            var transitionId = milestoneIdFor(transition);
            if (transitionId) {
                transitionMilestoneStatus(
                    transitionId,
                    transition.getAttribute("data-ms-transition") || "",
                    transition
                );
            }
            return;
        }
        var openSubmit = target.closest("[data-ms-open-submit]");
        if (openSubmit) {
            var submitCard = openSubmit.closest("[data-ms-card]");
            var submitForm = submitCard ? submitCard.querySelector("[data-ms-submit-form]") : null;
            if (submitForm) {
                submitForm.hidden = !submitForm.hidden;
                if (!submitForm.hidden) {
                    var note = submitForm.querySelector("[data-ms-note]");
                    if (note) note.focus();
                }
            }
            return;
        }
        var openReview = target.closest("[data-ms-open-review]");
        if (openReview) {
            var reviewCard = openReview.closest("[data-ms-card]");
            var reviewForm = reviewCard ? reviewCard.querySelector("[data-ms-review-form]") : null;
            if (reviewForm) {
                reviewForm.hidden = !reviewForm.hidden;
                if (!reviewForm.hidden) {
                    var comment = reviewForm.querySelector("[data-ms-comment]");
                    if (comment) comment.focus();
                }
            }
            return;
        }
        var approve = target.closest("[data-ms-approve]");
        if (approve) {
            var approveId = milestoneIdFor(approve);
            if (approveId) {
                approve.disabled = true;
                sendMilestoneReview(approveId, { action: "approve" }, null).then(function (milestone) {
                    approve.disabled = false;
                    if (milestone) {
                        toast("Milestone approved", "The client approved this milestone.", "info");
                    }
                });
            }
            return;
        }
        var cancelForm = target.closest("[data-ms-cancel-form]");
        if (cancelForm) {
            var inline = cancelForm.closest(".deal-ms-inline-form");
            if (inline) inline.hidden = true;
            return;
        }

        var wsItem = target.closest("[data-ws-item]");
        if (wsItem) {
            state.activeDocId = wsItem.getAttribute("data-doc-id") || null;
            renderDocList();
            loadEditor(activeDoc(), null);
            return;
        }
        var wsNew = target.closest("[data-ws-new]");
        if (wsNew) {
            state.activeDocId = null;
            renderDocList();
            loadEditor(null, DOC_PRESETS[wsNew.getAttribute("data-ws-new")] || DOC_PRESETS.note);
            if (wsTitle) wsTitle.focus();
            return;
        }
        if (target.closest("[data-ws-save]")) {
            saveDoc();
            return;
        }
        if (target.closest("[data-ws-delete]")) {
            deleteDoc();
        }
    });

    root.addEventListener("submit", function (event) {
        var form = event.target;
        if (!form || !form.matches) return;

        if (form.matches("[data-taskboard-form]")) {
            event.preventDefault();
            submitTaskForm(form);
            return;
        }
        if (form.matches("[data-ms-create-form]")) {
            event.preventDefault();
            submitMilestoneCreate(form);
            return;
        }
        if (form.matches("[data-ms-submit-form]")) {
            event.preventDefault();
            var submitId = milestoneIdFor(form);
            var note = form.querySelector("[data-ms-note]");
            var url = form.querySelector("[data-ms-url]");
            if (submitId) {
                sendMilestoneReview(
                    submitId,
                    {
                        action: "submit",
                        note: note && note.value ? note.value.trim() : "",
                        url: url && url.value ? url.value.trim() : "",
                    },
                    form
                ).then(function (milestone) {
                    if (milestone) {
                        toast("Submitted for review", "The client can now approve or request changes.", "info");
                    }
                });
            }
            return;
        }
        if (form.matches("[data-ms-review-form]")) {
            event.preventDefault();
            var reviewId = milestoneIdFor(form);
            var commentField = form.querySelector("[data-ms-comment]");
            var comment = commentField && commentField.value ? commentField.value.trim() : "";
            if (!comment) {
                toast("Comment required", "Tell the developer what needs work first.", "error");
                return;
            }
            if (reviewId) {
                sendMilestoneReview(reviewId, { action: "needs_work", comment: comment }, form).then(
                    function (milestone) {
                        if (milestone) {
                            toast("Sent back for changes", "The milestone is back with the developer.", "info");
                        }
                    }
                );
            }
        }
    });

    if (wsBody) {
        wsBody.addEventListener("input", function () {
            state.dirtyDoc = true;
        });
    }

    // Initial editor fill for the newest doc (list itself is server-rendered).
    loadEditor(activeDoc(), null);
})();
