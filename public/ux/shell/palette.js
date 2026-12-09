// Spotlight navigation launcher: pairs a search field with category buttons
// and shows category information + destination details when a category is selected.
/* global document, window, localStorage, navigator */
(function () {
    "use strict";

    var RECENTS_KEY = "vindevs-palette-recents";
    var RECENTS_MAX = 5;
    var IDLE_ROWS = 8;
    var IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || "");

    var overlay = null;
    var panel = null;
    var bodyEl = null;
    var input = null;
    var catInfoEl = null;
    var listEl = null;
    var liveEl = null;
    var chipsEl = null;
    var clearBtn = null;

    var corpus = [];
    var rows = [];
    var activeIndex = -1;
    var previousFocus = null;
    var mode = null;
    var isOpen = false;
    var trigger = null;
    var background = [];

    /* ---------------------------------------------------------------- data */

    var CATEGORIES = [
        {
            id: "explore",
            label: "Explore",
            title: "Explore",
            description:
                "Browse verified Roblox creators, marketplace commissions, communities, and skill roles.",
            icon: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.75"/><path d="m14.9 9.1-1.9 4.9-4.9 1.9 1.9-4.9 4.9-1.9Z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/></svg>',
        },
        {
            id: "workspace",
            label: "Workspace",
            title: "Workspace",
            description:
                "Commission deal rooms, shared project workspaces, documents, and saved bookmarks.",
            icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M3.5 6.5h6l2 2H20.5v10h-17v-12Z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/></svg>',
        },
        {
            id: "account",
            label: "Account",
            title: "Account",
            description:
                "Profile settings, studio organizations, Premium membership, balances, and support.",
            icon: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8.5" r="3.4" stroke="currentColor" stroke-width="1.75"/><path d="M5.5 19.2c1.6-2.9 4-4.2 6.5-4.2s4.9 1.3 6.5 4.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
        },
        {
            id: "staff",
            label: "Staff",
            title: "Staff",
            description:
                "Moderation queues, portfolio and skill admissions, announcements, and staff tools.",
            icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.6 18.8 6.5v5.1c0 4.2-2.8 7.6-6.8 9.6-4-2-6.8-5.4-6.8-9.6V6.5L12 3.6Z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/></svg>',
        },
        {
            id: "actions",
            label: "Actions",
            title: "Actions",
            description:
                "Quick interface controls for Focus Mode, notifications, appearance, and session.",
            icon: '<svg viewBox="0 0 24 24" fill="none"><path d="m12 3.8 8 4.4-8 4.4-8-4.4 8-4.4ZM4 12.6l8 4.4 8-4.4M4 16.4l8 4.4 8-4.4" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        },
    ];

    var PAGE_DESCRIPTIONS = {
        "/": "Platform overview, featured announcements, and release updates.",
        "/marketplace":
            "Browse and commission Roblox scripts, UI, 3D models, builds, and game assets.",
        "/portfolios":
            "Explore verified Roblox creator portfolios, specialties, rates, and work samples.",
        "/guilds":
            "Discover connected Roblox development communities and partner Discord servers.",
        "/promoted-games":
            "Featured Roblox experiences and promoted studio showcases.",
        "/network":
            "Partnered community network directory and cross-server metrics.",
        "/skills":
            "Apply for verified Roblox development skill roles and proficiency badges.",
        "/events":
            "Upcoming community workshops, build challenges, and hosted sessions.",
        "/community-improvements":
            "Submit and vote on platform and community improvement proposals.",
        "/workspaces":
            "Shared commission deal rooms, project boards, whiteboards, and 3D model reviews.",
        "/shortlist":
            "Saved creators and marketplace listings bookmarked for your projects.",
        "/documents":
            "Collaborative workspaces documents, specifications, and internal guides.",
        "/profile":
            "Your creator identity, portfolio status, verified roles, and activity.",
        "/profile/settings":
            "Account security, linked Discord/Google/GitHub providers, and notification rules.",
        "/organizations":
            "Create or manage studio organizations, team members, and shared projects.",
        "/premium":
            "Compare Premium publishing limits, hosted video, and profile customization.",
        "/profile/premium-management":
            "Manage your active Premium subscription, billing cycle, and perks.",
        "/profile/transactions":
            "Review commission payments, escrow holds, purchases, and payout history.",
        "/currency":
            "Check Vinyls and VinTokens balances and browse profile decorations.",
        "/claim":
            "Redeem promotional codes, community event rewards, and milestone bonuses.",
        "/help":
            "Open support tickets, read platform policies, and resolve commission questions.",
        "/join/vindevs":
            "Connect with the official VinDevs Discord server and onboarding channels.",
        "/staff":
            "Central staff operations console, department queues, and live metrics.",
        "/staff/apps":
            "Internal staff utilities and department workflow applications.",
        "/staff/workspace":
            "Personal staff workspace for assigned tasks, notes, and active cases.",
        "/staff/org":
            "Staff department roster, rank hierarchy, and leadership assignments.",
        "/announcements":
            "Author, pin, and publish homepage announcements and update logs.",
        "/staff/vingrowth":
            "Platform growth telemetry, user acquisition, and retention reporting.",
        "/activities":
            "Staff activity logs, quota tracking, and representative check-ins.",
        "/staff/community-improvements":
            "Review, approve, and status-tag community improvement submissions.",
        "/staff/events":
            "Schedule, configure, and moderate official community events and giveaways.",
        "/staff/admissions":
            "Evaluate creator portfolio submissions and skill role verification queues.",
        "/staff/classes":
            "Manage developer classes, instructor schedules, and session materials.",
        "/staff/applications":
            "Review and score candidates applying to join staff departments.",
        "/staff/tickets":
            "Triage and resolve user support, moderation, and dispute tickets.",
        "/staff/appeals":
            "Review infraction and ban appeals submitted by community members.",
        "/staff/automod":
            "Configure automated moderation rules, lexicons, and filter thresholds.",
        "/staff/assets":
            "Inspect and approve marketplace asset listings before publication.",
        "/staff/cases/robux":
            "Process Robux payout and protected commission settlement requests.",
        "/staff/roblox-automation":
            "Monitor Roblox group bots, automated payouts, and verification workers.",
        "/staff/network":
            "Review partner server applications to join the VinDevs Network.",
    };

    function findCategory(id) {
        for (var i = 0; i < CATEGORIES.length; i += 1) {
            if (CATEGORIES[i].id === id) return CATEGORIES[i];
        }
        return CATEGORIES[0];
    }

    function categoryOf(anchor) {
        var explicit = anchor.dataset.paletteSection;
        if (explicit) return explicit;
        var href = dedupeKey(anchor.getAttribute("href") || "");
        if (href === "/staff" || href.indexOf("/staff/") === 0) return "staff";
        if (href === "/workspaces" || href === "/shortlist") return "workspace";
        return "account";
    }

    function iconNodeFor(anchor) {
        var ic = anchor.querySelector(".nav-icon, .vd-usermenu__ic");
        var svg = ic && ic.querySelector("svg");
        return svg ? svg.cloneNode(true) : null;
    }

    function labelOf(anchor) {
        var spans = anchor.querySelectorAll("span");
        for (var i = spans.length - 1; i >= 0; i -= 1) {
            if (spans[i].querySelector("svg")) continue;
            var t = (spans[i].textContent || "").trim().replace(/\s+/g, " ");
            if (t) return t;
        }
        return (anchor.textContent || "").trim().replace(/\s+/g, " ");
    }

    function dedupeKey(href) {
        return href.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
    }

    function descriptionFor(key, label, section) {
        if (PAGE_DESCRIPTIONS[key]) return PAGE_DESCRIPTIONS[key];
        if (key.indexOf("/organizations/") === 0) {
            return "Open the " + label + " organization workspace and team settings.";
        }
        var cat = findCategory(section);
        return cat ? cat.title + " destination (" + key + ")." : key;
    }

    function collectDestinations() {
        var seen = Object.create(null);
        var out = [];
        var anchors = document.querySelectorAll(
            ".vd-top a[data-palette-section], .vd-usermenu__item[href]"
        );
        for (var i = 0; i < anchors.length; i += 1) {
            var a = anchors[i];
            var href = a.getAttribute("href") || "";
            if (!href || href.charAt(0) !== "/") continue;
            var label = labelOf(a);
            if (!label) continue;
            var key = dedupeKey(href);
            if (Object.prototype.hasOwnProperty.call(seen, key)) continue;
            seen[key] = true;
            var sec = categoryOf(a);
            out.push({
                kind: "page",
                label: label,
                href: href,
                meta: key,
                desc: a.dataset.paletteDesc || descriptionFor(key, label, sec),
                section: sec,
                icon: iconNodeFor(a),
                current:
                    a.classList.contains("is-active") ||
                    a.getAttribute("aria-current") === "page",
            });
        }
        return out;
    }

    var ACTIONS = [
        {
            label: "Sign in",
            meta: "Session",
            desc: "Authenticate with Discord, Google, or GitHub to access your account.",
            sel: "[data-login-open]",
        },
        {
            label: "Log out",
            meta: "Session",
            desc: "End your current VinDevs session on this device.",
            sel: "[data-logout-open]",
        },
        {
            label: "Notifications",
            meta: "Inbox",
            desc: "Open the notifications tray to inspect recent alerts and updates.",
            sel: "[data-notification-bell]",
        },
        {
            label: "Focus Mode",
            meta: "Workspace OS",
            desc: "Switch into the multi-window desktop workspace environment.",
            sel: "[data-focus-mode-toggle]",
        },
    ];

    function collectActions() {
        var actionIconTemplate = document.createElement("span");
        actionIconTemplate.innerHTML = findCategory("actions").icon;
        var defaultActionSvg = actionIconTemplate.querySelector("svg");
        var out = [];
        for (var i = 0; i < ACTIONS.length; i += 1) {
            var spec = ACTIONS[i];
            var target = document.querySelector(spec.sel);
            if (!target) continue;
            if (!target.offsetParent && target.getAttribute("aria-hidden") === "true")
                continue;
            out.push({
                kind: "action",
                label: spec.label,
                meta: spec.meta,
                desc: spec.desc,
                section: "actions",
                icon: defaultActionSvg ? defaultActionSvg.cloneNode(true) : null,
                target: target,
                href: spec.nav || null,
            });
        }
        if (window.VinAppearance && typeof window.VinAppearance.open === "function") {
            out.push({
                kind: "action",
                label: "Appearance",
                meta: "Preferences",
                desc: "Customize interface theme, surface contrast, and visual decorations.",
                section: "actions",
                icon: defaultActionSvg ? defaultActionSvg.cloneNode(true) : null,
                run: function () {
                    window.VinAppearance.open();
                },
            });
        }
        return out;
    }

    function readRecents() {
        try {
            var raw = localStorage.getItem(RECENTS_KEY);
            var parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (error) {
            return [];
        }
    }

    function rememberRecent(href) {
        if (!href) return;
        try {
            var list = readRecents().filter(function (h) {
                return h !== href;
            });
            list.unshift(href);
            localStorage.setItem(
                RECENTS_KEY,
                JSON.stringify(list.slice(0, RECENTS_MAX))
            );
        } catch (error) {
            /* private mode / quota */
        }
    }

    /* ------------------------------------------------------------- matching */

    function score(item, q) {
        var label = item.label.toLowerCase();
        var path = (item.href || "").toLowerCase();
        var desc = (item.desc || "").toLowerCase();
        if (label === q) return 0;
        if (label.indexOf(q) === 0) return 1;
        if (new RegExp("\\b" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(label))
            return 2;
        if (label.indexOf(q) !== -1) return 3;
        if (path.indexOf(q) !== -1) return 4;
        if (desc.indexOf(q) !== -1) return 5;
        return -1;
    }

    function availableCategories() {
        return CATEGORIES.filter(function (category) {
            return corpus.some(function (item) {
                return item.section === category.id;
            });
        });
    }

    function countForCategory(catId) {
        if (!catId) return corpus.length;
        var count = 0;
        for (var i = 0; i < corpus.length; i += 1) {
            if (corpus[i].section === catId) count += 1;
        }
        return count;
    }

    function currentPool() {
        return !mode
            ? corpus
            : corpus.filter(function (item) {
                  return item.section === mode;
              });
    }

    function computeRows(query) {
        var q = (query || "").trim().toLowerCase();
        var pool = currentPool();
        if (!q) {
            if (!mode) return [];
            return pool;
        }
        var scored = [];
        pool.forEach(function (item) {
            var s = score(item, q);
            if (s !== -1) scored.push({ item: item, s: s });
        });
        scored.sort(function (a, b) {
            return a.s - b.s;
        });
        return scored.map(function (entry) {
            return entry.item;
        });
    }

    /* -------------------------------------------------------------- render */

    function renderCategoryInfo(query) {
        if (!catInfoEl) return;
        catInfoEl.textContent = "";
        var q = (query || "").trim();
        if (!mode) {
            catInfoEl.hidden = true;
            return;
        }
        catInfoEl.hidden = false;
        var activeCat = findCategory(mode);
        var count = countForCategory(mode);

        var header = document.createElement("div");
        header.className = "vd-palette__cat-head";

        var copy = document.createElement("div");
        copy.className = "vd-palette__cat-copy";

        var titleRow = document.createElement("div");
        titleRow.className = "vd-palette__cat-title-row";

        var title = document.createElement("strong");
        title.className = "vd-palette__cat-title";
        title.textContent = activeCat.title;
        titleRow.appendChild(title);

        var badge = document.createElement("span");
        badge.className = "vd-palette__cat-count";
        badge.textContent =
            q.length > 0
                ? rows.length + (rows.length === 1 ? " match" : " matches")
                : count + (count === 1 ? " item" : " items");
        titleRow.appendChild(badge);

        copy.appendChild(titleRow);

        var desc = document.createElement("p");
        desc.className = "vd-palette__cat-desc";
        desc.textContent = activeCat.description;
        copy.appendChild(desc);

        header.appendChild(copy);
        catInfoEl.appendChild(header);
    }

    function buildRow(item, index) {
        var li = document.createElement("div");
        li.className = "vd-palette__row";
        li.setAttribute("role", "option");
        li.id = "vd-palette-opt-" + index;
        li.setAttribute("aria-selected", index === activeIndex ? "true" : "false");
        if (index === activeIndex) li.classList.add("is-active");
        li.dataset.index = String(index);

        var ic = document.createElement("span");
        ic.className = "vd-palette__row-ic";
        ic.setAttribute("aria-hidden", "true");
        if (item.icon) {
            ic.appendChild(item.icon.cloneNode(true));
        } else {
            var fallbackCat = findCategory(item.section || "explore");
            ic.innerHTML = fallbackCat.icon;
        }
        li.appendChild(ic);

        var body = document.createElement("span");
        body.className = "vd-palette__row-body";

        var title = document.createElement("span");
        title.className = "vd-palette__row-title";
        title.textContent = item.label;
        body.appendChild(title);

        if (item.desc) {
            var desc = document.createElement("span");
            desc.className = "vd-palette__row-desc";
            desc.textContent = item.desc;
            body.appendChild(desc);
        }

        li.appendChild(body);

        var right = document.createElement("span");
        right.className = "vd-palette__row-right";

        if (item.current) {
            var here = document.createElement("span");
            here.className = "vd-palette__row-tag";
            here.textContent = "Current";
            right.appendChild(here);
        } else if (!mode && item.section) {
            var secCat = findCategory(item.section);
            if (secCat) {
                var secBadge = document.createElement("span");
                secBadge.className = "vd-palette__row-sec";
                secBadge.textContent = secCat.label;
                right.appendChild(secBadge);
            }
        }

        if (right.childNodes.length) {
            li.appendChild(right);
        }
        return li;
    }

    function render(query) {
        var q = (query || "").trim();
        var shouldShowBody = Boolean(mode || q);

        if (!shouldShowBody) {
            rows = [];
            activeIndex = -1;
            if (bodyEl) bodyEl.hidden = true;
            if (catInfoEl) {
                catInfoEl.hidden = true;
                catInfoEl.textContent = "";
            }
            if (listEl) listEl.textContent = "";
            if (input) {
                input.setAttribute("aria-expanded", "false");
                input.removeAttribute("aria-activedescendant");
            }
            if (liveEl) liveEl.textContent = "";
            return;
        }

        if (bodyEl) bodyEl.hidden = false;
        if (input) input.setAttribute("aria-expanded", "true");

        rows = computeRows(query);

        if (q && !mode) {
            rows = rows.concat([
                {
                    kind: "search",
                    label: 'Search the marketplace for "' + q + '"',
                    meta: "/marketplace",
                    desc: "Find Roblox creators and listings matching your query.",
                    section: "explore",
                    icon: null,
                    href: "/marketplace?search=" + encodeURIComponent(q.slice(0, 120)),
                },
            ]);
        }

        if (activeIndex >= rows.length) activeIndex = rows.length - 1;
        if (activeIndex < 0 && rows.length) activeIndex = 0;

        renderCategoryInfo(query);

        listEl.textContent = "";

        rows.forEach(function (item, index) {
            listEl.appendChild(buildRow(item, index));
        });

        if (!rows.length) {
            var empty = document.createElement("p");
            empty.className = "vd-palette__empty";
            empty.textContent = q
                ? 'Nothing matches "' + q + '".'
                : "No destinations available in this category.";
            listEl.appendChild(empty);
        }

        syncActive();
        announce();
    }

    function announce() {
        if (!liveEl) return;
        var n = rows.length;
        liveEl.textContent = n
            ? n + (n === 1 ? " result" : " results") + " available."
            : "No results.";
    }

    function syncActive() {
        var options = listEl.querySelectorAll('[role="option"]');
        for (var i = 0; i < options.length; i += 1) {
            var on = i === activeIndex;
            options[i].classList.toggle("is-active", on);
            options[i].setAttribute("aria-selected", on ? "true" : "false");
            if (on) {
                input.setAttribute("aria-activedescendant", options[i].id);
                if (options[i].scrollIntoView)
                    options[i].scrollIntoView({ block: "nearest" });
            }
        }
        if (activeIndex < 0 || !options.length)
            input.removeAttribute("aria-activedescendant");
    }

    function move(delta) {
        if (!rows.length) {
            var modes = availableCategories();
            if (modes.length) {
                setMode(modes[0].id);
            }
            return;
        }
        activeIndex = (activeIndex + delta + rows.length) % rows.length;
        syncActive();
    }

    function choose() {
        var item = rows[activeIndex];
        if (!item) return;
        if (item.kind === "action") {
            close();
            if (typeof item.run === "function") {
                item.run();
                return;
            }
            if (item.target) {
                item.target.click();
                return;
            }
            if (item.href) navigate(item.href);
            return;
        }
        if (item.href) {
            if (item.kind === "page") rememberRecent(item.href);
            close();
            navigate(item.href);
        }
    }

    function navigate(href) {
        try {
            if (
                window.VinDevsPageLoader &&
                typeof window.VinDevsPageLoader.show === "function"
            )
                window.VinDevsPageLoader.show(href);
        } catch (error) {
            /* decoration only */
        }
        window.location.href = href;
    }

    /* ---------------------------------------------------------------- chips */

    function buildChips() {
        chipsEl.textContent = "";
        var modes = availableCategories();
        modes.forEach(function (spec, i) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "vd-palette__mode";
            b.dataset.mode = spec.id;
            b.dataset.paletteMode = spec.id;
            b.setAttribute("aria-pressed", spec.id === mode ? "true" : "false");
            b.setAttribute("aria-label", spec.label);
            b.setAttribute("data-vd-tip", spec.label);
            b.tabIndex = 0;

            var ic = document.createElement("span");
            ic.className = "vd-palette__mode-ic";
            ic.setAttribute("aria-hidden", "true");
            ic.innerHTML = spec.icon;
            b.appendChild(ic);

            b.addEventListener("click", function () {
                setMode(mode === spec.id ? null : spec.id);
                input.focus();
            });
            b.addEventListener("keydown", function (event) {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                event.preventDefault();
                var next =
                    (i + (event.key === "ArrowRight" ? 1 : -1) + modes.length) %
                    modes.length;
                setMode(modes[next].id);
                var btns = chipsEl.querySelectorAll("button");
                if (btns[next]) btns[next].focus();
            });
            chipsEl.appendChild(b);
        });
    }

    function setMode(next) {
        mode = next || null;
        var btns = chipsEl.querySelectorAll("button");
        for (var i = 0; i < btns.length; i += 1) {
            var on = btns[i].dataset.mode === mode;
            btns[i].setAttribute("aria-pressed", on ? "true" : "false");
        }
        activeIndex = 0;
        render(input.value);
    }

    /* ----------------------------------------------------------- structure */

    function ensureOverlay() {
        if (overlay) return;
        overlay = document.createElement("div");
        overlay.id = "vd-palette";
        overlay.className = "vd-palette";
        overlay.setAttribute("hidden", "");

        var backdrop = document.createElement("div");
        backdrop.className = "vd-palette__backdrop";
        backdrop.setAttribute("data-palette-close", "");
        overlay.appendChild(backdrop);

        panel = document.createElement("div");
        panel.className = "vd-palette__panel";
        panel.id = "vd-palette-panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "true");
        panel.setAttribute("aria-label", "Spotlight Search");

        // Top Spotlight bar: search box on the left + detached square category icons on the right
        var topBar = document.createElement("div");
        topBar.className = "vd-palette__top";

        var field = document.createElement("div");
        field.className = "vd-palette__field";

        var icon = document.createElement("span");
        icon.className = "vd-palette__icon";
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6.4" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
        field.appendChild(icon);

        input = document.createElement("input");
        input.className = "vd-palette__input";
        input.type = "text";
        input.placeholder = "Spotlight Search";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("role", "combobox");
        input.setAttribute("aria-expanded", "false");
        input.setAttribute("aria-controls", "vd-palette-list");
        input.setAttribute("aria-autocomplete", "list");
        input.setAttribute("aria-label", "Spotlight Search");
        field.appendChild(input);

        clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "vd-palette__clear";
        clearBtn.setAttribute("aria-label", "Clear search");
        clearBtn.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
        clearBtn.hidden = true;
        clearBtn.addEventListener("click", function () {
            input.value = "";
            activeIndex = 0;
            render("");
            input.focus();
            clearBtn.hidden = true;
        });
        field.appendChild(clearBtn);

        topBar.appendChild(field);

        chipsEl = document.createElement("div");
        chipsEl.className = "vd-palette__modes";
        chipsEl.setAttribute("role", "toolbar");
        chipsEl.setAttribute("aria-label", "Categories");
        topBar.appendChild(chipsEl);

        panel.appendChild(topBar);

        bodyEl = document.createElement("div");
        bodyEl.className = "vd-palette__body";
        bodyEl.hidden = true;

        catInfoEl = document.createElement("div");
        catInfoEl.className = "vd-palette__cat-info";
        catInfoEl.id = "vd-palette-cat-info";
        catInfoEl.hidden = true;
        bodyEl.appendChild(catInfoEl);

        listEl = document.createElement("div");
        listEl.className = "vd-palette__list";
        listEl.id = "vd-palette-list";
        listEl.setAttribute("role", "listbox");
        listEl.setAttribute("aria-label", "Results");
        bodyEl.appendChild(listEl);

        panel.appendChild(bodyEl);

        liveEl = document.createElement("span");
        liveEl.className = "vd-visually-hidden";
        liveEl.setAttribute("aria-live", "polite");
        panel.appendChild(liveEl);

        overlay.appendChild(panel);
        document.body.appendChild(overlay);

        overlay.addEventListener("click", function (event) {
            if (
                event.target === overlay ||
                event.target === panel ||
                (event.target && event.target.hasAttribute("data-palette-close"))
            ) {
                close();
            }
        });

        input.addEventListener("input", function () {
            activeIndex = 0;
            clearBtn.hidden = !input.value;
            render(input.value);
        });

        listEl.addEventListener("click", function (event) {
            var row = event.target.closest ? event.target.closest("[data-index]") : null;
            if (!row) return;
            event.preventDefault();
            activeIndex = parseInt(row.dataset.index, 10);
            choose();
        });

        panel.addEventListener("keydown", onPanelKeydown);
    }

    function onPanelKeydown(event) {
        if (event.isComposing || event.keyCode === 229) return;
        switch (event.key) {
            case "ArrowDown":
                if (event.target !== input) return;
                event.preventDefault();
                move(1);
                break;
            case "ArrowUp":
                if (event.target !== input) return;
                event.preventDefault();
                move(-1);
                break;
            case "Enter":
                if (event.target !== input) return;
                event.preventDefault();
                choose();
                break;
            case "Escape":
                event.preventDefault();
                event.stopPropagation();
                if (mode && !input.value) {
                    setMode(null);
                    input.focus();
                    return;
                }
                close();
                break;
            case "Tab":
                trapTab(event);
                break;
            default:
                break;
        }
    }

    function focusables() {
        return Array.prototype.filter.call(
            panel.querySelectorAll(
                'input, button:not([hidden]), [tabindex]:not([tabindex="-1"])'
            ),
            function (el) {
                return !el.hidden && el.offsetParent !== null;
            }
        );
    }

    function trapTab(event) {
        var items = focusables();
        if (!items.length) return;
        var first = items[0];
        var last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    /* ------------------------------------------------------------ lifecycle */

    function backgroundEls() {
        return Array.prototype.filter.call(
            document.querySelectorAll("#app-shell, .vd-top, .focus-mode-root"),
            Boolean
        );
    }

    function open(from) {
        if (isOpen || document.body.hasAttribute("data-modal-open")) return;
        ensureOverlay();
        corpus = collectDestinations().concat(collectActions());
        previousFocus = from || document.activeElement;
        trigger = from || document.querySelector(".vd-top__search");
        isOpen = true;
        mode = null;
        input.value = "";
        clearBtn.hidden = true;
        buildChips();
        overlay.removeAttribute("hidden");
        if (trigger) trigger.setAttribute("aria-expanded", "true");
        document.body.setAttribute("data-modal-open", "true");
        background = backgroundEls().filter(function (el) {
            return !el.inert;
        });
        background.forEach(function (el) {
            el.inert = true;
        });
        setMode(null);
        input.focus();
    }

    function close() {
        if (!overlay || !isOpen) return;
        isOpen = false;
        overlay.setAttribute("hidden", "");
        document.body.removeAttribute("data-modal-open");
        background.forEach(function (el) {
            el.inert = false;
        });
        background = [];
        if (trigger) trigger.setAttribute("aria-expanded", "false");
        trigger = null;
        input.removeAttribute("aria-activedescendant");
        if (previousFocus && previousFocus.focus && document.contains(previousFocus)) {
            previousFocus.focus({ preventScroll: true });
        }
        previousFocus = null;
    }

    function toggle() {
        if (isOpen) close();
        else open();
    }

    /* -------------------------------------------------------------- binding */

    document.addEventListener(
        "keydown",
        function (event) {
            if (!event.key) return;
            if (event.defaultPrevented) return;
            if (event.repeat) return;
            if (event.isComposing || event.keyCode === 229) return;
            if (event.altKey || event.shiftKey) return;
            var mod = IS_MAC
                ? event.metaKey && !event.ctrlKey
                : event.ctrlKey && !event.metaKey;
            if (!mod) return;
            if (event.key.toLowerCase() !== "k") return;
            if (document.querySelector("[data-dw], [data-dw-home]")) return;
            if (!isOpen && document.body.hasAttribute("data-modal-open")) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            toggle();
        },
        true
    );

    document.addEventListener("click", function (event) {
        var triggerEl =
            event.target && event.target.closest
                ? event.target.closest("[data-palette-open]")
                : null;
        if (triggerEl) {
            event.preventDefault();
            open(triggerEl);
        }
    });

    if (!IS_MAC) {
        var keycaps = document.querySelectorAll(".vd-top__search-kbd");
        for (var k = 0; k < keycaps.length; k += 1) {
            keycaps[k].textContent = "Ctrl K";
        }
        var tipHost = document.querySelector("[data-palette-open][data-vd-tip]");
        if (tipHost) tipHost.setAttribute("data-vd-tip", "Spotlight navigation, Ctrl K");
    }

    window.VinPalette = {
        open: function () {
            open();
        },
        close: close,
        toggle: toggle,
        isOpen: function () {
            return isOpen;
        },
    };
})();
