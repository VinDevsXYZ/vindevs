document.addEventListener("DOMContentLoaded", () => {
    const root = document.querySelector("[data-help-community]");
    const detail = document.querySelector("[data-help-detail]");
    const setStatus = (element, text, tone = "") => {
        if (!element) return;
        element.textContent = text;
        if (tone) element.setAttribute("data-tone", tone);
        else element.removeAttribute("data-tone");
    };
    const requestJson = async (url, options) => {
        const response = await fetch(url, {
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            ...options,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "That didn't go through. Check your connection and try again.");
        return data;
    };
    const escapeHtmlClient = (value) =>
        String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    const formatRelativeClient = (value) => {
        const date = new Date(value);
        const minutes = Math.max(1, Math.round((Date.now() - date.getTime()) / 60000));
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.round(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        return `${Math.round(hours / 24)}d ago`;
    };
    const setupNotificationCenters = () => {
        document.querySelectorAll("[data-notification-center]").forEach((center) => {
            const toggle = center.querySelector("[data-notification-toggle]");
            const panel = center.querySelector("[data-notification-panel]");
            const list = center.querySelector("[data-notification-list]");
            const count = center.querySelector("[data-notification-count]");
            const readButton = center.querySelector("[data-notification-read]");
            let loaded = false;
            const renderItems = (data) => {
                if (count) {
                    const unread = Number(data.unread || 0);
                    count.hidden = unread <= 0;
                    count.textContent = String(unread);
                }
                if (!list) return;
                const items = Array.isArray(data.items) ? data.items : [];
                list.innerHTML = items.length
                    ? items
                          .map(
                              (item) => `
                                <a class="hc-notification-item${item.readAt ? "" : " is-unread"}${item.locked ? " is-locked" : ""}" href="${escapeHtmlClient(item.targetHref || "/help")}">
                                    <span><strong>${escapeHtmlClient(item.title)}</strong><small>${escapeHtmlClient(formatRelativeClient(item.createdAt))}${item.dmSentAt ? " - DM sent" : ""}</small></span>
                                    <p>${escapeHtmlClient(item.body)}</p>
                                </a>`
                          )
                          .join("")
                    : `<p class="hc-empty">No notifications yet.</p>`;
            };
            const load = async () => {
                try {
                    const data = await requestJson("/api/notifications?limit=12", { method: "GET" });
                    renderItems(data);
                    loaded = true;
                } catch (error) {
                    if (list) list.innerHTML = `<p class="hc-empty">${escapeHtmlClient(error.message || "Couldn't load notifications. Close this and open it again to retry.")}</p>`;
                }
            };
            toggle?.addEventListener("click", async () => {
                const nextHidden = !panel?.hidden ? true : false;
                if (panel) panel.hidden = nextHidden;
                toggle.setAttribute("aria-expanded", nextHidden ? "false" : "true");
                if (!nextHidden && !loaded) await load();
            });
            readButton?.addEventListener("click", async () => {
                try {
                    const data = await requestJson("/api/notifications", {
                        method: "POST",
                        body: JSON.stringify({}),
                    });
                    renderItems(data);
                } catch (error) {
                    if (list) list.innerHTML = `<p class="hc-empty">${escapeHtmlClient(error.message || "Couldn't mark them read. They're still unread, so you can try again.")}</p>`;
                }
            });
            load();
        });
    };
    setupNotificationCenters();
    const FREE_IMAGE_LIMIT = 5 * 1024 * 1024;
    const PREMIUM_IMAGE_LIMIT = 15 * 1024 * 1024;
    const attachmentStore = new WeakMap();
    const safeFileName = (name) => String(name || "image").replace(/[^\w.\- ]+/g, "").slice(0, 120) || "image";
    const getComposer = (form) => form?.querySelector("[data-composer]");
    const getAttachments = (form) => attachmentStore.get(getComposer(form)) || [];
    const renderAttachments = (composer) => {
        const list = composer?.querySelector("[data-attachment-list]");
        if (!list) return;
        const attachments = attachmentStore.get(composer) || [];
        list.innerHTML = attachments
            .map(
                (attachment, index) => `
                    <span class="hc-attachment-chip">
                        <img src="${attachment.url}" alt="" />
                        <strong>${attachment.name}</strong>
                        <small>${Math.max(1, Math.round(attachment.size / 1024))} KB</small>
                        <button type="button" data-remove-attachment="${index}" aria-label="Remove image">&times;</button>
                    </span>`
            )
            .join("");
    };
    const uploadImage = async (file, premiumActive) => {
        if (!file) return null;
        if (!/^image\/(png|jpe?g|gif|webp|avif)$/i.test(file.type || "")) {
            throw new Error("Attach PNG, JPG, GIF, WebP, or AVIF images.");
        }
        if (file.size > PREMIUM_IMAGE_LIMIT) {
            throw new Error("Images must be 15 MB or smaller.");
        }
        if (file.size > FREE_IMAGE_LIMIT && !premiumActive) {
            throw new Error("Images over 5 MB need Premium.");
        }
        const response = await fetch("/api/help/uploads/images", {
            method: "POST",
            credentials: "same-origin",
            headers: {
                "Content-Type": file.type,
                "X-Help-Image-Name": safeFileName(file.name),
            },
            body: file,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "That image didn't upload. Your text is still here. Try a smaller file or a different image.");
        return data.attachment;
    };
    const insertAroundSelection = (textarea, before, after, fallback) => {
        if (!textarea) return;
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? textarea.value.length;
        const selected = textarea.value.slice(start, end) || fallback;
        const next = `${before}${selected}${after}`;
        textarea.setRangeText(next, start, end, "select");
        textarea.focus();
    };
    const applyFormat = (textarea, format) => {
        if (!textarea) return;
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? textarea.value.length;
        const selected = textarea.value.slice(start, end);
        if (format === "bold") return insertAroundSelection(textarea, "**", "**", "strong text");
        if (format === "italic") return insertAroundSelection(textarea, "_", "_", "emphasis");
        if (format === "code") return insertAroundSelection(textarea, "`", "`", "code");
        if (format === "link") return insertAroundSelection(textarea, "[", "](https://)", selected || "link");
        if (format === "quote") {
            const value = selected || "quote";
            textarea.setRangeText(
                value
                    .split("\n")
                    .map((line) => `> ${line}`)
                    .join("\n"),
                start,
                end,
                "select"
            );
            textarea.focus();
            return;
        }
        if (format === "list") {
            const value = selected || "item";
            textarea.setRangeText(
                value
                    .split("\n")
                    .map((line) => `- ${line}`)
                    .join("\n"),
                start,
                end,
                "select"
            );
            textarea.focus();
        }
    };
    const setupComposers = (scope, statusElement) => {
        const premiumActive = scope?.getAttribute("data-premium-access") === "true";
        scope?.querySelectorAll("[data-composer]").forEach((composer) => {
            if (!attachmentStore.has(composer)) attachmentStore.set(composer, []);
            const textarea = composer.querySelector("textarea");
            composer.querySelectorAll("[data-format]").forEach((button) => {
                button.addEventListener("click", () =>
                    applyFormat(textarea, button.getAttribute("data-format"))
                );
            });
            composer.querySelector("[data-image-input]")?.addEventListener("change", async (event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = "";
                if (!file) return;
                setStatus(statusElement, "Uploading image...");
                try {
                    const attachment = await uploadImage(file, premiumActive);
                    const current = attachmentStore.get(composer) || [];
                    if (current.length >= 4) throw new Error("Attach up to 4 images.");
                    attachmentStore.set(composer, [...current, attachment]);
                    renderAttachments(composer);
                    setStatus(statusElement, "Image attached.", "success");
                } catch (error) {
                    setStatus(statusElement, error.message || "That image didn't attach. Your text is still here.", "error");
                }
            });
            composer.querySelector("[data-attachment-list]")?.addEventListener("click", (event) => {
                const button = event.target.closest("[data-remove-attachment]");
                if (!button) return;
                const index = Number(button.getAttribute("data-remove-attachment"));
                const current = attachmentStore.get(composer) || [];
                attachmentStore.set(
                    composer,
                    current.filter((_, itemIndex) => itemIndex !== index)
                );
                renderAttachments(composer);
            });
        });
    };

    if (root) {
        const signedIn = root.getAttribute("data-signed-in") === "true";
        const entries = Array.from(root.querySelectorAll("[data-entry]"));
        const searchForm = root.querySelector("[data-help-search]");
        const searchInput = searchForm?.querySelector("input");
        const sortSelect = root.querySelector("[data-help-sort]");
        const feedList = root.querySelector(".hc-feed__list");
        const noResults = root.querySelector(".hc-no-results");
        let activeKind = "ALL";
        let activeCategory = "all";

        const applyFilters = () => {
            const query = String(searchInput?.value || "").trim().toLowerCase();
            let visible = 0;
            entries.forEach((entry) => {
                const matchesKind =
                    activeKind === "ALL" || entry.getAttribute("data-kind") === activeKind;
                const matchesCategory =
                    activeCategory === "all" ||
                    entry.getAttribute("data-category") === activeCategory;
                const matchesQuery =
                    !query || String(entry.getAttribute("data-search") || "").includes(query);
                const show = matchesKind && matchesCategory && matchesQuery;
                entry.hidden = !show;
                if (show) visible += 1;
            });
            if (noResults) noResults.hidden = visible !== 0;
        };
        const applySort = () => {
            if (!feedList || !sortSelect) return;
            const mode = sortSelect.value || "newest";
            const sorted = [...entries].sort((left, right) => {
                const numberValue = (element, key) =>
                    Number.parseFloat(element.getAttribute(key) || "0") || 0;
                if (mode === "helpful") {
                    return numberValue(right, "data-helpful") - numberValue(left, "data-helpful");
                }
                if (mode === "upvoted") {
                    return numberValue(right, "data-upvotes") - numberValue(left, "data-upvotes");
                }
                if (mode === "trending") {
                    return numberValue(right, "data-trending") - numberValue(left, "data-trending");
                }
                return numberValue(right, "data-created") - numberValue(left, "data-created");
            });
            sorted.forEach((entry) => feedList.appendChild(entry));
            applyFilters();
        };

        searchForm?.addEventListener("submit", (event) => {
            event.preventDefault();
            applyFilters();
        });
        // Filtering touches every row in the feed; debounce so a fast typist
        // does not pay for a full pass per keystroke.
        let searchTimer = null;
        searchInput?.addEventListener("input", () => {
            window.clearTimeout(searchTimer);
            searchTimer = window.setTimeout(applyFilters, 120);
        });
        sortSelect?.addEventListener("change", applySort);
        root.querySelectorAll("[data-quick-search]").forEach((button) => {
            button.addEventListener("click", () => {
                if (searchInput) searchInput.value = button.getAttribute("data-quick-search") || "";
                applyFilters();
                searchInput?.focus();
            });
        });
        root.querySelectorAll("[data-kind-filter]").forEach((button) => {
            button.addEventListener("click", () => {
                activeKind = button.getAttribute("data-kind-filter") || "ALL";
                root.querySelectorAll("[data-kind-filter]").forEach((item) => {
                    const selected = item === button;
                    item.classList.toggle("is-active", selected);
                    // The row is a real tablist now, so selection has to be
                    // announced, not just painted.
                    if (item.getAttribute("role") === "tab") {
                        item.setAttribute("aria-selected", String(selected));
                    }
                });
                applyFilters();
            });
        });
        root.querySelectorAll("[data-category-filter]").forEach((button) => {
            button.addEventListener("click", () => {
                activeCategory = button.getAttribute("data-category-filter") || "all";
                root.querySelectorAll("[data-category-filter]").forEach((item) =>
                    item.classList.toggle("is-active", item === button)
                );
                applyFilters();
            });
        });

        const createModal = root.querySelector("[data-create-modal]");
        const categoryModal = root.querySelector("[data-category-modal]");
        const choices = createModal?.querySelector(".hc-create-choices");
        const createForm = createModal?.querySelector("[data-create-form]");
        const kindInput = createForm?.querySelector('[name="kind"]');
        const categorySelect = createForm?.querySelector('[name="category"]');
        const createTitle = createModal?.querySelector("#hc-create-title");
        const formStatus = createForm?.querySelector("[data-form-status]");
        setupComposers(root, formStatus);

        const closeModals = () => {
            [createModal, categoryModal].forEach((modal) => {
                if (modal) modal.hidden = true;
            });
            document.body.style.removeProperty("overflow");
        };
        const openModal = (modal) => {
            if (!modal) return;
            if (modal.parentElement !== document.body) {
                document.body.appendChild(modal);
            }
            modal.hidden = false;
            document.body.style.overflow = "hidden";
        };
        const selectKind = (kind, category) => {
            if (!signedIn) {
                window.location.href = `/login/start?next=${encodeURIComponent("/help")}`;
                return;
            }
            if (choices) choices.hidden = true;
            if (createForm) createForm.hidden = false;
            if (kindInput) kindInput.value = kind;
            if (category && categorySelect) categorySelect.value = category;
            if (createTitle) {
                createTitle.textContent =
                    kind === "FAQ" ? "Create a public FAQ" : kind === "GUIDE" ? "Create a public guide" : "Start a public discussion";
            }
            createForm?.querySelector('[name="title"]')?.focus();
        };
        const resetCreate = () => {
            if (choices) choices.hidden = false;
            if (createForm) createForm.hidden = true;
            if (createTitle) createTitle.textContent = "What do you want to post?";
            setStatus(formStatus, "");
        };

        root.querySelectorAll("[data-open-create]").forEach((button) => {
            button.addEventListener("click", () => {
                openModal(createModal);
                const kind = button.getAttribute("data-open-create");
                const category = button.getAttribute("data-category");
                if (kind && (kind !== "DISCUSSION" || category)) selectKind(kind, category);
                else resetCreate();
            });
        });
        createModal?.querySelectorAll("[data-create-kind]").forEach((button) => {
            button.addEventListener("click", () =>
                selectKind(button.getAttribute("data-create-kind") || "DISCUSSION")
            );
        });
        createModal?.querySelector("[data-back-to-choices]")?.addEventListener("click", resetCreate);
        root.querySelector("[data-open-category]")?.addEventListener("click", () => openModal(categoryModal));
        root.querySelectorAll("[data-close-modal]").forEach((button) =>
            button.addEventListener("click", closeModals)
        );
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape") closeModals();
        });

        createForm?.addEventListener("submit", async (event) => {
            event.preventDefault();
            const submit = createForm.querySelector('button[type="submit"]');
            const payload = Object.fromEntries(new FormData(createForm).entries());
            payload.attachments = getAttachments(createForm);
            submit.disabled = true;
            setStatus(formStatus, "Publishing...");
            try {
                const data = await requestJson("/api/help/entries", {
                    method: "POST",
                    body: JSON.stringify(payload),
                });
                setStatus(formStatus, data.message || "Published.", "success");
                window.setTimeout(() => {
                    window.location.href = `/help/${data.entry.publicId}`;
                }, 500);
            } catch (error) {
                setStatus(formStatus, error.message || "Couldn't publish this. Nothing was posted and everything you wrote is still in the form.", "error");
            } finally {
                submit.disabled = false;
            }
        });

        const categoryForm = categoryModal?.querySelector("[data-category-form]");
        const categoryStatus = categoryForm?.querySelector("[data-category-status]");
        categoryForm?.addEventListener("submit", async (event) => {
            event.preventDefault();
            const submit = categoryForm.querySelector('button[type="submit"]');
            const payload = Object.fromEntries(new FormData(categoryForm).entries());
            submit.disabled = true;
            setStatus(categoryStatus, "Creating category...");
            try {
                await requestJson("/api/help/categories", {
                    method: "POST",
                    body: JSON.stringify(payload),
                });
                setStatus(categoryStatus, "Category created.", "success");
                window.setTimeout(() => window.location.reload(), 450);
            } catch (error) {
                setStatus(categoryStatus, error.message || "Couldn't create the category. Nothing was saved.", "error");
            } finally {
                submit.disabled = false;
            }
        });
    }

    if (detail) {
        const form = detail.querySelector("[data-reply-form]");
        const status = detail.querySelector("[data-reply-status]");
        const textarea = form?.querySelector('[name="body"]');
        const intentPanel = form?.querySelector("[data-intent-assist]");
        let intentDismissedFor = "";
        let intentKeepFor = "";
        let latestIntentDraft = null;
        setupComposers(detail, status);
        const localHiringIntent = (body) => {
            const value = String(body || "").toLowerCase();
            const hiring = /\b(hiring|hire|looking for|need (?:a|an|someone|developer|builder|scripter|designer)|commissioning|paid work)\b/.test(value);
            const payment = /\b(budget|pay|payment|paid|usd|robux|vintokens|\$)\b/.test(value);
            const deadline = /\b(deadline|due|by tomorrow|next week|needed by)\b/.test(value);
            return hiring && (payment || deadline);
        };
        const showIntentAssist = (draft) => {
            latestIntentDraft = draft || null;
            if (!intentPanel) return;
            intentPanel.hidden = false;
        };
        const hideIntentAssist = () => {
            if (intentPanel) intentPanel.hidden = true;
        };
        const checkIntentAssist = async () => {
            const body = String(textarea?.value || "").trim();
            if (!body || body === intentDismissedFor || body === intentKeepFor) {
                hideIntentAssist();
                return;
            }
            if (!localHiringIntent(body)) {
                hideIntentAssist();
                return;
            }
            showIntentAssist({
                title: "Hiring request from Help Forum reply",
                description: body,
            });
            try {
                const data = await requestJson("/api/help/intent-assist", {
                    method: "POST",
                    body: JSON.stringify({ body }),
                });
                if (data.intent?.detected && body !== intentDismissedFor && body !== intentKeepFor) {
                    showIntentAssist(data.intent.draft);
                }
            } catch {
                // Client-side Intent Assist still provides the non-blocking guidance.
            }
        };
        let intentTimer = null;
        textarea?.addEventListener("input", () => {
            window.clearTimeout(intentTimer);
            intentTimer = window.setTimeout(checkIntentAssist, 450);
        });
        textarea?.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                event.currentTarget.blur();
                return;
            }
            if ((event.key === "Enter" && (event.metaKey || event.ctrlKey)) || (event.key === "Enter" && !event.shiftKey)) {
                event.preventDefault();
                form?.requestSubmit();
            }
        });
        intentPanel?.querySelector("[data-intent-dismiss]")?.addEventListener("click", () => {
            intentDismissedFor = String(textarea?.value || "").trim();
            hideIntentAssist();
        });
        intentPanel?.querySelector("[data-intent-keep]")?.addEventListener("click", () => {
            intentKeepFor = String(textarea?.value || "").trim();
            hideIntentAssist();
        });
        intentPanel?.querySelector("[data-intent-create]")?.addEventListener("click", () => {
            const draft = {
                title: latestIntentDraft?.title || "Hiring request from Help Forum reply",
                budget: latestIntentDraft?.budget || "",
                requiredSkill: latestIntentDraft?.requiredSkill || "",
                deadline: latestIntentDraft?.deadline || "",
                description: latestIntentDraft?.description || String(textarea?.value || "").trim(),
            };
            try {
                window.sessionStorage.setItem("vindevs:hiringDraft", JSON.stringify(draft));
            } catch {}
            const query = new URLSearchParams({
                category: "hiring",
                title: draft.title,
                role: draft.requiredSkill,
                budget: draft.budget,
                deadline: draft.deadline,
            });
            window.location.href = `/marketplace/create?${query.toString()}`;
        });
        form?.addEventListener("submit", async (event) => {
            event.preventDefault();
            const publicId = detail.getAttribute("data-public-id");
            const submit = form.querySelector('button[type="submit"]');
            const body = String(form.querySelector('[name="body"]')?.value || "").trim();
            const parentId = form.querySelector('[name="parentId"]')?.value || "";
            if (!submit) return;
            if (!body) {
                setStatus(status, "Add a reply before sending.", "error");
                return;
            }
            submit.disabled = true;
            setStatus(status, "Publishing...");
            try {
                const data = await requestJson(`/api/help/entries/${publicId}/messages`, {
                    method: "POST",
                    body: JSON.stringify({
                        body,
                        parentId: parentId || null,
                        attachments: getAttachments(form),
                    }),
                });
                setStatus(
                    status,
                    data.moderation?.status === "PENDING"
                        ? "Reply published. Safety review is running in the background."
                        : "Reply published.",
                    "success"
                );
                window.setTimeout(() => window.location.reload(), 500);
            } catch (error) {
                setStatus(status, error.message || "Couldn't post your reply. It's still in the box below, so you can send it again.", "error");
            } finally {
                submit.disabled = false;
            }
        });
        detail.querySelectorAll("[data-reply-to]").forEach((button) => {
            button.addEventListener("click", () => {
                const parentId = button.getAttribute("data-reply-to") || "";
                const author = button.getAttribute("data-reply-author") || "that reply";
                const preview = button.getAttribute("data-reply-body") || "";
                const parentInput = form?.querySelector('[name="parentId"]');
                const target = form?.querySelector("[data-reply-target]");
                const targetText = target?.querySelector("span");
                const textarea = form?.querySelector("textarea");
                if (parentInput) parentInput.value = parentId;
                if (target && targetText) {
                    target.hidden = false;
                    targetText.textContent = preview ? `Replying to ${author}: ${preview}` : `Replying to ${author}`;
                }
                textarea?.focus();
            });
        });
        detail.querySelector("[data-clear-reply]")?.addEventListener("click", () => {
            const parentInput = form?.querySelector('[name="parentId"]');
            const target = form?.querySelector("[data-reply-target]");
            if (parentInput) parentInput.value = "";
            if (target) target.hidden = true;
        });

        detail.querySelectorAll("[data-vote-target] button[data-vote]").forEach((button) => {
            button.addEventListener("click", async () => {
                const group = button.closest("[data-vote-target]");
                const target = group?.getAttribute("data-vote-target");
                const id = group?.getAttribute("data-vote-id");
                const vote = button.getAttribute("data-vote");
                if (!target || !id || !vote || button.disabled) return;
                button.disabled = true;
                try {
                    const endpoint =
                        target === "entry"
                            ? `/api/help/entries/${encodeURIComponent(id)}/vote`
                            : `/api/help/messages/${encodeURIComponent(id)}/vote`;
                    const data = await requestJson(endpoint, {
                        method: "POST",
                        body: JSON.stringify({ vote }),
                    });
                    const score = group.querySelector("[data-vote-score]");
                    const helpful = group.querySelector("[data-helpful-count]");
                    if (score) score.textContent = String(data.score ?? 0);
                    if (helpful) helpful.textContent = String(data.helpfulCount ?? 0);
                    group.querySelectorAll("button[data-vote]").forEach((item) => {
                        const itemVote = item.getAttribute("data-vote");
                        item.classList.toggle(
                            "is-active",
                            itemVote === "helpful"
                                ? Boolean(data.viewerHelpful)
                                : data.viewerVote === itemVote
                        );
                    });
                } catch (error) {
                    setStatus(status, error.message || "Your vote didn't register. Try again.", "error");
                } finally {
                    button.disabled = false;
                }
            });
        });

        detail.querySelectorAll("[data-accept-answer]").forEach((button) => {
            button.addEventListener("click", async () => {
                const publicId = detail.getAttribute("data-public-id");
                const messageId = button.getAttribute("data-accept-answer");
                if (!publicId || !messageId || button.disabled) return;
                button.disabled = true;
                try {
                    const data = await requestJson(
                        `/api/help/entries/${encodeURIComponent(publicId)}/accepted-answer`,
                        {
                            method: "POST",
                            body: JSON.stringify({ messageId }),
                        }
                    );
                    detail.querySelectorAll(".hc-message").forEach((message) => {
                        const active =
                            Boolean(data.accepted) &&
                            message.getAttribute("data-message-id") === messageId;
                        message.classList.toggle("is-accepted", active);
                        const action = message.querySelector("[data-accept-answer]");
                        if (action) action.textContent = active ? "Accepted" : "Accept answer";
                    });
                    window.setTimeout(() => window.location.reload(), 350);
                } catch (error) {
                    setStatus(status, error.message || "Couldn't accept that answer. Nothing changed on the post.", "error");
                } finally {
                    button.disabled = false;
                }
            });
        });

        const postSolutionUpdate = async (messageId, payload) => {
            const data = await requestJson(`/api/help/messages/${encodeURIComponent(messageId)}/solution`, {
                method: "POST",
                body: JSON.stringify(payload),
            });
            const controls = detail.querySelector(`[data-solution-controls="${CSS.escape(messageId)}"]`);
            if (controls) {
                const summary = controls.querySelector("span");
                if (summary) {
                    summary.textContent =
                        data.successRate === null
                            ? "No one has tried this fix yet"
                            : `${data.successRate}% success - ${data.workedCount} worked - ${data.didNotWorkCount} did not`;
                }
                controls.querySelector("[data-solution-worked]")?.classList.toggle("is-active", Boolean(data.viewerWorked));
                controls.querySelector("[data-solution-failed]")?.classList.toggle("is-active", Boolean(data.viewerDidNotWork));
            }
            setStatus(status, "Saved.", "success");
        };
        detail.querySelectorAll("[data-solution-worked]").forEach((button) => {
            button.addEventListener("click", async () => {
                const messageId = button.getAttribute("data-solution-worked");
                if (!messageId || button.disabled) return;
                button.disabled = true;
                try {
                    await postSolutionUpdate(messageId, { worked: true });
                } catch (error) {
                    setStatus(status, error.message || "Couldn't save that. The reply is unchanged.", "error");
                } finally {
                    button.disabled = false;
                }
            });
        });
        detail.querySelectorAll("[data-solution-failed]").forEach((button) => {
            button.addEventListener("click", async () => {
                const messageId = button.getAttribute("data-solution-failed");
                if (!messageId || button.disabled) return;
                const feedback = await window.VinDialog.prompt({
                    title: "Mark as did not work",
                    label: "Optional: what did not work?",
                    multiline: true,
                    required: false,
                });
                button.disabled = true;
                try {
                    await postSolutionUpdate(messageId, { worked: false, feedback: feedback || "" });
                } catch (error) {
                    setStatus(status, error.message || "Couldn't save that. The reply is unchanged.", "error");
                } finally {
                    button.disabled = false;
                }
            });
        });
        detail.querySelectorAll("[data-solution-state]").forEach((select) => {
            select.addEventListener("change", async () => {
                const messageId = select.getAttribute("data-solution-state");
                if (!messageId) return;
                select.disabled = true;
                try {
                    await postSolutionUpdate(messageId, { state: select.value || null });
                } catch (error) {
                    setStatus(status, error.message || "Couldn't save that. The reply is unchanged.", "error");
                } finally {
                    select.disabled = false;
                }
            });
        });

        const drawer = detail.querySelector("[data-profile-drawer]");
        const drawerContent = drawer?.querySelector("[data-profile-panel-content]");
        const renderProfilePanel = (creator) => {
            const reputation = creator.reputation || {};
            const balances = creator.balances || {};
            const moderation = creator.moderation || {};
            const stats = [
                ["Reputation", reputation.score || 0],
                ["Vinyls", balances.vinyls || 0],
                ["VinTokens", balances.vinTokens || 0],
                ["Solved threads", reputation.acceptedAnswers || 0],
            ];
            const chipList = (items, empty) =>
                (Array.isArray(items) && items.length ? items : [empty])
                    .map((item) => `<span>${escapeHtmlClient(item)}</span>`)
                    .join("");
            const shopConcepts = Array.isArray(creator.shopConcepts) ? creator.shopConcepts : [];
            const moderationPanel = creator.canModerate
                ? `<section class="hc-profile-mod">
                    <h3>Moderation panel</h3>
                    <form data-profile-moderation-form data-user-id="${escapeHtmlClient(creator.userId)}">
                        <div class="hc-profile-mod__state">
                            <span><small>Mute</small><strong>${moderation.muted ? "Active" : "Clear"}</strong></span>
                            <span><small>Ban</small><strong>${moderation.banned ? "Active" : "Clear"}</strong></span>
                        </div>
                        <label>Reason<input name="reason" maxlength="500" placeholder="Short moderation reason" /></label>
                        <label>Duration<select name="duration"><option value="12h">12h</option><option value="1d">1d</option><option value="7d">7d</option><option value="30d">30d</option><option value="permanent">Permanent</option></select></label>
                        <div class="hc-profile-mod__actions">
                            <button type="submit" name="action" value="warn">Warn</button>
                            <button type="submit" name="action" value="mute">Mute</button>
                            <button type="submit" name="action" value="ban">Ban</button>
                            <button type="submit" name="action" value="clear">Clear</button>
                        </div>
                        <p class="hc-form-status" data-profile-mod-status aria-live="polite"></p>
                    </form>
                </section>`
                : "";
            const portfolioLink =
                creator.portfolio && creator.portfolio.url
                    ? `<a class="hc-profile-panel-link" href="${escapeHtmlClient(creator.portfolio.url)}">Open portfolio</a>`
                    : "";
            return `
                <header class="hc-profile-panel-mini">
                    <img src="${escapeHtmlClient(creator.avatarUrl)}" alt="${escapeHtmlClient(creator.displayName)} avatar" />
                    <div>
                        <strong>${escapeHtmlClient(creator.displayName)}</strong>
                        <small>${escapeHtmlClient(reputation.level?.name || "Community creator")}</small>
                    </div>
                    <div class="hc-profile-panel-mini__actions">
                        <a href="/help/creators/${encodeURIComponent(creator.userId)}">Open full profile</a>
                        <button type="button" class="hc-profile-drawer__close" data-profile-close aria-label="Close profile">&times;</button>
                    </div>
                </header>
                <div class="hc-profile-panel-stats">${stats
                    .map(([label, value]) => `<span><small>${escapeHtmlClient(label)}</small><strong>${Number(value).toLocaleString("en-US")}</strong></span>`)
                    .join("")}</div>
                <section><h3>Skills</h3><div class="hc-chip-row">${chipList(creator.skills, "No verified skills yet")}</div></section>
                <section><h3>Badges</h3><div class="hc-chip-row">${chipList(creator.badges, "Badges appear as this creator helps people")}</div></section>
                <section><h3>Portfolio</h3><p>${escapeHtmlClient(creator.portfolio?.title || creator.bio || "No published portfolio yet.")}</p>${portfolioLink}</section>
                <section><h3>Marketplace</h3><p>${Number(reputation.marketplaceListings || 0).toLocaleString("en-US")} listings - ${Number(reputation.marketplaceTransactions || 0).toLocaleString("en-US")} transactions</p><div class="hc-profile-panel-actions"><a href="/marketplace?search=${encodeURIComponent(creator.displayName)}">See their listings</a><a href="/help?search=${encodeURIComponent(creator.displayName)}">Their helpful replies</a></div></section>
                ${
                    shopConcepts.length
                        ? `<section><h3>Cosmetics</h3><div class="hc-chip-row">${chipList(
                              shopConcepts.map((item) => item.name || item.label || item),
                              ""
                          )}</div></section>`
                        : ""
                }
                ${moderationPanel}
            `;
        };
        const closeProfileDrawer = () => {
            if (!drawer) return;
            drawer.hidden = true;
            document.body.style.removeProperty("overflow");
        };
        const openProfileDrawer = async (href, userId) => {
            if (!drawer || !drawerContent) return;
            if (drawer.parentElement !== document.body) {
                document.body.appendChild(drawer);
            }
            drawer.hidden = false;
            document.body.style.overflow = "hidden";
            drawerContent.innerHTML = `<p class="hc-empty">Loading profile...</p>`;
            try {
                const data = await requestJson(`/help/creators/${encodeURIComponent(userId)}?panel=1`, {
                    method: "GET",
                });
                drawerContent.innerHTML = renderProfilePanel(data.creator);
                history.replaceState(null, "", href);
            } catch (error) {
                drawerContent.innerHTML = `<p class="hc-empty">${escapeHtmlClient(error.message || "Couldn't load this profile. Open the full profile page instead.")}</p>`;
            }
        };
        detail.addEventListener("click", (event) => {
            const link = event.target.closest("[data-profile-link]");
            if (!link) return;
            const userId = link.getAttribute("data-user-id");
            if (!userId) return;
            event.preventDefault();
            openProfileDrawer(link.getAttribute("href") || `/help/creators/${userId}`, userId);
        });
        drawer?.addEventListener("click", (event) => {
            if (event.target.closest("[data-profile-close]")) {
                closeProfileDrawer();
            }
        });
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && drawer && !drawer.hidden) {
                closeProfileDrawer();
            }
        });
        drawerContent?.addEventListener("submit", async (event) => {
            const form = event.target.closest("[data-profile-moderation-form]");
            if (!form) return;
            event.preventDefault();
            const submitter = event.submitter;
            const userId = form.getAttribute("data-user-id");
            const status = form.querySelector("[data-profile-mod-status]");
            const payload = Object.fromEntries(new FormData(form).entries());
            payload.action = submitter?.value || payload.action;
            if (!userId || !payload.action) return;
            submitter.disabled = true;
            setStatus(status, "Applying moderation action...");
            try {
                const data = await requestJson(`/api/help/users/${encodeURIComponent(userId)}/moderation`, {
                    method: "POST",
                    body: JSON.stringify(payload),
                });
                setStatus(status, data.message || "Moderation action applied.", "success");
            } catch (error) {
                setStatus(status, error.message || "Couldn't apply that action. Nothing was changed on the account.", "error");
            } finally {
                submitter.disabled = false;
            }
        });
    }
});
