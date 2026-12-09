document.addEventListener("DOMContentLoaded", function () {
    const escapeHtml = (value) =>
        String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

    const seedNode = document.getElementById("staff-apply-seed");
    let seed = {};
    try {
        seed = seedNode ? JSON.parse(seedNode.textContent || "{}") : {};
    } catch {
        seed = {};
    }
    const guildId = seed.guildId || "";
    const guildName = seed.guildName || "";
    const memberGuilds = Array.isArray(seed.memberGuilds) ? seed.memberGuilds : [];
    const memberGuildIds = new Set(memberGuilds.map((guild) => guild.id));
    const departmentLabels =
        seed.departmentLabels && typeof seed.departmentLabels === "object"
            ? seed.departmentLabels
            : {};
    const departmentMonograms =
        seed.departmentMonograms && typeof seed.departmentMonograms === "object"
            ? seed.departmentMonograms
            : {};
    const departmentIcons =
        seed.departmentIcons && typeof seed.departmentIcons === "object"
            ? seed.departmentIcons
            : {};

    const departmentSelect = document.getElementById("staff-apply-department");
    const questionsRoot = document.getElementById("staff-apply-questions");
    const form = document.getElementById("staff-apply-form");
    const statusEl = document.getElementById("staff-apply-status");
    const shell = document.querySelector(".staff-apply-shell");
    const contextTitle = document.querySelector("[data-apply-context-title]");
    const monogram = document.querySelector("[data-apply-monogram]");
    const formTitle = document.querySelector("[data-apply-form-title]");
    const formDescription = document.querySelector("[data-apply-form-description]");
    const announcement = document.querySelector("[data-apply-announcement]");
    const announcementTitle = document.querySelector("[data-apply-announcement-title]");
    const announcementMessage = document.querySelector("[data-apply-announcement-message]");
    const progressLabel = document.querySelector("[data-apply-progress-label]");
    const progressCount = document.querySelector("[data-apply-progress-count]");
    const progressBar = document.querySelector("[data-apply-progress-bar]");

    const getDepartmentLabel = (department) =>
        departmentLabels[department] || department || "Application";

    const syncDepartmentChrome = (department, formPayload) => {
        const label = getDepartmentLabel(department);
        if (shell) shell.setAttribute("data-department", department || "");
        if (contextTitle) contextTitle.textContent = label;
        if (monogram) {
            const icon = departmentIcons[department];
            if (icon) {
                monogram.innerHTML =
                    '<img src="' + escapeHtml(icon) + '" alt="" />';
            } else {
                monogram.textContent = departmentMonograms[department] || "AP";
            }
        }
        if (formTitle) formTitle.textContent = formPayload?.title || label;
        if (formDescription) {
            formDescription.textContent =
                formPayload?.description ||
                "Answer the current department prompts with clear, reviewable detail.";
        }
        const publicTitle = formPayload ? label + " applications are open" : "";
        const publicMessage = formPayload?.description || "";
        if (announcement && (publicTitle || publicMessage)) {
            announcement.removeAttribute("hidden");
            if (announcementTitle) announcementTitle.textContent = publicTitle;
            if (announcementMessage) announcementMessage.textContent = publicMessage;
        } else if (announcement) {
            announcement.setAttribute("hidden", "true");
            if (announcementTitle) announcementTitle.textContent = "";
            if (announcementMessage) announcementMessage.textContent = "";
        }
    };

    const isAnswered = (input) => {
        if (input.tagName === "SELECT" && input.multiple) {
            return Array.from(input.selectedOptions || []).length > 0;
        }
        return String(input.value || "").trim().length > 0;
    };

    // Live progress: recounts answered prompts on every keystroke so the bar
    // reflects real completion instead of a fixed percentage.
    const updateProgress = () => {
        const inputs = questionsRoot
            ? Array.from(questionsRoot.querySelectorAll("[data-question-id]"))
            : [];
        const total = inputs.length;
        const answered = inputs.filter(isAnswered).length;
        if (progressLabel) {
            progressLabel.textContent = !total
                ? "No prompts"
                : answered >= total
                ? "Ready to submit"
                : "In progress";
        }
        if (progressCount) {
            progressCount.textContent = !total
                ? "0 questions"
                : answered + " of " + total + " answered";
        }
        if (progressBar) {
            progressBar.style.width = total
                ? Math.round((answered / total) * 100) + "%"
                : "0%";
        }
    };

    const setStatus = (message, tone = "neutral") => {
        if (!statusEl) return;
        statusEl.textContent = message || "";
        statusEl.style.display = message ? "block" : "none";
        statusEl.style.color =
            tone === "error" ? "#f28b82" : tone === "success" ? "#52ce96" : "#aeb6cf";
    };

    const setSuccessStatus = (message) => {
        if (!statusEl) return;
        statusEl.innerHTML =
            escapeHtml(message || "Application submitted.") +
            ' <a href="/profile/applications" style="color:inherit;text-decoration:underline;">Track it in My applications</a>.';
        statusEl.style.display = "block";
        statusEl.style.color = "#52ce96";
    };

    const renderQuestions = (questions) => {
        if (!questionsRoot) return;
        if (!questions.length) {
            questionsRoot.innerHTML =
                '<p class="subtle">No questions are configured for this department.</p>';
            return;
        }
        questionsRoot.innerHTML = questions
            .map((question) => {
                const required = question.required ? "required" : "";
                const label = escapeHtml(question.label || question.id);
                const help = question.help ? `<p class="subtle">${escapeHtml(question.help)}</p>` : "";
                const placeholder = escapeHtml(question.placeholder || "");
                let field = "";

                if (question.type === "textarea") {
                    field = `<textarea data-question-id="${escapeHtml(
                        question.id
                    )}" rows="4" ${required} placeholder="${placeholder}"></textarea>`;
                } else if (question.type === "select") {
                    const options = Array.isArray(question.options)
                        ? question.options
                        : [];
                    // The empty first option keeps required-validation honest:
                    // without it the browser preselects the first choice and a
                    // "required" select can never fail (and untouched selects
                    // would count as answered).
                    field = `<select data-question-id="${escapeHtml(question.id)}" ${required}>
                        <option value="">Choose an option…</option>
                        ${options
                            .map(
                                (option) =>
                                    `<option value="${escapeHtml(option)}">${escapeHtml(
                                        option
                                    )}</option>`
                            )
                            .join("")}
                    </select>`;
                } else if (question.type === "multiselect") {
                    const options = Array.isArray(question.options)
                        ? question.options
                        : [];
                    field = `<select data-question-id="${escapeHtml(
                        question.id
                    )}" multiple ${required}>
                        ${options
                            .map(
                                (option) =>
                                    `<option value="${escapeHtml(option)}">${escapeHtml(
                                        option
                                    )}</option>`
                            )
                            .join("")}
                    </select>`;
                } else {
                    const inputType = question.type === "url" ? "url" : "text";
                    const numberAttrs =
                        question.type === "number"
                            ? ' inputmode="decimal" autocomplete="off"'
                            : "";
                    field = `<input type="${inputType}" data-question-id="${escapeHtml(
                        question.id
                    )}"${numberAttrs} ${required} placeholder="${placeholder}" />`;
                }

                return `
                    <div class="apply-question">
                        <label>${label}${question.required ? " *" : ""}</label>
                        ${help}
                        ${field}
                    </div>
                `;
            })
            .join("");
    };

    // Sequence token: rapid department switches can resolve out of order,
    // and a stale response must never overwrite the newer department's form.
    let loadSequence = 0;
    const loadForm = async (department) => {
        if (!department) return;
        const requestId = ++loadSequence;
        setStatus("Loading form…", "neutral");
        try {
            const response = await fetch(
                "/api/staff/applications/public?department=" +
                    encodeURIComponent(department) +
                    "&guildId=" +
                    encodeURIComponent(guildId)
            );
            const payload = await response.json();
            if (requestId !== loadSequence) return;
            if (!response.ok) {
                throw new Error(payload.error || "Unable to load form.");
            }
            const questions = Array.isArray(payload.form?.questions)
                ? payload.form.questions
                : [];
            syncDepartmentChrome(department, payload.form);
            renderQuestions(questions);
            updateProgress();
            setStatus("", "neutral");
        } catch (error) {
            if (requestId !== loadSequence) return;
            renderQuestions([]);
            syncDepartmentChrome(department, null);
            updateProgress();
            setStatus(error?.message || "Unable to load form.", "error");
        }
    };

    questionsRoot?.addEventListener("input", updateProgress);
    questionsRoot?.addEventListener("change", updateProgress);

    departmentSelect?.addEventListener("change", () => {
        const department = departmentSelect.value;
        loadForm(department);
    });

    let submitting = false;
    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting) return;
        if (!departmentSelect) return;
        if (form && typeof form.reportValidity === "function" && !form.reportValidity()) {
            return;
        }
        if (guildId && !memberGuildIds.has(guildId) && memberGuilds.length) {
            const fallback = memberGuilds[0];
            const message =
                "You are not in " +
                (guildName || "this guild") +
                ". Would you like to apply in " +
                fallback.name +
                " instead?";
            const confirmed = await window.VinDialog.confirm({
                title: "Apply in a different guild?",
                body: message,
                confirmLabel: "Switch guild",
            });
            if (confirmed) {
                const url = new URL(window.location.href);
                url.searchParams.set("guild", fallback.id);
                window.location.href = url.toString();
                return;
            }
        }
        const department = departmentSelect.value;
        const responses = {};
        const inputs = questionsRoot
            ? Array.from(
                  questionsRoot.querySelectorAll("[data-question-id]")
              )
            : [];

        inputs.forEach((input) => {
            const id = input.getAttribute("data-question-id");
            if (!id) return;
            if (input.tagName === "SELECT" && input.multiple) {
                const selected = Array.from(input.selectedOptions || []).map(
                    (opt) => opt.value
                );
                responses[id] = selected;
                return;
            }
            responses[id] = input.value;
        });

        setStatus("Submitting application…", "neutral");
        const submitButton = form.querySelector('button[type="submit"]');
        submitting = true;
        submitButton?.setAttribute("disabled", "true");
        try {
            const response = await fetch("/api/staff/applications/submit", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    departmentKey: department,
                    responses,
                    guildId,
                }),
            });
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || "Unable to submit application.");
            }
            form.reset();
            // Reload the form first, loadForm clears the status line, and the
            // confirmation (with its My applications link) must survive it.
            // The progress header resets with the fresh form; the green status
            // line below is the submission confirmation.
            await loadForm(department);
            setSuccessStatus(
                payload.message || "Application submitted. You will hear back soon."
            );
        } catch (error) {
            setStatus(error?.message || "Unable to submit application.", "error");
        } finally {
            submitting = false;
            submitButton?.removeAttribute("disabled");
        }
    });

    const initialDepartment =
        seed.defaultDepartment || (departmentSelect ? departmentSelect.value : "");
    if (departmentSelect && initialDepartment) {
        if (departmentSelect.value !== initialDepartment) {
            departmentSelect.value = initialDepartment;
            // The custom dropdown (data-select-panel) mirrors this select and
            // only re-syncs on events. Without this dispatch it keeps showing
            // whichever option was first, which is how "Moderation" pages
            // ended up displaying an Administration picker.
            departmentSelect.dispatchEvent(new Event("input", { bubbles: true }));
        }
        syncDepartmentChrome(initialDepartment, null);
        loadForm(initialDepartment);
    }
});
