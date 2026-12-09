document.addEventListener("DOMContentLoaded", function () {
    const escapeHtml = (value) =>
        String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

    const seedNode = document.getElementById("staff-app-seed");
    let seed = {};
    try {
        seed = seedNode ? JSON.parse(seedNode.textContent || "{}") : {};
    } catch {
        seed = {};
    }

    const qs = (sel) => document.querySelector(sel);
    const qsa = (sel) => Array.from(document.querySelectorAll(sel));
    const cssEscape = (value) =>
        window.CSS && typeof window.CSS.escape === "function"
            ? window.CSS.escape(value)
            : String(value).replace(/["\\]/g, "\\$&");

    const guildSelect = qs("#staff-apps-guild");
    const departmentSelect = qs("#staff-apps-department");
    const board = qs("#staff-applications-board");
    const applicationsSummary = qs("[data-apps-summary]");
    const panel = qs(".staff-apps-panel");
    const form = qs("#staff-app-form");
    const formStatus = qs("#staff-app-form-status");
    const questionsRoot = qs("#staff-app-questions");
    const pageTabsRoot = qs("#staff-app-page-tabs");
    const addPageButton = qs("#staff-app-add-page");
    const builderPreview = qs("#staff-app-builder-preview");
    const exportButton = qs("#staff-app-export");
    const exportStatus = qs("#staff-app-export-status");

    const drawer = qs("#ats-drawer");
    const drawerPanel = drawer ? drawer.querySelector(".ats-drawer__panel") : null;
    const drawerEyebrow = qs("[data-drawer-eyebrow]");
    const drawerTitle = qs("[data-drawer-title]");
    const drawerMeta = qs("[data-drawer-meta]");
    const drawerControls = qs("[data-drawer-controls]");
    const drawerDenyPanel = qs("[data-drawer-deny]");
    const drawerDenyMessage = qs("[data-drawer-deny-message]");
    const drawerResponses = qs("[data-drawer-responses]");
    const drawerNotes = qs("[data-drawer-notes]");
    const drawerNoteForm = qs("[data-drawer-note-form]");
    const drawerNoteInput = qs("[data-drawer-note-input]");
    const drawerTimeline = qs("[data-drawer-timeline]");
    const drawerStatus = qs("[data-drawer-status]");

    const urlParams = new URLSearchParams(window.location.search);
    const requestedDepartment = urlParams.get("department") || "";
    const focusApplicationId = urlParams.get("applicationId") || "";

    const departmentAccents =
        seed.departmentAccents && typeof seed.departmentAccents === "object"
            ? seed.departmentAccents
            : {};

    const state = {
        guild:
            seed.defaultGuild ||
            (Array.isArray(seed.guilds) && seed.guilds[0]?.id) ||
            "",
        department:
            requestedDepartment ||
            seed.defaultDepartment ||
            (Array.isArray(seed.departments) && seed.departments[0]?.key) ||
            "",
        viewerId: seed.viewerId || "",
        rows: [],
        drawerId: "",
        questions: [],
        currentPage: 1,
        focusId: focusApplicationId,
    };

    if (guildSelect && state.guild) {
        guildSelect.value = state.guild;
    }
    if (departmentSelect && state.department) {
        departmentSelect.value = state.department;
    }

    const departmentLabel = (key) => {
        const found = (Array.isArray(seed.departments) ? seed.departments : []).find(
            (dept) => dept.key === key
        );
        return found ? found.label : key;
    };

    const syncAccent = () => {
        const accent = departmentAccents[state.department] || "#7e9cff";
        panel?.style.setProperty("--careers-accent", accent);
        drawerPanel?.style.setProperty("--careers-accent", accent);
        drawer?.style.setProperty("--careers-accent", accent);
    };
    syncAccent();

    const setStatus = (element, message, tone = "neutral") => {
        if (!element) return;
        element.textContent = message || "";
        element.style.display = message ? "block" : "none";
        element.style.color =
            tone === "error" ? "#f04848" : tone === "success" ? "#4ecb91" : "#cfd6ff";
    };

    const setDrawerStatus = (message, tone = "neutral") => {
        if (!drawerStatus) return;
        drawerStatus.textContent = message || "";
        drawerStatus.hidden = !message;
        drawerStatus.style.color =
            tone === "error" ? "#f04848" : tone === "success" ? "#4ecb91" : "#cfd6ff";
    };

    const getFieldValue = (formEl, name) => {
        if (!formEl) return "";
        const field = formEl.querySelector(`[name="${name}"]`);
        if (!field || !("value" in field)) return "";
        return field.value ?? "";
    };
    const setFieldValue = (formEl, name, value) => {
        if (!formEl) return;
        const field = formEl.querySelector(`[name="${name}"]`);
        if (!field || !("value" in field)) return;
        field.value = value ?? "";
    };

    const relativeAge = (value) => {
        const time = new Date(value).getTime();
        if (!Number.isFinite(time)) return "";
        const diff = Date.now() - time;
        const minutes = Math.floor(diff / 60000);
        if (minutes < 1) return "just now";
        if (minutes < 60) return minutes + "m ago";
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return hours + "h ago";
        const days = Math.floor(hours / 24);
        if (days < 30) return days + "d ago";
        const months = Math.floor(days / 30);
        return months + "mo ago";
    };

    const UNDECIDED = new Set(["Pending", "UnderReview", "Interview"]);
    const isUndecided = (status) => UNDECIDED.has(String(status || ""));

    const initCenterTabs = () => {
        const tabs = qsa("[data-center-tab]");
        const centers = qsa("[data-center]");
        if (!tabs.length || !centers.length) return;
        const isValid = (id) =>
            id && centers.some((center) => center.getAttribute("data-center") === id);
        const readHash = () => {
            const raw = window.location.hash.replace("#", "");
            return raw.startsWith("center-") ? raw.slice("center-".length) : "";
        };
        const stored = (() => {
            try {
                return window.localStorage.getItem("staff-apps-center") || "";
            } catch {
                return "";
            }
        })();
        const defaultId = centers[0].getAttribute("data-center") || "";
        const initial = isValid(readHash())
            ? readHash()
            : isValid(stored)
            ? stored
            : defaultId;

        const setActive = (id, updateHash) => {
            if (!isValid(id)) return;
            centers.forEach((center) => {
                const active = center.getAttribute("data-center") === id;
                center.classList.toggle("is-active", active);
                center.setAttribute("aria-hidden", active ? "false" : "true");
            });
            tabs.forEach((tab) => {
                const active = tab.getAttribute("data-center-tab") === id;
                tab.classList.toggle("is-active", active);
                tab.setAttribute("aria-selected", active ? "true" : "false");
            });
            if (updateHash) {
                window.history.replaceState(null, "", "#center-" + id);
            }
            try {
                window.localStorage.setItem("staff-apps-center", id);
            } catch {
                /* no-op */
            }
        };

        tabs.forEach((tab) => {
            tab.addEventListener("click", () => {
                const id = tab.getAttribute("data-center-tab") || "";
                setActive(id, true);
            });
        });

        window.addEventListener("hashchange", () => {
            const id = readHash();
            if (isValid(id)) {
                setActive(id, false);
            }
        });

        if (initial) setActive(initial, false);
    };

    /* ------------------------------------------------------------------ */
    /* Pipeline board                                                      */
    /* ------------------------------------------------------------------ */

    const BOARD_COLUMNS = [
        { id: "pending", label: "Pending", statuses: ["Pending"] },
        { id: "review", label: "Under review", statuses: ["UnderReview"] },
        { id: "interview", label: "Interview", statuses: ["Interview"] },
        { id: "decided", label: "Decided", statuses: ["Approved", "Denied"] },
        { id: "withdrawn", label: "Withdrawn", statuses: ["Withdrawn"] },
    ];

    const claimChip = (app) => {
        if (!app.claimedById) {
            return '<span class="ats-chip">Unclaimed</span>';
        }
        const claimedByViewer = state.viewerId && app.claimedById === state.viewerId;
        return (
            '<span class="ats-chip ats-chip--claimed">' +
            (claimedByViewer
                ? "Claimed by you"
                : "Claimed - " + escapeHtml(app.claimedById)) +
            "</span>"
        );
    };

    const renderBoardCard = (app) => {
        const decidedChip =
            app.status === "Approved"
                ? '<span class="ats-chip ats-chip--approved">Approved</span>'
                : app.status === "Denied"
                ? '<span class="ats-chip ats-chip--denied">Denied</span>'
                : "";
        const noteBadge =
            app.noteCount > 0
                ? '<span class="ats-chip">' + escapeHtml(String(app.noteCount)) + " note" +
                  (app.noteCount === 1 ? "" : "s") +
                  "</span>"
                : "";
        return (
            '<button type="button" class="ats-card" data-app-open="' +
            escapeHtml(app.id) +
            '" data-status="' +
            escapeHtml(app.status) +
            '" id="app-' +
            escapeHtml(app.id) +
            '">' +
            '<span class="ats-card__id">' +
            escapeHtml(app.applicantId) +
            "</span>" +
            '<span class="ats-card__meta">' +
            "<span>" +
            escapeHtml(relativeAge(app.createdAt)) +
            "</span>" +
            (decidedChip || claimChip(app)) +
            noteBadge +
            "</span>" +
            "</button>"
        );
    };

    const renderBoard = () => {
        if (!board) return;
        if (!state.rows.length) {
            board.innerHTML =
                '<div class="ats-board-empty"><strong>No applications yet</strong><span class="subtle">Applications land here the moment someone applies to this department.</span></div>';
            return;
        }
        board.innerHTML = BOARD_COLUMNS.map((column) => {
            const rows = state.rows.filter((app) =>
                column.statuses.includes(String(app.status))
            );
            const cards = rows.length
                ? rows.map((app) => renderBoardCard(app)).join("")
                : '<div class="ats-column__empty">Empty</div>';
            return (
                '<div class="ats-column" data-column="' +
                column.id +
                '">' +
                '<div class="ats-column__head"><strong>' +
                escapeHtml(column.label) +
                '</strong><span class="ats-column__count">' +
                rows.length +
                "</span></div>" +
                cards +
                "</div>"
            );
        }).join("");
    };

    const summarize = () => {
        if (!applicationsSummary) return;
        const active = state.rows.filter((app) => isUndecided(app.status)).length;
        applicationsSummary.textContent = state.rows.length
            ? state.rows.length +
              " application(s) - " +
              active +
              " in the active pipeline."
            : "";
    };

    const loadApplications = async () => {
        if (!board || !state.department || !state.guild) return;
        board.setAttribute("aria-busy", "true");
        board.innerHTML =
            '<div class="staff-loading-skeleton u-grid-10" aria-label="Loading applications"><span></span><span></span><span></span></div>';
        try {
            const response = await fetch(
                "/api/staff/applications?department=" +
                    encodeURIComponent(state.department) +
                    "&status=all&limit=200&guildId=" +
                    encodeURIComponent(state.guild)
            );
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || "Failed to load applications.");
            }
            state.rows = Array.isArray(payload.applications)
                ? payload.applications
                : [];
            renderBoard();
            summarize();
            if (state.focusId) {
                const focusId = state.focusId;
                state.focusId = "";
                const row = state.rows.find((app) => app.id === focusId);
                if (row) {
                    openDrawer(focusId);
                    const target = board.querySelector(
                        '[data-app-open="' + cssEscape(focusId) + '"]'
                    );
                    target?.scrollIntoView({ behavior: "smooth", block: "center" });
                }
            }
        } catch (error) {
            board.innerHTML = '<p class="subtle">Unable to load applications.</p>';
            if (applicationsSummary) applicationsSummary.textContent = "";
        } finally {
            board.setAttribute("aria-busy", "false");
        }
    };

    /* ------------------------------------------------------------------ */
    /* Review drawer                                                       */
    /* ------------------------------------------------------------------ */

    const EVENT_LABELS = {
        submitted: "Application submitted",
        claimed: "Claimed for review",
        stage_changed: "Stage changed",
        note_added: "Internal note added",
        approved: "Approved",
        denied: "Denied",
        withdrawn: "Withdrawn by applicant",
        notified: "Applicant notified of decision",
        enrolled: "Enrolled as trial staff",
    };

    const describeEvent = (event) => {
        const label = EVENT_LABELS[event.type] || event.type;
        if (event.type === "stage_changed" && event.data) {
            const from = event.data.from || "?";
            const to = event.data.to || "?";
            return label + ": " + from + " → " + to;
        }
        return label;
    };

    const getDrawerApp = () =>
        state.rows.find((app) => app.id === state.drawerId) || null;

    // Selects rendered after page load (drawer controls, question cards) need
    // an explicit refresh before the custom dropdown enhancement picks them up.
    const refreshSelectPanels = () => {
        if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
            window.VinDevsSelectPanel.refresh();
        }
    };

    const renderDrawerControls = (app) => {
        if (!drawerControls) return;
        if (!isUndecided(app.status)) {
            const outcome =
                app.status === "Approved"
                    ? '<span class="ats-chip ats-chip--approved">Approved</span>'
                    : app.status === "Denied"
                    ? '<span class="ats-chip ats-chip--denied">Denied</span>'
                    : '<span class="ats-chip">Withdrawn</span>';
            const reviewer = app.reviewerId
                ? '<span class="subtle" style="font-size:0.76rem;">Reviewed by ' +
                  escapeHtml(app.reviewerId) +
                  "</span>"
                : "";
            const note = app.reviewerMessage
                ? '<span class="subtle" style="font-size:0.76rem;">“' +
                  escapeHtml(app.reviewerMessage) +
                  "”</span>"
                : "";
            drawerControls.innerHTML = outcome + reviewer + note;
            return;
        }
        const claimedByViewer =
            state.viewerId && app.claimedById === state.viewerId;
        const claimMarkup = claimedByViewer
            ? '<span class="ats-chip ats-chip--claimed">Claimed by you</span>'
            : '<button class="ghost-button" type="button" data-drawer-action="claim">' +
              (app.claimedById ? "Take over claim" : "Claim") +
              "</button>";
        const stageOptions = [
            { value: "Pending", label: "Pending" },
            { value: "UnderReview", label: "Under review" },
            { value: "Interview", label: "Interview" },
        ]
            .map(
                (option) =>
                    '<option value="' +
                    option.value +
                    '"' +
                    (app.status === option.value ? " selected" : "") +
                    ">" +
                    option.label +
                    "</option>"
            )
            .join("");
        drawerControls.innerHTML =
            claimMarkup +
            '<label class="form-label">Stage <select data-drawer-stage data-select-panel>' +
            stageOptions +
            "</select></label>" +
            '<button class="apply-button" type="button" data-drawer-action="approve">Approve</button>' +
            '<button class="button button-danger" type="button" data-drawer-action="deny">Deny…</button>';
        refreshSelectPanels();
    };

    const renderDrawerResponses = (app) => {
        if (!drawerResponses) return;
        const responses =
            app.responses && typeof app.responses === "object" ? app.responses : {};
        // Current form questions give ordering + human labels; answers to
        // deleted questions still render below with their raw ids.
        const labelById = new Map(
            (state.questions || []).map((question) => [
                question.id,
                question.label || question.id,
            ])
        );
        const orderedKeys = (state.questions || [])
            .map((question) => question.id)
            .filter((id) => id in responses);
        const extraKeys = Object.keys(responses).filter(
            (key) => !labelById.has(key)
        );
        const keys = orderedKeys.concat(extraKeys);
        if (!keys.length) {
            drawerResponses.innerHTML =
                '<p class="subtle">No responses recorded.</p>';
            return;
        }
        drawerResponses.innerHTML = keys
            .map((key) => {
                const answer = responses[key];
                const value = Array.isArray(answer)
                    ? answer.map((entry) => String(entry)).join(", ")
                    : answer != null
                    ? String(answer)
                    : "";
                return (
                    '<div class="application-response"><strong>' +
                    escapeHtml(labelById.get(key) || key) +
                    '</strong><div class="subtle">' +
                    escapeHtml(value || "No response") +
                    "</div></div>"
                );
            })
            .join("");
    };

    const renderDrawerNotes = (notes) => {
        if (!drawerNotes) return;
        if (!notes.length) {
            drawerNotes.innerHTML =
                '<p class="subtle">No internal notes yet.</p>';
            return;
        }
        drawerNotes.innerHTML = notes
            .map(
                (note) =>
                    '<div class="ats-note"><div class="ats-note__head"><span>' +
                    escapeHtml(note.authorId) +
                    "</span><span>" +
                    escapeHtml(relativeAge(note.createdAt)) +
                    '</span></div><div class="ats-note__body">' +
                    escapeHtml(note.body) +
                    "</div></div>"
            )
            .join("");
    };

    const renderDrawerTimeline = (events) => {
        if (!drawerTimeline) return;
        if (!events.length) {
            drawerTimeline.innerHTML =
                '<li><strong>No recorded events</strong><span>Older applications may predate the audit trail.</span></li>';
            return;
        }
        drawerTimeline.innerHTML = events
            .map(
                (event) =>
                    "<li><strong>" +
                    escapeHtml(describeEvent(event)) +
                    "</strong><span>" +
                    escapeHtml(
                        new Date(event.createdAt).toLocaleString() +
                            (event.actorId ? " - " + event.actorId : "")
                    ) +
                    "</span></li>"
            )
            .join("");
    };

    const loadDrawerThreads = async () => {
        if (!state.drawerId) return;
        try {
            const response = await fetch(
                "/api/staff/applications/" +
                    encodeURIComponent(state.drawerId) +
                    "/notes"
            );
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || "Failed to load notes.");
            }
            renderDrawerNotes(Array.isArray(payload.notes) ? payload.notes : []);
            renderDrawerTimeline(
                Array.isArray(payload.events) ? payload.events : []
            );
        } catch (error) {
            renderDrawerNotes([]);
            renderDrawerTimeline([]);
        }
    };

    const openDrawer = (applicationId) => {
        if (!drawer) return;
        state.drawerId = applicationId;
        const app = getDrawerApp();
        if (!app) return;
        if (drawerEyebrow) {
            drawerEyebrow.textContent = departmentLabel(app.departmentKey);
        }
        if (drawerTitle) drawerTitle.textContent = app.applicantId;
        if (drawerMeta) {
            drawerMeta.textContent =
                "Submitted " +
                new Date(app.createdAt).toLocaleString() +
                " - " +
                relativeAge(app.createdAt) +
                (app.decisionAt
                    ? " - Decided " + new Date(app.decisionAt).toLocaleString()
                    : "");
        }
        renderDrawerControls(app);
        renderDrawerResponses(app);
        renderDrawerNotes([]);
        renderDrawerTimeline([]);
        if (drawerDenyPanel) drawerDenyPanel.hidden = true;
        if (drawerDenyMessage) drawerDenyMessage.value = "";
        if (drawerNoteForm) {
            drawerNoteForm.hidden = false;
        }
        setDrawerStatus("");
        drawer.hidden = false;
        drawer.setAttribute("aria-hidden", "false");
        document.body.style.overflow = "hidden";
        loadDrawerThreads();
    };

    const closeDrawer = () => {
        if (!drawer) return;
        state.drawerId = "";
        drawer.hidden = true;
        drawer.setAttribute("aria-hidden", "true");
        document.body.style.overflow = "";
    };

    const refreshAfterMutation = async () => {
        const drawerId = state.drawerId;
        await loadApplications();
        if (drawerId) {
            const stillThere = state.rows.find((app) => app.id === drawerId);
            if (stillThere) {
                state.drawerId = drawerId;
                renderDrawerControls(stillThere);
                renderDrawerResponses(stillThere);
                loadDrawerThreads();
            } else {
                closeDrawer();
            }
        }
    };

    const postDrawerAction = async (path, payload) => {
        const response = await fetch(
            "/api/staff/applications/" +
                encodeURIComponent(state.drawerId) +
                "/" +
                path,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload || {}),
            }
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || "Unable to update application.");
        }
        return data;
    };

    board?.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const trigger = target.closest("[data-app-open]");
        if (!trigger) return;
        openDrawer(trigger.getAttribute("data-app-open") || "");
    });

    drawer?.addEventListener("click", async (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest("[data-drawer-close]")) {
            closeDrawer();
            return;
        }
        const actionEl = target.closest("[data-drawer-action]");
        if (!actionEl) return;
        const action = actionEl.getAttribute("data-drawer-action");
        if (!action || !state.drawerId) return;

        if (action === "deny") {
            if (drawerDenyPanel) {
                drawerDenyPanel.hidden = false;
                drawerDenyMessage?.focus();
            }
            return;
        }
        if (action === "cancel-deny") {
            if (drawerDenyPanel) drawerDenyPanel.hidden = true;
            if (drawerDenyMessage) drawerDenyMessage.value = "";
            return;
        }

        try {
            actionEl.setAttribute("disabled", "true");
            if (action === "claim") {
                await postDrawerAction("claim");
                setDrawerStatus("Application claimed.", "success");
            } else if (action === "approve") {
                const outcome = await postDrawerAction("review", {
                    status: "Approved",
                    reviewerMessage: "",
                });
                const enrollment = outcome.enrollment || {};
                setDrawerStatus(
                    enrollment.status === "enrolled"
                        ? "Approved, applicant enrolled as trial staff."
                        : enrollment.status === "already_staffed"
                        ? "Approved, applicant already holds an assignment."
                        : enrollment.status === "failed"
                        ? "Approved, but auto-enrollment failed. Enroll manually."
                        : "Application approved.",
                    enrollment.status === "failed" ? "error" : "success"
                );
            } else if (action === "confirm-deny") {
                const reviewerMessage = String(
                    drawerDenyMessage?.value || ""
                ).trim();
                if (reviewerMessage.length < 8) {
                    setDrawerStatus(
                        "Add a clear reason (at least 8 characters) before denying.",
                        "error"
                    );
                    actionEl.removeAttribute("disabled");
                    return;
                }
                await postDrawerAction("review", {
                    status: "Denied",
                    reviewerMessage,
                });
                setDrawerStatus("Application denied and applicant notified.", "success");
            }
            await refreshAfterMutation();
        } catch (error) {
            setDrawerStatus(
                error?.message || "Unable to update application.",
                "error"
            );
        } finally {
            actionEl.removeAttribute("disabled");
        }
    });

    drawer?.addEventListener("change", async (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (!target.hasAttribute("data-drawer-stage")) return;
        const stage = target.value;
        try {
            await postDrawerAction("stage", { stage });
            setDrawerStatus("Stage updated.", "success");
            await refreshAfterMutation();
        } catch (error) {
            setDrawerStatus(error?.message || "Unable to move stage.", "error");
        }
    });

    drawerNoteForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = String(drawerNoteInput?.value || "").trim();
        if (!body) return;
        if (body.length > 2000) {
            setDrawerStatus("Notes are limited to 2000 characters.", "error");
            return;
        }
        try {
            await postDrawerAction("notes", { body });
            if (drawerNoteInput) drawerNoteInput.value = "";
            setDrawerStatus("Note added.", "success");
            await refreshAfterMutation();
        } catch (error) {
            setDrawerStatus(error?.message || "Unable to add note.", "error");
        }
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && drawer && !drawer.hidden) {
            closeDrawer();
        }
    });

    /* ------------------------------------------------------------------ */
    /* Form builder                                                        */
    /* ------------------------------------------------------------------ */

    const normalizePage = (value) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) && parsed > 0 ? Math.min(8, Math.floor(parsed)) : 1;
    };

    const normalizeQuestions = (questions) =>
        (Array.isArray(questions) ? questions : []).map((question, index) => ({
            id: question?.id || `q_${index + 1}`,
            label: question?.label || `Question ${index + 1}`,
            type: question?.type || "text",
            page: normalizePage(question?.page),
            required: Boolean(question?.required),
            placeholder: question?.placeholder || "",
            help: question?.help || "",
            options: Array.isArray(question?.options) ? question.options : [],
        }));

    const questionTemplates = {
        scenario: {
            label: "How would you handle a realistic situation in this department?",
            type: "textarea",
            required: true,
            help: "Ask for judgement, escalation, communication, and follow-up.",
            placeholder: "Describe the situation, your first action, and when you would involve a lead.",
        },
        availability: {
            label: "Availability and timezone",
            type: "text",
            required: true,
            help: "Ask for recurring weekly coverage, not a one-time estimate.",
            placeholder: "Example: 6-8 hours weekly, GMT+2 evenings",
        },
        proof: {
            label: "Relevant proof, portfolio, references, or examples",
            type: "url",
            required: false,
            help: "Ask for one strong link reviewers can verify.",
            placeholder: "https://...",
        },
        values: {
            label: "What would make you a reliable fit for this team?",
            type: "textarea",
            required: true,
            help: "Look for maturity, consistency, and the limits they understand.",
            placeholder: "Mention how you communicate, learn, and handle mistakes.",
        },
    };

    const TYPE_LABELS = {
        text: "Short response",
        textarea: "Long response",
        select: "Choice",
        multiselect: "Multiple choice",
        url: "Link",
        number: "Number",
    };
    const typeLabel = (type) => TYPE_LABELS[type] || type;
    const typeNeedsOptions = (type) => type === "select" || type === "multiselect";

    const getPageNumbers = () => {
        const pages = state.questions.map((question) => normalizePage(question.page));
        pages.push(state.currentPage || 1);
        return Array.from(new Set(pages)).sort((a, b) => a - b);
    };

    const renderPageTabs = () => {
        if (!pageTabsRoot) return;
        pageTabsRoot.innerHTML = getPageNumbers()
            .map((page) => {
                const count = state.questions.filter(
                    (question) => normalizePage(question.page) === page
                ).length;
                return `<button class="studio-page-tab${
                    page === state.currentPage ? " is-active" : ""
                }" type="button" data-builder-page="${page}" aria-label="Page ${page}, ${count} question${
                    count === 1 ? "" : "s"
                }">Page ${page} <i>${count}</i></button>`;
            })
            .join("");
    };

    const renderQuestionCard = (question, index) => {
        const options = Array.isArray(question.options) ? question.options.join(", ") : "";
        const page = normalizePage(question.page);
        const pagePosition =
            state.questions
                .filter((entry) => normalizePage(entry.page) === page)
                .findIndex((entry) => entry.id === question.id) + 1;
        const showOptions = typeNeedsOptions(question.type);
        return `
            <div class="question-card" data-question-card data-question-id="${escapeHtml(
                question.id
            )}" data-page="${page}" data-hidden-page="${
                page === state.currentPage ? "false" : "true"
            }">
                <div class="question-card__head">
                    <span class="question-card__ord">Page ${page} - Question ${
                        pagePosition || index + 1
                    }</span>
                    <div class="question-actions">
                        <button type="button" data-question-action="up" aria-label="Move question up" title="Move up">↑</button>
                        <button type="button" data-question-action="down" aria-label="Move question down" title="Move down">↓</button>
                        <button type="button" data-question-action="remove" aria-label="Remove question" title="Remove">✕</button>
                    </div>
                </div>
                <label class="question-field">
                    <span>Prompt</span>
                    <input type="text" data-field="label" value="${escapeHtml(
                        question.label || ""
                    )}" placeholder="What do you want to ask?" />
                </label>
                <div class="question-card__row">
                    <label class="question-field">
                        <span>Response type</span>
                        <select data-field="type" data-select-panel>
                            ${["text", "textarea", "select", "multiselect", "url", "number"]
                                .map(
                                    (type) =>
                                        `<option value="${type}" ${
                                            question.type === type ? "selected" : ""
                                        }>${typeLabel(type)}</option>`
                                )
                                .join("")}
                        </select>
                    </label>
                    <label class="question-field">
                        <span>Answer requirement</span>
                        <select data-field="required" data-select-panel>
                            <option value="false" ${
                                question.required ? "" : "selected"
                            }>Optional</option>
                            <option value="true" ${
                                question.required ? "selected" : ""
                            }>Required</option>
                        </select>
                    </label>
                </div>
                <div class="question-card__row">
                    <label class="question-field">
                        <span>Helper text</span>
                        <input type="text" data-field="help" value="${escapeHtml(
                            question.help || ""
                        )}" placeholder="Explain what a useful answer includes" />
                    </label>
                    <label class="question-field">
                        <span>Placeholder</span>
                        <input type="text" data-field="placeholder" value="${escapeHtml(
                            question.placeholder || ""
                        )}" placeholder="Ghost text inside the field" />
                    </label>
                </div>
                <label class="question-field" data-options-field ${showOptions ? "" : "hidden"}>
                    <span>Choices</span>
                    <input type="text" data-field="options" value="${escapeHtml(
                        options
                    )}" placeholder="Comma separated, e.g. Weekdays, Weekends, Both" />
                </label>
                <input type="hidden" data-field="id" value="${escapeHtml(question.id)}" />
            </div>
        `;
    };

    const renderQuestions = (questions) => {
        if (!questionsRoot) return;
        state.questions = normalizeQuestions(questions);
        const pageQuestions = state.questions.filter(
            (question) => normalizePage(question.page) === state.currentPage
        );
        questionsRoot.innerHTML = state.questions.length
            ? state.questions.map((question, index) => renderQuestionCard(question, index)).join("")
            : '<div class="builder-empty">No questions yet. Add one above, applicants see them in this order.</div>';
        if (!pageQuestions.length && state.questions.length) {
            questionsRoot.insertAdjacentHTML(
                "beforeend",
                '<div class="builder-empty" data-page-empty>This page is empty. Add a question above.</div>'
            );
        }
        renderPageTabs();
        refreshSelectPanels();
        schedulePreview();
    };

    const gatherQuestions = () => {
        if (!questionsRoot) return state.questions;
        const cards = Array.from(questionsRoot.querySelectorAll("[data-question-card]"));
        return cards.map((card, index) => {
            const getField = (name) => card.querySelector(`[data-field="${name}"]`);
            const label = getField("label")?.value?.trim() || `Question ${index + 1}`;
            const id = getField("id")?.value?.trim() || `q_${index + 1}`;
            const type = getField("type")?.value || "text";
            const required = getField("required")?.value === "true";
            const placeholder = getField("placeholder")?.value?.trim() || "";
            const help = getField("help")?.value?.trim() || "";
            const options = (getField("options")?.value || "")
                .split(",")
                .map((value) => value.trim())
                .filter(Boolean);
            return {
                id,
                label,
                type,
                page: normalizePage(card.getAttribute("data-page")),
                required,
                placeholder,
                help,
                options,
            };
        });
    };

    const renderBuilderPreview = () => {
        if (!builderPreview || !form) return;
        state.questions = normalizeQuestions(gatherQuestions());
        const title = getFieldValue(form, "title") || "Untitled department application";
        const description =
            getFieldValue(form, "description") ||
            "Add an opening note to set expectations for applicants.";
        const active = getFieldValue(form, "active") === "true";
        const pages = state.questions.length
            ? Array.from(
                  new Set(state.questions.map((question) => normalizePage(question.page)))
              ).sort((a, b) => a - b)
            : [];
        const pagesMarkup = pages.length
            ? pages
                  .map((page) => {
                      const questions = state.questions.filter(
                          (question) => normalizePage(question.page) === page
                      );
                      return `<div class="studio-preview__page">
                            <span class="studio-preview__page-label">Page ${page}</span>
                            ${questions
                                .map(
                                    (question) =>
                                        `<div class="studio-preview__question"><span>${escapeHtml(
                                            question.label
                                        )}${question.required ? " *" : ""}</span><span>${escapeHtml(
                                            typeLabel(question.type)
                                        )}</span></div>`
                                )
                                .join("")}
                        </div>`;
                  })
                  .join("")
            : '<div class="studio-preview__empty">No questions yet. The preview fills in as you add them.</div>';
        builderPreview.innerHTML = `
            <div class="studio-preview__top">
                <span class="studio-preview__badge ${active ? "is-open" : "is-draft"}">${
                    active ? "Open for applications" : "Draft"
                }</span>
                <h4>${escapeHtml(title)}</h4>
                <p>${escapeHtml(description)}</p>
            </div>
            ${pagesMarkup}`;
    };

    // The preview re-renders as the leader types; a short debounce keeps it
    // from thrashing on every keystroke.
    let previewTimer = 0;
    const schedulePreview = () => {
        window.clearTimeout(previewTimer);
        previewTimer = window.setTimeout(renderBuilderPreview, 160);
    };

    const loadForm = async () => {
        if (!state.department || !state.guild || !form) return;
        try {
            const response = await fetch(
                "/api/staff/applications/forms?department=" +
                    encodeURIComponent(state.department) +
                    "&guildId=" +
                    encodeURIComponent(state.guild)
            );
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || "Failed to load form.");
            }
            const formData = payload.form || {};
            setFieldValue(form, "title", formData.title || "");
            setFieldValue(form, "description", formData.description || "");
            setFieldValue(form, "active", formData.active === false ? "false" : "true");
            state.questions = normalizeQuestions(formData.questions);
            state.currentPage = getPageNumbers()[0] || 1;
            renderQuestions(state.questions);
            renderBuilderPreview();
        } catch (error) {
            setStatus(formStatus, "Unable to load form.", "error");
        }
    };

    const handleGuildChange = () => {
        if (!guildSelect) return;
        state.guild = guildSelect.value;
        const url = new URL(window.location.href);
        url.searchParams.set("guild", state.guild);
        window.location.href = url.toString();
    };

    guildSelect?.addEventListener("change", handleGuildChange);
    departmentSelect?.addEventListener("change", () => {
        state.department = departmentSelect.value;
        syncAccent();
        closeDrawer();
        loadForm();
        loadApplications();
    });

    questionsRoot?.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const action = target.getAttribute("data-question-action");
        if (!action) return;
        const card = target.closest("[data-question-card]");
        if (!card) return;
        state.questions = normalizeQuestions(gatherQuestions());
        const id = card.getAttribute("data-question-id") || "";
        const index = state.questions.findIndex((question) => question.id === id);
        if (index < 0) return;

        if (action === "remove") {
            state.questions.splice(index, 1);
            renderQuestions(state.questions);
            return;
        }

        const direction = action === "up" ? -1 : action === "down" ? 1 : 0;
        if (!direction) return;
        const page = normalizePage(state.questions[index].page);
        let swapIndex = index + direction;
        while (
            swapIndex >= 0 &&
            swapIndex < state.questions.length &&
            normalizePage(state.questions[swapIndex].page) !== page
        ) {
            swapIndex += direction;
        }
        if (swapIndex < 0 || swapIndex >= state.questions.length) return;
        const [question] = state.questions.splice(index, 1);
        state.questions.splice(swapIndex, 0, question);
        renderQuestions(state.questions);
    });

    const addQuestionDraft = (draft) => {
        state.questions = normalizeQuestions(gatherQuestions());
        const type = draft.type || "text";
        const id = "q_" + Date.now() + "_" + state.questions.length;
        const labels = {
            textarea: "Describe your response",
            text: "Your answer",
            select: "Choose one option",
        };
        const question = {
            id,
            label: draft.label || labels[type] || "New question",
            type,
            page: state.currentPage,
            required: Boolean(draft.required),
            placeholder: draft.placeholder || "",
            help: draft.help || "",
            options: Array.isArray(draft.options)
                ? draft.options
                : type === "select"
                ? ["Option one", "Option two"]
                : [],
        };
        const lastPageIndex = state.questions.reduce(
            (last, entry, index) =>
                normalizePage(entry.page) === state.currentPage ? index : last,
            -1
        );
        state.questions.splice(lastPageIndex + 1, 0, question);
        renderQuestions(state.questions);
        questionsRoot
            ?.querySelector(`[data-question-id="${cssEscape(id)}"] input[data-field="label"]`)
            ?.focus();
    };

    qsa("[data-add-question-type]").forEach((button) => {
        button.addEventListener("click", () => {
            addQuestionDraft({
                type: button.getAttribute("data-add-question-type") || "text",
                required: false,
            });
        });
    });

    qsa("[data-add-question-template]").forEach((button) => {
        button.addEventListener("click", () => {
            const template = button.getAttribute("data-add-question-template") || "";
            addQuestionDraft(questionTemplates[template] || { type: "text" });
        });
    });

    pageTabsRoot?.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const tab = target.closest("[data-builder-page]");
        if (!tab) return;
        const page = normalizePage(tab.getAttribute("data-builder-page"));
        state.questions = normalizeQuestions(gatherQuestions());
        state.currentPage = page;
        renderQuestions(state.questions);
    });

    addPageButton?.addEventListener("click", () => {
        state.questions = normalizeQuestions(gatherQuestions());
        const pages = getPageNumbers();
        const nextPage = Math.min(8, Math.max(...pages, 0) + 1);
        state.currentPage = nextPage;
        renderQuestions(state.questions);
        renderPageTabs();
    });

    // The choices field only applies to choice questions; flip its
    // visibility as the response type changes.
    questionsRoot?.addEventListener("change", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.getAttribute("data-field") !== "type") return;
        const card = target.closest("[data-question-card]");
        const optionsField = card?.querySelector("[data-options-field]");
        if (optionsField) {
            optionsField.hidden = !typeNeedsOptions(target.value);
        }
    });

    form?.addEventListener("input", schedulePreview);
    form?.addEventListener("change", schedulePreview);

    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!form) return;
        setStatus(formStatus, "Saving...", "neutral");
        const payload = {
            guildId: state.guild,
            departmentKey: state.department,
            title: getFieldValue(form, "title"),
            description: getFieldValue(form, "description"),
            active: getFieldValue(form, "active") === "true",
            questions: gatherQuestions(),
        };
        try {
            const response = await fetch("/api/staff/applications/forms", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.error || "Unable to save form.");
            }
            state.questions = Array.isArray(data.form?.questions)
                ? normalizeQuestions(data.form.questions)
                : payload.questions;
            renderQuestions(state.questions);
            renderBuilderPreview();
            setStatus(
                formStatus,
                payload.active
                    ? "Application saved and open for responses."
                    : "Application saved as a draft.",
                "success"
            );
        } catch (error) {
            setStatus(formStatus, error?.message || "Unable to save form.", "error");
        }
    });

    exportButton?.addEventListener("click", () => {
        if (!state.department) return;
        const statusValue = exportStatus?.value || "all";
        const url =
            "/api/staff/applications/export?department=" +
            encodeURIComponent(state.department) +
            "&status=" +
            encodeURIComponent(statusValue) +
            "&guildId=" +
            encodeURIComponent(state.guild);
        window.open(url, "_blank", "noopener");
    });

    initCenterTabs();
    loadForm();
    loadApplications();
});
