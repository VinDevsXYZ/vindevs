// VinDialog, the platform dialog system. Native browser popups
// (alert/confirm/prompt) are banned across VinDevs surfaces; every call site
// goes through these promise-based dialogs instead. Registered before the
// DOMContentLoaded block so page scripts can rely on it from their own
// handlers regardless of listener order.
(() => {
    "use strict";
    if (window.VinDialog) return;

    const escapeHtml = (value) =>
        String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

    const TONE_ICONS = {
        info: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path stroke="currentColor" stroke-linecap="round" stroke-width="1.8" d="M12 11v5"/><circle cx="12" cy="8" r="1" fill="currentColor"/></svg>',
        danger: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M10.3 4.3 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z"/><path stroke="currentColor" stroke-linecap="round" stroke-width="1.8" d="M12 9v5"/><circle cx="12" cy="17" r="1" fill="currentColor"/></svg>',
        warning: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M10.3 4.3 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z"/><path stroke="currentColor" stroke-linecap="round" stroke-width="1.8" d="M12 9v5"/><circle cx="12" cy="17" r="1" fill="currentColor"/></svg>',
        success: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="m8.5 12.4 2.4 2.4 4.6-5.2"/></svg>',
    };

    const openDialogs = [];

    const buildField = (field, index) => {
        const name = escapeHtml(field.name || "value");
        const id = "vd-dialog-field-" + index + "-" + name;
        const label = field.label
            ? '<span class="vd-dialog__field-label">' + escapeHtml(field.label) + "</span>"
            : "";
        const required = field.required ? " required" : "";
        const placeholder = field.placeholder
            ? ' placeholder="' + escapeHtml(field.placeholder) + '"'
            : "";
        let control = "";
        if (field.type === "textarea") {
            control =
                '<textarea id="' + id + '" name="' + name + '" rows="' +
                (Number(field.rows) || 3) + '"' + placeholder + required + ">" +
                escapeHtml(field.value || "") + "</textarea>";
        } else if (field.type === "select" && Array.isArray(field.options)) {
            control =
                '<select id="' + id + '" name="' + name + '"' + required + ">" +
                field.options
                    .map((option) => {
                        const value = typeof option === "object" ? option.value : option;
                        const text = typeof option === "object" ? option.label : option;
                        const selected = String(field.value ?? "") === String(value) ? " selected" : "";
                        return '<option value="' + escapeHtml(value) + '"' + selected + ">" + escapeHtml(text) + "</option>";
                    })
                    .join("") +
                "</select>";
        } else {
            control =
                '<input id="' + id + '" type="' + escapeHtml(field.type || "text") + '" name="' + name +
                '" value="' + escapeHtml(field.value || "") + '"' + placeholder + required + " />";
        }
        return '<label class="vd-dialog__field u-stack-6" for="' + id + '">' + label + control + "</label>";
    };

    const open = (options = {}) =>
        new Promise((resolve) => {
            const tone = TONE_ICONS[options.tone] ? options.tone : null;
            const dismissible = options.dismissible !== false;
            const fields = Array.isArray(options.fields) ? options.fields : [];
            const buttons =
                Array.isArray(options.buttons) && options.buttons.length
                    ? options.buttons
                    : [{ id: "ok", label: "OK", variant: "primary", autofocus: true }];

            const layer = document.createElement("div");
            layer.className = "vd-dialog-layer";
            layer.innerHTML =
                '<div class="vd-dialog-backdrop"></div>' +
                '<div class="vd-dialog vd-dialog--' + escapeHtml(options.size || "sm") + '" role="dialog" aria-modal="true"' +
                (options.title ? ' aria-label="' + escapeHtml(options.title) + '"' : "") + ">" +
                '<header class="vd-dialog__header">' +
                (tone ? '<span class="vd-dialog__icon vd-dialog__icon--' + tone + '" aria-hidden="true">' + TONE_ICONS[tone] + "</span>" : "") +
                '<h3 class="vd-dialog__title">' + escapeHtml(options.title || "VinDevs") + "</h3>" +
                (dismissible ? '<button type="button" class="vd-dialog__close" aria-label="Close">&times;</button>' : "") +
                "</header>" +
                '<form class="vd-dialog__form">' +
                '<div class="vd-dialog__body">' +
                (options.html || (options.body ? "<p>" + escapeHtml(options.body).replace(/\n/g, "<br />") + "</p>" : "")) +
                fields.map(buildField).join("") +
                "</div>" +
                '<footer class="vd-dialog__actions">' +
                buttons
                    .map((button) => {
                        const variant = button.variant === "primary" || button.variant === "danger" ? button.variant : "ghost";
                        return (
                            '<button type="button" class="vd-dialog__button vd-dialog__button--' + variant +
                            '" data-dialog-button="' + escapeHtml(button.id || "ok") + '"' +
                            (button.autofocus ? ' data-dialog-autofocus="true"' : "") + ">" +
                            escapeHtml(button.label || "OK") +
                            "</button>"
                        );
                    })
                    .join("") +
                "</footer>" +
                "</form>" +
                "</div>";

            const dialog = layer.querySelector(".vd-dialog");
            const form = layer.querySelector(".vd-dialog__form");
            const previousFocus =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
            let settled = false;

            const readValues = () => {
                const values = {};
                fields.forEach((field) => {
                    const control = form?.elements?.namedItem(field.name || "value");
                    values[field.name || "value"] = control && "value" in control ? control.value : "";
                });
                return values;
            };

            const settle = (buttonId) => {
                if (settled) return;
                settled = true;
                const index = openDialogs.indexOf(close);
                if (index !== -1) openDialogs.splice(index, 1);
                layer.classList.add("is-leaving");
                window.setTimeout(() => layer.remove(), 170);
                document.removeEventListener("keydown", onKeydown, true);
                if (previousFocus && document.contains(previousFocus)) {
                    previousFocus.focus({ preventScroll: true });
                }
                resolve({ id: buttonId, values: readValues() });
            };
            const close = () => settle(null);

            const requireValid = () => {
                if (!form) return true;
                if (typeof form.reportValidity === "function") return form.reportValidity();
                return true;
            };

            const primaryButton =
                buttons.find((button) => button.variant === "primary" || button.variant === "danger") ||
                buttons[buttons.length - 1];

            const onKeydown = (event) => {
                if (openDialogs[openDialogs.length - 1] !== close) return;
                if (event.key === "Escape" && dismissible) {
                    event.stopPropagation();
                    event.preventDefault();
                    settle(null);
                    return;
                }
                if (event.key === "Tab" && dialog) {
                    const focusable = Array.from(
                        dialog.querySelectorAll(
                            "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
                        )
                    ).filter((node) => !node.disabled && node.offsetParent !== null);
                    if (!focusable.length) return;
                    const first = focusable[0];
                    const last = focusable[focusable.length - 1];
                    if (event.shiftKey && document.activeElement === first) {
                        event.preventDefault();
                        last.focus();
                    } else if (!event.shiftKey && document.activeElement === last) {
                        event.preventDefault();
                        first.focus();
                    }
                }
            };

            layer.querySelector(".vd-dialog-backdrop")?.addEventListener("click", () => {
                if (dismissible) settle(null);
            });
            layer.querySelector(".vd-dialog__close")?.addEventListener("click", () => settle(null));
            layer.querySelectorAll("[data-dialog-button]").forEach((button) => {
                button.addEventListener("click", () => {
                    const id = button.getAttribute("data-dialog-button");
                    const definition = buttons.find((entry) => (entry.id || "ok") === id);
                    const isDismiss = definition && definition.dismiss === true;
                    if (!isDismiss && fields.length && !requireValid()) return;
                    settle(id);
                });
            });
            form?.addEventListener("submit", (event) => {
                event.preventDefault();
                if (fields.length && !requireValid()) return;
                settle(primaryButton ? primaryButton.id || "ok" : "ok");
            });
            form?.addEventListener("keydown", (event) => {
                if (event.key !== "Enter") return;
                const target = event.target;
                if (target instanceof HTMLTextAreaElement) return;
                if (target instanceof HTMLButtonElement) return;
                event.preventDefault();
                if (fields.length && !requireValid()) return;
                settle(primaryButton ? primaryButton.id || "ok" : "ok");
            });
            document.addEventListener("keydown", onKeydown, true);

            (document.getElementById("modal-root") || document.body).appendChild(layer);
            openDialogs.push(close);
            window.requestAnimationFrame(() => {
                layer.classList.add("is-open");
                const autofocusTarget =
                    dialog?.querySelector("input, select, textarea") ||
                    dialog?.querySelector("[data-dialog-autofocus='true']") ||
                    dialog?.querySelector(".vd-dialog__button--primary, .vd-dialog__button--danger") ||
                    dialog?.querySelector(".vd-dialog__button");
                if (autofocusTarget) autofocusTarget.focus({ preventScroll: true });
                if (typeof options.onOpen === "function") {
                    try {
                        options.onOpen(dialog, { close: settle });
                    } catch (error) {
                        // Custom hooks must never break the dialog itself.
                    }
                }
            });
        });

    const normalize = (input, fallbackTitle) =>
        typeof input === "string" ? { title: fallbackTitle, body: input } : input || {};

    window.VinDialog = {
        open,
        close: () => {
            const top = openDialogs[openDialogs.length - 1];
            if (top) top();
        },
        alert: (input) => {
            const options = normalize(input, "Notice");
            return open({
                title: options.title || "Notice",
                body: options.body,
                html: options.html,
                tone: options.tone || "info",
                size: options.size,
                buttons: [
                    {
                        id: "ok",
                        label: options.confirmLabel || "OK",
                        variant: "primary",
                        autofocus: true,
                    },
                ],
            }).then(() => undefined);
        },
        confirm: (input) => {
            const options = normalize(input, "Are you sure?");
            return open({
                title: options.title || "Please confirm",
                body: options.body,
                html: options.html,
                tone: options.tone || (options.danger ? "danger" : "info"),
                size: options.size,
                dismissible: options.dismissible,
                buttons: [
                    { id: "cancel", label: options.cancelLabel || "Cancel", variant: "ghost", dismiss: true },
                    {
                        id: "confirm",
                        label: options.confirmLabel || "Confirm",
                        variant: options.danger ? "danger" : "primary",
                        autofocus: true,
                    },
                ],
            }).then((result) => result.id === "confirm");
        },
        prompt: (input) => {
            const options = normalize(input, "Enter a value");
            return open({
                title: options.title || "Enter a value",
                body: options.body,
                html: options.html,
                tone: options.tone,
                size: options.size,
                fields: [
                    {
                        name: "value",
                        label: options.label,
                        type: options.multiline ? "textarea" : "text",
                        placeholder: options.placeholder,
                        value: options.initial,
                        required: options.required !== false,
                        rows: options.rows,
                    },
                ],
                buttons: [
                    { id: "cancel", label: options.cancelLabel || "Cancel", variant: "ghost", dismiss: true },
                    {
                        id: "confirm",
                        label: options.confirmLabel || "Save",
                        variant: options.danger ? "danger" : "primary",
                    },
                ],
            }).then((result) =>
                result.id === "confirm" ? String(result.values.value ?? "") : null
            );
        },
    };
})();

// VinTip, Photoshop-style hover labels for condensed icon controls. Any
// element carrying data-vd-tip="Label" gets a floating animated label on
// hover/keyboard focus; only the hovered control reveals its text. Native
// title="" tooltips are banned on icon controls (slow, unstyled), declare
// data-vd-tip instead, plus optional data-vd-tip-pos="top|bottom|left|right"
// and data-vd-tip-kbd="⌘K". Registered before DOMContentLoaded like VinDialog
// so page scripts can rely on window.VinTip from their own handlers.
(() => {
    "use strict";
    if (window.VinTip) return;

    const SHOW_DELAY = 420; // cold hover, long enough to never nag
    const WARM_DELAY = 70; // moving along a toolbar keeps labels "warm"
    const WARM_WINDOW = 650;

    let bubble = null;
    let labelEl = null;
    let kbdEl = null;
    let current = null;
    let showTimer = 0;
    let hideTimer = 0;
    let warmUntil = 0;

    const ensureBubble = () => {
        if (bubble && bubble.isConnected) return bubble;
        bubble = document.createElement("div");
        bubble.className = "vd-tip";
        bubble.id = "vd-tip";
        bubble.setAttribute("role", "tooltip");
        bubble.setAttribute("aria-hidden", "true");
        labelEl = document.createElement("span");
        labelEl.className = "vd-tip__label";
        kbdEl = document.createElement("kbd");
        kbdEl.className = "vd-tip__kbd";
        kbdEl.hidden = true;
        bubble.append(labelEl, kbdEl);
        document.body.appendChild(bubble);
        return bubble;
    };

    const place = (el, pos) => {
        const rect = el.getBoundingClientRect();
        const tip = bubble.getBoundingClientRect();
        const margin = 8;
        const pad = 8;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        let want = pos || "top";
        // Flip when the preferred side has no room.
        if (want === "top" && rect.top - tip.height - margin < pad) want = "bottom";
        else if (want === "bottom" && rect.bottom + tip.height + margin > vh - pad) want = "top";
        else if (want === "left" && rect.left - tip.width - margin < pad) want = "right";
        else if (want === "right" && rect.right + tip.width + margin > vw - pad) want = "left";
        let x;
        let y;
        if (want === "top" || want === "bottom") {
            x = rect.left + rect.width / 2 - tip.width / 2;
            y = want === "top" ? rect.top - tip.height - margin : rect.bottom + margin;
        } else {
            y = rect.top + rect.height / 2 - tip.height / 2;
            x = want === "left" ? rect.left - tip.width - margin : rect.right + margin;
        }
        x = Math.max(pad, Math.min(x, vw - tip.width - pad));
        y = Math.max(pad, Math.min(y, vh - tip.height - pad));
        bubble.style.left = Math.round(x) + "px";
        bubble.style.top = Math.round(y) + "px";
        bubble.dataset.pos = want;
    };

    const show = (el) => {
        // Client re-renders can replace a control between hover and the
        // delayed show, a detached node never fires pointerout, so bail.
        if (!el.isConnected) return;
        const text = el.getAttribute("data-vd-tip");
        if (!text) return;
        ensureBubble();
        // Icon-only controls still need an accessible name.
        if (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby")) {
            el.setAttribute("aria-label", text);
        }
        labelEl.textContent = text;
        const kbd = el.getAttribute("data-vd-tip-kbd");
        kbdEl.hidden = !kbd;
        if (kbd) kbdEl.textContent = kbd;
        current = el;
        bubble.classList.remove("is-on");
        bubble.style.transitionDuration = "0s";
        // Two-pass: mount for measurement, then position and animate in.
        place(el, el.getAttribute("data-vd-tip-pos"));
        void bubble.offsetWidth; // commit the resting state so the entrance transitions
        bubble.style.transitionDuration = "";
        bubble.setAttribute("aria-hidden", "false");
        bubble.classList.add("is-on");
    };

    const hide = () => {
        window.clearTimeout(showTimer);
        showTimer = 0;
        if (!bubble || !current) return;
        current = null;
        warmUntil = Date.now() + WARM_WINDOW;
        bubble.classList.remove("is-on");
        bubble.setAttribute("aria-hidden", "true");
    };

    const schedule = (el) => {
        window.clearTimeout(showTimer);
        const warm = Date.now() < warmUntil || Boolean(current);
        showTimer = window.setTimeout(() => show(el), warm ? WARM_DELAY : SHOW_DELAY);
    };

    document.addEventListener("pointerover", (event) => {
        // Self-heal: if the control owning the visible tip was removed from
        // the DOM, its pointerout never fired, drop the orphaned bubble.
        if (current && !current.isConnected) hide();
        const el = event.target && event.target.closest && event.target.closest("[data-vd-tip]");
        if (!el) return;
        // Navs that reveal their label inline (data-vd-tip-inline on the
        // container) suppress the floating bubble, the label animates open on
        // the control itself, so a second floating copy would be redundant.
        if (el.closest("[data-vd-tip-inline]")) return;
        if (el === current) return;
        if (current) hide();
        schedule(el);
    });
    document.addEventListener("pointerout", (event) => {
        const el = event.target && event.target.closest && event.target.closest("[data-vd-tip]");
        if (!el) return;
        const to = event.relatedTarget;
        if (to && el.contains(to)) return;
        if (el === current) hide();
        else window.clearTimeout(showTimer);
    });
    document.addEventListener("focusin", (event) => {
        const el = event.target && event.target.closest && event.target.closest("[data-vd-tip]");
        if (!el || !el.matches(":focus-visible")) return;
        if (el.closest("[data-vd-tip-inline]")) return;
        window.clearTimeout(showTimer);
        show(el);
    });
    document.addEventListener("focusout", () => hide());
    document.addEventListener("pointerdown", () => hide());
    document.addEventListener(
        "scroll",
        () => {
            if (current) hide();
        },
        { capture: true, passive: true }
    );
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") hide();
    });
    window.addEventListener("blur", () => hide());

    window.VinTip = {
        show,
        hide,
        // Convert legacy title="" attributes under root into data-vd-tip so
        // they pick up the animated label instead of the native tooltip.
        adopt: (root) => {
            (root || document).querySelectorAll("[title]").forEach((el) => {
                if (el.hasAttribute("data-vd-tip")) {
                    el.removeAttribute("title");
                    return;
                }
                const text = (el.getAttribute("title") || "").trim();
                if (!text) return;
                el.setAttribute("data-vd-tip", text);
                // title was this element's only accessible name, restore it
                // eagerly, not lazily on first hover.
                if (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby")) {
                    el.setAttribute("aria-label", text);
                }
                el.removeAttribute("title");
            });
        },
    };
})();

document.addEventListener("DOMContentLoaded", () => {
    const modalRoot = document.getElementById("modal-root");
    if (modalRoot) {
        document.querySelectorAll(".modal").forEach((modal) => {
            if (modal.parentElement !== modalRoot) {
                modalRoot.appendChild(modal);
            }
        });
    }

    const navToggle = document.querySelector("[data-nav-toggle]");
    const navPanel = document.querySelector("[data-nav-panel]");
    const nav = document.getElementById("site-nav");
    const navContainer = nav?.closest("header");
    const navReveal = document.querySelector("[data-nav-reveal]");
    const navResize = nav?.querySelector("[data-nav-resize]");
    const navMove = nav?.querySelector("[data-nav-move]");
    const navMinimize = nav?.querySelector("[data-nav-minimize]");
    const navHandleGroup = nav?.querySelector("[data-nav-handle-group]");
    const navDockIndicator = document.querySelector("[data-nav-dock]");

    // ===== App-shell rail/panel drawer (self-contained; mobile) =====
    (() => {
        const burger = document.querySelector("[data-nav-toggle]");
        const scrim = document.querySelector("[data-vd-scrim]");
        const body = document.body;
        if (!burger || !body) return;
        const isOpen = () =>
            body.getAttribute("data-nav-shell-open") === "true";
        const setShellOpen = (open) => {
            if (open) body.setAttribute("data-nav-shell-open", "true");
            else body.removeAttribute("data-nav-shell-open");
            burger.setAttribute("aria-expanded", open ? "true" : "false");
        };
        burger.addEventListener("click", (event) => {
            event.preventDefault();
            setShellOpen(!isOpen());
        });
        if (scrim) {
            scrim.addEventListener("click", () => setShellOpen(false));
        }
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && isOpen()) setShellOpen(false);
        });
        [
            document.querySelector("[data-vd-panel]"),
        ].forEach((el) => {
            if (!el) return;
            el.addEventListener("click", (event) => {
                const link = event.target.closest("a");
                if (link && isOpen()) setShellOpen(false);
            });
        });
    })();

    // ===== Global top navigation bar: "More" dropdown + mobile drawer =====
    (() => {
        const top = document.querySelector("[data-vd-top]");
        if (!top) return;
        const body = document.body;

        // Dropdown disclosures in the bar ("More" menu, avatar menu). Each
        // [data-vd-more] container toggles independently; opening one closes
        // the others, outside clicks and Escape close all.
        const dropdowns = Array.from(
            top.querySelectorAll("[data-vd-more]"),
        ).map((container) => ({
            container,
            toggle: container.querySelector("[data-vd-more-toggle]"),
            hoverOpen: false,
            hoverCloseTimer: null,
        }));
        const setDropdownOpen = (entry, open, hoverOpen = false) => {
            if (!entry.toggle) return;
            clearTimeout(entry.hoverCloseTimer);
            entry.hoverOpen = open && hoverOpen;
            if (open) entry.container.setAttribute("data-open", "true");
            else entry.container.removeAttribute("data-open");
            entry.toggle.setAttribute("aria-expanded", open ? "true" : "false");
        };
        const isDropdownOpen = (entry) =>
            entry.container.getAttribute("data-open") === "true";
        const closeAllDropdowns = () =>
            dropdowns.forEach((entry) => setDropdownOpen(entry, false));
        dropdowns.forEach((entry) => {
            if (!entry.toggle) return;
            if (entry.container.hasAttribute("data-vd-more-hover")) {
                entry.toggle.addEventListener("pointerenter", (event) => {
                    if (event.pointerType !== "mouse" || isDrawerOpen() || isDropdownOpen(entry)) return;
                    closeAllDropdowns();
                    setDropdownOpen(entry, true, true);
                });
                entry.container.addEventListener("pointerenter", () => {
                    clearTimeout(entry.hoverCloseTimer);
                });
                entry.container.addEventListener("pointerleave", () => {
                    if (!entry.hoverOpen) return;
                    entry.hoverCloseTimer = setTimeout(() => {
                        if (!entry.container.contains(document.activeElement)) {
                            setDropdownOpen(entry, false);
                        }
                    }, 200);
                });
                entry.container.addEventListener("focusout", (event) => {
                    if (entry.hoverOpen && !entry.container.contains(event.relatedTarget) && !entry.container.matches(":hover")) {
                        setDropdownOpen(entry, false);
                    }
                });
            }
            entry.toggle.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                const willOpen = !isDropdownOpen(entry) || entry.hoverOpen;
                closeAllDropdowns();
                // Never let a bar dropdown sit on top of the open drawer.
                if (willOpen && isDrawerOpen()) setDrawerOpen(false);
                setDropdownOpen(entry, willOpen);
            });
        });
        if (dropdowns.length) {
            document.addEventListener("click", (event) => {
                dropdowns.forEach((entry) => {
                    if (
                        isDropdownOpen(entry) &&
                        !entry.container.contains(event.target)
                    ) {
                        setDropdownOpen(entry, false);
                    }
                });
            });
        }
        const isMoreOpen = () => dropdowns.some(isDropdownOpen);
        const setMoreOpen = (open) => {
            if (!open) closeAllDropdowns();
        };

        document.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            if (isMoreOpen()) {
                const focused = dropdowns.find((entry) =>
                    isDropdownOpen(entry) && entry.container.contains(document.activeElement)
                );
                setMoreOpen(false);
                focused?.toggle.focus();
            }
        });
    })();

    const isMiddlemanRoomPage =
        document.body?.classList.contains("middleman-room-page") === true;
    const NAV_PREF_KEY = "vindevs-nav-preferences";
    const readNavPreferences = () => {
        if (isMiddlemanRoomPage) {
            return { autoHide: false, instantHide: false, allowMoveResize: false };
        }
        try {
            const stored = JSON.parse(
                localStorage.getItem(NAV_PREF_KEY) || "{}"
            );
            if (!stored || typeof stored !== "object") {
                return { autoHide: false, instantHide: false, allowMoveResize: true };
            }
            return {
                autoHide: stored.autoHide === true,
                instantHide: stored.instantHide === true,
                allowMoveResize: stored.allowMoveResize !== false,
            };
        } catch (error) {
            return { autoHide: false, instantHide: false, allowMoveResize: true };
        }
    };
    let navPreferences = readNavPreferences();
    const allowAutoHide = () => navPreferences.autoHide !== false;
    const allowInstantHide = () => navPreferences.instantHide === true;
    const allowMoveResize = () => navPreferences.allowMoveResize !== false;
    const appShell = document.getElementById("app-shell");
    const loader = document.querySelector(".app-loading");
    let routeLoaderTimer = 0;
    const onboarding = document.querySelector("[data-onboarding]");
    const onboardingKey = "vindevs-onboarding";
    const STAFF_ROUTE_MEMORY_KEY = "vindevs-last-staff-route";
    const resolveSkeletonLayout = (hrefOrProfile) => {
        const value = String(hrefOrProfile || "");
        if (value === "staff" || value === "staff-setup" || value === "save") return "staff";
        if (value === "oauth") return "profile";
        try {
            const path = new URL(value, window.location.origin).pathname;
            if (path.startsWith("/staff")) return "staff";
            if (path.startsWith("/marketplace/assets")) return "assets";
            if (path.startsWith("/marketplace") || path.startsWith("/portfolios")) return "cards";
            if (path.startsWith("/profile") || path.startsWith("/login")) return "profile";
            if (path.startsWith("/special-access/vindb") || path.startsWith("/documents")) return "table";
        } catch (error) {
            // Use the dashboard skeleton for malformed or custom profile keys.
        }
        return "dashboard";
    };
    const showRouteLoader = (hrefOrProfile) => {
        if (!loader) return;
        window.clearTimeout(routeLoaderTimer);
        routeLoaderTimer = window.setTimeout(() => {
            loader.setAttribute("data-layout", resolveSkeletonLayout(hrefOrProfile));
            loader.setAttribute("data-hidden", "false");
            loader.setAttribute("aria-hidden", "false");
        }, 140);
    };
    const hideInitialLoader = () => {
        if (!loader) return;
        window.clearTimeout(routeLoaderTimer);
        routeLoaderTimer = 0;
        loader.setAttribute("data-hidden", "true");
        loader.setAttribute("aria-hidden", "true");
    };
    const resolveLoaderProfileFromUrl = (href) => {
        try {
            const url = new URL(href, window.location.origin);
            const path = url.pathname;
            if (path === "/login/start" || path.startsWith("/login/callback")) {
                return "oauth";
            }
            if (path.startsWith("/staff/setup")) {
                return "staff-setup";
            }
            if (path === "/staff" || path.startsWith("/staff/")) {
                return "staff";
            }
        } catch (error) {
            return "default";
        }
        return "default";
    };
    const isStaffRoute = (path) =>
        typeof path === "string" &&
        (path === "/staff" || path.startsWith("/staff/"));
    const buildCurrentStaffRoute = () =>
        window.location.pathname +
        window.location.search +
        window.location.hash;
    const rememberStaffRoute = (force) => {
        if (!isStaffRoute(window.location.pathname)) {
            return;
        }

        const path = buildCurrentStaffRoute();
        if (!isStaffRoute(path)) {
            return;
        }

        try {
            if (!force && window.sessionStorage.getItem(STAFF_ROUTE_MEMORY_KEY) === path) {
                return;
            }
            window.sessionStorage.setItem(STAFF_ROUTE_MEMORY_KEY, path);
        } catch (error) {
            // ignore storage failures
        }

        const payload = JSON.stringify({ path });
        if (navigator.sendBeacon) {
            try {
                const blob = new Blob([payload], { type: "application/json" });
                if (navigator.sendBeacon("/api/session/view", blob)) {
                    return;
                }
            } catch (error) {
                // fall through to fetch
            }
        }

        fetch("/api/session/view", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(document.querySelector('meta[name="csrf-token"]')?.content
                    ? {
                          "X-CSRF-Token": document.querySelector(
                              'meta[name="csrf-token"]'
                          ).content,
                      }
                    : {}),
            },
            credentials: "same-origin",
            keepalive: true,
            body: payload,
        }).catch(() => {});
    };
    window.VinDevsPageLoader = {
        show: showRouteLoader,
    };
    if (appShell) {
        appShell.setAttribute("data-app-ready", "true");
    }
    document
        .querySelectorAll("textarea:not([maxlength])")
        .forEach((node) => {
            node.setAttribute("maxlength", "4000");
        });
    if (loader) {
        hideInitialLoader();
    }
    window.addEventListener("pageshow", hideInitialLoader);
    rememberStaffRoute(false);
    window.addEventListener("hashchange", () => {
        rememberStaffRoute(true);
    });
    window.addEventListener("popstate", () => {
        rememberStaffRoute(true);
    });
    document.addEventListener("click", (event) => {
        if (event.defaultPrevented || event.button !== 0) return;
        if (!(event.target instanceof Element)) return;
        const anchor = event.target.closest("a[data-middleman-download-warning]");
        if (!anchor) return;
        const warning =
            anchor.getAttribute("data-middleman-download-warning") ||
            "You are about to open or download a case delivery file. Only continue after validating the source and scanning anything executable or archived.";
        event.preventDefault();
        window.VinDialog.confirm({
            title: "Open delivery file?",
            body: warning,
            tone: "warning",
            confirmLabel: "Open file",
        }).then((confirmed) => {
            if (!confirmed) return;
            if (anchor.target === "_blank" || anchor.hasAttribute("download")) {
                window.open(anchor.href, "_blank", "noopener");
            } else {
                window.location.href = anchor.href;
            }
        });
    });
    document.addEventListener("click", (event) => {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return;
        }
        if (!(event.target instanceof Element)) return;
        const anchor = event.target.closest("a[href]");
        if (!anchor || !loader) return;
        if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
        if (anchor.getAttribute("data-no-route-loading") === "true") return;
        const href = anchor.getAttribute("href");
        if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
        let url;
        try {
            url = new URL(href, window.location.href);
        } catch (error) {
            return;
        }
        if (url.origin !== window.location.origin) return;
        if (
            url.pathname === window.location.pathname &&
            url.search === window.location.search &&
            url.hash
        ) {
            return;
        }
        queueMicrotask(() => {
            if (!event.defaultPrevented) {
                showRouteLoader(anchor.getAttribute("data-route-loading") || url.href);
            }
        });
    });

    document.addEventListener("submit", (event) => {
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || !loader) return;
        const action = form.getAttribute("action") || window.location.href;
        const profileKey =
            form.getAttribute("data-route-loading") ||
            (window.location.pathname.startsWith("/staff/setup") ? "save" : resolveLoaderProfileFromUrl(action));
        queueMicrotask(() => {
            if (!event.defaultPrevented) {
                showRouteLoader(profileKey);
            }
        });
    });

    if (onboarding && !(window.VinDevsReactUX && window.VinDevsReactUX.enabled)) {
try {
    const hasSeen = window.localStorage.getItem(onboardingKey);
    if (!hasSeen) {
        onboarding.setAttribute("data-active", "true");
    }

} catch (error) {
    onboarding.setAttribute("data-active", "true");
}
const dismissButton = onboarding.querySelector("[data-onboarding-dismiss]");
if (dismissButton) {
    dismissButton.addEventListener("click", (event) => {
        event.preventDefault();
        onboarding.setAttribute("data-active", "false");
        try {
            window.localStorage.setItem(onboardingKey, "1");
        } catch (error) {
            // ignore storage errors
        }
    });
}
    }

    const setUnlocked = (state) => {
        if (!nav || !navContainer) return;
        if (state && !allowMoveResize()) return;
        nav.classList.toggle("nav-unlocked", state);
        navContainer.classList.toggle("nav-unlocked", state);
    };
    const isNavUnlocked = () =>
        (nav && nav.classList.contains("nav-unlocked")) ||
        (navContainer && navContainer.classList.contains("nav-unlocked"));
    const NAV_COMPACT_BREAKPOINT = 1100;
    const NAV_IDLE_TIMEOUT = 5000;
    let navIdleTimer = null;
    const REVEAL_THICKNESS = 28;
    const isTouchLike = () =>
        (typeof navigator !== "undefined" &&
            "maxTouchPoints" in navigator &&
            navigator.maxTouchPoints > 0) ||
        window.matchMedia("(hover: none)").matches;
    const canAutoHideNav = () =>
        allowAutoHide() &&
        !isTouchLike() &&
        window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
        window.innerWidth > NAV_COMPACT_BREAKPOINT;
    const positionNavReveal = () => {
        if (!navContainer || !(navReveal instanceof HTMLElement)) return;
        const rect = navContainer.getBoundingClientRect();
        const mode = navContainer.dataset.navMode || "top";
        let left = rect.left;
        let top = rect.top;
        let width = rect.width;
        let height = rect.height;
        if (mode === "left") {
            width = Math.min(REVEAL_THICKNESS, rect.width);
        } else if (mode === "right") {
            width = Math.min(REVEAL_THICKNESS, rect.width);
            left = rect.right - width;
        } else {
            height = rect.height;
        }
        navReveal.style.left = String(Math.max(0, left)) + "px";
        navReveal.style.top = String(Math.max(0, top)) + "px";
        navReveal.style.width = String(Math.max(0, width)) + "px";
        navReveal.style.height = String(Math.max(0, height)) + "px";
    };
    const setRevealActive = (active) => {
        if (!(navReveal instanceof HTMLElement)) return;
        if (active) {
            navReveal.setAttribute("data-active", "true");
            positionNavReveal();
        } else {
            navReveal.removeAttribute("data-active");
        }
    };
    const setNavHidden = (hidden) => {
        if (!navContainer) return;
        if (!canAutoHideNav()) {
            navContainer.removeAttribute("data-nav-hidden");
            setRevealActive(false);
            return;
        }
        if (hidden && isNavUnlocked()) return;
        if (!hidden) {
            navContainer.removeAttribute("data-nav-hidden");
            setRevealActive(false);
            return;
        }
        navContainer.setAttribute("data-nav-hidden", "true");
        setRevealActive(true);
    };
    const syncNavPreferences = () => {
        if (navContainer) {
            navContainer.setAttribute(
                "data-nav-autohide",
                allowAutoHide() ? "on" : "off"
            );
            navContainer.setAttribute(
                "data-nav-move-resize",
                allowMoveResize() ? "on" : "off"
            );
        }
        if (!allowMoveResize()) {
            setUnlocked(false);
        }
        if (!allowAutoHide()) {
            setNavHidden(false);
        }
    };
    let handleHoverLock = false;
    const scheduleNavHide = () => {
        if (!navContainer) return;
        if (handleHoverLock) return;
        if (!allowAutoHide()) {
            navContainer.removeAttribute("data-nav-hidden");
            setRevealActive(false);
            return;
        }
        if (!canAutoHideNav()) {
            navContainer.removeAttribute("data-nav-hidden");
            return;
        }
        if (allowInstantHide()) {
            setNavHidden(true);
            return;
        }
        if (navIdleTimer) window.clearTimeout(navIdleTimer);
        const delay = allowInstantHide() ? 0 : NAV_IDLE_TIMEOUT;
        navIdleTimer = window.setTimeout(() => setNavHidden(true), delay);
    };
    const markNavActive = () => {
        setNavHidden(false);
        scheduleNavHide();
    };
    const showNavHandles = () => {
        if (!navContainer) return;
        handleHoverLock = true;
        navContainer.setAttribute("data-nav-handle-visible", "true");
        markNavActive();
    };
    const hideNavHandles = () => {
        if (!navContainer) return;
        handleHoverLock = false;
        navContainer.removeAttribute("data-nav-handle-visible");
        scheduleNavHide();
    };
    const handleTargets = [navHandleGroup, navResize, navMinimize].filter(
        (node) => node instanceof HTMLElement
    );
    handleTargets.forEach((target) => {
        target.addEventListener("pointerenter", showNavHandles);
        target.addEventListener("pointermove", showNavHandles);
        target.addEventListener("pointerleave", hideNavHandles);
    });

    window.addEventListener("vindevs-nav-preferences", (event) => {
        const detail = event?.detail;
        if (!detail || typeof detail !== "object") return;
        navPreferences = {
            ...navPreferences,
            ...detail,
        };
        if (isMiddlemanRoomPage) {
            navPreferences = {
                autoHide: false,
                instantHide: false,
                allowMoveResize: false,
            };
        }
        syncNavPreferences();
    });

    const setOpen = (open) => {
        if (!navPanel || !navToggle) return;
        navPanel.setAttribute("data-open", open ? "true" : "false");
        if (window.innerWidth <= NAV_COMPACT_BREAKPOINT) {
            navToggle.setAttribute("aria-expanded", open ? "true" : "false");
        } else {
            navToggle.setAttribute("aria-expanded", "false");
        }
    };

    let layoutMode =
        window.innerWidth > NAV_COMPACT_BREAKPOINT ? "desktop" : "mobile";

    const syncLayout = () => {
        if (!navPanel || !navToggle) return;
        const mode =
            window.innerWidth > NAV_COMPACT_BREAKPOINT ? "desktop" : "mobile";
        if (mode === "desktop") {
            navPanel.setAttribute("data-open", "true");
            navToggle.setAttribute("aria-expanded", "false");
        } else if (mode !== layoutMode) {
            navPanel.setAttribute("data-open", "false");
            navToggle.setAttribute("aria-expanded", "false");
        } else {
            const isOpen = navPanel.getAttribute("data-open") === "true";
            navToggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
        }
        layoutMode = mode;
        scheduleNavHide();
    };

    if (navToggle && navPanel) {
        navToggle.addEventListener("click", () => {
            const isOpen = navPanel.getAttribute("data-open") === "true";
            setOpen(!isOpen);
            markNavActive();
        });
    }

    const NAV_STATE_KEY = "vindevs-nav-state";
    const NAV_MINIMIZED_WIDTH = 72;
    const NAV_STATE_VERSION = 2;
    const computeDockWidth = () => {
        const min = 260;
        const max = 340;
        const ideal = Math.round(window.innerWidth * 0.22);
        return Math.max(min, Math.min(max, ideal));
    };
    const readNavState = () => {
        try {
            const parsed = JSON.parse(localStorage.getItem(NAV_STATE_KEY) || "{}");
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (error) {
            return {};
        }
    };
    const persistNavState = (state) => {
        try {
            localStorage.setItem(NAV_STATE_KEY, JSON.stringify(state));
        } catch (error) {
            // ignore storage errors
        }
    };
    const baseNavState = () => ({
        mode: "top",
        x: 18,
        y: 12,
        width: nav?.offsetWidth || 960,
        minimized: false,
        version: NAV_STATE_VERSION,
    });
    const setNavLayoutWidth = (value) => {
        const targets = [document.documentElement, document.body].filter(Boolean);
        targets.forEach((node) => {
            if (!node) return;
            if (!value) {
                node.style.removeProperty("--nav-undocked-width");
            } else {
                node.style.setProperty("--nav-undocked-width", value);
            }
        });
    };
    const clampNavState = (state) => {
        const mode = typeof state.mode === "string" ? state.mode : "top";
        const sideMode = mode === "left" || mode === "right";
        const minWidth = sideMode ? 240 : 360;
        const maxWidth = sideMode
            ? Math.max(minWidth, Math.min(420, window.innerWidth - 8))
            : Math.max(minWidth, Math.min(1200, window.innerWidth - 24));
        const defaultWidth = sideMode ? computeDockWidth() : 960;
        const width = Math.min(
            Math.max(Math.round(state.width ?? defaultWidth), minWidth),
            maxWidth
        );
        const paddingX = sideMode ? 0 : 12;
        const maxX = Math.max(paddingX, window.innerWidth - width - paddingX);
        const defaultX =
            mode === "right" ? maxX : sideMode ? 0 : 16;
        const x = Math.min(
            Math.max(Math.round(state.x ?? defaultX), paddingX),
            maxX
        );
        const minY = sideMode ? 0 : 8;
        const maxY = sideMode
            ? Math.max(minY, window.innerHeight - 220)
            : Math.max(8, window.innerHeight - 120);
        const defaultY = sideMode ? 12 : 12;
        const y = Math.min(
            Math.max(Math.round(state.y ?? defaultY), minY),
            maxY
        );
        const minimized = state.minimized === true && (sideMode || mode === "top" || mode === "float");
        return { ...state, mode, width, x, y, minimized, version: NAV_STATE_VERSION };
    };
    const isInTopDockRange = (state, buffer) => {
        if (state.mode !== "float") return false;
        const topBuffer = Number.isFinite(buffer) ? buffer : 84;
        const dockWidth = computeDockWidth();
        const navWidth = state.width ?? nav?.offsetWidth ?? dockWidth;
        const navCenterX = (state.x ?? 0) + navWidth / 2;
        const centerX = window.innerWidth / 2;
        const centerSnapBuffer = Math.max(
            110,
            Math.min(240, window.innerWidth * 0.14)
        );
        return (
            (state.y ?? 0) < topBuffer &&
            Math.abs(navCenterX - centerX) <= centerSnapBuffer
        );
    };
    const snapNavState = (state) => {
        if (state.mode !== "float") return state;
        const snapBuffer = 72;
        const dockWidth = computeDockWidth();
        const navWidth = state.width ?? nav?.offsetWidth ?? dockWidth;
        const rightGap =
            window.innerWidth - (state.x ?? 0) - navWidth;
        if ((state.x ?? 0) < snapBuffer) {
            return {
                ...state,
                mode: "left",
                width: dockWidth,
                x: 0,
                y: 12,
                minimized: state.minimized === true,
            };
        }
        if (rightGap < snapBuffer) {
            return {
                ...state,
                mode: "right",
                width: dockWidth,
                x: Math.max(0, window.innerWidth - dockWidth),
                y: 12,
                minimized: state.minimized === true,
            };
        }
        if (isInTopDockRange(state, 72)) {
            return {
                ...state,
                mode: "top",
                x: 18,
                y: 12,
            };
        }
        return state;
    };
    const getDockPreview = (state) => {
        if (state.mode !== "float") return null;
        const previewBuffer = 96;
        if (isInTopDockRange(state, previewBuffer)) return "top";
        const dockWidth = computeDockWidth();
        const rightGap =
            window.innerWidth - (state.x ?? 0) - (state.width ?? nav?.offsetWidth ?? dockWidth);
        if ((state.x ?? 0) < previewBuffer) return "left";
        if (rightGap < previewBuffer) return "right";
        return null;
    };
    const setDockPreview = (side) => {
        if (navDockIndicator instanceof HTMLElement) {
            navDockIndicator.setAttribute("data-nav-dock", side || "none");
        }
        if (navContainer) {
            if (side) {
                navContainer.setAttribute("data-nav-dock-preview", side);
            } else {
                navContainer.removeAttribute("data-nav-dock-preview");
            }
        }
    };
    const syncMinimizeButton = (minimized) => {
        if (!(navMinimize instanceof HTMLElement)) return;
        navMinimize.setAttribute("aria-pressed", minimized ? "true" : "false");
        navMinimize.setAttribute(
            "aria-label",
            minimized ? "Expand navigation" : "Minimize navigation"
        );
        navMinimize.setAttribute(
            "data-vd-tip",
            minimized ? "Expand navigation" : "Minimize navigation"
        );
        navMinimize.removeAttribute("title");
    };

    const storedNavState = readNavState();
    const shouldTrustStoredNavState = storedNavState.version === NAV_STATE_VERSION;
    let navState = clampNavState(
        shouldTrustStoredNavState
            ? { ...baseNavState(), ...storedNavState, minimized: false }
            : { ...baseNavState(), mode: "top", x: 18, y: 12, width: 960, minimized: false }
    );

    const applyNavState = (nextState, options = {}) => {
        if (!nav || !navContainer) return;
        const { persist = true } = options;
        const viewportLocked =
            window.innerWidth < NAV_COMPACT_BREAKPOINT;
        const merged = clampNavState({ ...navState, ...nextState });
        const roomLockedState = isMiddlemanRoomPage
            ? clampNavState({
                  ...merged,
                  mode: "top",
                  x: 18,
                  y: 12,
                  width: Math.max(360, Math.min(960, window.innerWidth - 24)),
              })
            : merged;
        const applied =
            viewportLocked || isMiddlemanRoomPage
                ? { ...roomLockedState, mode: "top" }
                : roomLockedState;
        navState = roomLockedState;
        let persistedState = { ...roomLockedState };
        if (applied.mode !== "float") {
            setDockPreview(null);
        }
        nav.dataset.navMode = applied.mode || "top";
        navContainer.dataset.navMode = applied.mode || "top";
        if (navPanel) navPanel.dataset.navMode = applied.mode || "top";
        const isSideMode = applied.mode === "left" || applied.mode === "right";
        const isMinimized = applied.minimized === true;
        navContainer.setAttribute("data-nav-minimized", isMinimized ? "true" : "false");
        nav.setAttribute("data-nav-minimized", isMinimized ? "true" : "false");
        syncMinimizeButton(isMinimized);
        const body = document.body;
        const root = document.documentElement;
        if (body) body.setAttribute("data-nav-undocked", applied.mode || "top");
        if (root) root.setAttribute("data-nav-undocked", applied.mode || "top");
        if (isSideMode) {
            const dockWidth = computeDockWidth();
            const widthPx = Math.min(
                applied.width ?? dockWidth,
                Math.min(420, window.innerWidth - 8)
            );
            const widthValue = String(widthPx) + "px";
            const layoutWidthValue = String(isMinimized ? NAV_MINIMIZED_WIDTH : widthPx) + "px";
            const dockY = 12;
            const sideX =
                applied.mode === "left"
                    ? 0
                    : Math.max(
                          0,
                          window.innerWidth - widthPx
                      );
            const xValue =
                applied.mode === "left"
                    ? "0px"
                    : String(sideX) + "px";
            navContainer.style.setProperty("--nav-expanded-width", widthValue);
            navContainer.style.setProperty(
                "--nav-float-width",
                isMinimized ? String(NAV_MINIMIZED_WIDTH) + "px" : widthValue
            );
            navContainer.style.setProperty("--nav-float-x", xValue);
            navContainer.style.setProperty(
                "--nav-float-y",
                String(dockY) + "px"
            );
            setNavLayoutWidth(layoutWidthValue);
            setOpen(true);
            persistedState = {
                ...persistedState,
                mode: applied.mode,
                width: widthPx,
                x: sideX,
                y: dockY,
                minimized: isMinimized,
                version: NAV_STATE_VERSION,
            };
        } else if (applied.mode !== "top") {
            const widthValue =
                String(applied.width ?? nav.offsetWidth ?? 320) + "px";
            navContainer.style.removeProperty("--nav-expanded-width");
            navContainer.style.setProperty("--nav-float-width", widthValue);
            navContainer.style.setProperty(
                "--nav-float-x",
                String(applied.x ?? 12) + "px"
            );
            navContainer.style.setProperty(
                "--nav-float-y",
                String(applied.y ?? 12) + "px"
            );
            setNavLayoutWidth(widthValue);
            setOpen(true);
            persistedState = {
                ...persistedState,
                mode: applied.mode,
                minimized: isMinimized,
                version: NAV_STATE_VERSION,
            };
        } else {
            navContainer.style.removeProperty("--nav-float-x");
            navContainer.style.removeProperty("--nav-float-y");
            navContainer.style.removeProperty("--nav-float-width");
            navContainer.style.removeProperty("--nav-expanded-width");
            setNavLayoutWidth(null);
            persistedState = {
                ...persistedState,
                mode: "top",
                minimized: isMinimized,
                version: NAV_STATE_VERSION,
            };
        }
        navState = persistedState;
        positionNavReveal();
        if (!viewportLocked && !isMiddlemanRoomPage && persist) {
            persistNavState(persistedState);
        }
    };

if (nav && navContainer) {
        applyNavState(navState, { persist: false });

        let dragOrigin = null;
        const endDrag = () => {
            if (!dragOrigin) return;
            nav.removeAttribute("data-dragging");
            navContainer?.removeAttribute("data-nav-dragging");
            dragOrigin = null;
            applyNavState(snapNavState(navState));
            setDockPreview(null);
            window.removeEventListener("pointermove", onDrag);
            window.removeEventListener("pointerup", endDrag);
        };
        const onDrag = (event) => {
            if (!dragOrigin) return;
            applyNavState(
                {
                    x: dragOrigin.startX + (event.clientX - dragOrigin.x),
                    y: dragOrigin.startY + (event.clientY - dragOrigin.y),
                },
                { persist: false }
            );
            setDockPreview(getDockPreview(navState));
        };
        const startDrag = (event) => {
            if (window.innerWidth < NAV_COMPACT_BREAKPOINT) return;
            if (!allowMoveResize()) return;
            if (!isNavUnlocked()) return;
            const nextMode = "float";
            navState = { ...navState, mode: nextMode };
            applyNavState({ mode: nextMode }, { persist: false });
            dragOrigin = {
                x: event.clientX,
                y: event.clientY,
                startX: navState.x ?? 16,
                startY: navState.y ?? 12,
            };
            nav.setAttribute("data-dragging", "true");
            navContainer?.setAttribute("data-nav-dragging", "true");
            scheduleLock();
            window.addEventListener("pointermove", onDrag);
            window.addEventListener("pointerup", endDrag);
        };

        let resizeOrigin = null;
        const endResize = () => {
            if (!resizeOrigin) return;
            nav.removeAttribute("data-resizing");
            navContainer?.removeAttribute("data-nav-resizing");
            resizeOrigin = null;
            applyNavState(navState);
            setDockPreview(null);
            window.removeEventListener("pointermove", onResize);
            window.removeEventListener("pointerup", endResize);
        };
        const onResize = (event) => {
            if (!resizeOrigin) return;
            const delta = event.clientX - resizeOrigin.x;
            const direction = navState.mode === "right" ? -1 : 1;
            applyNavState(
                {
                    width: resizeOrigin.width + delta * direction,
                },
                { persist: false }
            );
        };
        const startResize = (event) => {
            if (window.innerWidth < NAV_COMPACT_BREAKPOINT) return;
            if (!allowMoveResize()) return;
            if (!isNavUnlocked()) return;
            const nextMode = navState.mode === "top" ? "float" : navState.mode;
            applyNavState({ mode: nextMode }, { persist: false });
            resizeOrigin = {
                x: event.clientX,
                width: navState.width ?? nav.offsetWidth ?? 320,
            };
            nav.setAttribute("data-resizing", "true");
            navContainer?.setAttribute("data-nav-resizing", "true");
            scheduleLock();
            window.addEventListener("pointermove", onResize);
            window.addEventListener("pointerup", endResize);
        };
        if (navResize) {
            navResize.addEventListener("pointerdown", (event) => {
                if (window.innerWidth < NAV_COMPACT_BREAKPOINT) return;
                if (!allowMoveResize()) return;
                event.preventDefault();
                if (!isNavUnlocked()) setUnlocked(true);
                markNavActive();
                startResize(event);
            });
        }
        if (navMove) {
            navMove.addEventListener("pointerdown", (event) => {
                if (window.innerWidth < NAV_COMPACT_BREAKPOINT) return;
                if (!allowMoveResize()) return;
                event.preventDefault();
                if (!isNavUnlocked()) setUnlocked(true);
                markNavActive();
                startDrag(event);
            });
        }
        if (navMinimize) {
            navMinimize.addEventListener("click", (event) => {
                if (window.innerWidth < NAV_COMPACT_BREAKPOINT) return;
                if (!allowMoveResize()) return;
                event.preventDefault();
                event.stopPropagation();
                const currentMode = navState.mode || "top";
                const nextMinimized = navState.minimized !== true;
                applyNavState({
                    mode: currentMode,
                    width: navState.width || computeDockWidth(),
                    minimized: nextMinimized,
                });
                setUnlocked(false);
                markNavActive();
            });
        }

        const CLICK_WINDOW = 900;
        const CLICK_COUNT = 3;
        let clickHistory = [];
        let autoLockTimer = null;
        const scheduleLock = () => {
            if (autoLockTimer) window.clearTimeout(autoLockTimer);
            autoLockTimer = window.setTimeout(() => setUnlocked(false), 12000);
        };

        if (nav) {
            nav.addEventListener("pointerdown", (event) => {
                if (!(event.target instanceof HTMLElement)) return;
                if (event.target.closest("a") || event.target.closest("button")) return;
                if (event.target.closest("[data-nav-resize]")) return;
                if (event.target.closest("[data-nav-minimize]")) return;
                if (window.innerWidth < NAV_COMPACT_BREAKPOINT) return;
                if (!allowMoveResize()) return;
                markNavActive();

                const now = Date.now();
                clickHistory = clickHistory.filter((ts) => now - ts < CLICK_WINDOW);
                clickHistory.push(now);

                if (!isNavUnlocked() && clickHistory.length >= CLICK_COUNT) {
                    setUnlocked(true);
                    const mode = navState.mode === "top" ? "float" : navState.mode;
                    applyNavState({ ...navState, mode }, { persist: false });
                    scheduleLock();
                    startDrag(event);
                    return;
                }

                if (isNavUnlocked()) {
                    scheduleLock();
                    startDrag(event);
                }
            });
        }

        window.addEventListener("resize", () => {
            applyNavState(navState, { persist: false });
        });
    } else {
        setUnlocked(false);
        if (navContainer) navContainer.dataset.navMode = "top";
        if (nav) nav.dataset.navMode = "top";
        document.body?.setAttribute("data-nav-undocked", "top");
        document.documentElement?.setAttribute("data-nav-undocked", "top");
    }

    window.addEventListener("resize", syncLayout);
    window.addEventListener(
        "scroll",
        () => {
            if (navReveal && navReveal.getAttribute("data-active") === "true") {
                positionNavReveal();
            }
        },
        { passive: true }
    );
    syncLayout();
    syncNavPreferences();
    if (navContainer) {
        ["mouseenter", "focusin", "pointerdown", "pointermove"].forEach(
            (eventName) => {
                navContainer.addEventListener(eventName, markNavActive);
            }
        );
        ["mouseleave", "focusout"].forEach((eventName) => {
            navContainer.addEventListener(eventName, scheduleNavHide);
        });
    }
    if (navReveal instanceof HTMLElement) {
        navReveal.addEventListener("mouseenter", markNavActive);
        navReveal.addEventListener("pointermove", markNavActive);
    }
    scheduleNavHide();
});
(() => {
    const STYLE_FLAGS_KEY = "vindevs-style-flags";
    const UI_VARIANT = "contrast-interactive";
    const FOCUS_MODE_ATTR = "data-focus-mode";
    const VARIANT_QUERY_KEY = "ui";
    const UI_VARIANT_LABEL = "Focus Mode";
    const UI_VARIANT_LABEL_ON = "Focus Mode On";
    const FOCUS_MODE_API = "/api/focus-mode";
    const DEFAULT_UPGRADE_HREF = "/profile/premium-management";
    const DEFAULT_LOGIN_HREF = "/login/start";
    let toggleButtons = [];
    let progressNode = null;
    let focusModeRoot = null;
    let shortcutsContainer = null;
    let launcherWindow = null;
    let launcherGrid = null;
    let filesWindow = null;
    let filesGrid = null;
    let contextMenu = null;
    let clockNode = null;
    let statusNode = null;
    let bootstrapPayload = {
        currentTitle: document.title || "Workspace",
        premiumState: "unknown",
        filesGroups: [],
        launcherSections: [],
        desktopShortcuts: [],
        dockAppIds: [],
        sessionUsername: null,
    };
    let workspaceData = null;
    let workspacePromise = null;
    let clockTimer = null;
    let syncInteractiveEffects = () => {};
    let teardownPointerTracking = null;
    let teardownTilt = null;

    const variantTargets = () =>
        [document.documentElement, document.body].filter(Boolean);

    const readStyleFlags = () => {
        try {
            const parsed = JSON.parse(
                localStorage.getItem(STYLE_FLAGS_KEY) || "{}"
            );
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (error) {
            return {};
        }
    };

    const persistStyleFlags = (flags) => {
        try {
            localStorage.setItem(
                STYLE_FLAGS_KEY,
                JSON.stringify(flags)
            );
        } catch (error) {
            // Ignore storage errors
        }
    };

    const isVariantEnabled = () => {
        const bodyFocus =
            document.body &&
            document.body.getAttribute(FOCUS_MODE_ATTR);
        const rootFocus =
            document.documentElement &&
            document.documentElement.getAttribute(FOCUS_MODE_ATTR);
        const bodyVariant =
            document.body &&
            document.body.getAttribute("data-ui-variant");
        const rootVariant =
            document.documentElement &&
            document.documentElement.getAttribute("data-ui-variant");
        return (
            bodyFocus === "true" ||
            rootFocus === "true" ||
            bodyVariant === UI_VARIANT ||
            rootVariant === UI_VARIANT
        );
    };

    const readVariantFromQuery = () => {
        try {
            const raw = new URLSearchParams(
                window.location.search
            ).get(VARIANT_QUERY_KEY);
            if (!raw) return null;
            const normalized = raw.trim().toLowerCase();
            if (
                normalized === "contrast" ||
                normalized === "contrast-plus" ||
                normalized === "interactive" ||
                normalized === "focus" ||
                normalized === "focus-mode" ||
                normalized === "clarity"
            ) {
                return "on";
            }
            if (
                normalized === "classic" ||
                normalized === "default" ||
                normalized === "base"
            ) {
                return "off";
            }
            return null;
        } catch (error) {
            return null;
        }
    };

    const escapeHtml = (value) =>
        String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

    const withFocusQuery = (href) => {
        if (typeof href !== "string" || !href.trim()) return href;
        if (href.startsWith("#") || href.startsWith("javascript:")) {
            return href;
        }
        try {
            const url = new URL(href, window.location.origin);
            if (url.origin !== window.location.origin) {
                return href;
            }
            url.searchParams.set(VARIANT_QUERY_KEY, "focus");
            return `${url.pathname}${url.search}${url.hash}`;
        } catch (error) {
            return href;
        }
    };

    const decorateFocusLinks = (scope) => {
        if (!(scope instanceof Element || scope instanceof Document)) return;
        scope.querySelectorAll("a[href]").forEach((node) => {
            if (!(node instanceof HTMLAnchorElement)) return;
            if (node.dataset.focusHrefDecorated === "true") return;
            const href = node.getAttribute("href");
            const nextHref = withFocusQuery(href);
            if (nextHref && nextHref !== href) {
                node.setAttribute("href", nextHref);
            }
            node.dataset.focusHrefDecorated = "true";
        });
    };

    const readBootstrap = () => {
        const node = document.getElementById("focus-mode-bootstrap");
        if (!node || !node.textContent) return bootstrapPayload;
        try {
            const parsed = JSON.parse(node.textContent);
            if (parsed && typeof parsed === "object") {
                bootstrapPayload = {
                    ...bootstrapPayload,
                    ...parsed,
                };
            }
        } catch (error) {
            console.warn("Failed to parse focus mode bootstrap:", error);
        }
        return bootstrapPayload;
    };

    const syncToggleButtons = (enabled) => {
        toggleButtons.forEach((button) => {
            if (!(button instanceof HTMLElement)) return;
            button.setAttribute(
                "aria-pressed",
                enabled ? "true" : "false"
            );
            const label =
                button.querySelector(".nav-focusmode-button__label") ||
                button.querySelector("[data-ui-variant-label]");
            if (label) {
                label.textContent = enabled
                    ? UI_VARIANT_LABEL_ON
                    : UI_VARIANT_LABEL;
            }
        });
    };

    const hideContextMenu = () => {
        if (!(contextMenu instanceof HTMLElement)) return;
        contextMenu.hidden = true;
        contextMenu.innerHTML = "";
    };

    const closeLauncherWindow = () => {
        if (!(launcherWindow instanceof HTMLElement)) return;
        launcherWindow.hidden = true;
        syncDockState();
    };

    const openLauncherWindow = () => {
        if (!(launcherWindow instanceof HTMLElement)) return;
        if (filesWindow instanceof HTMLElement) {
            filesWindow.hidden = true;
        }
        launcherWindow.hidden = false;
        hideContextMenu();
        syncDockState();
    };

    const closeFilesWindow = () => {
        if (!(filesWindow instanceof HTMLElement)) return;
        filesWindow.hidden = true;
        syncDockState();
    };

    const openFilesWindow = () => {
        if (!(filesWindow instanceof HTMLElement)) return;
        if (launcherWindow instanceof HTMLElement) {
            launcherWindow.hidden = true;
        }
        filesWindow.hidden = false;
        hideContextMenu();
        syncDockState();
    };

    const syncRootState = (enabled) => {
        if (focusModeRoot instanceof HTMLElement) {
            focusModeRoot.setAttribute(
                "aria-hidden",
                enabled ? "false" : "true"
            );
        }
        if (!enabled) {
            hideContextMenu();
            closeLauncherWindow();
            closeFilesWindow();
        }
    };

    const setVariant = (enabled, options = {}) => {
        const persist = options.persist !== false;
        variantTargets().forEach((node) => {
            if (!node) return;
            if (enabled) {
                node.setAttribute("data-ui-variant", UI_VARIANT);
                node.setAttribute(FOCUS_MODE_ATTR, "true");
            } else {
                node.removeAttribute("data-ui-variant");
                node.removeAttribute(FOCUS_MODE_ATTR);
            }
        });
        syncToggleButtons(enabled);
        syncRootState(enabled);
        syncInteractiveEffects();
        if (persist) {
            const flags = readStyleFlags();
            if (enabled) {
                flags.uiVariant = UI_VARIANT;
            } else {
                delete flags.uiVariant;
            }
            persistStyleFlags(flags);
        }
        document.dispatchEvent(
            new CustomEvent("vindevs:ui-variant", {
                detail: {
                    enabled,
                    id: UI_VARIANT,
                },
            })
        );
        syncDockState();
    };

    const updateStatus = (message) => {
        if (statusNode instanceof HTMLElement) {
            statusNode.textContent = message || "";
        }
    };

    const getWorkspaceSummaryMessage = (workspace) => {
        const posts = Array.isArray(workspace?.posts)
            ? workspace.posts.length
            : 0;
        const bookmarks = Array.isArray(workspace?.bookmarks)
            ? workspace.bookmarks.length
            : 0;
        const parts = [];
        if (posts > 0) {
            parts.push(
                `${posts} live ${posts === 1 ? "post" : "posts"}`
            );
        }
        if (bookmarks > 0) {
            parts.push(
                `${bookmarks} pinned ${
                    bookmarks === 1 ? "shortcut" : "shortcuts"
                }`
            );
        }
        return parts.length > 0
            ? parts.join(" • ")
            : "Developer OS active";
    };

    const syncProgress = () => {
        if (!(progressNode instanceof HTMLElement)) return;
        const max =
            document.documentElement.scrollHeight -
            window.innerHeight;
        const ratio =
            max > 0
                ? Math.min(
                      1,
                      Math.max(0, window.scrollY / max)
                  )
                : 0;
        progressNode.style.width =
            String((ratio * 100).toFixed(2)) + "%";
    };

    const canUseInteractiveEffects = () => {
        if (
            window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            return false;
        }
        if (
            window.matchMedia &&
            window.matchMedia("(pointer: coarse)").matches
        ) {
            return false;
        }
        if (
            typeof navigator !== "undefined" &&
            typeof navigator.hardwareConcurrency === "number" &&
            navigator.hardwareConcurrency > 0 &&
            navigator.hardwareConcurrency <= 2
        ) {
            return false;
        }
        return true;
    };

    const initPointerTracking = () => {
        let frame = null;
        let pointX = window.innerWidth / 2;
        let pointY = window.innerHeight / 3;
        const flush = () => {
            frame = null;
            variantTargets().forEach((node) => {
                if (!node) return;
                node.style.setProperty(
                    "--cursor-x",
                    String(pointX) + "px"
                );
                node.style.setProperty(
                    "--cursor-y",
                    String(pointY) + "px"
                );
            });
        };
        const onPointerMove = (event) => {
            pointX = event.clientX;
            pointY = event.clientY;
            if (frame) return;
            frame = window.requestAnimationFrame(flush);
        };
        flush();
        window.addEventListener("pointermove", onPointerMove, {
            passive: true,
        });
        return () => {
            if (frame) {
                window.cancelAnimationFrame(frame);
                frame = null;
            }
            window.removeEventListener("pointermove", onPointerMove);
        };
    };

    const initTilt = () => {
        const nodes = Array.from(
            document.querySelectorAll(
                ".panel, .card, .section-block, .marketplace-card, .portfolio-card, .hero-aside"
            )
        );
        const removeListeners = [];
        nodes.forEach((node) => {
            if (!(node instanceof HTMLElement)) return;
            node.classList.add("interactive-tilt");
            const resetTilt = () => {
                node.style.removeProperty("--tilt-x");
                node.style.removeProperty("--tilt-y");
            };
            const onPointerMove = (event) => {
                if (!isVariantEnabled()) return;
                const rect = node.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                const px =
                    (event.clientX - rect.left) / rect.width;
                const py =
                    (event.clientY - rect.top) / rect.height;
                const tiltX = ((0.5 - py) * 3.5).toFixed(2);
                const tiltY = ((px - 0.5) * 3.5).toFixed(2);
                node.style.setProperty(
                    "--tilt-x",
                    tiltX + "deg"
                );
                node.style.setProperty(
                    "--tilt-y",
                    tiltY + "deg"
                );
            };
            node.addEventListener("pointerleave", resetTilt);
            node.addEventListener("pointermove", onPointerMove);
            removeListeners.push(() => {
                node.removeEventListener("pointerleave", resetTilt);
                node.removeEventListener("pointermove", onPointerMove);
                resetTilt();
                node.classList.remove("interactive-tilt");
            });
        });
        return () => {
            removeListeners.forEach((remove) => remove());
        };
    };

    const updateClock = () => {
        if (!(clockNode instanceof HTMLElement)) return;
        try {
            const formatter = new Intl.DateTimeFormat(undefined, {
                hour: "numeric",
                minute: "2-digit",
            });
            clockNode.textContent = formatter.format(new Date());
        } catch (error) {
            clockNode.textContent = new Date().toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
            });
        }
    };

    const getPremiumStateHint = () => {
        const explicit =
            toggleButtons[0] &&
            toggleButtons[0].getAttribute("data-focus-mode-premium-state");
        if (
            explicit === "active" ||
            explicit === "inactive" ||
            explicit === "unknown"
        ) {
            return explicit;
        }
        if (
            bootstrapPayload &&
            (bootstrapPayload.premiumState === "active" ||
                bootstrapPayload.premiumState === "inactive" ||
                bootstrapPayload.premiumState === "unknown")
        ) {
            return bootstrapPayload.premiumState;
        }
        return "unknown";
    };

    const setPremiumStateHint = (value) => {
        if (
            value !== "active" &&
            value !== "inactive" &&
            value !== "unknown"
        ) {
            return;
        }
        bootstrapPayload.premiumState = value;
        toggleButtons.forEach((button) => {
            if (!(button instanceof HTMLElement)) return;
            button.setAttribute("data-focus-mode-premium-state", value);
            let pill = button.querySelector(".nav-focusmode-button__pill");
            if (value === "inactive") {
                if (!pill) {
                    pill = document.createElement("span");
                    pill.className = "nav-focusmode-button__pill";
                    pill.textContent = "Premium";
                    button.appendChild(pill);
                }
            } else if (pill) {
                pill.remove();
            }
        });
    };

    const buildFocusReturnPath = () => {
        const url = new URL(window.location.href);
        url.searchParams.set("ui", "focus");
        return url.pathname + url.search + url.hash;
    };

    const augmentFilesGroups = (groups, workspace) => {
        const nextGroups = Array.isArray(groups)
            ? groups.map((group) => ({
                  ...group,
                  links: Array.isArray(group.links)
                      ? group.links.slice()
                      : [],
              }))
            : [];
        if (
            workspace &&
            workspace.actions &&
            workspace.actions.editPostsHref
        ) {
            const publishingGroup = nextGroups.find(
                (group) => group.id === "publishing"
            );
            const hasManageLink =
                publishingGroup &&
                Array.isArray(publishingGroup.links) &&
                publishingGroup.links.some(
                    (link) => link.href === workspace.actions.editPostsHref
                );
            if (publishingGroup && !hasManageLink) {
                publishingGroup.links.splice(1, 0, {
                    label: "Edit Current Posts",
                    href: workspace.actions.editPostsHref,
                    iconMarkup:
                        window.__VINDEVS_FOCUS_EDIT_ICON ||
                        '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7143" d="M3.4285714285714284 20.57142857142857h17.142857142857142"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7143" d="m13.714285714285714 4.285714285714286 6 6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7143" d="m5.142857142857142 18.857142857142858 3.0428571428571427 -0.4057142857142857a2.571428571428571 2.571428571428571 0 0 0 1.4674285714285715 -0.7217142857142858L19.71428571428571 7.7142857142857135a1.7142857142857142 1.7142857142857142 0 0 0 0 -2.4285714285714284l-1 -1a1.7142857142857142 1.7142857142857142 0 0 0 -2.4285714285714284 0L6.222857142857142 14.348571428571427a2.571428571428571 2.571428571428571 0 0 0 -0.7217142857142858 1.4674285714285715L5.142857142857142 18.857142857142858Z"/></svg>',
                });
            }
        }
        return nextGroups;
    };

    const hydrateLaunchItem = (item, workspace) => {
        if (!item || typeof item !== "object") return item;
        const nextItem = {
            ...item,
        };
        const posts = Array.isArray(workspace?.posts)
            ? workspace.posts.length
            : 0;
        const bookmarks = Array.isArray(workspace?.bookmarks)
            ? workspace.bookmarks.length
            : 0;

        if (
            item.id === "compose" &&
            workspace?.actions?.createPostHref
        ) {
            nextItem.path = workspace.actions.createPostHref;
        }

        if (
            item.id === "post-studio" &&
            workspace?.actions?.editPostsHref
        ) {
            nextItem.path = workspace.actions.editPostsHref;
            nextItem.meta =
                posts > 0
                    ? `${posts} current ${posts === 1 ? "post" : "posts"}`
                    : "Edit current posts";
        }

        if (item.id === "files") {
            nextItem.meta =
                bookmarks > 0
                    ? `${bookmarks} saved ${
                          bookmarks === 1 ? "shortcut" : "shortcuts"
                      }`
                    : item.meta || "Open workspace groups";
        }

        return nextItem;
    };

    const hydrateLauncherSections = (sections, workspace) =>
        Array.isArray(sections)
            ? sections.map((section) => ({
                  ...section,
                  apps: Array.isArray(section.apps)
                      ? section.apps.map((app) =>
                            hydrateLaunchItem(app, workspace)
                        )
                      : [],
              }))
            : [];

    const hydrateDesktopShortcuts = (workspace) =>
        Array.isArray(bootstrapPayload.desktopShortcuts)
            ? bootstrapPayload.desktopShortcuts.map((item) =>
                  hydrateLaunchItem(item, workspace)
              )
            : [];

    const renderLaunchItem = (item, className) => {
        const classes = className || "focus-mode-shortcut";
        const href =
            item.kind === "action"
                ? `href="${escapeHtml(
                      item.path
                  )}" data-focus-mode-action="${escapeHtml(item.id)}"`
                : `href="${escapeHtml(item.path)}"`;
        return `
            <a
                class="${classes}"
                ${href}
                data-focus-mode-app="${escapeHtml(item.id)}"
                data-focus-mode-app-kind="${escapeHtml(item.kind)}"
                data-focus-mode-app-name="${escapeHtml(item.name)}"
            >
                <span class="${classes}__icon" aria-hidden="true">${item.iconMarkup}</span>
                <span class="${classes}__title">${escapeHtml(item.name)}</span>
                <span class="${classes}__meta">${escapeHtml(
                    item.meta || "Open app"
                )}</span>
            </a>
        `;
    };

    const renderFilesGroups = () => {
        if (!(filesGrid instanceof HTMLElement)) return;
        const groups = augmentFilesGroups(
            bootstrapPayload.filesGroups,
            workspaceData
        );
        filesGrid.innerHTML = groups
            .map((group) => {
                const links = Array.isArray(group.links)
                    ? group.links
                          .map(
                              (link) => `
                                <a class="focus-mode-file-link" href="${escapeHtml(
                                    link.href
                                )}">
                                    <span class="focus-mode-file-link__icon" aria-hidden="true">${link.iconMarkup}</span>
                                    <span class="focus-mode-file-link__label">${escapeHtml(
                                        link.label
                                    )}</span>
                                </a>
                            `
                          )
                          .join("")
                    : "";
                return `
                    <section class="focus-mode-file-group">
                        <header class="focus-mode-file-group__header">
                            <span class="focus-mode-window__eyebrow">${escapeHtml(
                                group.label
                            )}</span>
                            <p>${escapeHtml(group.description || "")}</p>
                        </header>
                        <div class="focus-mode-file-links">${links}</div>
                    </section>
                `;
            })
            .join("");
        decorateFocusLinks(filesGrid);
    };

    const renderLauncher = (workspace) => {
        if (!(launcherGrid instanceof HTMLElement)) return;
        const sections = hydrateLauncherSections(
            bootstrapPayload.launcherSections,
            workspace
        );
        launcherGrid.innerHTML = sections
            .map((section) => {
                const items = Array.isArray(section.apps)
                    ? section.apps
                          .map((app) =>
                              renderLaunchItem(
                                  app,
                                  "focus-mode-launcher-app"
                              )
                          )
                          .join("")
                    : "";
                return `
                    <section class="focus-mode-launcher-section">
                        <header class="focus-mode-launcher-section__header">
                            <span class="focus-mode-window__eyebrow">${escapeHtml(
                                section.label
                            )}</span>
                            <p>${escapeHtml(section.description || "")}</p>
                        </header>
                        <div class="focus-mode-launcher-section__grid">${items}</div>
                    </section>
                `;
            })
            .join("");
        decorateFocusLinks(launcherGrid);
    };

    const bindWindowLaunchers = () => {
        document
            .querySelectorAll("[data-focus-mode-launcher-launch]")
            .forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                if (node.dataset.focusModeLauncherBound === "true")
                    return;
                node.dataset.focusModeLauncherBound = "true";
                node.addEventListener("click", (event) => {
                    event.preventDefault();
                    openLauncherWindow();
                });
            });
        document
            .querySelectorAll("[data-focus-mode-launcher-close]")
            .forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                if (node.dataset.focusModeLauncherCloseBound === "true")
                    return;
                node.dataset.focusModeLauncherCloseBound = "true";
                node.addEventListener("click", (event) => {
                    event.preventDefault();
                    closeLauncherWindow();
                });
            });
        document
            .querySelectorAll("[data-focus-mode-files-launch]")
            .forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                if (node.dataset.focusModeFilesBound === "true") return;
                node.dataset.focusModeFilesBound = "true";
                node.addEventListener("click", (event) => {
                    event.preventDefault();
                    openFilesWindow();
                });
            });
        document
            .querySelectorAll("[data-focus-mode-files-close]")
            .forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                if (node.dataset.focusModeFilesCloseBound === "true") return;
                node.dataset.focusModeFilesCloseBound = "true";
                node.addEventListener("click", (event) => {
                    event.preventDefault();
                    closeFilesWindow();
                });
            });
    };

    const renderDesktopShortcuts = (workspace) => {
        if (!(shortcutsContainer instanceof HTMLElement)) return;
        const shortcuts = hydrateDesktopShortcuts(workspace)
            .slice(0, 4)
            .map((item) => {
                const launchAction =
                    item.id === "applications"
                        ? "data-focus-mode-launcher-launch"
                        : item.id === "files"
                          ? "data-focus-mode-files-launch"
                          : "";
                const href =
                    item.kind === "action"
                        ? `href="${escapeHtml(item.path)}" data-focus-mode-action="${escapeHtml(
                              item.id
                          )}" ${launchAction}`
                        : `href="${escapeHtml(item.path)}"`;
                return `
                    <a
                        class="focus-mode-shortcut"
                        ${href}
                        data-focus-mode-app="${escapeHtml(item.id)}"
                        data-focus-mode-app-kind="${escapeHtml(item.kind)}"
                        data-focus-mode-app-name="${escapeHtml(item.name)}"
                    >
                        <span class="focus-mode-shortcut__icon" aria-hidden="true">${item.iconMarkup}</span>
                        <span class="focus-mode-shortcut__title">${escapeHtml(
                            item.name
                        )}</span>
                        <span class="focus-mode-shortcut__meta">${escapeHtml(
                            item.meta || "Open app"
                        )}</span>
                    </a>
                `;
            })
            .join("");
        shortcutsContainer.innerHTML = shortcuts;
        bindWindowLaunchers();
        decorateFocusLinks(shortcutsContainer);
        syncDockState();
    };

    const buildContextMenuSections = () => {
        const dockIds = new Set(
            Array.isArray(bootstrapPayload.dockAppIds)
                ? bootstrapPayload.dockAppIds
                : []
        );
        const hydratedSections = hydrateLauncherSections(
            bootstrapPayload.launcherSections,
            workspaceData
        );
        const desktopItems = hydrateDesktopShortcuts(workspaceData).filter(
            (item) => item.id === "applications" || item.id === "files"
        );
        const sections = [];

        if (desktopItems.length) {
            sections.push({
                label: "Desktop",
                items: desktopItems,
            });
        }

        hydratedSections.forEach((section) => {
            const items = Array.isArray(section.apps)
                ? section.apps.filter((item) => !dockIds.has(item.id))
                : [];
            if (items.length) {
                sections.push({
                    label: section.label,
                    items,
                });
            }
        });

        return sections;
    };

    const showContextMenu = (event) => {
        if (!isVariantEnabled()) return;
        if (!(contextMenu instanceof HTMLElement)) return;
        event.preventDefault();
        const sections = buildContextMenuSections();
        if (!sections.length) return;
        contextMenu.innerHTML = `
            <div class="focus-mode-context-menu__items">
                ${sections
                    .map(
                        (section) => `
                            <section class="focus-mode-context-menu__section">
                                <span class="focus-mode-context-menu__label">${escapeHtml(
                                    section.label
                                )}</span>
                                ${section.items
                                    .map((item) => {
                                        const href =
                                            item.kind === "action"
                                                ? `href="${escapeHtml(
                                                      item.path
                                                  )}" data-focus-mode-action="${escapeHtml(
                                                      item.id
                                                  )}"`
                                                : `href="${escapeHtml(
                                                      item.path
                                                  )}"`;
                                        return `
                                            <a
                                                class="focus-mode-context-menu__item"
                                                ${href}
                                                data-focus-mode-app="${escapeHtml(
                                                    item.id
                                                )}"
                                                data-focus-mode-app-kind="${escapeHtml(
                                                    item.kind
                                                )}"
                                                data-focus-mode-app-name="${escapeHtml(
                                                    item.name
                                                )}"
                                            >
                                                <span class="focus-mode-context-menu__item-icon" aria-hidden="true">${item.iconMarkup}</span>
                                                <span class="focus-mode-context-menu__item-copy">
                                                    <strong>${escapeHtml(
                                                        item.name
                                                    )}</strong>
                                                    <span>${escapeHtml(
                                                        item.meta || "Open app"
                                                    )}</span>
                                                </span>
                                            </a>
                                        `;
                                    })
                                    .join("")}
                            </section>
                        `
                    )
                    .join("")}
            </div>
        `;
        contextMenu.hidden = false;
        const rect = contextMenu.getBoundingClientRect();
        const maxLeft = Math.max(16, window.innerWidth - rect.width - 16);
        const maxTop = Math.max(16, window.innerHeight - rect.height - 16);
        contextMenu.style.left =
            Math.min(event.clientX, maxLeft) + "px";
        contextMenu.style.top =
            Math.min(event.clientY, maxTop) + "px";
        decorateFocusLinks(contextMenu);
    };

    const shouldShowFocusContextMenu = (target) => {
        if (!(target instanceof Element)) return false;
        if (
            target.closest(
                'input, textarea, select, [contenteditable="true"]'
            )
        ) {
            return false;
        }
        return Boolean(target.closest("[data-focus-mode-root]"));
    };

    const syncDockState = () => {
        const dockApps = Array.from(
            document.querySelectorAll("[data-focus-mode-app]")
        );
        const currentPath = window.location.pathname;
        const currentHash = window.location.hash || "";
        let winner = null;
        let winnerScore = -1;

        dockApps.forEach((node) => {
            if (!(node instanceof HTMLElement)) return;
            node.classList.remove("is-active");
            node.removeAttribute("aria-current");

            const kind = node.getAttribute("data-focus-mode-app-kind");
            if (kind === "action") {
                const action = node.getAttribute("data-focus-mode-app");
                if (
                    action === "applications" &&
                    launcherWindow instanceof HTMLElement &&
                    !launcherWindow.hidden
                ) {
                    node.classList.add("is-active");
                    node.setAttribute("aria-current", "page");
                }
                if (
                    action === "files" &&
                    filesWindow instanceof HTMLElement &&
                    !filesWindow.hidden
                ) {
                    node.classList.add("is-active");
                    node.setAttribute("aria-current", "page");
                }
                return;
            }

            const href = node.getAttribute("href");
            if (!href) return;
            try {
                const url = new URL(href, window.location.origin);
                if (url.origin !== window.location.origin) return;
                let score = -1;

                if (
                    url.hash &&
                    url.pathname === currentPath &&
                    url.hash === currentHash
                ) {
                    score = 10_000 + url.pathname.length;
                } else if (url.pathname === currentPath) {
                    score = 1_000 + url.pathname.length;
                } else if (
                    !url.hash &&
                    url.pathname !== "/" &&
                    currentPath.startsWith(url.pathname)
                ) {
                    score = url.pathname.length;
                } else if (url.pathname === "/" && currentPath === "/") {
                    score = 1;
                }

                if (score > winnerScore) {
                    winner = node;
                    winnerScore = score;
                }
            } catch (error) {
                // Ignore invalid dock routes
            }
        });

        if (winner instanceof HTMLElement) {
            const winnerId = winner.getAttribute("data-focus-mode-app");
            dockApps.forEach((node) => {
                if (
                    !(node instanceof HTMLElement) ||
                    node.getAttribute("data-focus-mode-app") !== winnerId
                ) {
                    return;
                }
                node.classList.add("is-active");
                node.setAttribute("aria-current", "page");
            });
        }
    };

    const requestWorkspaceData = async (options = {}) => {
        if (workspaceData) return workspaceData;
        if (workspacePromise) return workspacePromise;
        const interactive = options.interactive === true;
        workspacePromise = fetch(FOCUS_MODE_API, {
            method: "GET",
            credentials: "same-origin",
        })
            .then(async (response) => {
                const payload = await response.json().catch(() => null);
                if (!response.ok) {
                    const error = new Error(
                        payload?.error ||
                            "Unable to launch Focus Mode."
                    );
                    error.payload = payload || {};
                    error.status = response.status;
                    throw error;
                }
                workspaceData = payload?.workspace || {};
                setPremiumStateHint("active");
                renderDesktopShortcuts(workspaceData);
                renderLauncher(workspaceData);
                renderFilesGroups();
                updateStatus(getWorkspaceSummaryMessage(workspaceData));
                return workspaceData;
            })
            .catch((error) => {
                workspaceData = null;
                const payload = error?.payload || {};
                if (error?.status === 401) {
                    setPremiumStateHint("unknown");
                    updateStatus("Sign in required");
                    if (interactive) {
                        window.location.href =
                            DEFAULT_LOGIN_HREF +
                            "?redirect=" +
                            encodeURIComponent(
                                buildFocusReturnPath()
                            );
                    }
                    return Promise.reject(error);
                }
                if (error?.status === 403) {
                    setPremiumStateHint("inactive");
                    updateStatus("Premium required");
                    if (interactive) {
                        window.location.href =
                            payload?.upgradeHref ||
                            DEFAULT_UPGRADE_HREF;
                    }
                    return Promise.reject(error);
                }
                updateStatus("Workspace unavailable");
                if (interactive) {
                    void window.VinDialog.alert({
                        title: "Focus Mode unavailable",
                        body:
                            error?.message ||
                            "Unable to launch Focus Mode right now.",
                        tone: "danger",
                    });
                }
                return Promise.reject(error);
            })
            .finally(() => {
                workspacePromise = null;
            });
        return workspacePromise;
    };

    const activateFocusMode = async (options = {}) => {
        const persist = options.persist !== false;
        try {
            await requestWorkspaceData({
                interactive: options.interactive === true,
            });
            setVariant(true, { persist });
            updateStatus(getWorkspaceSummaryMessage(workspaceData));
            return true;
        } catch (error) {
            setVariant(false, { persist: false });
            return false;
        }
    };

    const isTypingContext = (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return false;
        if (target.isContentEditable) return true;
        const tagName = target.tagName.toLowerCase();
        return (
            tagName === "input" ||
            tagName === "textarea" ||
            tagName === "select"
        );
    };

    const init = () => {
        readBootstrap();
        toggleButtons = Array.from(
            document.querySelectorAll(
                "[data-focus-mode-toggle], [data-ui-variant-toggle]"
            )
        );
        progressNode = document.querySelector(
            "[data-ui-progress]"
        );
        focusModeRoot = document.querySelector(
            "[data-focus-mode-root]"
        );
        if (focusModeRoot instanceof HTMLElement) {
            decorateFocusLinks(focusModeRoot);
        }
        shortcutsContainer = document.querySelector(
            "[data-focus-mode-shortcuts]"
        );
        launcherWindow = document.querySelector(
            "[data-focus-mode-launcher-window]"
        );
        launcherGrid = document.querySelector(
            "[data-focus-mode-launcher-grid]"
        );
        filesWindow = document.querySelector(
            "[data-focus-mode-files-window]"
        );
        filesGrid = document.querySelector(
            "[data-focus-mode-files-grid]"
        );
        contextMenu = document.querySelector(
            "[data-focus-mode-context-menu]"
        );
        clockNode = document.querySelector(
            "[data-focus-mode-clock]"
        );
        statusNode = document.querySelector(
            "[data-focus-mode-status]"
        );
        renderDesktopShortcuts(workspaceData);
        renderLauncher(workspaceData);
        renderFilesGroups();
        bindWindowLaunchers();
        syncInteractiveEffects = () => {
            const shouldEnable =
                isVariantEnabled() && canUseInteractiveEffects();
            if (!shouldEnable) {
                if (typeof teardownPointerTracking === "function") {
                    teardownPointerTracking();
                    teardownPointerTracking = null;
                }
                if (typeof teardownTilt === "function") {
                    teardownTilt();
                    teardownTilt = null;
                }
                return;
            }
            if (typeof teardownPointerTracking !== "function") {
                teardownPointerTracking = initPointerTracking();
            }
            if (typeof teardownTilt !== "function") {
                teardownTilt = initTilt();
            }
        };
        const queryVariant = readVariantFromQuery();
        const flags = readStyleFlags();
        const shouldAttemptEnable =
            queryVariant === "on" ||
            (queryVariant !== "off" &&
                (flags.uiVariant === UI_VARIANT ||
                    isVariantEnabled()));
        if (queryVariant === "off") {
            setVariant(false, { persist: false });
        } else if (shouldAttemptEnable) {
            activateFocusMode({
                persist: queryVariant === null,
                interactive: false,
            }).catch(() => null);
        } else {
            setVariant(false, {
                persist: queryVariant === null,
            });
        }
        toggleButtons.forEach((button) => {
            if (!(button instanceof HTMLElement)) return;
            button.addEventListener("click", async (event) => {
                event.preventDefault();
                if (isVariantEnabled()) {
                    setVariant(false);
                    updateStatus("Workspace standby");
                    return;
                }
                updateStatus("Launching workspace...");
                await activateFocusMode({
                    interactive: true,
                });
            });
        });
        if (focusModeRoot instanceof HTMLElement) {
            focusModeRoot.addEventListener("contextmenu", (event) => {
                if (!shouldShowFocusContextMenu(event.target)) return;
                showContextMenu(event);
            });
        }
        document.addEventListener("click", () => {
            hideContextMenu();
        });
        window.addEventListener("scroll", hideContextMenu, {
            passive: true,
        });
        window.addEventListener("resize", () => {
            syncProgress();
            syncInteractiveEffects();
            hideContextMenu();
        });
        if (focusModeRoot instanceof HTMLElement) {
            focusModeRoot.addEventListener("click", (event) => {
                const target = event.target;
                if (!(target instanceof Element)) return;
                const appLink = target.closest("[data-focus-mode-app]");
                if (appLink instanceof HTMLElement) {
                    const appName = appLink.getAttribute(
                        "data-focus-mode-app-name"
                    );
                    if (
                        appLink.getAttribute("data-focus-mode-app-kind") ===
                            "route" &&
                        appName
                    ) {
                        updateStatus(`Opening ${appName}...`);
                    }
                }
                const app = target.closest("[data-focus-mode-action]");
                if (!app) return;
                const action = app.getAttribute("data-focus-mode-action");
                if (action === "applications") {
                    event.preventDefault();
                    openLauncherWindow();
                    return;
                }
                if (action === "files") {
                    event.preventDefault();
                    openFilesWindow();
                }
            });
        }
        window.addEventListener("keydown", (event) => {
            if (event.defaultPrevented) return;
            if (isTypingContext(event)) return;
            if (event.key === "Escape") {
                hideContextMenu();
                closeLauncherWindow();
                closeFilesWindow();
            }
            if (
                event.shiftKey &&
                !event.altKey &&
                !event.metaKey &&
                !event.ctrlKey &&
                event.key.toLowerCase() === "v"
            ) {
                event.preventDefault();
                if (isVariantEnabled()) {
                    setVariant(false);
                    updateStatus("Workspace standby");
                } else {
                    updateStatus("Launching workspace...");
                    activateFocusMode({
                        interactive: true,
                    }).catch(() => null);
                }
            }
        });
        window.addEventListener("scroll", syncProgress, {
            passive: true,
        });
        window.addEventListener("hashchange", syncDockState);
        window.addEventListener("popstate", syncDockState);
        syncProgress();
        syncDockState();
        syncInteractiveEffects();
        updateClock();
        if (clockTimer) {
            window.clearInterval(clockTimer);
        }
        clockTimer = window.setInterval(updateClock, 30 * 1000);
        updateStatus(
            isVariantEnabled()
                ? getWorkspaceSummaryMessage(workspaceData)
                : "Workspace standby"
        );
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, {
            once: true,
        });
    } else {
        init();
    }
})();
(() => {
    const ATTR = "data-select-panel";
    const activeControllers = new Set();
    const normalizeSearchText = (value) =>
        String(value ?? "")
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[@#:_-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase();

    const isEligible = (select) =>
        select instanceof HTMLSelectElement && !select.multiple;

    const initSelectPanel = (select) => {
        if (!isEligible(select)) return;
        if (select.dataset.panelReady === "true") {
            const existing = select.__panelController;
            if (existing && typeof existing.refresh === "function") {
                existing.refresh();
            }
            return;
        }
        select.dataset.panelReady = "true";

        const wrapper = document.createElement("div");
        wrapper.className = "select-panel";

        const trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "select-panel-trigger";
        trigger.setAttribute("aria-haspopup", "listbox");
        trigger.setAttribute("aria-expanded", "false");

        const valueSpan = document.createElement("span");
        valueSpan.className = "select-panel-value select-panel-placeholder";
        trigger.appendChild(valueSpan);

        const caret = document.createElement("span");
        caret.className = "select-panel-caret";
        caret.innerHTML = "▾";
        trigger.appendChild(caret);

        const optionsList = document.createElement("div");
        optionsList.className = "select-panel-options";
        optionsList.setAttribute("aria-hidden", "true");

        const searchContainer = document.createElement("div");
        searchContainer.className = "select-panel-search";

        const searchInput = document.createElement("input");
        searchInput.type = "search";
        searchInput.className = "select-panel-search-input";
        searchInput.autocomplete = "off";
        searchInput.spellcheck = false;
        searchInput.placeholder =
            select.getAttribute("data-select-search-placeholder") ||
            "Search options";
        searchContainer.appendChild(searchInput);

        const optionViewport = document.createElement("div");
        optionViewport.className = "select-panel-options-list";
        optionViewport.setAttribute("role", "listbox");
        optionViewport.tabIndex = -1;

        const emptyState = document.createElement("div");
        emptyState.className = "select-panel-empty";
        emptyState.textContent = "No matching options.";
        emptyState.hidden = true;

        optionsList.appendChild(searchContainer);
        optionsList.appendChild(optionViewport);
        optionsList.appendChild(emptyState);

        const placeholder =
            select.getAttribute("data-placeholder") ||
            select.getAttribute("placeholder") ||
            (select.querySelector("option[value='']")?.textContent?.trim()) ||
            "Select an option";
        const searchMode = select.getAttribute("data-select-search");

        let optionButtons = [];
        let isOpen = false;
        let activeIndex = -1;
        let controller;

        const supportsSearch = () => searchMode === "true";

        const getVisibleButtons = () =>
            optionButtons.filter((btn) => !btn.hidden && !btn.disabled);

        const updateTriggerState = () => {
            trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
        };

        const syncFromSelect = () => {
            const selected = select.options[select.selectedIndex] || null;
            const label = selected?.textContent?.trim() ?? "";
            if (label && selected?.value) {
                valueSpan.textContent = label;
                valueSpan.setAttribute("data-vd-tip", label);
                valueSpan.classList.remove("select-panel-placeholder");
            } else {
                valueSpan.textContent = placeholder;
                valueSpan.setAttribute("data-vd-tip", placeholder);
                valueSpan.classList.add("select-panel-placeholder");
            }
            optionButtons.forEach((btn) => {
                const value = btn.getAttribute("data-value") ?? "";
                const selectedValue = selected?.value ?? "";
                const match = value === selectedValue;
                btn.setAttribute("aria-selected", match ? "true" : "false");
            });
        };

        const setActiveIndex = (index) => {
            const visibleButtons = getVisibleButtons();
            if (!visibleButtons.length) {
                optionButtons.forEach((btn) => btn.classList.remove("is-active"));
                activeIndex = -1;
                return;
            }
            const nextIndex = Math.max(
                0,
                Math.min(visibleButtons.length - 1, index)
            );
            optionButtons.forEach((btn) => btn.classList.remove("is-active"));
            visibleButtons.forEach((btn, idx) => {
                if (idx === nextIndex) {
                    btn.classList.add("is-active");
                    btn.focus();
                }
            });
            activeIndex = nextIndex;
        };

        const applyFilter = () => {
            const filterValue = supportsSearch()
                ? normalizeSearchText(searchInput.value)
                : "";
            let visibleCount = 0;
            optionButtons.forEach((btn) => {
                const searchable =
                    btn.getAttribute("data-search-text") ?? "";
                const matches =
                    !filterValue || searchable.includes(filterValue);
                btn.hidden = !matches;
                if (matches) {
                    visibleCount += 1;
                }
            });
            emptyState.hidden = visibleCount > 0;
            if (!visibleCount) {
                activeIndex = -1;
            }
        };

        const focusSelectedOption = (focus = true) => {
            const visibleButtons = getVisibleButtons();
            if (!visibleButtons.length) return;
            const selectedValue = select.value;
            const selectedIndex = visibleButtons.findIndex(
                (btn) => (btn.getAttribute("data-value") ?? "") === selectedValue
            );
            const nextIndex = selectedIndex >= 0 ? selectedIndex : 0;
            if (focus) {
                setActiveIndex(nextIndex);
            } else {
                optionButtons.forEach((btn) => btn.classList.remove("is-active"));
                visibleButtons.forEach((btn, idx) => {
                    if (idx === nextIndex) {
                        btn.classList.add("is-active");
                    }
                });
                activeIndex = nextIndex;
            }
        };

        const closePanel = (focusTrigger = false) => {
            if (!isOpen) return;
            isOpen = false;
            wrapper.removeAttribute("data-open");
            optionsList.setAttribute("aria-hidden", "true");
            activeControllers.delete(controller);
            updateTriggerState();
            if (supportsSearch() && searchInput.value) {
                searchInput.value = "";
                applyFilter();
            }
            if (focusTrigger) {
                trigger.focus();
            }
        };

        const openPanel = () => {
            if (isOpen || select.disabled) return;
            Array.from(activeControllers).forEach((ctrl) => {
                if (ctrl !== controller) {
                    ctrl.close(false);
                }
            });
            isOpen = true;
            wrapper.setAttribute("data-open", "true");
            optionsList.setAttribute("aria-hidden", "false");
            activeControllers.add(controller);
            updateTriggerState();
            searchContainer.hidden = !supportsSearch();
            if (supportsSearch()) {
                searchInput.value = "";
            }
            applyFilter();
            requestAnimationFrame(() => {
                focusSelectedOption(!supportsSearch());
                if (supportsSearch()) {
                    searchInput.focus();
                    searchInput.select();
                } else {
                    const visibleButtons = getVisibleButtons();
                    const btn = visibleButtons[activeIndex];
                    if (btn) {
                        btn.scrollIntoView({ block: "nearest" });
                    }
                }
            });
        };

        const chooseOption = (btn) => {
            if (!btn || btn.disabled) return;
            const value = btn.getAttribute("data-value") ?? "";
            if (select.value !== value) {
                select.value = value;
                select.dispatchEvent(new Event("input", { bubbles: true }));
                select.dispatchEvent(new Event("change", { bubbles: true }));
            }
            syncFromSelect();
            closePanel(true);
        };

        const buildOptions = () => {
            optionButtons = [];
            optionViewport.innerHTML = "";
            Array.from(select.options).forEach((option) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "select-panel-option";
                btn.setAttribute("data-vd-tip", option.textContent ?? "");
                btn.setAttribute("data-value", option.value);
                btn.setAttribute(
                    "data-search-text",
                    normalizeSearchText(
                        [option.textContent?.trim() ?? "", option.value].join(" ")
                    )
                );
                btn.setAttribute("role", "option");
                const label = document.createElement("span");
                label.className = "select-panel-option-label";
                label.textContent = option.textContent ?? "";
                btn.appendChild(label);
                if (option.disabled) {
                    btn.disabled = true;
                    btn.setAttribute("aria-disabled", "true");
                }
                btn.setAttribute("aria-selected", option.selected ? "true" : "false");
                btn.addEventListener("click", () => chooseOption(btn));
                btn.addEventListener("mousemove", () => {
                    if (isOpen && !btn.disabled) {
                        const visibleButtons = getVisibleButtons();
                        const nextIndex = visibleButtons.indexOf(btn);
                        if (nextIndex >= 0) {
                            optionButtons.forEach((other) =>
                                other.classList.remove("is-active")
                            );
                            btn.classList.add("is-active");
                            activeIndex = nextIndex;
                        }
                    }
                });
                optionViewport.appendChild(btn);
                optionButtons.push(btn);
            });
            searchContainer.hidden = !supportsSearch();
            searchInput.value = "";
            applyFilter();
            syncFromSelect();
        };

        const updateDisabled = () => {
            trigger.disabled = select.disabled;
            wrapper.setAttribute("data-disabled", select.disabled ? "true" : "false");
            if (select.disabled) {
                closePanel(false);
            }
        };

        controller = {
            element: wrapper,
            close: closePanel,
        };

        trigger.addEventListener("click", () => {
            if (isOpen) closePanel(true);
            else openPanel();
        });

        trigger.addEventListener("keydown", (event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                openPanel();
                const delta = event.key === "ArrowDown" ? 1 : -1;
                let nextIndex = select.selectedIndex + delta;
                if (nextIndex < 0) nextIndex = optionButtons.length - 1;
                if (nextIndex >= optionButtons.length) nextIndex = 0;
                setActiveIndex(Math.max(0, Math.min(optionButtons.length - 1, nextIndex)));
            } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (isOpen) closePanel(true);
                else openPanel();
            }
        });

        optionsList.addEventListener("keydown", (event) => {
            if (!isOpen) return;
            const visibleButtons = getVisibleButtons();
            if (event.key === "ArrowDown") {
                event.preventDefault();
                if (!visibleButtons.length) return;
                const next =
                    activeIndex < 0
                        ? 0
                        : Math.min(visibleButtons.length - 1, activeIndex + 1);
                setActiveIndex(next);
            } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (!visibleButtons.length) return;
                const prev =
                    activeIndex < 0 ? 0 : Math.max(0, activeIndex - 1);
                setActiveIndex(prev);
            } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                chooseOption(visibleButtons[activeIndex]);
            } else if (event.key === "Escape") {
                event.preventDefault();
                closePanel(true);
            }
        });

        searchInput.addEventListener("input", () => {
            applyFilter();
            if (isOpen) {
                focusSelectedOption(false);
            }
        });

        searchInput.addEventListener("keydown", (event) => {
            const visibleButtons = getVisibleButtons();
            if (event.key === "ArrowDown") {
                event.preventDefault();
                event.stopPropagation();
                if (!visibleButtons.length) return;
                setActiveIndex(activeIndex < 0 ? 0 : activeIndex + 1);
            } else if (event.key === "ArrowUp") {
                event.preventDefault();
                event.stopPropagation();
                if (!visibleButtons.length) return;
                setActiveIndex(activeIndex <= 0 ? 0 : activeIndex - 1);
            } else if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                if (visibleButtons[activeIndex]) {
                    chooseOption(visibleButtons[activeIndex]);
                }
            } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closePanel(true);
            }
        });

        select.addEventListener("change", syncFromSelect);
        select.addEventListener("input", syncFromSelect);

        const observer = new MutationObserver((mutations) => {
            let rebuild = false;
            mutations.forEach((mutation) => {
                if (mutation.type === "childList") {
                    rebuild = true;
                } else if (mutation.type === "attributes" && mutation.attributeName === "disabled") {
                    updateDisabled();
                }
            });
            if (rebuild) {
                buildOptions();
            }
        });
        observer.observe(select, { childList: true, attributes: true });

        const parent = select.parentNode;
        if (parent) {
            parent.insertBefore(wrapper, select);
            wrapper.appendChild(select);
        }
        wrapper.appendChild(trigger);
        wrapper.appendChild(optionsList);

        select.classList.add("select-panel-native");
        select.tabIndex = -1;

    buildOptions();
    updateDisabled();

    const refreshPanel = () => {
        buildOptions();
        updateDisabled();
    };
    select.__panelController = { refresh: refreshPanel };
};

    const refreshPanels = () => {
        document.querySelectorAll("select[" + ATTR + "]").forEach((select) => initSelectPanel(select));
    };

    document.addEventListener("click", (event) => {
        const target = event.target;
        const panel = target instanceof HTMLElement ? target.closest(".select-panel") : null;
        Array.from(activeControllers).forEach((controller) => {
            if (!panel || panel !== controller.element) {
                controller.close(false);
            }
        });
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            Array.from(activeControllers).forEach((controller) => controller.close(true));
            activeControllers.clear();
        }
    });

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", refreshPanels, { once: true });
    } else {
        refreshPanels();
    }

    window.VinDevsSelectPanel = {
        refresh: refreshPanels,
    };
})();
(() => {
    const CUTSCENE_KEY = "vindevs-hype-cutscene";
    const STYLE_FLAGS_KEY = "vindevs-style-flags";
    const runtimeConfig = window.__VINDEVS_CONFIG || {};
    const WIFI_WARNING =
        typeof runtimeConfig.hypeWifiWarning === "string"
            ? runtimeConfig.hypeWifiWarning
            : "";
    const HYPE_NAME =
        typeof runtimeConfig.hypeModeName === "string"
            ? runtimeConfig.hypeModeName
            : "Theme Mode";
const HYPE_THEMES = [
    "simplistic",
    "cmd-terminal",
    "micro-grid",
    "galaxy",
    "blueprint",
];
    const PREMIUM_THEMES = ["holographic", "arcade"];
    // Each theme pack drives a live WebGL shader background (same engine as the
    // currency-shop decoration previews) so enabled themes look rich/animated
    // instead of a flat gradient. Kinds: aurora (green/purple), galaxy
    // (purple/blue), ember (amber).
    // Each theme drives the live WebGL background whose scene matches its name.
    const THEME_FX_KIND = {
        "cmd-terminal": "terminal",
        simplistic: "fall",
        "micro-grid": "aurora",
        galaxy: "galaxy",
        blueprint: "ember",
        holographic: "holo",
        arcade: "holo",
    };
    const THEME_FX_ACCENT = {
        "cmd-terminal": "#7dffb6",
        simplistic: "#e8893a",
        "micro-grid": "#7df0c8",
        galaxy: "#b595ff",
        blueprint: "#ff9d5c",
        holographic: "#8ff6ff",
        arcade: "#ff8de8",
    };
    const flagTargets = () =>
        [document.body, document.documentElement].filter((node) =>
            Boolean(node)
        );
    const setUiFlag = (name, value) => {
        flagTargets().forEach((node) => {
            if (!node) return;
            if (value === null || value === undefined || value === false) {
                node.removeAttribute(name);
            } else {
                node.setAttribute(name, value);
            }
        });
    };
    const readUiFlag = (name) =>
        (document.body && document.body.getAttribute(name)) ||
        (document.documentElement && document.documentElement.getAttribute(name)) ||
        "";

    const getAvailableThemes = () => {
        const premiumFlag = readUiFlag("data-premium") === "true";
        return premiumFlag ? [...HYPE_THEMES, ...PREMIUM_THEMES] : [...HYPE_THEMES];
    };

    const resolveThemeId = (value) => {
        const themes = getAvailableThemes();
        return themes.includes(value) ? value : themes[0];
    };
    const nextThemeId = (current) => {
        const themes = getAvailableThemes();
        const resolved = resolveThemeId(current);
        const index = themes.indexOf(resolved);
        if (index === -1) return themes[0];
        return themes[(index + 1) % themes.length];
    };
    const readStyleFlags = () => {
        try {
            const parsed = JSON.parse(localStorage.getItem(STYLE_FLAGS_KEY) || "{}");
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (error) {
            return {};
        }
    };
    const persistStyleFlags = (flags) => {
        try {
            localStorage.setItem(STYLE_FLAGS_KEY, JSON.stringify(flags));
        } catch (error) {
            // Ignore storage errors
        }
    };
    const normalizeHex = (value) => {
        if (typeof value !== "string") return null;
        const raw = value.trim();
        if (!raw) return null;
        const hex = raw.startsWith("#") ? raw.slice(1) : raw;
        if (!/^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(hex)) return null;
        if (hex.length === 3) {
            return (
                "#" +
                hex
                    .split("")
                    .map((ch) => ch + ch)
                    .join("")
                    .toLowerCase()
            );
        }
        return "#" + hex.toLowerCase();
    };
    const hexToRgb = (value) => {
        const normalized = normalizeHex(value);
        if (!normalized) return null;
        const hex = normalized.slice(1);
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return r + ", " + g + ", " + b;
    };
    const setThemeAccentVars = (hex, rgb) => {
        [document.body, document.documentElement].forEach((node) => {
            if (!node) return;
            node.style.setProperty("--theme-accent", hex);
            node.style.setProperty("--theme-accent-rgb", rgb);
        });
    };
    const clearThemeAccentVars = () => {
        [document.body, document.documentElement].forEach((node) => {
            if (!node) return;
            node.style.removeProperty("--theme-accent");
            node.style.removeProperty("--theme-accent-rgb");
        });
    };
    const applyThemeAccent = (value, premium) => {
        if (!premium) {
            clearThemeAccentVars();
            return null;
        }
        const normalized = normalizeHex(value);
        const rgb = normalized ? hexToRgb(normalized) : null;
        if (!normalized || !rgb) {
            clearThemeAccentVars();
            return null;
        }
        setThemeAccentVars(normalized, rgb);
        return normalized;
    };

    const markCutsceneSeen = () => {
        try {
            sessionStorage.setItem(CUTSCENE_KEY, Date.now().toString());
        } catch (error) {
            // Ignore storage errors
        }
    };

    const shouldShowCutscene = () => {
        try {
            return !sessionStorage.getItem(CUTSCENE_KEY);
        } catch (error) {
            return true;
        }
    };

    const renderCutscene = () => {
        if (window.VinDevsReactUX && window.VinDevsReactUX.showHypeCutscene) {
            window.VinDevsReactUX.showHypeCutscene({
                name: HYPE_NAME,
                warning: WIFI_WARNING,
                storageKey: CUTSCENE_KEY,
            });
            return;
        }
        if (!shouldShowCutscene()) return;
        if (document.querySelector(".hype-cutscene")) return;
        const overlay = document.createElement("div");
        overlay.className = "hype-cutscene";
        overlay.innerHTML = [
            '<div class="hype-burst"></div>',
            '<div class="hype-core">',
            '<div class="hype-note">' + HYPE_NAME + "</div>",
            "<h3>" + HYPE_NAME + " activated</h3>",
            "<p>" + WIFI_WARNING + "</p>",
            "<p>Theme Mode applies a new background pack and style overlays across VinDevs. Enjoy the upgraded look across every page.</p>",
            '<div class="hype-actions">',
            '<button type="button" class="apply-button" data-hype-dismiss="stay">Stay in ' +
                HYPE_NAME +
                "</button>",
            '<button type="button" class="ghost-button" data-hype-dismiss="skip">Skip cutscene</button>',
            "</div>",
            "</div>",
        ].join("");
        document.body.appendChild(overlay);
        requestAnimationFrame(() => {
            overlay.setAttribute("data-active", "true");
        });
        const close = () => {
            overlay.removeAttribute("data-active");
            markCutsceneSeen();
            setTimeout(() => overlay.remove(), 420);
        };
        overlay.addEventListener("click", (event) => {
            const target = event.target;
            if (!(target instanceof HTMLElement)) return;
            if (target.dataset.hypeDismiss) {
                close();
            }
        });
        setTimeout(close, 4200);
    };

    let hypeThemeState = resolveThemeId(
            readUiFlag("data-hype-theme") ||
                readStyleFlags().hypeTheme ||
                getAvailableThemes()[0]
        );
    setUiFlag("data-hype-theme", hypeThemeState);
    let hypeState = readUiFlag("data-hype-mode") === "true";
    let hypeTransitionTimer = null;
    const flagHypeTransition = (phase) => {
        setUiFlag("data-hype-transition", phase);
        if (hypeTransitionTimer) {
            window.clearTimeout(hypeTransitionTimer);
        }
        hypeTransitionTimer = window.setTimeout(() => {
            if (readUiFlag("data-hype-transition") === phase) {
                setUiFlag("data-hype-transition", null);
            }
        }, phase === "enter" ? 1200 : 900);
    };

    let balanceShell = document.querySelector("[data-balance-shell]");
    // Balance pills can render in more than one place (avatar menu + mobile
    // drawer); every instance must receive live values, so targets are lists.
    const balancePillEls = (key) =>
        document.querySelectorAll(`[data-balance='${key}']`);
    const balanceValueEls = (key) =>
        document.querySelectorAll(`[data-balance='${key}'] [data-balance-value]`);
    const lastBalances = { vinyls: null, vintokens: null };
    const BALANCE_CACHE_KEY = "vindevs:balance";
    const readBalanceCache = () => {
        try {
            const raw = localStorage.getItem(BALANCE_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            const vinyls = Number(parsed?.vinyls);
            const vinTokens = Number(parsed?.vinTokens);
            return {
                vinyls: Number.isFinite(vinyls) ? vinyls : null,
                vinTokens: Number.isFinite(vinTokens) ? vinTokens : null,
            };
        } catch (error) {
            return null;
        }
    };
    const writeBalanceCache = (vinyls, vinTokens) => {
        try {
            localStorage.setItem(
                BALANCE_CACHE_KEY,
                JSON.stringify({
                    vinyls,
                    vinTokens,
                    updatedAt: Date.now(),
                })
            );
        } catch (error) {
            // Ignore storage errors
        }
    };
    const formatCount = (value) => {
        const num = typeof value === "number" ? value : Number(value || 0);
        return Number.isFinite(num) ? num.toLocaleString("en-US") : "0";
    };
    const readSeedValue = (key) => {
        if (!balanceShell) return null;
        const raw =
            key === "vinyls"
                ? balanceShell.dataset.vinylsSeed
                : balanceShell.dataset.vintokensSeed;
        if (raw === undefined) return null;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : null;
    };
    const applySeedValue = (key, value) => {
        if (value === null || value === undefined) return;
        const targets = balanceValueEls(key);
        if (!targets.length) return;
        targets.forEach((target) => {
            target.textContent = formatCount(value);
        });
        lastBalances[key] = value;
    };
    const pulseBalance = (key) => {
        balancePillEls(key).forEach((target) => {
            target.classList.remove("balance-pulse");
            void target.offsetWidth;
            target.classList.add("balance-pulse");
        });
    };
    const cachedBalances = readBalanceCache();
    const seedVinyls =
        readSeedValue("vinyls") ?? cachedBalances?.vinyls ?? null;
    const seedTokens =
        readSeedValue("vintokens") ?? cachedBalances?.vinTokens ?? null;
    applySeedValue("vinyls", seedVinyls);
    applySeedValue("vintokens", seedTokens);
    const updateBalances = (experience) => {
        if (!experience) return;
        const nextVinyls = Number(experience?.vinyls ?? 0);
        const nextTokens = Number(experience?.vinTokens ?? 0);
        const reactBalances =
            window.VinDevsReactUX && window.VinDevsReactUX.enabled;
        if (!reactBalances) {
            balanceValueEls("vinyls").forEach((target) => {
                target.textContent = formatCount(nextVinyls);
            });
            balanceValueEls("vintokens").forEach((target) => {
                target.textContent = formatCount(nextTokens);
            });
        }
        if (lastBalances.vinyls !== null && nextVinyls !== lastBalances.vinyls) {
            pulseBalance("vinyls");
        }
        if (lastBalances.vintokens !== null && nextTokens !== lastBalances.vintokens) {
            pulseBalance("vintokens");
        }
        lastBalances.vinyls = nextVinyls;
        lastBalances.vintokens = nextTokens;
        writeBalanceCache(nextVinyls, nextTokens);
        if (balanceShell) {
            balanceShell.dataset.vinylsSeed = String(nextVinyls);
            balanceShell.dataset.vintokensSeed = String(nextTokens);
        }
        if (window.VinDevsBalanceUpdate) {
            window.VinDevsBalanceUpdate({
                vinyls: nextVinyls,
                vinTokens: nextTokens,
            });
        }
    };

    window.VinDevsBalancePulse = (key) => {
        if (key === "vinyls" || key === "vintokens") {
            pulseBalance(key);
            return;
        }
        pulseBalance("vinyls");
        pulseBalance("vintokens");
    };

    window.VinDevsPurchaseFlash = () => {
        if (!balanceShell) {
            balanceShell = document.querySelector("[data-balance-shell]");
        }
        if (!balanceShell) return;
        balanceShell.classList.remove("purchase-flash");
        void balanceShell.offsetWidth;
        balanceShell.classList.add("purchase-flash");
    };

    const applyExperience = (experience) => {
        if (!experience) return;
        updateBalances(experience);
        const flags = readStyleFlags();
    const premium = Boolean(
        (typeof experience?.premium === "object"
            ? experience?.premium?.active
            : experience?.premium) ?? experience?.hype?.unlocked
    );
    if (premium) {
        setUiFlag("data-premium", "true");
    } else {
        setUiFlag("data-premium", null);
    }
    applyThemeAccent(flags.themeAccent, premium);
    // Theme Mode is gated on unlock alone (Premium only adds exclusive packs
    // and custom accent). Unlock = it works.
    const hypeEnabled = Boolean(
        experience?.hype?.enabled && experience?.hype?.unlocked
    );
    // Appearance preferences (animated background + motion) are independent of
    // the hype gate and persist as client-side style flags.
    const backgroundOff = flags.themeBackground === false;
    const motionPref =
        flags.themeIntensity === "reduced" || flags.themeIntensity === "off"
            ? flags.themeIntensity
            : null;
    setUiFlag("data-theme-background", backgroundOff ? "off" : null);
    setUiFlag("data-theme-intensity", motionPref);
        const resolvedTheme = resolveThemeId(
            readUiFlag("data-hype-theme") ||
                flags.hypeTheme ||
                hypeThemeState
        );
        hypeThemeState = resolvedTheme;
        setUiFlag("data-hype-theme", hypeThemeState);
        const ensureSparkLayer = () => {
            let layer = document.querySelector(".hype-spark-layer");
            if (!layer) {
                layer = document.createElement("div");
                layer.className = "hype-spark-layer";
                layer.setAttribute("aria-hidden", "true");
                document.body.appendChild(layer);
            }
            return layer;
        };
        const reactUx =
            window.VinDevsReactUX && window.VinDevsReactUX.enabled;
        if (reactUx) {
            const existingLayer = document.querySelector(".hype-spark-layer");
            if (existingLayer && existingLayer.parentNode) {
                existingLayer.parentNode.removeChild(existingLayer);
            }
        }
        const sparkLayer = reactUx
            ? null
            : hypeEnabled
              ? ensureSparkLayer()
              : document.querySelector(".hype-spark-layer");
        if (hypeEnabled) {
            setUiFlag("data-hype-mode", "true");
            if (sparkLayer) {
                sparkLayer.setAttribute("data-active", "true");
            }
            if (!hypeState) {
                flagHypeTransition("enter");
            }
            hypeState = true;
            // The legacy full-screen cutscene trapped pointer events for ~4s on
            // first enable (you couldn't click anything). Skip the blocking
            // overlay; the warning already lives in the profile panel.
            markCutsceneSeen();
        } else {
            if (hypeState) {
                flagHypeTransition("exit");
            }
            hypeState = false;
            setUiFlag("data-hype-mode", null);
            if (sparkLayer) {
                sparkLayer.setAttribute("data-active", "false");
            }
        }

        if (reactUx && window.VinDevsReactUX?.setHypeState) {
            window.VinDevsReactUX.setHypeState({
                enabled: hypeEnabled,
                theme: hypeThemeState,
                transition: hypeEnabled ? "enter" : "exit",
            });
        }

        const deco = experience?.decorations;
        if (deco?.activeMarketplace) {
            setUiFlag(
                "data-marketplace-decoration",
                deco.activeMarketplace
            );
        } else {
            setUiFlag("data-marketplace-decoration", null);
        }
        if (deco?.activePortfolio) {
            setUiFlag(
                "data-portfolio-decoration",
                deco.activePortfolio
            );
        } else {
            setUiFlag("data-portfolio-decoration", null);
        }

        // Site-wide Theme Mode background: when hype is on and a decoration
        // is active, paint its animated effect behind the whole page.
        if (window.VinDecoFX && typeof window.VinDecoFX.setGlobal === "function") {
            const decoCatalog = Array.isArray(deco?.catalog) ? deco.catalog : [];
            const activeDecoId =
                deco?.activePortfolio || deco?.activeMarketplace || null;
            const canAnimate =
                hypeEnabled && !backgroundOff && motionPref !== "off";
            // An owned + activated marketplace/portfolio decoration wins;
            // otherwise the active theme pack drives its own default shader.
            const activePack =
                canAnimate && activeDecoId
                    ? decoCatalog.find(
                          (pack) => pack && pack.id === activeDecoId
                      ) || null
                    : null;
            const themeKind = THEME_FX_KIND[hypeThemeState];
            const themePack =
                canAnimate && themeKind
                    ? {
                          id: "theme:" + hypeThemeState,
                          preview: themeKind,
                          accent: THEME_FX_ACCENT[hypeThemeState] || null,
                      }
                    : null;
            window.VinDecoFX.setGlobal(activePack || themePack);
        }
        try {
        const nextFlags = {
            ...flags,
            hype: hypeEnabled,
            hypeTheme: hypeThemeState,
            themeAccent: flags.themeAccent ?? null,
            marketplaceDecoration: deco?.activeMarketplace ?? null,
            portfolioDecoration: deco?.activePortfolio ?? null,
        };
            persistStyleFlags(nextFlags);
        } catch (error) {
            // ignore storage failures
        }
    };

    const dispatchExperience = (experience) => {
        window.VinDevsExperience = experience;
        document.dispatchEvent(
            new CustomEvent("vindevs:experience", { detail: experience })
        );
    };

    const shouldHydrateExperience = Boolean(balanceShell);

    const hydrateExperience = async () => {
        if (!shouldHydrateExperience) return;
        try {
            const response = await fetch("/api/experience", {
                credentials: "same-origin",
            });
            if (!response.ok) return;
            const payload = await response.json().catch(() => null);
            if (!payload?.experience) return;
            applyExperience(payload.experience);
            dispatchExperience(payload.experience);
        } catch (error) {
            // Ignore network errors
        }
    };

    window.refreshVinDevsExperience = hydrateExperience;

    // ===== Customize appearance popup =====
    // A single shared dialog (launched from the top bar or any
    // [data-appearance-open] trigger) that owns all Theme Mode personalization:
    // theme packs, animated background, accent, and motion. Persists to the
    // same client-side style flags the runtime reads on load.
    const setupAppearancePanel = () => {
        const THEME_META = {
            simplistic: { label: "Simplistic", rgb: "226, 182, 122" },
            "cmd-terminal": { label: "Terminal", rgb: "125, 255, 182" },
            "micro-grid": { label: "Micro Grid", rgb: "154, 185, 255" },
            galaxy: { label: "Galaxy", rgb: "181, 149, 255" },
            blueprint: { label: "Blueprint", rgb: "126, 203, 255" },
            holographic: { label: "Holographic", rgb: "143, 246, 255" },
            arcade: { label: "Arcade", rgb: "255, 141, 232" },
        };
        const ALL_THEMES = [...HYPE_THEMES, ...PREMIUM_THEMES];
        const els = {};
        let overlay = null;
        let built = false;

        const expState = () => window.VinDevsExperience || null;
        const isUnlocked = () => Boolean(expState()?.hype?.unlocked);
        const isEnabled = () => Boolean(expState()?.hype?.enabled) && isUnlocked();
        const isPremium = () => {
            const p = expState()?.premium;
            return Boolean(typeof p === "object" ? p?.active : p);
        };
        const hypeCost = () => Number(expState()?.hype?.cost) || 0;
        const currentThemeId = () =>
            resolveThemeId(readUiFlag("data-hype-theme") || readStyleFlags().hypeTheme);

        const setStatus = (msg, tone) => {
            if (!els.status) return;
            if (!msg) {
                els.status.hidden = true;
                els.status.textContent = "";
                return;
            }
            els.status.hidden = false;
            els.status.textContent = msg;
            els.status.setAttribute("data-tone", tone || "info");
        };

        const repaint = () => {
            if (window.VinDevsExperience) applyExperience(window.VinDevsExperience);
        };

        const patchFlags = (patch) =>
            persistStyleFlags({ ...readStyleFlags(), ...patch });

        const applyTheme = (id) => {
            if (PREMIUM_THEMES.includes(id) && !isPremium()) {
                setStatus("Premium unlocks the " + (THEME_META[id]?.label || id) + " pack.", "error");
                return;
            }
            const resolved = resolveThemeId(id);
            hypeThemeState = resolved;
            setUiFlag("data-hype-theme", resolved);
            patchFlags({ hypeTheme: resolved });
            repaint();
            sync();
            setStatus((THEME_META[resolved]?.label || resolved) + " pack applied.", "success");
        };
        const applyBackground = (on) => {
            patchFlags({ themeBackground: Boolean(on) });
            repaint();
            setStatus(on ? "Animated background on." : "Animated background off.", "success");
        };
        const applyMotion = (value) => {
            const v = value === "reduced" || value === "off" ? value : "full";
            patchFlags({ themeIntensity: v });
            setUiFlag("data-theme-intensity", v === "full" ? null : v);
            repaint();
        };
        const applyAccent = (value) => {
            if (!isPremium()) {
                setStatus("Premium is required to customize the accent.", "error");
                sync();
                return;
            }
            const normalized = applyThemeAccent(value, true);
            patchFlags({ themeAccent: normalized || normalizeHex(value) });
            setStatus("Accent updated.", "success");
        };

        const postHype = async (body, pending) => {
            setStatus(pending, "info");
            try {
                const r = await fetch("/api/experience/hype", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                });
                const payload = await r.json().catch(() => null);
                if (!r.ok) throw new Error(payload?.error || "Request failed.");
                if (payload?.experience) {
                    applyExperience(payload.experience);
                    dispatchExperience(payload.experience);
                }
                return payload;
            } catch (err) {
                setStatus(err?.message || "Something went wrong.", "error");
                return null;
            }
        };
        const onEnable = async (checked) => {
            if (!isUnlocked()) return;
            const payload = await postHype(
                { action: "toggle", enable: checked },
                checked ? "Turning on…" : "Turning off…"
            );
            if (payload) setStatus(checked ? "Theme Mode on." : "Theme Mode off.", "success");
            sync();
        };
        const onUnlock = async () => {
            if (isUnlocked()) {
                setStatus("Theme Mode is already unlocked.", "info");
                sync();
                return;
            }
            const cost = hypeCost();
            const approved = await window.VinDialog.confirm({
                title: "Unlock Theme Mode",
                body: "Spend " + cost + " VinTokens to unlock Theme Mode?",
                confirmLabel: "Unlock",
            });
            if (!approved) return;
            const payload = await postHype({ action: "unlock" }, "Unlocking…");
            if (payload) {
                setStatus("Theme Mode unlocked.", "success");
                if (window.VinDevsBalancePulse) window.VinDevsBalancePulse("vintokens");
                if (window.VinDevsPurchaseFlash) window.VinDevsPurchaseFlash();
            }
            sync();
        };

        const themeCardsMarkup = () =>
            ALL_THEMES.map((id) => {
                const meta = THEME_META[id] || { label: id, rgb: "120, 120, 120" };
                const premium = PREMIUM_THEMES.includes(id);
                return (
                    '<button type="button" class="appearance-theme" data-theme-id="' +
                    id +
                    '" style="--card-rgb: ' +
                    meta.rgb +
                    ';"' +
                    (premium ? ' data-premium-pack="true"' : "") +
                    '><span class="appearance-theme-swatch"></span><span class="appearance-theme-label">' +
                    meta.label +
                    "</span>" +
                    (premium
                        ? '<span class="appearance-theme-tag">Premium</span>'
                        : "") +
                    "</button>"
                );
            }).join("");

        const build = () => {
            if (built) return;
            overlay = document.createElement("div");
            overlay.className = "appearance-overlay";
            overlay.setAttribute("data-appearance-overlay", "");
            overlay.hidden = true;
            overlay.innerHTML = [
                '<div class="appearance-panel" role="dialog" aria-modal="true" aria-label="Customize appearance">',
                '<div class="appearance-head">',
                "<div><h2>Customize appearance</h2><p class=\"appearance-sub\">Personalize Theme Mode across every VinDevs page.</p></div>",
                '<button type="button" class="appearance-close" data-appearance-close aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>',
                "</div>",
                '<div class="appearance-status" data-appearance-status hidden></div>',
                '<div class="appearance-lock" data-appearance-lock hidden>',
                "<p>Theme Mode is locked. Unlock it once to personalize VinDevs everywhere.</p>",
                '<button type="button" class="apply-button" data-appearance-unlock>Unlock Theme Mode</button>',
                "</div>",
                '<div class="appearance-row appearance-row--toggle" data-appearance-enable-row hidden>',
                "<div><strong>Theme Mode</strong><small>Apply your look across the whole site.</small></div>",
                '<div class="appearance-seg" data-appearance-enable-seg>',
                '<button type="button" data-act="enable" data-val="on">On</button>',
                '<button type="button" data-act="enable" data-val="off">Off</button>',
                "</div>",
                "</div>",
                '<section class="appearance-section"><h3>Theme pack</h3><div class="appearance-themes" data-appearance-themes>',
                themeCardsMarkup(),
                "</div></section>",
                '<section class="appearance-section"><div class="appearance-row appearance-row--toggle">',
                "<div><strong>Animated background</strong><small>Living gradient + effects behind the page.</small></div>",
                '<div class="appearance-seg" data-appearance-bg-seg>',
                '<button type="button" data-act="bg" data-val="on">On</button>',
                '<button type="button" data-act="bg" data-val="off">Off</button>',
                "</div>",
                "</div>",
                '<div class="appearance-row">',
                '<div><strong>Motion</strong><small>Tune animation intensity.</small></div>',
                '<div class="appearance-seg" data-appearance-motion-seg>',
                '<button type="button" data-act="motion" data-val="full">Full</button>',
                '<button type="button" data-act="motion" data-val="reduced">Reduced</button>',
                '<button type="button" data-act="motion" data-val="off">Off</button>',
                "</div>",
                "</div>",
                '<div class="appearance-row">',
                '<div><strong>Accent color</strong><small data-appearance-accent-hint></small></div>',
                '<input type="color" class="appearance-color" data-appearance-accent value="#5fe3c5" />',
                "</div></section>",
                "</div>",
            ].join("");
            document.body.appendChild(overlay);

            els.panel = overlay.querySelector(".appearance-panel");
            els.status = overlay.querySelector("[data-appearance-status]");
            els.lock = overlay.querySelector("[data-appearance-lock]");
            els.unlockBtn = overlay.querySelector("[data-appearance-unlock]");
            els.enableRow = overlay.querySelector("[data-appearance-enable-row]");
            els.enableSeg = overlay.querySelector("[data-appearance-enable-seg]");
            els.themes = overlay.querySelector("[data-appearance-themes]");
            els.bgSeg = overlay.querySelector("[data-appearance-bg-seg]");
            els.motionSeg = overlay.querySelector("[data-appearance-motion-seg]");
            els.accent = overlay.querySelector("[data-appearance-accent]");
            els.accentHint = overlay.querySelector("[data-appearance-accent-hint]");

            // Single delegated click handler, the only interaction pattern that
            // has proven reliable here (checkbox/label `change` events did not
            // fire for the user). Every control is a plain button with data-act.
            overlay.addEventListener("click", (e) => {
                const t = e.target;
                if (t === overlay || t.closest("[data-appearance-close]")) {
                    close();
                    return;
                }
                if (t.closest("[data-appearance-unlock]")) {
                    onUnlock();
                    return;
                }
                const card = t.closest("[data-theme-id]");
                if (card) {
                    applyTheme(card.getAttribute("data-theme-id"));
                    return;
                }
                const ctl = t.closest("[data-act]");
                if (ctl) {
                    const act = ctl.getAttribute("data-act");
                    const val = ctl.getAttribute("data-val");
                    if (act === "enable") onEnable(val === "on");
                    else if (act === "bg") applyBackground(val === "on");
                    else if (act === "motion") applyMotion(val);
                }
            });
            // Color input still needs a change/input listener (native picker).
            if (els.accent) {
                els.accent.addEventListener("input", () => applyAccent(els.accent.value));
                els.accent.addEventListener("change", () => applyAccent(els.accent.value));
            }

            built = true;
        };

        const sync = () => {
            if (!built) return;
            const flags = readStyleFlags();
            const unlocked = isUnlocked();
            const premium = isPremium();
            els.lock.hidden = unlocked;
            els.unlockBtn.textContent =
                "Unlock Theme Mode (" + hypeCost() + " VinTokens)";
            els.enableRow.hidden = !unlocked;
            const setSeg = (segEl, val) => {
                if (!segEl) return;
                segEl.querySelectorAll("[data-val]").forEach((b) =>
                    b.classList.toggle(
                        "is-active",
                        b.getAttribute("data-val") === val
                    )
                );
            };
            setSeg(els.enableSeg, isEnabled() ? "on" : "off");
            const active = currentThemeId();
            els.themes.querySelectorAll("[data-theme-id]").forEach((card) => {
                const id = card.getAttribute("data-theme-id");
                const locked = card.hasAttribute("data-premium-pack") && !premium;
                card.classList.toggle("is-active", id === active);
                card.classList.toggle("is-locked", locked);
                card.setAttribute("aria-pressed", id === active ? "true" : "false");
            });
            setSeg(els.bgSeg, flags.themeBackground !== false ? "on" : "off");
            setSeg(
                els.motionSeg,
                flags.themeIntensity === "reduced" || flags.themeIntensity === "off"
                    ? flags.themeIntensity
                    : "full"
            );
            els.accent.value = normalizeHex(flags.themeAccent) || "#5fe3c5";
            els.accent.disabled = !premium;
            if (els.accentHint) {
                els.accentHint.textContent = premium
                    ? "Used across Theme Mode."
                    : "Premium required.";
            }
        };

        let lastFocus = null;
        const open = () => {
            build();
            sync();
            setStatus("");
            lastFocus = document.activeElement;
            overlay.hidden = false;
            requestAnimationFrame(() => overlay.setAttribute("data-active", "true"));
            document.body.setAttribute("data-appearance-open", "true");
            const focusTarget = isUnlocked() ? els.themes.querySelector("[data-theme-id]") : els.unlockBtn;
            if (focusTarget) focusTarget.focus();
        };
        const close = () => {
            if (!overlay) return;
            overlay.removeAttribute("data-active");
            document.body.removeAttribute("data-appearance-open");
            window.setTimeout(() => {
                if (overlay) overlay.hidden = true;
            }, 220);
            if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
        };

        document.addEventListener("click", (e) => {
            const trigger =
                e.target.closest && e.target.closest("[data-appearance-open]");
            if (trigger) {
                e.preventDefault();
                open();
            }
        });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && overlay && !overlay.hidden) close();
        });
        document.addEventListener("vindevs:experience", () => sync());

        window.VinAppearance = { open, close };
    };
    setupAppearancePanel();

    if (shouldHydrateExperience) {
        document.addEventListener("vindevs:experience:refresh", () =>
            hydrateExperience()
        );

        const scheduleExperienceHydration = () => {
            if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(() => void hydrateExperience(), {
                    timeout: 2000,
                });
            } else {
                window.setTimeout(() => void hydrateExperience(), 400);
            }
        };

        if (document.readyState === "complete") {
            scheduleExperienceHydration();
        } else {
            window.addEventListener("load", scheduleExperienceHydration, {
                once: true,
            });
        }
    }
})();
(() => {
    const centers = Array.from(document.querySelectorAll(".nav-account")).filter((center) =>
        center.querySelector("[data-notification-bell]")
    );
    if (!centers.length) return;
    const bells = Array.from(document.querySelectorAll("[data-notification-bell]"));
    const popovers = Array.from(document.querySelectorAll("[data-notification-popover]"));
    const lists = Array.from(document.querySelectorAll("[data-notification-list]"));
    const counts = Array.from(document.querySelectorAll("[data-notification-count]"));
    const readButtons = Array.from(document.querySelectorAll("[data-notification-read]"));
    let unreadCount = 0;
    let toastRegion = null;
    const liveToastIds = new Set();

    const escapeHtml = (value) =>
        String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

    const getToastRegion = () => {
        if (toastRegion) return toastRegion;
        toastRegion = document.createElement("div");
        toastRegion.className = "notification-toast-region";
        toastRegion.setAttribute("data-notification-toast-region", "");
        toastRegion.setAttribute("aria-live", "polite");
        toastRegion.setAttribute("aria-atomic", "false");
        document.body.appendChild(toastRegion);
        return toastRegion;
    };

    const renderItems = (items) => {
        const html = !Array.isArray(items) || !items.length
            ? '<div class="notification-empty"><strong>No notifications</strong><span>Case, payment, delivery, marketplace, and help updates appear here.</span></div>'
            : items
                  .map((item) => {
                      const href = item.targetHref || "#";
                      const unread = item.readAt ? "" : " is-unread";
                      const created = item.createdAt
                          ? new Date(item.createdAt).toLocaleString()
                          : "";
                      return (
                          '<a class="notification-item' +
                          unread +
                          '" href="' +
                          escapeHtml(href) +
                          '">' +
                          '<strong>' +
                          escapeHtml(item.title || "VinDevs notification") +
                          "</strong>" +
                          "<span>" +
                          escapeHtml(item.body || "") +
                          "</span>" +
                          "<small>" +
                          escapeHtml(created) +
                          "</small>" +
                          "</a>"
                      );
                  })
                  .join("");
        lists.forEach((list) => {
            list.innerHTML = html;
        });
    };

    const syncCount = (unread) => {
        const value = Number(unread || 0);
        unreadCount = Math.max(0, value);
        counts.forEach((count) => {
            if (unreadCount <= 0) {
                count.hidden = true;
                count.textContent = "0";
                return;
            }
            count.hidden = false;
            count.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
        });
        bells.forEach((bell) => {
            bell.classList.toggle("has-unread", unreadCount > 0);
        });
    };

    const showToast = (item) => {
        if (!item) return;
        const id = String(item.id || item.createdAt || item.body || "");
        if (id && liveToastIds.has(id)) return;
        if (id) liveToastIds.add(id);
        const href = item.targetHref || item.actionUrl || "#";
        const toast = document.createElement(href && href !== "#" ? "a" : "div");
        toast.className = "notification-toast";
        if (toast.tagName === "A") {
            toast.href = href;
        }
        toast.innerHTML =
            '<span class="notification-toast__icon" aria-hidden="true">●</span>' +
            '<span class="notification-toast__copy"><strong>' +
            escapeHtml(item.title || "New notification") +
            "</strong><span>" +
            escapeHtml(item.body || "") +
            "</span></span>" +
            '<button type="button" class="notification-toast__close" aria-label="Dismiss notification">×</button>';
        const close = () => {
            toast.classList.add("is-leaving");
            window.setTimeout(() => toast.remove(), 180);
        };
        toast.querySelector(".notification-toast__close")?.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            close();
        });
        getToastRegion().appendChild(toast);
        window.setTimeout(close, 7200);
    };

    // Ephemeral feedback toast: same look as notification toasts but never
    // touches the unread counter or the notifications API. Pages dispatch
    // `vindevs:toast` with { title, body, tone } instead of window.alert().
    const showEphemeralToast = (detail) => {
        const title = detail && detail.title ? String(detail.title) : "";
        const body = detail && detail.body ? String(detail.body) : "";
        if (!title && !body) return;
        const tone = detail && detail.tone === "error" ? "error" : "info";
        const toast = document.createElement("div");
        toast.className =
            "notification-toast" + (tone === "error" ? " notification-toast--error" : "");
        toast.setAttribute("role", tone === "error" ? "alert" : "status");
        toast.innerHTML =
            '<span class="notification-toast__icon" aria-hidden="true">' +
            (tone === "error" ? "!" : "●") +
            "</span>" +
            '<span class="notification-toast__copy"><strong>' +
            escapeHtml(title || (tone === "error" ? "Something went wrong" : "Done")) +
            "</strong>" +
            (body ? "<span>" + escapeHtml(body) + "</span>" : "") +
            "</span>" +
            '<button type="button" class="notification-toast__close" aria-label="Dismiss">×</button>';
        const close = () => {
            toast.classList.add("is-leaving");
            window.setTimeout(() => toast.remove(), 180);
        };
        toast.querySelector(".notification-toast__close")?.addEventListener("click", close);
        getToastRegion().appendChild(toast);
        window.setTimeout(close, tone === "error" ? 8000 : 5200);
    };
    window.addEventListener("vindevs:toast", (event) => showEphemeralToast(event.detail));

    const closePopovers = (except) => {
        popovers.forEach((popover) => {
            if (popover !== except) popover.hidden = true;
        });
        centers.forEach((center) => {
            const popover = center.querySelector("[data-notification-popover]");
            const bell = center.querySelector("[data-notification-bell]");
            if (bell && popover !== except) {
                bell.setAttribute("aria-expanded", "false");
            }
        });
    };

    const loadNotifications = async () => {
        try {
            const response = await fetch("/api/notifications?limit=20", {
                headers: { Accept: "application/json" },
            });
            if (!response.ok) return;
            const payload = await response.json();
            if (!payload.success) return;
            syncCount(payload.unread);
            renderItems(payload.items);
        } catch {
            lists.forEach((list) => {
                list.innerHTML =
                    '<div class="notification-empty"><strong>Notifications unavailable</strong><span>Try again in a moment.</span></div>';
            });
        }
    };

    centers.forEach((center) => {
        const bell = center.querySelector("[data-notification-bell]");
        const popover = center.querySelector("[data-notification-popover]");
        if (!bell || !popover) return;
        bell.addEventListener("click", (event) => {
            event.preventDefault();
            const nextHidden = !popover.hidden;
            closePopovers(popover);
            popover.hidden = nextHidden;
            bell.setAttribute("aria-expanded", popover.hidden ? "false" : "true");
            if (!popover.hidden) void loadNotifications();
        });
    });

    document.addEventListener("click", (event) => {
        if (event.target.closest("[data-notification-bell], [data-notification-popover]")) {
            return;
        }
        closePopovers();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closePopovers();
    });
    readButtons.forEach((readButton) => {
        readButton.addEventListener("click", async () => {
            await fetch("/api/notifications", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                body: JSON.stringify({}),
            }).catch(() => null);
            await loadNotifications();
        });
    });
    window.addEventListener("vindevs:notification:new", (event) => {
        const item = event.detail || {};
        syncCount(unreadCount + 1);
        showToast(item);
        window.setTimeout(() => void loadNotifications(), 600);
    });
    const scheduleInitialNotifications = () => {
        if (typeof window.requestIdleCallback === "function") {
            window.requestIdleCallback(() => void loadNotifications(), {
                timeout: 2000,
            });
        } else {
            window.setTimeout(() => void loadNotifications(), 400);
        }
    };
    if (document.readyState === "complete") {
        scheduleInitialNotifications();
    } else {
        window.addEventListener("load", scheduleInitialNotifications, {
            once: true,
        });
    }
})();

(() => {
    const modals = Array.from(document.querySelectorAll(".modal"));
    if (!modals.length) return;
    const root = document.body;
    let lastFocused = null;

    const syncBodyLock = () => {
        if (!root) return;
        const anyActive = modals.some((modal) => modal.classList.contains("active"));
        if (anyActive) {
            root.setAttribute("data-modal-open", "true");
        } else {
            root.removeAttribute("data-modal-open");
        }
    };

    const focusModal = (modal) => {
        const target = modal.querySelector(
            "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
        );
        if (target && typeof target.focus === "function") {
            window.setTimeout(() => target.focus(), 30);
        }
    };

    const openModal = (modal) => {
        if (!modal) return;
        lastFocused = document.activeElement;
        modal.classList.add("active");
        modal.setAttribute("aria-hidden", "false");
        syncBodyLock();
        focusModal(modal);
    };

    const closeModal = (modal) => {
        if (!modal) return;
        modal.classList.remove("active");
        modal.setAttribute("aria-hidden", "true");
        syncBodyLock();
        if (lastFocused && typeof lastFocused.focus === "function") {
            window.setTimeout(() => lastFocused.focus(), 30);
        }
        lastFocused = null;
    };

    modals.forEach((modal) => {
        modal.setAttribute("aria-hidden", modal.classList.contains("active") ? "false" : "true");
        modal.addEventListener("click", (event) => {
            if (event.target.closest("[data-modal-close], .modal-close, .modal-backdrop")) {
                event.preventDefault();
                closeModal(modal);
            }
        });
        const observer = new MutationObserver(() => {
            const isActive = modal.classList.contains("active");
            modal.setAttribute("aria-hidden", isActive ? "false" : "true");
            syncBodyLock();
        });
        observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
    });

    document.addEventListener("click", (event) => {
        const loginTrigger = event.target.closest("[data-login-open], a[href='/login']");
        if (loginTrigger) {
            const loginModal = document.getElementById("global-login-modal");
            if (loginModal) {
                event.preventDefault();
                openModal(loginModal);
                return;
            }
        }

        const trigger = event.target.closest("[data-logout-open], a[href='/login/logout']");
        if (!trigger) return;
        const logoutModal = document.getElementById("global-logout-modal");
        if (!logoutModal) return;
        event.preventDefault();
        openModal(logoutModal);
    });

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        const activeModal = modals.find((modal) => modal.classList.contains("active"));
        if (activeModal) closeModal(activeModal);
    });

    const shouldOpenLogout = (() => {
        try {
            return new URLSearchParams(window.location.search).get("logout") === "1";
        } catch {
            return false;
        }
    })();
    if (shouldOpenLogout) {
        openModal(document.getElementById("global-logout-modal"));
    }
    syncBodyLock();
})();

(() => {
    const rawStatusPattern = /\b(?:WAITING_FOR|AWAITING)(?:_[A-Z0-9]+)+\b/g;
    const statusSkipSelector = "script, style, textarea, input, option, pre, code, kbd, samp";

    const humanizeRawStatus = (token) => {
        const subject = token.startsWith("WAITING_FOR_")
            ? token.slice("WAITING_FOR_".length)
            : token.startsWith("AWAITING_")
              ? token.slice("AWAITING_".length)
              : token;
        return "Awaiting " + subject.toLowerCase().replace(/_/g, " ");
    };

    const hasRawStatus = (value) => {
        rawStatusPattern.lastIndex = 0;
        return rawStatusPattern.test(value);
    };

    const replaceRawStatuses = (value) => {
        rawStatusPattern.lastIndex = 0;
        return value.replace(rawStatusPattern, humanizeRawStatus);
    };

    const eachMatch = (root, selector, callback) => {
        if (root instanceof Element && root.matches(selector)) callback(root);
        if (root && typeof root.querySelectorAll === "function") {
            root.querySelectorAll(selector).forEach(callback);
        }
    };

    const normalizeVisibleStatusText = (root) => {
        const target =
            root instanceof Document ? document.body : root instanceof Element ? root : document.body;
        if (!target) return;
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const value = node.nodeValue || "";
                if (!value || !hasRawStatus(value)) return NodeFilter.FILTER_REJECT;
                const parent = node.parentElement;
                if (!parent || parent.closest(statusSkipSelector)) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            },
        });
        const nodes = [];
        let node = walker.nextNode();
        while (node) {
            nodes.push(node);
            node = walker.nextNode();
        }
        nodes.forEach((textNode) => {
            textNode.nodeValue = replaceRawStatuses(textNode.nodeValue || "");
        });
    };

    const normalizeSharedUi = (root = document) => {
        eachMatch(root, ".stat-card, .panel-stat", (card) => {
            card.setAttribute("role", "group");
            if (!card.getAttribute("aria-label")) {
                const label =
                    card.querySelector("span:not(.stat-card-icon), p")?.textContent?.trim() ||
                    "Platform metric";
                card.setAttribute("aria-label", label);
            }
        });

        eachMatch(root, ".form-status, .wiz-error, [data-error]", (status) => {
            const isError =
                status.getAttribute("data-tone") === "error" ||
                status.classList.contains("wiz-error");
            status.setAttribute("role", isError ? "alert" : "status");
            status.setAttribute("aria-live", isError ? "assertive" : "polite");
            status.setAttribute("aria-atomic", "true");
        });

        eachMatch(
            root,
            ".support-empty, .asset-empty, .builder-empty, .bookmark-empty, .middleman-queue-empty, .class-empty-state, .skill-portfolio-empty, .feed__empty, .vindb-empty-state",
            (emptyState) => {
                if (!emptyState.hasAttribute("role")) emptyState.setAttribute("role", "status");
            }
        );

        eachMatch(root, "img:not([loading])", (image) => {
            if (!image.closest(".hero, [data-priority-image]")) image.loading = "lazy";
        });

        normalizeVisibleStatusText(root);
    };

    normalizeSharedUi();

    const observer = new MutationObserver((mutations) => {
        const targets = [];
        mutations.forEach((mutation) => {
            if (mutation.type === "attributes" && mutation.target instanceof Element) {
                targets.push(mutation.target);
            }
            mutation.addedNodes.forEach((node) => {
                if (node instanceof Element) {
                    targets.push(node);
                } else if (node.nodeType === Node.TEXT_NODE && node.parentElement) {
                    targets.push(node.parentElement);
                }
            });
        });
        if (!targets.length) return;
        Array.from(new Set(targets)).forEach((target) => normalizeSharedUi(target));
    });
    observer.observe(document.body, {
        attributes: true,
        attributeFilter: ["data-tone"],
        childList: true,
        subtree: true,
    });
})();

// VinIcons, shared UI glyphs for client-rendered controls. Mirror of
// ALL_UI_ICONS in src/utils/streamlineIcons.ts, edit there first, then sync.
(() => {
    "use strict";
    if (window.VinIcons) return;
    window.VinIcons = {
        home: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M0.8571428571428571 13.714285714285714 12 2.571428571428571 23.142857142857142 13.714285714285714" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m4.285714285714286 10.285714285714285 0 11.142857142857142h15.428571428571427V10.285714285714285" stroke-width="1.7143"></path></g></svg>`,
        marketplace: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M2.571428571428571 14.571428571428571V22.285714285714285c0 0.2273142857142857 0.09030857142857142 0.44537142857142853 0.2510571428571428 0.6061714285714286 0.16073142857142855 0.16062857142857143 0.3787542857142857 0.25097142857142857 0.6060857142857142 0.25097142857142857h17.142857142857142c0.2273142857142857 0 0.44537142857142853 -0.09034285714285713 0.6061714285714286 -0.25097142857142857 0.16062857142857143 -0.16079999999999997 0.25097142857142857 -0.37885714285714284 0.25097142857142857 -0.6061714285714286V14.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M22.285714285714285 10.285748571428572H1.7142857142857142c-0.227328 0 -0.44534571428571423 -0.09029142857142856 -0.6060908571428572 -0.25104C0.947448 9.873959999999999 0.8571428571428571 9.655937142857143 0.8571428571428571 9.428605714285714v-3.4285714285714284l2.091428571428571 -4.2c0.14376 -0.2853102857142857 0.3644057142857143 -0.5247771428571428 0.6370114285714285 -0.6913748571428571 0.2726228571428571 -0.1665977142857143 0.5863714285714285 -0.25369885714285717 0.9058457142857144 -0.2514754285714285h15.017142857142856c0.31954285714285713 -0.002223428571428571 0.6332571428571429 0.08487771428571428 0.9058285714285713 0.2514754285714285 0.2725714285714286 0.1665977142857143 0.49319999999999997 0.4060645714285714 0.6370285714285714 0.6913748571428571l2.091428571428571 4.2v3.4285714285714284c0 0.22733142857142857 -0.09034285714285713 0.4453542857142857 -0.25097142857142857 0.606102857142857 -0.16079999999999997 0.16074857142857144 -0.37885714285714284 0.25104 -0.6061714285714286 0.25104Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M13.714285714285714 14.571428571428571v8.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M2.571428571428571 17.142857142857142H13.714285714285714" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M0.8571428571428571 6h22.285714285714285" stroke-width="1.7143"></path></g></svg>`,
        portfolios: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m2.571428571428571 23.142857142857142 18.857142857142858 0c0.9468 0 1.7142857142857142 -0.7674857142857142 1.7142857142857142 -1.7142857142857142l0 -18.857142857142858c0 -0.9467742857142857 -0.7674857142857142 -1.7142857142857142 -1.7142857142857142 -1.7142857142857142l-18.857142857142858 0c-0.9467742857142857 0 -1.7142857142857142 0.7675114285714285 -1.7142857142857142 1.7142857142857142l0 18.857142857142858c0 0.9468 0.7675114285714285 1.7142857142857142 1.7142857142857142 1.7142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M9.428571428571429 0.8571428571428571v22.285714285714285" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M9.428571428571429 12h13.714285714285714" stroke-width="1.7143"></path></g></svg>`,
        guilds: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M17.893714285714285 13.714165714285713c-1.5243257142857143 0 -2.7600857142857143 -1.2357599999999997 -2.7600857142857143 -2.7601199999999997 0 -1.5243771428571429 1.2357599999999997 -2.7601199999999997 2.7600857142857143 -2.7601199999999997 1.524342857142857 0 2.7601714285714287 1.235742857142857 2.7601714285714287 2.7601199999999997 0 1.5243599999999997 -1.2358285714285713 2.7601199999999997 -2.7601714285714287 2.7601199999999997Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M13.883759999999999 17.97445714285714c0.38021142857142853 -0.4018285714285714 0.8201828571428571 -0.7458857142857143 1.3063371428571429 -1.01904 0.8256171428571428 -0.4637657142857142 1.7566457142857141 -0.7073657142857143 2.703617142857143 -0.7073657142857143s1.8779999999999997 0.24359999999999998 2.7036 0.7073657142857143c0.3570857142857143 0.20063999999999999 0.6893142857142857 0.43944 0.9912000000000001 0.7114971428571428" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M8.963897142857142 12.828479999999999c-1.8889714285714287 0 -3.420308571428571 -1.5313371428571427 -3.420308571428571 -3.420308571428571 0 -1.8889885714285712 1.5313371428571427 -3.420308571428571 3.420308571428571 -3.420308571428571 1.8889885714285712 0 3.420308571428571 1.53132 3.420308571428571 3.420308571428571 0 1.8889714285714287 -1.53132 3.420308571428571 -3.420308571428571 3.420308571428571Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.37122857142857 22.596171428571427c-0.17058857142857142 -2.0429142857142857 -0.6796457142857142 -3.386228571428571 -0.9587485714285715 -3.8591999999999995 -0.5942057142857142 -1.0102285714285715 -1.42932 -1.8452742857142859 -2.42508 -2.424668571428571C10.991657142857143 15.732891428571428 9.868748571428572 15.428571428571427 8.72664 15.428571428571427c-1.1421085714285713 0 -2.265 0.30432 -3.26076 0.8837314285714286 -0.7951028571428571 0.46265142857142855 -1.4877942857142856 1.0882114285714284 -2.037205714285714 1.8359828571428571l-0.3483085714285714 0.5213142857142856" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 23.142857142857142C5.845971428571428 23.142857142857142 0.8571428571428571 18.154114285714286 0.8571428571428571 12 0.8571428571428571 5.845971428571428 5.845971428571428 0.8571428571428571 12 0.8571428571428571c6.154114285714286 0 11.142857142857142 4.988828571428571 11.142857142857142 11.142857142857142 0 6.154114285714286 -4.9887428571428565 11.142857142857142 -11.142857142857142 11.142857142857142Z" stroke-width="1.7143"></path></g></svg>`,
        tickets: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M1.5535714285714284 18.30805714285714c0 0.9468 0.76752 1.7142857142857142 1.7142857142857142 1.7142857142857142H20.73222857142857c0.9466285714285714 0 1.7142857142857142 -0.7674857142857142 1.7142857142857142 -1.7142857142857142V15.154285714285713c-1.3890857142857143 -0.3765428571428571 -2.4108 -1.6461085714285715 -2.4108 -3.1542857142857144s1.0217142857142856 -2.777742857142857 2.4108 -3.1542857142857144V5.69196c0 -0.9467657142857142 -0.7676571428571428 -1.7142857142857142 -1.7142857142857142 -1.7142857142857142H3.267857142857143c-0.9467657142857142 0 -1.7142857142857142 0.76752 -1.7142857142857142 1.7142857142857142v3.1466057142857142C2.9562171428571427 9.205971428571427 3.9910628571428575 10.482137142857143 3.9910628571428575 12c0 1.517862857142857 -1.0348457142857141 2.7940285714285715 -2.437491428571428 3.161434285714286v3.146622857142857Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.616079999999998 3.9910628571428575v2.8125085714285714" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.616079999999998 10.593754285714285v2.812491428571428" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.616079999999998 17.20988571428571v2.8124571428571428" stroke-width="1.7143"></path></g></svg>`,
        skills: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m12 16.285714285714285 0 6.857142857142857" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m6 23.142857142857142 12 0" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M6 0.8571428571428571h-5.142857142857142v5.142857142857142c0 2.8403142857142853 2.302542857142857 5.142857142857142 5.142857142857142 5.142857142857142v-10.285714285714285Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M18 0.8571428571428571h5.142857142857142v5.142857142857142c0 2.8403142857142853 -2.3024571428571425 5.142857142857142 -5.142857142857142 5.142857142857142v-10.285714285714285Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M6 0.8571428571428571V10.285714285714285c0 3.3137142857142856 2.686285714285714 6 6 6s6 -2.686285714285714 6 -6V0.8571428571428571h-12Z" stroke-width="1.7143"></path></g></svg>`,
        currency: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 23.142857142857142c6.154114285714286 0 11.142857142857142 -4.9887428571428565 11.142857142857142 -11.142857142857142C23.142857142857142 5.845971428571428 18.154114285714286 0.8571428571428571 12 0.8571428571428571 5.845971428571428 0.8571428571428571 0.8571428571428571 5.845971428571428 0.8571428571428571 12c0 6.154114285714286 4.988828571428571 11.142857142857142 11.142857142857142 11.142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M14.917457142857142 8.952651428571428c-0.10033714285714285 -0.28388571428571424 -0.25517142857142855 -0.5420571428571428 -0.4519371428571428 -0.7618971428571428 -0.4185428571428571 -0.4676228571428572 -1.0267542857142857 -0.7618971428571428 -1.7037085714285714 -0.7618971428571428H10.9926c-1.1268342857142857 0 -2.040308571428571 0.9134742857142857 -2.040308571428571 2.0402914285714284 0 0.9588171428571428 0.6676285714285715 1.7882742857142857 1.6042971428571429 1.9931828571428571l2.6936742857142857 0.5892342857142857c1.0493314285714286 0.2295428571428571 1.7972571428571427 1.15944 1.7972571428571427 2.2335942857142856 0 1.2623657142857143 -1.023342857142857 2.2865485714285714 -2.285708571428571 2.2865485714285714H11.238c-0.9952114285714284 0 -1.841862857142857 -0.6360514285714286 -2.1556457142857144 -1.5238114285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 7.428565714285714V5.142857142857142" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 18.8568V16.571142857142856" stroke-width="1.7143"></path></g></svg>`,
        announcements: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M10.285714285714285 22.71428571428571h3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M18.857142857142858 9.857142857142856c0 -1.8186342857142856 -0.7223999999999999 -3.562765714285714 -2.0084057142857143 -4.848737142857143C15.562765714285712 3.7224514285714285 13.818634285714284 3 12 3s-3.562765714285714 0.7224514285714285 -4.848737142857143 2.0084057142857143C5.865308571428571 6.294377142857143 5.142857142857142 8.03850857142857 5.142857142857142 9.857142857142856v6c0 0.6819771428571428 -0.27092571428571427 1.3361142857142856 -0.7531542857142857 1.818342857142857S3.253405714285714 18.428571428571427 2.571428571428571 18.428571428571427h18.857142857142858c-0.6819428571428571 0 -1.3361142857142856 -0.27085714285714285 -1.818342857142857 -0.7530857142857142S18.857142857142858 16.539119999999997 18.857142857142858 15.857142857142856v-6Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M0.8571428571428571 9.634285714285713c0.0009239999999999999 -1.6317599999999999 0.3900582857142857 -3.23988 1.1352685714285715 -4.691537142857142C2.7376114285714284 3.4910914285714285 3.817491428571428 2.2375714285714285 5.142857142857142 1.2857142857142856" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M23.142857142857142 9.634285714285713c-0.0008571428571428571 -1.6317599999999999 -0.39 -3.23988 -1.1352 -4.691537142857142S20.182457142857142 2.2375714285714285 18.857142857142858 1.2857142857142856" stroke-width="1.7143"></path></g></svg>`,
        promotions: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m12.840051428571428 1.8686399999999996 2.7257142857142855 5.502857142857143c0.06200571428571428 0.13968 0.1595142857142857 0.2606571428571428 0.28284 0.35089714285714285 0.12332571428571429 0.09022285714285715 0.2681485714285714 0.14657142857142857 0.42001714285714287 0.16338857142857144l6.017091428571428 0.8914285714285715c0.17434285714285713 0.022388571428571428 0.3385714285714286 0.09389142857142857 0.47365714285714283 0.20616 0.13508571428571428 0.11225142857142856 0.2355428571428571 0.26064 0.28937142857142856 0.42779999999999996 0.054 0.16717714285714283 0.05914285714285714 0.34625142857142854 0.015085714285714286 0.5162914285714285 -0.043885714285714285 0.17005714285714285 -0.13542857142857143 0.32405142857142855 -0.2638285714285714 0.44403428571428566l-4.337142857142856 4.3028571428571425c-0.11057142857142857 0.10342285714285714 -0.1937142857142857 0.2328685714285714 -0.24154285714285711 0.37659428571428566 -0.048 0.14370857142857144 -0.05914285714285714 0.29712 -0.032742857142857136 0.44626285714285713l1.0457142857142856 6.05136c0.030342857142857144 0.17400000000000002 0.011142857142857142 0.3528 -0.0552 0.5163428571428571 -0.06634285714285713 0.16354285714285713 -0.17725714285714286 0.3051428571428571 -0.3202285714285714 0.4088571428571428 -0.14279999999999998 0.10354285714285714 -0.312 0.1649142857142857 -0.48805714285714286 0.17725714285714286 -0.17605714285714286 0.012171428571428571 -0.3521142857142857 -0.025199999999999997 -0.5079428571428571 -0.10817142857142857l-5.417091428571428 -2.8628571428571425c-0.13870285714285713 -0.06805714285714286 -0.2911885714285714 -0.10337142857142856 -0.44571428571428573 -0.10337142857142856s-0.30699428571428566 0.035314285714285715 -0.44571428571428573 0.10337142857142856l-5.417142857142857 2.8628571428571425c-0.15584571428571428 0.08297142857142857 -0.33181714285714287 0.12034285714285714 -0.5078914285714285 0.10817142857142857 -0.1760742857142857 -0.012342857142857142 -0.34518857142857146 -0.0737142857142857 -0.48807428571428574 -0.17725714285714286 -0.14290285714285714 -0.1037142857142857 -0.25385142857142856 -0.2453142857142857 -0.3202285714285714 -0.4088571428571428 -0.06636 -0.16354285714285713 -0.08550857142857142 -0.3423428571428571 -0.05523428571428571 -0.5163428571428571l1.0457142857142856 -6.119931428571428c0.02650285714285714 -0.14914285714285713 0.015291428571428572 -0.3025542857142857 -0.03260571428571428 -0.44626285714285713 -0.04789714285714285 -0.14372571428571426 -0.13098857142857143 -0.27317142857142857 -0.24167999999999998 -0.37659428571428566l-4.388566285714286 -4.234285714285714c-0.12983485714285714 -0.12325714285714286 -0.22114285714285714 -0.2815371428571428 -0.26286171428571425 -0.45562285714285716 -0.04171885714285714 -0.17410285714285714 -0.03205714285714286 -0.35657142857142854 0.027810857142857144 -0.5252914285714286 0.059869714285714276 -0.16871999999999998 0.16737771428571427 -0.3164571428571428 0.309504 -0.4253314285714285 0.1421262857142857 -0.10885714285714285 0.31276971428571426 -0.17418857142857144 0.49125599999999997 -0.18803999999999998l6.017142857142856 -0.8914285714285715c0.15188571428571426 -0.016817142857142853 0.29670857142857143 -0.07316571428571429 0.4200342857142857 -0.16338857142857144 0.12332571428571429 -0.09023999999999999 0.22083428571428568 -0.21121714285714285 0.2828228571428571 -0.35089714285714285l2.7257142857142855 -5.502857142857143c0.07422857142857142 -0.16026857142857143 0.1927542857142857 -0.29595942857142854 0.3416057142857143 -0.3910542857142857 0.1488342857142857 -0.09509485714285713 0.32177142857142854 -0.14562342857142854 0.4983942857142857 -0.14562342857142854 0.17662285714285714 0 0.3495771428571428 0.05052857142857143 0.49841142857142856 0.14562342857142854 0.1488342857142857 0.09509485714285713 0.26736 0.23078571428571426 0.3415885714285714 0.3910542857142857v0Z" stroke-width="1.7143"></path></g></svg>`,
        admissions: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M14.571428571428571 0.8571428571428571h-5.142857142857142c-0.9467657142857142 0 -1.7142857142857142 0.7675114285714285 -1.7142857142857142 1.7142857142857142V3.4285714285714284c0 0.9467657142857142 0.76752 1.7142857142857142 1.7142857142857142 1.7142857142857142h5.142857142857142c0.9467657142857142 0 1.7142857142857142 -0.76752 1.7142857142857142 -1.7142857142857142v-0.8571428571428571c0 -0.9467742857142857 -0.76752 -1.7142857142857142 -1.7142857142857142 -1.7142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M16.71428571428571 2.571428571428571h2.571428571428571c0.4546285714285714 0 0.8907428571428571 0.18061714285714284 1.2121714285714285 0.5020971428571428 0.3214285714285714 0.32149714285714287 0.5021142857142856 0.7575257142857142 0.5021142857142856 1.2121885714285714v17.142857142857142c0 0.4546285714285714 -0.18068571428571426 0.8907428571428571 -0.5021142857142856 1.2121714285714285s-0.7575428571428571 0.5021142857142856 -1.2121714285714285 0.5021142857142856h-14.571428571428571c-0.45466285714285715 0 -0.8906914285714285 -0.18068571428571426 -1.2121885714285714 -0.5021142857142856 -0.32148 -0.3214285714285714 -0.5020971428571428 -0.7575428571428571 -0.5020971428571428 -1.2121714285714285v-17.142857142857142c0 -0.45466285714285715 0.18061714285714284 -0.8906914285714285 0.5020971428571428 -1.2121885714285714C3.823594285714286 2.752045714285714 4.259622857142857 2.571428571428571 4.714285714285714 2.571428571428571h2.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m8.571428571428571 15.428571428571427 2.571428571428571 1.7142857142857142 5.142857142857142 -6.857142857142857" stroke-width="1.7143"></path></g></svg>`,
        staff: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m13.577142857142857 22.645714285714288 -1.0114285714285713 0.3942857142857143c-0.36474857142857137 0.13679999999999998 -0.76668 0.13679999999999998 -1.1314285714285715 0l-1.0114285714285713 -0.3942857142857143c-2.561862857142857 -1.0044 -4.762354285714285 -2.7562285714285713 -6.315428571428571 -5.027657142857143C2.554337142857143 15.346474285714283 1.7205085714285713 12.660274285714285 1.7142857142857142 9.90857142857143V5.142857142857142c1.9414114285714286 0.27668571428571426 3.9215142857142853 0.024634285714285713 5.731714285714285 -0.7296171428571427C9.256182857142857 3.659005714285714 10.829434285714285 2.430497142857143 12 0.8571428571428571c2.142857142857143 3.12 5.691428571428571 4.594285714285714 10.285714285714285 4.285714285714286v4.765714285714285c-0.006171428571428571 2.751702857142857 -0.84 5.4379028571428565 -2.393142857142857 7.709485714285714 -1.5531428571428572 2.2714285714285714 -3.7535657142857137 4.023257142857143 -6.315428571428571 5.027657142857143v0Z" stroke-width="1.7143"></path></g></svg>`,
        settings: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m8.965782857142857 3.8571428571428568 0.7371428571428571 -1.902857142857143c0.12432 -0.32217599999999996 0.3430457142857143 -0.5992954285714285 0.6275142857142857 -0.7950651428571428C10.614925714285715 0.9634525714285714 10.951885714285714 0.8581628571428571 11.297211428571428 0.8571428571428571h1.4057142857142855c0.3453257142857143 0.00102 0.6823028571428571 0.10630971428571429 0.9667714285714284 0.3020777142857143 0.28448571428571423 0.19576971428571427 0.5031942857142857 0.4728891428571428 0.6275142857142857 0.7950651428571428l0.7371428571428571 1.902857142857143 2.5027885714285714 1.44 2.0228571428571427 -0.30857142857142855c0.33685714285714285 -0.04572 0.6797142857142857 0.00972 0.9850285714285714 0.15929142857142856 0.3051428571428571 0.14957142857142855 0.5590285714285714 0.3865028571428571 0.7292571428571428 0.6807085714285713l0.6857142857142857 1.2c0.17571428571428568 0.29888571428571425 0.2568 0.6440228571428571 0.2322857142857143 0.9898628571428572 -0.024514285714285714 0.34584 -0.15325714285714284 0.6761314285714285 -0.3694285714285714 0.9472799999999999l-1.2514285714285713 1.5942857142857143v2.88l1.2857142857142856 1.5942857142857143c0.21617142857142854 0.2711485714285714 0.3449142857142857 0.60144 0.3694285714285714 0.9472799999999999 0.024514285714285714 0.34584 -0.05657142857142857 0.6909771428571428 -0.2322857142857143 0.9898628571428572l-0.6857142857142857 1.2c-0.17022857142857142 0.2941714285714286 -0.4241142857142857 0.5310857142857143 -0.7292571428571428 0.6807428571428571 -0.3053142857142857 0.14948571428571428 -0.6481714285714285 0.20502857142857142 -0.9850285714285714 0.15925714285714285l-2.0228571428571427 -0.30857142857142855 -2.5027885714285714 1.44 -0.7371428571428571 1.902857142857143c-0.12432 0.32211428571428574 -0.3430285714285714 0.5993142857142857 -0.6275142857142857 0.7950857142857142 -0.2844685714285714 0.19577142857142854 -0.6214457142857143 0.3010285714285714 -0.9667714285714284 0.30205714285714286h-1.44c-0.3453257142857143 -0.0010285714285714284 -0.6822857142857143 -0.10628571428571428 -0.9667714285714284 -0.30205714285714286 -0.2844685714285714 -0.19577142857142854 -0.5031942857142857 -0.4729714285714285 -0.6275142857142857 -0.7950857142857142l-0.7371428571428571 -1.902857142857143 -2.5028571428571427 -1.44 -2.0228571428571427 0.30857142857142855c-0.3368228571428571 0.045771428571428574 -0.6796457142857142 -0.009771428571428572 -0.9848914285714285 -0.15925714285714285 -0.30522857142857146 -0.14965714285714285 -0.5591142857142857 -0.38657142857142857 -0.7293942857142857 -0.6807428571428571l-0.6857142857142857 -1.2c-0.17571428571428568 -0.29888571428571425 -0.25666285714285714 -0.6440228571428571 -0.23218285714285714 -0.9898628571428572 0.02448 -0.34584 0.15325714285714284 -0.6761314285714285 0.36932571428571426 -0.9472799999999999l1.2514285714285713 -1.5942857142857143V10.56l-1.2857142857142856 -1.5942857142857143c-0.21606857142857144 -0.2711485714285714 -0.34484571428571426 -0.60144 -0.36932571428571426 -0.9472799999999999 -0.02448 -0.34584 0.056468571428571424 -0.6909771428571428 0.23218285714285714 -0.9898628571428572l0.6857142857142857 -1.2c0.17028 -0.29420571428571424 0.42416571428571426 -0.5311371428571429 0.7293942857142857 -0.6807085714285713 0.3052457142857143 -0.14957142857142855 0.6480685714285713 -0.20501142857142857 0.9848914285714285 -0.15929142857142856l2.0228571428571427 0.30857142857142855 2.537142857142857 -1.44Zm-0.3942857142857143 8.142857142857142c0 0.6781028571428571 0.20108571428571428 1.3409828571428573 0.5778171428571429 1.9048114285714286 0.3767485714285714 0.5638285714285715 0.9122057142857143 1.0032685714285714 1.5386914285714284 1.2627771428571428 0.6265028571428571 0.25949142857142854 1.3158685714285714 0.3273942857142857 1.9809428571428571 0.19510285714285713 0.6650742857142857 -0.13229142857142856 1.2759942857142856 -0.4588285714285714 1.7554971428571429 -0.9383314285714285 0.4794857142857143 -0.4794857142857143 0.806022857142857 -1.0904057142857142 0.9383142857142857 -1.75548 0.13229142857142856 -0.6650742857142857 0.06440571428571427 -1.3544399999999999 -0.19510285714285713 -1.9809428571428571 -0.25949142857142854 -0.6264857142857142 -0.6989485714285715 -1.1619599999999999 -1.2627771428571428 -1.5386914285714284C13.341051428571427 8.772514285714285 12.678171428571428 8.571428571428571 12.00006857142857 8.571428571428571c-0.9093085714285714 0 -1.781382857142857 0.36121714285714285 -2.4243599999999996 1.0042114285714285 -0.6429771428571428 0.6429771428571428 -1.0042114285714285 1.5150514285714285 -1.0042114285714285 2.4243599999999996v0Z" stroke-width="1.7143"></path></g></svg>`,
        filters: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M23.142857142857142 0.8571428571428571H0.8571428571428571l8.571428571428571 12v10.285714285714285l5.142857142857142 -3.4285714285714284v-6.857142857142857l8.571428571428571 -12Z" stroke-width="1.7143"></path></g></svg>`,
        search: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M10.285714285714285 19.71428571428571c5.207262857142857 0 9.428571428571429 -4.221308571428571 9.428571428571429 -9.428571428571429S15.492977142857143 0.8571428571428571 10.285714285714285 0.8571428571428571 0.8571428571428571 5.078451428571428 0.8571428571428571 10.285714285714285s4.221308571428571 9.428571428571429 9.428571428571429 9.428571428571429Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M23.142857142857142 23.142857142857142 17.142857142857142 17.142857142857142" stroke-width="1.7143"></path></g></svg>`,
        destination: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M19.71428571428571 8.571428571428571c0 5.142857142857142 -7.7142857142857135 11.142857142857142 -7.7142857142857135 11.142857142857142S4.285714285714286 13.714285714285714 4.285714285714286 8.571428571428571C4.285714285714286 4.369714285714285 7.798285714285715 0.8571428571428571 12 0.8571428571428571s7.7142857142857135 3.5125714285714285 7.7142857142857135 7.7142857142857135Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 11.142857142857142c1.4201657142857143 0 2.571428571428571 -1.1512628571428571 2.571428571428571 -2.571428571428571S13.420165714285714 6 12 6 9.428571428571429 7.151262857142857 9.428571428571429 8.571428571428571 10.579834285714286 11.142857142857142 12 11.142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M18.98965714285714 17.142857142857142H20.57142857142857l2.571428571428571 6H0.8571428571428571L3.4285714285714284 17.142857142857142h1.5817714285714284" stroke-width="1.7143"></path></g></svg>`,
        role: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 13.714285714285714c2.3669314285714287 0 4.285714285714286 -1.918782857142857 4.285714285714286 -4.285714285714286S14.366931428571428 5.142857142857142 12 5.142857142857142 7.7142857142857135 7.061640000000001 7.7142857142857135 9.428571428571429 9.633068571428572 13.714285714285714 12 13.714285714285714Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M4.679965714285713 20.4c0.7649828571428572 -1.2557142857142858 1.8401314285714285 -2.293542857142857 3.1220742857142856 -3.013542857142857 1.281942857142857 -0.7202057142857142 2.7275657142857144 -1.0984457142857142 4.197925714285714 -1.0984457142857142 1.47036 0 2.9159828571428568 0.37823999999999997 4.197925714285714 1.0984457142857142 1.2819942857142856 0.72 2.357022857142857 1.7578285714285715 3.122108571428571 3.013542857142857" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 23.142857142857142c6.154114285714286 0 11.142857142857142 -4.9887428571428565 11.142857142857142 -11.142857142857142C23.142857142857142 5.845971428571428 18.154114285714286 0.8571428571428571 12 0.8571428571428571 5.845971428571428 0.8571428571428571 0.8571428571428571 5.845971428571428 0.8571428571428571 12c0 6.154114285714286 4.988828571428571 11.142857142857142 11.142857142857142 11.142857142857142Z" stroke-width="1.7143"></path></g></svg>`,
        category: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M21.428571428571427 2.571428571428571h-10.285714285714285c-0.9467657142857142 0 -1.7142857142857142 0.76752 -1.7142857142857142 1.7142857142857142v6.857142857142857c0 0.9467657142857142 0.76752 1.7142857142857142 1.7142857142857142 1.7142857142857142h10.285714285714285c0.9468 0 1.7142857142857142 -0.76752 1.7142857142857142 -1.7142857142857142v-6.857142857142857c0 -0.9467657142857142 -0.7674857142857142 -1.7142857142857142 -1.7142857142857142 -1.7142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M18.857142857142858 17.142857142857142H6.857142857142857c-0.45466285714285715 0 -0.8906914285714285 -0.18061714285714284 -1.2121885714285714 -0.5020971428571428C5.323474285714286 16.319262857142856 5.142857142857142 15.883234285714284 5.142857142857142 15.428571428571427V6.857142857142857" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.428571428571427 21.428571428571427H2.571428571428571c-0.45466285714285715 0 -0.8906914285714285 -0.18068571428571426 -1.2121834285714286 -0.5021142857142856C1.0377548571428572 20.605028571428573 0.8571428571428571 20.168914285714283 0.8571428571428571 19.71428571428571V10.285714285714285" stroke-width="1.7143"></path></g></svg>`,
        origin: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M14.571428571428571 23.142857142857142h-13.714285714285714V6.857142857142857l6.857142857142857 -6 6.857142857142857 6v16.285714285714285Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M14.571428571428571 23.142857142857142h8.571428571428571v-12h-8.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M7.7142857142857135 23.142857142857142v-3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M5.142857142857142 14.571428571428571h5.142857142857142" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M5.142857142857142 9.428571428571429h5.142857142857142" stroke-width="1.7143"></path></g></svg>`,
        events: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M2.571428571428571 3.4285714285714284c-0.45466285714285715 0 -0.8906914285714285 0.18061714285714284 -1.2121834285714286 0.5020971428571428C1.0377548571428572 4.252165714285714 0.8571428571428571 4.688194285714286 0.8571428571428571 5.142857142857142v16.285714285714285c0 0.4546285714285714 0.180612 0.8907428571428571 0.5021022857142857 1.2121714285714285 0.321492 0.3214285714285714 0.7575205714285713 0.5021142857142856 1.2121834285714286 0.5021142857142856h18.857142857142858c0.4546285714285714 0 0.8907428571428571 -0.18068571428571426 1.2121714285714285 -0.5021142857142856s0.5021142857142856 -0.7575428571428571 0.5021142857142856 -1.2121714285714285V5.142857142857142c0 -0.45466285714285715 -0.18068571428571426 -0.8906914285714285 -0.5021142857142856 -1.2121885714285714C22.319314285714285 3.6091885714285716 21.8832 3.4285714285714284 21.428571428571427 3.4285714285714284h-3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M6 0.8571428571428571v5.142857142857142" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M18 0.8571428571428571v5.142857142857142" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M6 3.4285714285714284h8.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m12.426377142857142 7.975559999999999 1.4341885714285714 2.8850742857142855c0.032074285714285715 0.07296 0.08293714285714285 0.13611428571428572 0.1473942857142857 0.18298285714285714 0.06445714285714285 0.04688571428571428 0.14021142857142857 0.07582285714285714 0.21949714285714284 0.08384571428571429l3.185228571428571 0.48361714285714286c0.09102857142857143 0.011845714285714286 0.17691428571428572 0.04938857142857142 0.24737142857142858 0.10820571428571427 0.07062857142857143 0.058834285714285714 0.12291428571428571 0.13650857142857142 0.15085714285714283 0.22397142857142854 0.027942857142857137 0.08746285714285715 0.030514285714285713 0.18109714285714285 0.007199999999999999 0.26993142857142854 -0.023142857142857142 0.08883428571428571 -0.0713142857142857 0.16921714285714287 -0.1385142857142857 0.23172L15.328131428571426 14.6796c-0.03507428571428571 0.06687428571428572 -0.05338285714285714 0.1412742857142857 -0.05338285714285714 0.21678857142857139 0 0.07553142857142857 0.018308571428571428 0.1499142857142857 0.05338285714285714 0.21680571428571427l0.4502571428571428 3.1686342857142855c0.019217142857142856 0.09154285714285715 0.01145142857142857 0.18668571428571426 -0.02237142857142857 0.2739428571428571 -0.033805714285714286 0.08725714285714285 -0.09221142857142856 0.16285714285714284 -0.16812 0.21754285714285715 -0.07590857142857142 0.05468571428571428 -0.16606285714285712 0.08622857142857142 -0.25954285714285713 0.09085714285714284 -0.09346285714285714 0.004457142857142857 -0.18624 -0.01834285714285714 -0.26705142857142855 -0.06548571428571427l-2.8350514285714286 -1.5008571428571427c-0.07337142857142856 -0.03308571428571429 -0.1529485714285714 -0.05022857142857143 -0.23346857142857141 -0.05022857142857143 -0.08052 0 -0.16009714285714285 0.017142857142857144 -0.23346857142857141 0.05022857142857143l-2.8350514285714286 1.5008571428571427c-0.08081142857142858 0.04714285714285714 -0.17358857142857143 0.06994285714285714 -0.26705142857142855 0.06548571428571427 -0.09348 -0.004628571428571429 -0.18363428571428572 -0.03617142857142857 -0.25954285714285713 -0.09085714285714284s-0.13431428571428572 -0.13028571428571428 -0.16812 -0.21754285714285715c-0.03382285714285714 -0.08725714285714285 -0.041588571428571426 -0.18239999999999998 -0.02237142857142857 -0.2739428571428571l0.53364 -3.1686342857142855c0.022954285714285715 -0.07354285714285715 0.02734285714285714 -0.15162857142857142 0.012805714285714285 -0.22727999999999998 -0.014554285714285712 -0.07565142857142858 -0.047588571428571425 -0.14653714285714284 -0.09618857142857143 -0.2063142857142857L6.306017142857143 12.428245714285714c-0.06236571428571429 -0.06318857142857141 -0.10614857142857143 -0.14231999999999997 -0.12653142857142857 -0.22872 -0.02038285714285714 -0.08641714285714286 -0.016577142857142856 -0.17675999999999997 0.010971428571428571 -0.26117142857142855 0.027565714285714284 -0.08439428571428571 0.07781142857142857 -0.15956571428571428 0.1452685714285714 -0.21730285714285716 0.06745714285714285 -0.057719999999999994 0.14948571428571428 -0.09577714285714285 0.23712 -0.10997142857142857l3.185262857142857 -0.4669542857142857c0.07928571428571428 -0.008022857142857142 0.15504 -0.03694285714285714 0.21949714285714284 -0.08382857142857142 0.06445714285714285 -0.046868571428571426 0.11531999999999999 -0.11002285714285714 0.14737714285714285 -0.183l1.4342057142857143 -2.8850571428571428c0.03838285714285714 -0.08166857142857142 0.09882857142857142 -0.15097714285714284 0.17454857142857141 -0.20009142857142856 0.07570285714285714 -0.04909714285714285 0.16364571428571428 -0.07604571428571427 0.2538685714285714 -0.07777714285714285 0.09022285714285715 -0.0017314285714285715 0.17912571428571428 0.021805714285714286 0.25666285714285714 0.06797142857142856 0.07753714285714285 0.04614857142857143 0.14062285714285713 0.11307428571428571 0.18210857142857143 0.19321714285714287Z" stroke-width="1.7143"></path></g></svg>`,
        giveaway: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M21.428571428571427 5.142857142857142h-18.857142857142858c-0.9467742857142857 0 -1.7142857142857142 0.76752 -1.7142857142857142 1.7142857142857142v3.4285714285714284c0 0.9467657142857142 0.7675114285714285 1.7142857142857142 1.7142857142857142 1.7142857142857142h18.857142857142858c0.9468 0 1.7142857142857142 -0.76752 1.7142857142857142 -1.7142857142857142V6.857142857142857c0 -0.9467657142857142 -0.7674857142857142 -1.7142857142857142 -1.7142857142857142 -1.7142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M21.428571428571427 12v9.428571428571429c0 0.4546285714285714 -0.18068571428571426 0.8907428571428571 -0.5021142857142856 1.2121714285714285s-0.7575428571428571 0.5021142857142856 -1.2121714285714285 0.5021142857142856h-15.428571428571427c-0.45466285714285715 0 -0.8906914285714285 -0.18068571428571426 -1.2121885714285714 -0.5021142857142856C2.752045714285714 22.319314285714285 2.571428571428571 21.8832 2.571428571428571 21.428571428571427V12" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 5.142857142857142v18" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M17.142857142857142 0.8571428571428571 12 5.142857142857142 6.857142857142857 0.8571428571428571" stroke-width="1.7143"></path></g></svg>`,
        partners: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m10.285714285714285 5.142857142857142 2.5103314285714284 -2.5105199999999996c2.3669314285714287 -2.366928 6.2044114285714285 -2.366928 8.571497142857142 0 2.3669142857142855 2.3669485714285714 2.3669142857142855 6.204497142857142 0 8.571445714285714L18.857142857142858 13.714285714285714" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m13.714302857142856 18.857142857142858 -2.5103142857142857 2.5105714285714282c-2.3669485714285714 2.3669142857142855 -6.204497142857142 2.3669142857142855 -8.571428571428571 0 -2.3669434285714286 -2.3669142857142855 -2.3669417142857143 -6.204548571428571 0 -8.571497142857142L5.142874285714286 10.285714285714285" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.428571428571427 8.571428571428571 8.571428571428571 15.428571428571427" stroke-width="1.7143"></path></g></svg>`,
        inventory: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M21.428571428571427 0.8571428571428571h-18.857142857142858c-0.9467742857142857 0 -1.7142857142857142 0.7675114285714285 -1.7142857142857142 1.7142857142857142v18.857142857142858c0 0.9468 0.7675114285714285 1.7142857142857142 1.7142857142857142 1.7142857142857142h18.857142857142858c0.9468 0 1.7142857142857142 -0.7674857142857142 1.7142857142857142 -1.7142857142857142v-18.857142857142858c0 -0.9467742857142857 -0.7674857142857142 -1.7142857142857142 -1.7142857142857142 -1.7142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.428571428571427 0.8571428571428571v8.571428571428571c0 0.22733142857142857 -0.09030857142857142 0.4453542857142857 -0.2510571428571428 0.6060857142857142C15.016782857142857 10.195405714285714 14.798759999999998 10.285714285714285 14.571428571428571 10.285714285714285h-5.142857142857142c-0.22733142857142857 0 -0.4453542857142857 -0.09030857142857142 -0.6060857142857142 -0.2510571428571428C8.661737142857142 9.873925714285713 8.571428571428571 9.655902857142856 8.571428571428571 9.428571428571429v-8.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M14.571428571428571 18.857142857142858H18.857142857142858" stroke-width="1.7143"></path></g></svg>`,
        start: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M4.285714285714286 0.8571428571428571v22.285714285714285" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m4.285714285714286 0.8571428571428571 15.428571428571427 7.7142857142857135 -15.428571428571427 7.7142857142857135" stroke-width="1.7143"></path></g></svg>`,
        general: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 23.142857142857142c6.154114285714286 0 11.142857142857142 -4.9887428571428565 11.142857142857142 -11.142857142857142C23.142857142857142 5.845971428571428 18.154114285714286 0.8571428571428571 12 0.8571428571428571 5.845971428571428 0.8571428571428571 0.8571428571428571 5.845971428571428 0.8571428571428571 12c0 6.154114285714286 4.988828571428571 11.142857142857142 11.142857142857142 11.142857142857142Z" stroke-width="1.7143"></path></g></svg>`,
        clock: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 23.142857142857142c6.154114285714286 0 11.142857142857142 -4.9887428571428565 11.142857142857142 -11.142857142857142C23.142857142857142 5.845971428571428 18.154114285714286 0.8571428571428571 12 0.8571428571428571 5.845971428571428 0.8571428571428571 0.8571428571428571 5.845971428571428 0.8571428571428571 12c0 6.154114285714286 4.988828571428571 11.142857142857142 11.142857142857142 11.142857142857142Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 7.7142857142857135V12l4.354285714285714 5.074285714285714" stroke-width="1.7143"></path></g></svg>`,
        eye: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M11.999811428571427 5.656697142857142c-7.302171428571428 0 -10.367975999999999 7.75182857142857 -10.367975999999999 7.885937142857142C1.6318354285714285 13.67676 4.69764 21.428571428571427 11.999811428571427 21.428571428571427c7.302188571428571 0 10.368017142857141 -7.751811428571428 10.368017142857141 -7.885937142857142 0 -0.1341085714285714 -3.0658285714285713 -7.885937142857142 -10.368017142857141 -7.885937142857142" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M3.9413142857142858 9.699634285714286 0.8571428571428571 6.7101428571428565" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M8.78465142857143 6.192514285714285 7.639371428571428 2.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M20.106514285714283 9.753274285714285 23.142857142857142 6.7101428571428565" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M15.22224 6.192531428571428 16.360714285714284 2.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" d="M9.013714285714284 13.542857142857143a2.986285714285714 2.986285714285714 0 1 0 5.972571428571428 0 2.986285714285714 2.986285714285714 0 1 0 -5.972571428571428 0" stroke-width="1.7143"></path></g></svg>`,
        check: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M0.8571428571428571 14.657228571428572 5.5371428571428565 20.674285714285713c0.15791999999999998 0.2052 0.3602742857142857 0.372 0.5918571428571429 0.4878857142857143 0.23158285714285712 0.11571428571428571 0.48639428571428567 0.17759999999999998 0.7452857142857143 0.18068571428571426 0.2547257142857143 0.0030857142857142854 0.5069142857142858 -0.05091428571428571 0.7382228571428571 -0.15754285714285712 0.2312914285714286 -0.10679999999999999 0.43589142857142854 -0.2638285714285714 0.59892 -0.4596L23.142857142857142 2.657228571428571" stroke-width="1.7143"></path></g></svg>`,
        shieldCheck: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12.606154285714284 22.943314285714283c-0.39389142857142856 0.15188571428571426 -0.8302285714285714 0.15188571428571426 -1.2241199999999999 0v0c-3.073457142857143 -1.1801142857142857 -5.716679999999999 -3.2645142857142857 -7.580502857142857 -5.978365714285713C1.9376914285714284 14.251165714285712 0.9409508571428572 11.035834285714285 0.9429445714285714 7.743651428571428V2.6431199999999997c0 -0.4509085714285714 0.17912399999999998 -0.8833714285714285 0.4979691428571429 -1.202208 0.31885199999999997 -0.3188451428571428 0.7512977142857142 -0.4979708571428571 1.2022062857142857 -0.4979708571428571H21.345085714285712c0.45085714285714285 0 0.8833714285714285 0.17912571428571428 1.2022285714285714 0.4979708571428571 0.31885714285714284 0.3188365714285714 0.49799999999999994 0.7512994285714285 0.49799999999999994 1.202208v5.100531428571428c0.0018857142857142857 3.2921828571428566 -0.9948 6.507514285714286 -2.8585714285714285 9.221297142857141 -1.863942857142857 2.7138514285714286 -4.507114285714286 4.798251428571428 -7.580588571428572 5.978365714285713v0Z" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M17.142857142857142 6.857142857142857 10.285714285714285 14.571428571428571 6.857142857142857 12" stroke-width="1.7143"></path></g></svg>`,
        move: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m8.571428571428571 4.285714285714286 3.4285714285714284 -3.4285714285714284 3.4285714285714284 3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m8.571428571428571 19.71428571428571 3.4285714285714284 3.4285714285714284 3.4285714285714284 -3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M12 0.8571428571428571v22.285714285714285" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m19.71428571428571 8.571428571428571 3.4285714285714284 3.4285714285714284 -3.4285714285714284 3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m4.285714285714286 8.571428571428571 -3.4285714285714284 3.4285714285714284 3.4285714285714284 3.4285714285714284" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M23.142857142857142 12H0.8571428571428571" stroke-width="1.7143"></path></g></svg>`,
        resize: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><g><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m23.142857142857142 23.142857142857142 -8.571428571428571 -8.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M21.428571428571427 14.571428571428571h-6.857142857142857v6.857142857142857" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="m0.8571428571428571 0.8571428571428571 8.571428571428571 8.571428571428571" stroke-width="1.7143"></path><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" d="M2.571428571428571 9.428571428571429h6.857142857142857v-6.857142857142857" stroke-width="1.7143"></path></g></svg>`,
        edit: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M17 3.3a2.6 2.6 0 0 1 3.7 3.7L7.8 20.3l-5 1.4 1.4-5L17 3.3Z"/></svg>`,
        trash: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M3.5 6.2h17"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9 6.2V4.5a1.8 1.8 0 0 1 1.8-1.8h2.4A1.8 1.8 0 0 1 15 4.5v1.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M18.4 6.2v13.1a2 2 0 0 1-2 2H7.6a2 2 0 0 1-2-2V6.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M10 10.8v6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14 10.8v6"/></svg>`,
        copy: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="8.6" y="8.6" width="12.6" height="12.6" rx="2.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M5.4 15.4H4.8a2 2 0 0 1-2-2V4.8a2 2 0 0 1 2-2h8.6a2 2 0 0 1 2 2v.6"/></svg>`,
        share: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="17.8" cy="5.4" r="2.7"/><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="6.2" cy="12" r="2.7"/><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="17.8" cy="18.6" r="2.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m9.1 13.8 5.8 3.3"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14.9 6.9 9.1 10.2"/></svg>`,
        plus: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 4.6v14.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M4.6 12h14.8"/></svg>`,
        minus: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M4.8 12h14.4"/></svg>`,
        close: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m5.8 5.8 12.4 12.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M18.2 5.8 5.8 18.2"/></svg>`,
        more: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle cx="4.6" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19.4" cy="12" r="1.5" fill="currentColor"/></svg>`,
        moreV: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="4.6" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="19.4" r="1.5" fill="currentColor"/></svg>`,
        sort: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8 19.4V4.6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M4.3 8.3 8 4.6l3.7 3.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M16 4.6v14.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m12.3 15.7 3.7 3.7 3.7-3.7"/></svg>`,
        sliders: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M3.4 5h8.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M15.7 5h4.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14 2.6v4.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M3.4 12h2.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9.7 12h10.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8 9.6v4.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M3.4 19h10.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M17.7 19h2.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M16 16.6v4.8"/></svg>`,
        grid: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="3.4" y="3.4" width="7.2" height="7.2" rx="1.6"/><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="13.4" y="3.4" width="7.2" height="7.2" rx="1.6"/><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="3.4" y="13.4" width="7.2" height="7.2" rx="1.6"/><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="13.4" y="13.4" width="7.2" height="7.2" rx="1.6"/></svg>`,
        list: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle cx="4.4" cy="6" r="1.15" fill="currentColor"/><circle cx="4.4" cy="12" r="1.15" fill="currentColor"/><circle cx="4.4" cy="18" r="1.15" fill="currentColor"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9 6h11.6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9 12h11.6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9 18h11.6"/></svg>`,
        board: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="3.4" y="3.4" width="5" height="11.2" rx="1.5"/><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="9.5" y="3.4" width="5" height="17.2" rx="1.5"/><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="15.6" y="3.4" width="5" height="7.6" rx="1.5"/></svg>`,
        chat: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.6 14.2a2 2 0 0 1-2 2H7.9l-4.5 4.2V5.4a2 2 0 0 1 2-2h13.2a2 2 0 0 1 2 2Z"/></svg>`,
        send: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M21 3 10.8 13.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M21 3l-6.5 18-3.7-7.8L3 9.5Z"/></svg>`,
        attach: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m20.9 11.2-8.9 8.9a5.7 5.7 0 0 1-8.1-8.1l8.9-8.9a3.8 3.8 0 0 1 5.4 5.4l-8.9 8.9a1.9 1.9 0 0 1-2.7-2.7l8.5-8.5"/></svg>`,
        bell: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M17.9 8.6a5.9 5.9 0 0 0-11.8 0c0 6.4-2.6 8.2-2.6 8.2h17s-2.6-1.8-2.6-8.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M10.2 20.3a2.1 2.1 0 0 0 3.6 0"/></svg>`,
        star: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m12 3.2 2.85 5.75 6.35.92-4.6 4.49 1.09 6.32L12 17.7l-5.69 2.98 1.09-6.32-4.6-4.49 6.35-.92L12 3.2Z"/></svg>`,
        bookmark: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M18.4 20.8 12 16.7l-6.4 4.1V5.2a2 2 0 0 1 2-2h8.8a2 2 0 0 1 2 2Z"/></svg>`,
        download: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.6 15.4v3.4a2 2 0 0 1-2 2H5.4a2 2 0 0 1-2-2v-3.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m7.3 10.4 4.7 4.7 4.7-4.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 15.1V3.4"/></svg>`,
        upload: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.6 15.4v3.4a2 2 0 0 1-2 2H5.4a2 2 0 0 1-2-2v-3.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m7.3 8.1 4.7-4.7 4.7 4.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 3.4v11.7"/></svg>`,
        link: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>`,
        external: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14.8 3.4h5.8v5.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M10.6 13.4 20.6 3.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M17.8 13.6v5.2a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2V8.2a2 2 0 0 1 2-2h5.2"/></svg>`,
        users: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="9.4" cy="7.4" r="3.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M16.4 20.6v-1.9a3.9 3.9 0 0 0-3.9-3.9H6.3a3.9 3.9 0 0 0-3.9 3.9v1.9"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M21.6 20.6v-1.9a3.9 3.9 0 0 0-2.9-3.75"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M15.5 3.65a3.9 3.9 0 0 1 0 7.5"/></svg>`,
        user: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="12" cy="7.5" r="4.1"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M19.6 20.6v-1.8a4.4 4.4 0 0 0-4.4-4.4H8.8a4.4 4.4 0 0 0-4.4 4.4v1.8"/></svg>`,
        doc: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14.4 2.8H6.8a2 2 0 0 0-2 2v14.4a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V7.6Z"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M14.4 2.8v4.8h4.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8.6 13.2h6.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8.6 16.6h4.4"/></svg>`,
        folder: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M4.2 20.2h15.6a2 2 0 0 0 2-2V8.6a2 2 0 0 0-2-2h-7.4a2 2 0 0 1-1.7-.9l-.7-1.1a2 2 0 0 0-1.7-.9H4.2a2 2 0 0 0-2 2v12.5a2 2 0 0 0 2 2Z"/></svg>`,
        image: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="3" y="4.4" width="18" height="15.2" rx="2"/><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="8.8" cy="9.4" r="1.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m21 15.6-4.2-4.2a1.9 1.9 0 0 0-2.7 0l-8 8"/></svg>`,
        play: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="12" cy="12" r="9.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m10.2 8.6 5.2 3.4-5.2 3.4Z"/></svg>`,
        pin: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 17v4.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1Z"/></svg>`,
        archive: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="2.8" y="3.4" width="18.4" height="4.8" rx="1.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M4.6 8.2v10.4a2 2 0 0 0 2 2h10.8a2 2 0 0 0 2-2V8.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9.8 12.4h4.4"/></svg>`,
        refresh: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.8 12a8.8 8.8 0 1 1-8.8-8.8c2.5 0 4.8 1 6.6 2.7l2.2 2.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.8 3.3v4.8H16"/></svg>`,
        calendar: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="3.2" y="4.6" width="17.6" height="16" rx="2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8 2.8v3.6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M16 2.8v3.6"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M3.2 10.2h17.6"/><circle cx="8" cy="14.2" r="1.05" fill="currentColor"/><circle cx="12" cy="14.2" r="1.05" fill="currentColor"/><circle cx="16" cy="14.2" r="1.05" fill="currentColor"/><circle cx="8" cy="17.6" r="1.05" fill="currentColor"/><circle cx="12" cy="17.6" r="1.05" fill="currentColor"/></svg>`,
        tag: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12.9 3.2a2 2 0 0 0-1.4-.6H4.6a2 2 0 0 0-2 2v6.9a2 2 0 0 0 .6 1.4l8.3 8.3a2.3 2.3 0 0 0 3.3 0l6.2-6.2a2.3 2.3 0 0 0 0-3.3Z"/><circle cx="8" cy="8" r="1.1" fill="currentColor"/></svg>`,
        lock: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="4.4" y="10.6" width="15.2" height="10" rx="2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8 10.6V7.4a4 4 0 0 1 8 0v3.2"/></svg>`,
        unlock: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="4.4" y="10.6" width="15.2" height="10" rx="2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M8 10.6V7.4a4 4 0 0 1 7.9-1"/></svg>`,
        sparkle: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M10.4 5.8c.5 3.9 3 6.4 6.9 6.9-3.9.5-6.4 3-6.9 6.9-.5-3.9-3-6.4-6.9-6.9 3.9-.5 6.4-3 6.9-6.9Z"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M18.8 3.2c.25 1.55 1.2 2.5 2.75 2.75-1.55.25-2.5 1.2-2.75 2.75-.25-1.55-1.2-2.5-2.75-2.75 1.55-.25 2.5-1.2 2.75-2.75Z"/></svg>`,
        moon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 3.4a6 6 0 0 0 8.6 8.6 8.8 8.8 0 1 1-8.6-8.6Z"/></svg>`,
        sun: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="12" cy="12" r="4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 2.6v2.3"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 19.1v2.3"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M2.6 12h2.3"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M19.1 12h2.3"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m5.35 5.35 1.63 1.63"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m17.02 17.02 1.63 1.63"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M18.65 5.35 17.02 6.98"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M6.98 17.02 5.35 18.65"/></svg>`,
        sidebar: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" x="3" y="4.2" width="18" height="15.6" rx="2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9.4 4.2v15.6"/></svg>`,
        chevronLeft: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m14.8 5.8-6.2 6.2 6.2 6.2"/></svg>`,
        chevronRight: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m9.2 5.8 6.2 6.2-6.2 6.2"/></svg>`,
        chevronUp: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m5.8 14.8 6.2-6.2 6.2 6.2"/></svg>`,
        chevronDown: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m5.8 9.2 6.2 6.2 6.2-6.2"/></svg>`,
        info: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="12" cy="12" r="9.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 11.2v5.2"/><circle cx="12" cy="7.9" r="1.05" fill="currentColor"/></svg>`,
        warning: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m21.6 17.8-7.9-13.5a2 2 0 0 0-3.4 0L2.4 17.8a2 2 0 0 0 1.7 3.1h15.8a2 2 0 0 0 1.7-3.1Z"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 9.4v4.2"/><circle cx="12" cy="17.1" r="1.05" fill="currentColor"/></svg>`,
        heart: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/></svg>`,
        globe: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" cx="12" cy="12" r="9.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M2.8 12h18.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 2.8a14.1 14.1 0 0 0 0 18.4 14.1 14.1 0 0 0 0-18.4"/></svg>`,
        shield: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 21.4c4.9-1.6 7.9-4.5 7.9-9.3V5.7L12 2.9 4.1 5.7v6.4c0 4.8 3 7.7 7.9 9.3Z"/></svg>`,
        grip: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle cx="9" cy="5.4" r="1.2" fill="currentColor"/><circle cx="15" cy="5.4" r="1.2" fill="currentColor"/><circle cx="9" cy="12" r="1.2" fill="currentColor"/><circle cx="15" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="18.6" r="1.2" fill="currentColor"/><circle cx="15" cy="18.6" r="1.2" fill="currentColor"/></svg>`,
        logout: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M9.2 20.8H5.4a2 2 0 0 1-2-2V5.2a2 2 0 0 1 2-2h3.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m15.9 16.7 4.7-4.7-4.7-4.7"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M20.6 12H9.2"/></svg>`,
        dollar: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M12 2.8v18.4"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M16.6 5.8H9.7a3.25 3.25 0 0 0 0 6.5h4.6a3.25 3.25 0 0 1 0 6.5H7"/></svg>`,
        chart: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m2.8 17.4 6.2-6.2 4 4 8.2-8.2"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M15.6 7h5.6v5.6"/></svg>`,
        reply: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="m9.2 16.8-4.8-4.8 4.8-4.8"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M4.4 12h10.7a4.5 4.5 0 0 1 4.5 4.5v2.1"/></svg>`,
    };
})();

/* ============================================================================
   Organization HQ, live activity + presence.
   Activated only on org HQ pages (window.__ORG_HQ__ set by the page). Uses the
   same SSE + heartbeat pattern as the spectator stream. Low-frequency: on each
   activity event the feed is re-fetched (server renders names), so the client
   never has to reconstruct the human-readable line itself.
   ============================================================================ */
(function orgHqLive() {
    const boot = () => {
        const cfg = window.__ORG_HQ__;
        if (!cfg || !cfg.id) return;
        const orgId = encodeURIComponent(cfg.id);
        const base = "/api/orgs/" + orgId;

        const setPresence = (n) => {
            document.querySelectorAll("[data-org-presence]").forEach((el) => {
                el.textContent = n + " online";
            });
        };

        const refreshFeed = async () => {
            const container = document.querySelector("[data-org-activity]");
            if (!container) return;
            try {
                const res = await fetch(base + "/activity?limit=40", {
                    credentials: "same-origin",
                    headers: { Accept: "application/json" },
                });
                if (!res.ok) return;
                const data = await res.json();
                if (data && typeof data.html === "string") {
                    container.outerHTML = data.html;
                }
                if (data && typeof data.online === "number") setPresence(data.online);
            } catch (_) {
                /* transient, next event retries */
            }
        };

        // --- presence heartbeat ------------------------------------------
        // The session mutation guard rejects tokenless POSTs whenever the
        // browser withholds Origin/Referer, which would silently kill presence.
        const csrfHeader = () => {
            const token = document.querySelector('meta[name="csrf-token"]')
                ?.content;
            return token ? { "X-CSRF-Token": token } : {};
        };
        const ping = () => {
            if (document.visibilityState === "hidden") return;
            fetch(base + "/presence/ping", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json", ...csrfHeader() },
            })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => {
                    if (d && typeof d.online === "number") setPresence(d.online);
                })
                .catch(() => {});
        };
        ping();
        const pingTimer = setInterval(ping, 30000);
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") ping();
        });

        // --- live stream --------------------------------------------------
        let stream = null;
        if (typeof window.EventSource === "function") {
            try {
                stream = new EventSource(base + "/activity/stream", {
                    withCredentials: true,
                });
                let debounce = null;
                stream.addEventListener("activity", () => {
                    clearTimeout(debounce);
                    debounce = setTimeout(refreshFeed, 250);
                });
                stream.addEventListener("presence", (event) => {
                    try {
                        const d = JSON.parse(event.data);
                        if (d && typeof d.online === "number") setPresence(d.online);
                    } catch (_) {}
                });
            } catch (_) {
                stream = null;
            }
        }

        window.addEventListener("pagehide", () => {
            clearInterval(pingTimer);
            if (stream) {
                try {
                    stream.close();
                } catch (_) {}
            }
        });
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }
})();
