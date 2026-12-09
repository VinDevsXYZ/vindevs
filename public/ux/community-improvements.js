(function () {
    "use strict";

    var state = {
        config: null,
        context: null,
        menu: null,
        modal: null,
        submitting: false,
        lastSignature: "",
        lastSubmittedAt: 0,
    };

    var TYPES = [
        ["BUG", "Bug"],
        ["UI_UX", "UI/UX improvement"],
        ["FEATURE", "Feature suggestion"],
        ["BALANCE_ECONOMY", "Balance/economy issue"],
        ["TEXT_CONTENT", "Text/content issue"],
        ["SECURITY", "Security concern"],
        ["OTHER", "Other"],
    ];
    var SEVERITIES = [
        ["LOW", "Low"],
        ["MEDIUM", "Medium"],
        ["HIGH", "High"],
        ["CRITICAL", "Critical"],
    ];

    var escapeHtml = function (value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    };

    var installStyles = function () {
        if (document.getElementById("community-improvement-styles")) return;
        var style = document.createElement("style");
        style.id = "community-improvement-styles";
        style.textContent = [
            ".cie-context-menu{position:fixed;z-index:2147483000;min-width:220px;padding:7px;border:1px solid rgba(255,255,255,.16);border-radius:8px;background:#10141b;color:#f7f8fb;box-shadow:0 18px 60px rgba(0,0,0,.34);font:500 14px/1.3 Manrope,system-ui,sans-serif}",
            ".cie-context-menu button{width:100%;display:flex;align-items:center;gap:8px;border:0;border-radius:7px;background:transparent;color:inherit;padding:10px 11px;text-align:left;font:inherit;cursor:pointer}",
            ".cie-context-menu button:hover,.cie-context-menu button:focus{background:rgba(255,255,255,.09);outline:none}",
            ".cie-modal{position:fixed;inset:0;z-index:2147483001;display:grid;place-items:center;padding:20px}",
            ".cie-modal[hidden]{display:none}",
            ".cie-modal__backdrop{position:absolute;inset:0;background:rgba(0,0,0,.62);backdrop-filter:blur(8px)}",
            ".cie-modal__card{position:relative;width:min(760px,100%);max-height:min(86vh,820px);overflow:auto;border:1px solid rgba(255,255,255,.14);border-radius:8px;background:#10141b;color:#f7f8fb;box-shadow:0 24px 90px rgba(0,0,0,.44)}",
            ".cie-modal__head{display:flex;justify-content:space-between;gap:12px;align-items:start;padding:18px 18px 12px;border-bottom:1px solid rgba(255,255,255,.1)}",
            ".cie-modal__head h2,.cie-modal__head p{margin:0}",
            ".cie-modal__head p{margin-top:5px;color:rgba(247,248,251,.68);line-height:1.5}",
            ".cie-modal__close{border:1px solid rgba(255,255,255,.18);border-radius:8px;background:rgba(255,255,255,.05);color:inherit;width:36px;height:36px;font-size:22px;cursor:pointer}",
            ".cie-modal form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;padding:16px 18px 18px}",
            ".cie-modal label{display:grid;gap:6px;font-size:13px;color:rgba(247,248,251,.72)}",
            ".cie-modal input,.cie-modal textarea,.cie-modal select{width:100%;box-sizing:border-box;border:1px solid rgba(255,255,255,.14);border-radius:8px;background:rgba(255,255,255,.055);color:#fff;padding:10px 11px;font:500 14px/1.4 Manrope,system-ui,sans-serif}",
            ".cie-modal textarea{min-height:112px;resize:vertical}",
            ".cie-modal select option{color:#10141b}",
            ".cie-modal__wide{grid-column:1/-1}",
            ".cie-modal__context{grid-column:1/-1;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:rgba(255,255,255,.035);padding:10px;color:rgba(247,248,251,.68);font-size:13px;line-height:1.45}",
            ".cie-modal__actions{grid-column:1/-1;display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}",
            ".cie-modal__actions button,.cie-modal__actions a{border-radius:8px;border:1px solid rgba(255,255,255,.18);padding:10px 13px;color:#fff;text-decoration:none;font:700 14px/1 Manrope,system-ui,sans-serif;cursor:pointer}",
            ".cie-modal__actions button[type=submit],.cie-modal__actions a{background:#42d6c9;color:#06100f;border-color:#42d6c9}",
            ".cie-modal__secondary{background:rgba(255,255,255,.04)!important;color:#fff!important;border-color:rgba(255,255,255,.18)!important}",
            ".cie-modal__status{min-height:20px;color:rgba(247,248,251,.72);font-size:13px}",
            ".cie-modal__status[data-tone=success]{color:#7ff2b0}",
            ".cie-modal__status[data-tone=error]{color:#ff9b9b}",
            "@media(max-width:680px){.cie-modal{padding:10px;place-items:end center}.cie-modal__card{max-height:92vh}.cie-modal form{grid-template-columns:1fr}.cie-modal__wide{grid-column:1}.cie-modal__actions{align-items:stretch}.cie-modal__actions button,.cie-modal__actions a{width:100%;text-align:center}}",
        ].join("");
        document.head.appendChild(style);
    };

    var requestJson = function (url, options) {
        return fetch(url, options || {}).then(function (response) {
            return response.json().catch(function () {
                return {};
            }).then(function (data) {
                if (!response.ok || data.success === false) {
                    var error = new Error(data.error || "Request failed.");
                    error.code = data.code;
                    throw error;
                }
                return data;
            });
        });
    };

    var isSensitiveControl = function (node) {
        if (!node || node.nodeType !== 1) return false;
        var tag = node.tagName ? node.tagName.toLowerCase() : "";
        return tag === "input" || tag === "textarea" || tag === "select" || node.isContentEditable;
    };

    var textForElement = function (node) {
        if (!node || isSensitiveControl(node)) {
            var label = node && (node.getAttribute("aria-label") || node.getAttribute("placeholder") || node.getAttribute("name"));
            return label ? String(label).slice(0, 180) : "";
        }
        return String(node.innerText || node.textContent || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 220);
    };

    var describeElement = function (target) {
        var element = target && target.nodeType === 1 ? target : target && target.parentElement;
        if (!element) element = document.body;
        var parts = [];
        var tag = element.tagName ? element.tagName.toLowerCase() : "unknown";
        parts.push(tag);
        if (element.id) parts.push("#" + element.id.slice(0, 80));
        var className = String(element.className || "")
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 4)
            .join(".");
        if (className) parts.push("." + className);
        var role = element.getAttribute("role");
        var label = element.getAttribute("aria-label") || element.getAttribute("title");
        var href = element.getAttribute("href");
        if (role) parts.push("role=" + role.slice(0, 60));
        if (label) parts.push("label=" + label.slice(0, 100));
        if (href) parts.push("href=" + href.slice(0, 180));

        var parent = element.closest("main, section, article, nav, aside, header, footer, form, table, [data-page], [data-category]");
        var parentLabel = "";
        if (parent && parent !== element) {
            parentLabel = [
                parent.tagName ? parent.tagName.toLowerCase() : "",
                parent.id ? "#" + parent.id.slice(0, 60) : "",
                parent.getAttribute("aria-label") ? "label=" + parent.getAttribute("aria-label").slice(0, 80) : "",
                parent.getAttribute("data-page") ? "page=" + parent.getAttribute("data-page").slice(0, 80) : "",
                parent.getAttribute("data-category") ? "category=" + parent.getAttribute("data-category").slice(0, 80) : "",
            ].filter(Boolean).join(" ");
        }

        return {
            elementTag: tag,
            elementContext: parts.join(" "),
            elementText: textForElement(element),
            parentContext: parentLabel,
        };
    };

    var captureContext = function (event) {
        var element = describeElement(event ? event.target : document.body);
        return {
            currentUrl: window.location.href,
            elementContext: element.elementContext,
            elementTag: element.elementTag,
            elementText: element.elementText,
            browserInfo: navigator.userAgent,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            metadata: {
                clickedAt: new Date().toISOString(),
                pointerX: event ? event.clientX : null,
                pointerY: event ? event.clientY : null,
                parentContext: element.parentContext,
                language: navigator.language,
                platform: navigator.platform,
                referrer: document.referrer,
                colorMode: document.documentElement.getAttribute("data-color-mode"),
                pageCategory: document.body ? document.body.getAttribute("data-category") : null,
                pageKey: document.body ? document.body.getAttribute("data-page") : null,
            },
        };
    };

    var ensureMenu = function () {
        if (state.menu) return state.menu;
        var menu = document.createElement("div");
        menu.className = "cie-context-menu";
        menu.hidden = true;
        menu.innerHTML = '<button type="button" data-cie-menu-open>Suggest improvement / Report issue</button>';
        document.body.appendChild(menu);
        menu.querySelector("[data-cie-menu-open]").addEventListener("click", function () {
            hideMenu();
            openModal();
        });
        state.menu = menu;
        return menu;
    };

    var showMenu = function (event) {
        var menu = ensureMenu();
        menu.hidden = false;
        var width = menu.offsetWidth || 240;
        var height = menu.offsetHeight || 52;
        var x = Math.min(event.clientX, window.innerWidth - width - 8);
        var y = Math.min(event.clientY, window.innerHeight - height - 8);
        menu.style.left = Math.max(8, x) + "px";
        menu.style.top = Math.max(8, y) + "px";
    };

    var hideMenu = function () {
        if (state.menu) state.menu.hidden = true;
    };

    var optionsMarkup = function (items, selected) {
        return items.map(function (entry) {
            return '<option value="' + escapeHtml(entry[0]) + '"' + (entry[0] === selected ? " selected" : "") + ">" + escapeHtml(entry[1]) + "</option>";
        }).join("");
    };

    var ensureModal = function () {
        if (state.modal) return state.modal;
        var modal = document.createElement("div");
        modal.className = "cie-modal";
        modal.hidden = true;
        modal.innerHTML = [
            '<div class="cie-modal__backdrop" data-cie-close></div>',
            '<section class="cie-modal__card" role="dialog" aria-modal="true" aria-labelledby="cie-title">',
            '<header class="cie-modal__head"><div><h2 id="cie-title">Suggest improvement</h2><p>Help improve VinDevs. Accepted contributions may receive rewards and permanent recognition.</p></div><button class="cie-modal__close" type="button" data-cie-close aria-label="Close">&times;</button></header>',
            '<form data-cie-form>',
            '<label>Type<select name="type" required>' + optionsMarkup(TYPES, "BUG") + "</select></label>",
            '<label>Severity / impact<select name="severity" required>' + optionsMarkup(SEVERITIES, "MEDIUM") + "</select></label>",
            '<label class="cie-modal__wide">Title<input name="title" maxlength="120" required placeholder="Short summary" /></label>',
            '<label class="cie-modal__wide">Description<textarea name="description" maxlength="4000" required placeholder="What happened, what should change, and why it matters"></textarea></label>',
            '<label class="cie-modal__wide">Expected behavior<textarea name="expectedBehavior" maxlength="1500" placeholder="Optional: what should have happened?"></textarea></label>',
            '<label class="cie-modal__wide">Screenshot<input name="screenshotFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" /></label>',
            '<div class="cie-modal__context" data-cie-context></div>',
            '<div class="cie-modal__actions"><span class="cie-modal__status" data-cie-status></span><span style="display:flex;gap:8px;flex-wrap:wrap;"><button class="cie-modal__secondary" type="button" data-cie-close>Cancel</button><button type="submit">Submit</button></span></div>',
            "</form>",
            "</section>",
        ].join("");
        document.body.appendChild(modal);
        modal.querySelectorAll("[data-cie-close]").forEach(function (button) {
            button.addEventListener("click", closeModal);
        });
        modal.querySelector("[data-cie-form]").addEventListener("submit", submitForm);
        state.modal = modal;
        return modal;
    };

    var setStatus = function (message, tone) {
        var modal = ensureModal();
        var node = modal.querySelector("[data-cie-status]");
        if (!node) return;
        node.textContent = message || "";
        if (tone) node.setAttribute("data-tone", tone);
        else node.removeAttribute("data-tone");
    };

    var openModal = function () {
        var modal = ensureModal();
        var context = state.context || captureContext(null);
        var contextNode = modal.querySelector("[data-cie-context]");
        var form = modal.querySelector("[data-cie-form]");
        if (!state.config || !state.config.authenticated) {
            contextNode.innerHTML = "Sign in to VinDevs before submitting event feedback.";
            form.querySelectorAll("input, textarea, select, button[type=submit]").forEach(function (node) {
                node.disabled = true;
            });
            setStatus("");
            var actions = modal.querySelector(".cie-modal__actions span:last-child");
            if (actions && !actions.querySelector("[data-cie-login]")) {
                actions.insertAdjacentHTML("afterbegin", '<a data-cie-login href="' + escapeHtml(state.config && state.config.loginUrl || "/login/start") + '">Sign in</a>');
            }
        } else {
            form.querySelectorAll("input, textarea, select, button").forEach(function (node) {
                node.disabled = false;
            });
            var login = modal.querySelector("[data-cie-login]");
            if (login) login.remove();
            contextNode.innerHTML = "Captured context: " + escapeHtml(context.elementContext || "page") + (context.elementText ? "<br>Text: " + escapeHtml(context.elementText) : "");
            setStatus("");
        }
        modal.hidden = false;
        var title = modal.querySelector('input[name="title"]');
        if (title && !title.disabled) title.focus();
    };

    var closeModal = function () {
        if (state.modal) state.modal.hidden = true;
    };

    var uploadScreenshot = function (file) {
        if (!file) return Promise.resolve(null);
        return fetch("/api/community-improvements/uploads/images", {
            method: "POST",
            headers: {
                "Content-Type": file.type || "application/octet-stream",
                "x-community-image-name": encodeURIComponent(file.name || "screenshot"),
            },
            body: file,
        }).then(function (response) {
            return response.json().catch(function () {
                return {};
            }).then(function (data) {
                if (!response.ok || data.success === false) {
                    throw new Error(data.error || "Screenshot upload failed.");
                }
                return data.attachment && data.attachment.url ? data.attachment.url : null;
            });
        });
    };

    var submitForm = function (event) {
        event.preventDefault();
        if (state.submitting) return;
        var form = event.currentTarget;
        var data = new FormData(form);
        var title = String(data.get("title") || "").trim();
        var description = String(data.get("description") || "").trim();
        var signature = [data.get("type"), title.toLowerCase(), description.toLowerCase().slice(0, 120), location.pathname].join("|");
        if (signature === state.lastSignature && Date.now() - state.lastSubmittedAt < 30000) {
            setStatus("This looks like the same suggestion you just submitted.", "error");
            return;
        }
        state.submitting = true;
        setStatus("Submitting...");
        var fileInput = form.querySelector('input[name="screenshotFile"]');
        uploadScreenshot(fileInput && fileInput.files ? fileInput.files[0] : null)
            .then(function (screenshotUrl) {
                var payload = Object.assign({}, state.context || captureContext(null), {
                    type: data.get("type"),
                    severity: data.get("severity"),
                    title: title,
                    description: description,
                    expectedBehavior: String(data.get("expectedBehavior") || "").trim(),
                    screenshotUrl: screenshotUrl,
                });
                return requestJson("/api/community-improvements/submissions", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload),
                });
            })
            .then(function () {
                state.lastSignature = signature;
                state.lastSubmittedAt = Date.now();
                form.reset();
                setStatus("Submitted. Staff will review it soon.", "success");
                setTimeout(closeModal, 1200);
            })
            .catch(function (error) {
                setStatus(error.message || "Unable to submit suggestion.", "error");
            })
            .finally(function () {
                state.submitting = false;
            });
    };

    var installListeners = function () {
        document.addEventListener("contextmenu", function (event) {
            if (!state.config || !state.config.enabled) return;
            if (event.shiftKey) return;
            state.context = captureContext(event);
            event.preventDefault();
            showMenu(event);
        });
        document.addEventListener("click", function (event) {
            if (state.menu && !state.menu.contains(event.target)) hideMenu();
            var open = event.target && event.target.closest && event.target.closest("[data-community-improvement-open]");
            if (open && state.config && state.config.enabled) {
                event.preventDefault();
                state.context = captureContext(event);
                openModal();
            }
        });
        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape") {
                hideMenu();
                closeModal();
            }
        });
        window.addEventListener("resize", hideMenu);
        window.addEventListener("scroll", hideMenu, true);
    };

    var boot = function () {
        requestJson("/api/community-improvements/config")
            .then(function (config) {
                state.config = config;
                if (!config.enabled) return;
                installStyles();
                installListeners();
            })
            .catch(function () {
                state.config = { enabled: false };
            });
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot, { once: true });
    } else {
        boot();
    }
})();
