/**
 * Deal hiring wizard, "Who are you hiring?" → model → budget → create.
 * Searches users via /api/users/search (DOM-built, XSS-safe) and creates a
 * protected case via /api/cases/create.
 */
/* global document, fetch, window, setTimeout, clearTimeout */
(function () {
    "use strict";

    var form = document.querySelector("[data-deal-wizard]");
    if (!form) return;

    var steps = Array.prototype.slice.call(form.querySelectorAll(".wiz-step"));
    var backBtn = form.querySelector("[data-wiz-back]");
    var nextBtn = form.querySelector("[data-wiz-next]");
    var submitBtn = form.querySelector("[data-wiz-submit]");
    var progress = form.querySelector("[data-wiz-progress]");
    var errorEl = form.querySelector("[data-wiz-error]");
    var searchInput = form.querySelector("[data-user-search]");
    var resultsEl = form.querySelector("[data-search-results]");
    var chosenEl = form.querySelector("[data-chosen]");
    var devIdInput = form.querySelector("[data-developer-id]");
    var bestBtn = form.querySelector("[data-best-match]");

    var current = 0;
    var searchTimer = null;

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }

    function initials(name) {
        var parts = String(name || "U").trim().split(/\s+/);
        var out = "";
        for (var i = 0; i < parts.length && out.length < 2; i++) {
            if (parts[i][0]) out += parts[i][0];
        }
        return (out || "U").slice(0, 2).toUpperCase();
    }

    function setStatus(msg, kind) {
        if (!errorEl) return;
        errorEl.textContent = msg || "";
        errorEl.hidden = !msg;
        errorEl.style.color = kind === "success" ? "#5fe3c5" : "#ff9b9b";
    }

    function setError(msg) {
        setStatus(msg, "error");
    }

    function setSuccess(msg) {
        setStatus(msg, "success");
    }

    function showStep(index) {
        current = Math.max(0, Math.min(steps.length - 1, index));
        steps.forEach(function (s, i) {
            var active = i === current;
            s.hidden = !active;
            s.classList.toggle("is-active", active);
        });
        if (backBtn) backBtn.hidden = current === 0;
        if (nextBtn) nextBtn.hidden = current === steps.length - 1;
        if (submitBtn) submitBtn.hidden = current !== steps.length - 1;
        if (progress) {
            progress.style.width = Math.round(((current + 1) / steps.length) * 100) + "%";
            var bar = progress.parentElement;
            if (bar && bar.getAttribute("role") === "progressbar") {
                bar.setAttribute("aria-valuenow", String(current + 1));
                bar.setAttribute("aria-valuemax", String(steps.length));
            }
        }
        setError("");
    }

    function validateStep() {
        if (current === 0 && !(devIdInput && devIdInput.value)) {
            setError("Pick who you're hiring first.");
            return false;
        }
        return true;
    }

    function avatarNode(user) {
        var span = el("span", "deal-wiz-avatar");
        if (user.avatarUrl) {
            var img = document.createElement("img");
            img.src = user.avatarUrl;
            img.alt = user.displayName || "";
            span.appendChild(img);
        } else {
            span.appendChild(el("span", null, initials(user.displayName)));
        }
        return span;
    }

    function userLine(user) {
        // "Display name (username / Discord ID)"
        return user.displayName + " (" + user.username + " / " + user.discordId + ")";
    }

    function renderResults(users, mode) {
        resultsEl.innerHTML = "";
        if (!users.length) {
            resultsEl.appendChild(el("p", "deal-wiz-hint", "No creators found. Try a Discord ID or a different term."));
            return;
        }
        if (mode === "best-match") {
            resultsEl.appendChild(el("p", "deal-wiz-hint", "✨ Best matches from the marketplace, ranked by completed deals."));
        }
        users.forEach(function (user) {
            var card = el("button", "deal-wiz-result");
            card.type = "button";
            card.appendChild(avatarNode(user));
            var copy = el("div", "deal-wiz-result-copy");
            copy.appendChild(el("strong", null, user.displayName));
            copy.appendChild(el("span", "deal-wiz-result-id", "@" + user.username + " - " + user.discordId));
            var meta = [];
            if (user.robloxId) meta.push("Roblox " + user.robloxId);
            if (user.postTitle) meta.push(user.postTitle);
            if (typeof user.dealCount === "number" && user.dealCount > 0) meta.push(user.dealCount + " deals");
            if (meta.length) copy.appendChild(el("span", "deal-wiz-result-meta", meta.join(" - ")));
            card.appendChild(copy);
            card.addEventListener("click", function () {
                selectUser(user);
            });
            resultsEl.appendChild(card);
        });
    }

    function selectUser(user) {
        devIdInput.value = user.discordId;
        chosenEl.hidden = false;
        chosenEl.innerHTML = "";
        chosenEl.appendChild(avatarNode(user));
        var copy = el("div", "deal-wiz-result-copy");
        copy.appendChild(el("strong", null, "Hiring " + user.displayName));
        copy.appendChild(el("span", "deal-wiz-result-id", userLine(user)));
        chosenEl.appendChild(copy);
        var change = el("button", "wiz-nav-btn wiz-nav-btn--ghost", "Change");
        change.type = "button";
        change.addEventListener("click", function () {
            devIdInput.value = "";
            chosenEl.hidden = true;
        });
        chosenEl.appendChild(change);
        setError("");
    }

    function runSearch(params) {
        resultsEl.innerHTML = "";
        resultsEl.appendChild(el("p", "deal-wiz-hint", "Searching…"));
        fetch("/api/users/search?" + params, { credentials: "same-origin" })
            .then(function (res) {
                return res.json().catch(function () {
                    return { success: false };
                });
            })
            .then(function (data) {
                if (data && data.success) {
                    renderResults(data.results || [], data.mode);
                } else {
                    resultsEl.innerHTML = "";
                    resultsEl.appendChild(el("p", "deal-wiz-hint", "Search failed. Try again."));
                }
            })
            .catch(function () {
                resultsEl.innerHTML = "";
                resultsEl.appendChild(el("p", "deal-wiz-hint", "Search failed. Try again."));
            });
    }

    if (searchInput) {
        searchInput.addEventListener("input", function () {
            var q = searchInput.value.trim();
            if (searchTimer) clearTimeout(searchTimer);
            if (q.length < 2) {
                resultsEl.innerHTML = "";
                resultsEl.appendChild(el("p", "deal-wiz-hint", "Search a creator, or let VinDevs find the best match."));
                return;
            }
            searchTimer = setTimeout(function () {
                runSearch("q=" + encodeURIComponent(q));
            }, 280);
        });
    }

    if (bestBtn) {
        bestBtn.addEventListener("click", function () {
            runSearch("best=1");
        });
    }

    if (backBtn) backBtn.addEventListener("click", function () { showStep(current - 1); });
    if (nextBtn) nextBtn.addEventListener("click", function () { if (validateStep()) showStep(current + 1); });

    form.querySelectorAll(".deal-wiz-model input").forEach(function (radio) {
        radio.addEventListener("change", function () {
            form.querySelectorAll(".deal-wiz-model").forEach(function (m) {
                m.classList.toggle("is-active", m.contains(radio) && radio.checked);
            });
        });
    });

    form.addEventListener("submit", function (event) {
        event.preventDefault();
        if (!validateStep()) {
            showStep(0);
            return;
        }
        var modelEl = form.querySelector(".deal-wiz-model input:checked");
        var payload = {
            developerId: devIdInput.value,
            model: modelEl ? modelEl.value : "C2C",
            title: (form.querySelector('[name="title"]') || {}).value || "",
            budgetUsd: (form.querySelector('[name="budgetUsd"]') || {}).value || "",
            summary: (form.querySelector('[name="summary"]') || {}).value || "",
        };
        submitBtn.disabled = true;
        submitBtn.textContent = "Sending offer…";
        fetch("/api/cases/create", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        })
            .then(function (res) {
                return res.json().catch(function () {
                    return { success: false, error: "Could not create the deal." };
                });
            })
            .then(function (data) {
                if (data && data.success && (data.redirect || data.roomUrl || data.caseId)) {
                    var roomUrl =
                        data.redirect ||
                        data.roomUrl ||
                        "/cases/" + encodeURIComponent(String(data.caseId));
                    setSuccess(data.message || "Deal room created. Redirecting to the room...");
                    submitBtn.textContent = "Offer sent";
                    window.setTimeout(function () {
                        window.location.assign(roomUrl);
                    }, 350);
                } else {
                    setError((data && data.error) || "Could not create the deal.");
                    submitBtn.disabled = false;
                    submitBtn.textContent = "Send Offer";
                }
            })
            .catch(function () {
                setError("Network error. Try again.");
                submitBtn.disabled = false;
                submitBtn.textContent = "Send Offer";
            });
    });

    showStep(0);
})();
