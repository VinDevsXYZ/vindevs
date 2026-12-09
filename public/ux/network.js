/* VinDevs Guild & Partner Network, progressive enhancement.
 *
 * Everything this file does is an improvement on a page that already works
 * without it:
 *   - the application form POSTs and redisplays server-side; this checks the
 *     Discord invite before you submit rather than after
 *   - the review console's decisions are POSTs; this saves a full reload
 *
 * No framework, no build step. Version with NETWORK_ASSET_VERSION in
 * src/services/GuildNetworkService/definitions.ts, there is no --watch here,
 * so a change needs a server restart and a version bump to be served.
 *
 * Native alert/confirm/prompt are banned in this product; window.VinDialog is
 * the replacement and is loaded by the shell. */

(function () {
    "use strict";

    var csrfHeader = function (token) {
        var headers = { "Content-Type": "application/json" };
        if (token) headers["x-csrf-token"] = token;
        return headers;
    };

    var readError = function (response, payload) {
        if (payload && payload.error) return payload.error;
        if (response.status === 401) return "Your session expired. Sign in again.";
        if (response.status === 403) return "You are not allowed to do that.";
        return "Something went wrong.";
    };

    var postJson = function (url, token, body) {
        return fetch(url, {
            method: "POST",
            headers: csrfHeader(token),
            credentials: "same-origin",
            body: JSON.stringify(body || {}),
        }).then(function (response) {
            return response
                .json()
                .catch(function () {
                    return null;
                })
                .then(function (payload) {
                    if (!response.ok || !payload || !payload.success) {
                        throw new Error(readError(response, payload));
                    }
                    return payload;
                });
        });
    };

    /* ---------------------------------------------------------------
       Application form: live Discord invite check.
       --------------------------------------------------------------- */

    var initApplyForm = function (form) {
        var input = form.querySelector('[name="inviteUrl"]');
        var status = form.querySelector("[data-invite-status]");
        if (!input || !status) return;

        var message = status.querySelector("[data-invite-message]");
        var facts = status.querySelector("[data-invite-facts]");
        var lastChecked = "";

        var show = function (state, text, items) {
            status.hidden = false;
            status.setAttribute("data-state", state);
            if (message) message.textContent = text;
            if (!facts) return;
            facts.textContent = "";
            (items || []).forEach(function (entry) {
                var li = document.createElement("li");
                li.textContent = entry;
                facts.appendChild(li);
            });
        };

        var check = function () {
            var value = input.value.trim();
            if (!value || value === lastChecked) return;
            lastChecked = value;

            show("checking", "Checking the invite with Discord…", []);

            fetch("/api/network/invite-check", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ inviteUrl: value }),
            })
                .then(function (response) {
                    return response.json();
                })
                .then(function (payload) {
                    if (!payload || !payload.invite) {
                        show("error", "Could not check that invite.", []);
                        return;
                    }
                    var invite = payload.invite;
                    if (invite.unavailable) {
                        show(
                            "checking",
                            "Could not reach Discord right now. You can still submit, a reviewer will check it.",
                            [],
                        );
                        return;
                    }
                    if (!invite.ok) {
                        show("error", invite.error || "That invite did not resolve.", []);
                        return;
                    }
                    var items = [];
                    if (invite.guildName) items.push(invite.guildName);
                    if (typeof invite.memberCount === "number") {
                        items.push(
                            invite.memberCount.toLocaleString() + " members",
                        );
                    }
                    if (invite.isVerified) items.push("Discord verified");
                    if (invite.isPartnered) items.push("Discord partnered");
                    show("ok", "Invite resolved.", items);
                })
                .catch(function () {
                    show("error", "Could not check that invite.", []);
                });
        };

        input.addEventListener("blur", check);
        input.addEventListener("change", check);
        if (input.value.trim()) check();
    };

    /* ---------------------------------------------------------------
       Review console (superuser).
       --------------------------------------------------------------- */

    var initReview = function (panel) {
        var applicationId = panel.getAttribute("data-application");
        var token = panel.getAttribute("data-csrf");
        var messageField = panel.querySelector("[data-reviewer-message]");
        var statusLine = panel.querySelector("[data-review-status]");
        var buttons = panel.querySelectorAll("[data-action]");

        var setStatus = function (text, isError) {
            if (!statusLine) return;
            statusLine.textContent = text;
            statusLine.style.color = isError
                ? "var(--ds-danger, #f85149)"
                : "";
        };

        var setBusy = function (busy) {
            Array.prototype.forEach.call(buttons, function (button) {
                button.disabled = busy;
            });
        };

        var run = function (action) {
            var body = {};
            if (
                action === "approve" ||
                action === "reject" ||
                action === "request-changes"
            ) {
                body.reviewerMessage = messageField ? messageField.value : "";
            }

            setBusy(true);
            setStatus("Working…", false);

            postJson(
                "/api/staff/network/" +
                    encodeURIComponent(applicationId) +
                    "/" +
                    encodeURIComponent(action),
                token,
                body,
            )
                .then(function (payload) {
                    setStatus(payload.message || "Done.", false);
                    if (payload.member && payload.member.status === "failed") {
                        setBusy(false);
                        return;
                    }
                    window.setTimeout(function () {
                        window.location.reload();
                    }, 600);
                })
                .catch(function (error) {
                    setBusy(false);
                    setStatus(error.message, true);
                });
        };

        Array.prototype.forEach.call(buttons, function (button) {
            button.addEventListener("click", function () {
                var action = button.getAttribute("data-action");

                // Rejection is the one decision that cannot be undone from the
                // console, so it is the one that asks.
                if (action === "reject" && window.VinDialog) {
                    window.VinDialog.confirm({
                        title: "Do not accept this application?",
                        body: "The applicant is told in writing and can apply again later. This cannot be undone from here.",
                        confirmLabel: "Do not accept",
                        tone: "danger",
                    }).then(function (confirmed) {
                        if (confirmed) run(action);
                    });
                    return;
                }

                run(action);
            });
        });
    };

    var initNoteForm = function (form) {
        var applicationId = form.getAttribute("data-application");
        var token = form.getAttribute("data-csrf");
        var field = form.querySelector("[data-note-body]");
        var status = form.querySelector("[data-note-status]");
        var list = document.querySelector("[data-network-notes]");

        form.addEventListener("submit", function (event) {
            event.preventDefault();
            if (!field || !field.value.trim()) return;

            if (status) status.textContent = "Saving…";

            postJson(
                "/api/staff/network/" +
                    encodeURIComponent(applicationId) +
                    "/note",
                token,
                { body: field.value },
            )
                .then(function (payload) {
                    field.value = "";
                    if (status) status.textContent = "Saved.";
                    if (!list || !payload.note) return;
                    var item = document.createElement("li");
                    item.className = "vn-note";
                    var meta = document.createElement("p");
                    meta.className = "vn-note__meta";
                    meta.textContent =
                        payload.note.authorId + " - just now";
                    var body = document.createElement("p");
                    body.className = "vn-note__body";
                    body.textContent = payload.note.body;
                    item.appendChild(meta);
                    item.appendChild(body);
                    list.appendChild(item);
                })
                .catch(function (error) {
                    if (status) status.textContent = error.message;
                });
        });
    };

    /* ---------------------------------------------------------------
       Applicant actions: withdraw.
       --------------------------------------------------------------- */

    var initWithdraw = function (button) {
        button.addEventListener("click", function () {
            var applicationId = button.getAttribute("data-application");
            var token = button.getAttribute("data-csrf");

            var go = function () {
                button.disabled = true;
                postJson(
                    "/api/network/applications/" +
                        encodeURIComponent(applicationId) +
                        "/withdraw",
                    token,
                    {},
                )
                    .then(function () {
                        window.location.reload();
                    })
                    .catch(function (error) {
                        button.disabled = false;
                        if (window.VinDialog) {
                            window.VinDialog.alert({
                                title: "Could not withdraw",
                                body: error.message,
                            });
                        }
                    });
            };

            if (window.VinDialog) {
                window.VinDialog.confirm({
                    title: "Withdraw this application?",
                    body: "It stops being reviewed. You can submit a new one whenever you are ready.",
                    confirmLabel: "Withdraw",
                    tone: "danger",
                }).then(function (confirmed) {
                    if (confirmed) go();
                });
                return;
            }
            go();
        });
    };

    var boot = function () {
        var applyForm = document.querySelector("[data-network-apply]");
        if (applyForm) initApplyForm(applyForm);

        var reviewPanel = document.querySelector("[data-network-review]");
        if (reviewPanel) initReview(reviewPanel);

        var noteForm = document.querySelector("[data-note-form]");
        if (noteForm) initNoteForm(noteForm);

        Array.prototype.forEach.call(
            document.querySelectorAll("[data-network-withdraw]"),
            initWithdraw,
        );
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }
})();
