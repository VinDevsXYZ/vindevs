
            document.addEventListener("DOMContentLoaded", function () {
                const escapeHtml = (value) =>
                    String(value ?? "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");
                const seedNode = document.getElementById("staff-seed");
                let seed = {};
                try {
                    seed = seedNode ? JSON.parse(seedNode.textContent || "{}") : {};
                } catch (error) {
                    seed = {};
                }

                let keywordRules = Array.isArray(seed.keywords) ? seed.keywords : [];
                const preview =
                    seed.preview && typeof seed.preview === "object"
                        ? seed.preview
                        : { signals: [] };

                const qs = (sel) => document.querySelector(sel);
                const qsa = (sel) => Array.from(document.querySelectorAll(sel));
                const resultsRoot = qs("[data-behavior-results]");
                const keywordRows = qs("[data-keyword-rows]");
                const keywordSummary = qs("[data-keyword-summary]");
                const keywordStatus = qs("[data-keyword-status]");
                const behaviorForm = qs("[data-behavior-form]");
                const behaviorInput = behaviorForm ? behaviorForm.querySelector('input[name="q"]') : null;
                const userbaseForm = qs("[data-userbase-form]");
                const userbaseResults = qs("[data-userbase-results]");
                const footprintTable = qs("[data-footprint-table]");
                const footprintStatus = qs("[data-footprint-status]");
                const footprintFilter = qs("[data-footprint-filter]");
                const footprintSeverity = qs("[data-footprint-severity]");
                const footprintRefresh = qs("[data-footprint-refresh]");
                const vinSecSummary = qs("[data-vinsec-summary]");
                const vinSecMap = qs("[data-vinsec-map]");
                const vinSecIncidents = qs("[data-vinsec-incidents]");
                const vinSecClusters = qs("[data-vinsec-clusters]");
                const vinSecDetail = qs("[data-vinsec-detail]");
                const vinSecRefresh = qs("[data-vinsec-refresh]");
                let footprintData = [];
                let vinSecOverviewData = null;
                let vinSecSelectedIncidentId = "";
                let vinSecLeafletMap = null;
                let vinSecLeafletLayer = null;
                let vinSecLeafletResizeObserver = null;

                const initCenterTabs = () => {
                    const tabs = qsa("[data-center-tab]");
                    const centers = qsa("[data-center]");
                    if (!tabs.length || !centers.length) return;

                    const isValid = (id) =>
                        id && centers.some((center) => center.getAttribute("data-center") === id);
                    const hash = window.location.hash.replace("#", "");
                    const hashId = hash.startsWith("center-") ? hash.slice("center-".length) : "";
                    const stored = (() => {
                        try {
                            return window.localStorage.getItem("staff-center") || "";
                        } catch {
                            return "";
                        }
                    })();
                    const defaultId = centers[0].getAttribute("data-center") || "";
                    const initial = isValid(hashId)
                        ? hashId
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
                            window.localStorage.setItem("staff-center", id);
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

                    if (initial) {
                        setActive(initial, false);
                    }
                };

                const initMiniTabs = () => {
                    const tabGroups = qsa("[data-mini-tabs]");
                    tabGroups.forEach((container) => {
                        const group = container.getAttribute("data-mini-tabs");
                        if (!group) return;
                        const root =
                            container.closest("[data-mini-group-root]") || container.parentElement;
                        if (!root) return;
                        const tabs = Array.from(root.querySelectorAll("[data-mini-tab]")).filter(
                            (tab) => tab.getAttribute("data-mini-group") === group
                        );
                        const panels = Array.from(
                            root.querySelectorAll("[data-mini-panel]")
                        ).filter((panel) => panel.getAttribute("data-mini-group") === group);
                        if (!tabs.length || !panels.length) return;

                        const storageKey = "staff-mini-" + group;
                        const stored = (() => {
                            try {
                                return window.localStorage.getItem(storageKey) || "";
                            } catch {
                                return "";
                            }
                        })();
                        const defaultId = tabs[0].getAttribute("data-mini-tab") || "";
                        const isValid = (id) =>
                            tabs.some((tab) => tab.getAttribute("data-mini-tab") === id);
                        const initial = isValid(stored) ? stored : defaultId;

                        const setActive = (id) => {
                            if (!isValid(id)) return;
                            tabs.forEach((tab) => {
                                const active = tab.getAttribute("data-mini-tab") === id;
                                tab.classList.toggle("is-active", active);
                                tab.setAttribute("aria-selected", active ? "true" : "false");
                            });
                            panels.forEach((panel) => {
                                const active = panel.getAttribute("data-mini-panel") === id;
                                panel.classList.toggle("is-active", active);
                                panel.setAttribute("aria-hidden", active ? "false" : "true");
                            });
                            try {
                                window.localStorage.setItem(storageKey, id);
                            } catch {
                                /* no-op */
                            }
                        };

                        tabs.forEach((tab) => {
                            tab.addEventListener("click", () => {
                                const id = tab.getAttribute("data-mini-tab") || "";
                                setActive(id);
                            });
                        });

                        if (initial) {
                            setActive(initial);
                        }
                    });
                };

                const initPanelControls = () => {
                    const panel = qs(".staff-panel");
                    const toggle = qs("[data-panel-fullscreen]");
                    const returnLink = qs("[data-panel-return]");
                    if (!panel || !toggle) return;
                    const label = toggle.querySelector("[data-panel-label]");
                    const setState = (enabled) => {
                        panel.classList.toggle("staff-panel--fullscreen", enabled);
                        document.body.classList.toggle("staff-panel-fullscreen", enabled);
                        toggle.setAttribute("aria-pressed", enabled ? "true" : "false");
                        if (returnLink) {
                            returnLink.setAttribute("aria-hidden", enabled ? "false" : "true");
                        }
                        if (label) {
                            label.textContent = enabled ? "Exit full screen" : "Full screen";
                        }
                    };

                    toggle.addEventListener("click", () => {
                        const enabled = panel.classList.contains("staff-panel--fullscreen");
                        setState(!enabled);
                    });

                    document.addEventListener("keydown", (event) => {
                        if (event.key !== "Escape") return;
                        if (panel.classList.contains("staff-panel--fullscreen")) {
                            setState(false);
                        }
                    });
                };

                const typeTone = {
                    scamlog: "Warning",
                    banlog: "Warning",
                    infraction: "Pending",
                    note: "Pending",
                    message: "Pending",
                    deleted_message: "Warning",
                };

                const renderFootprintStatus = (status) => {
                    if (!footprintStatus) return;
                    footprintStatus.style.color = "rgba(242,242,242,0.78)";
                    if (!status) {
                        footprintStatus.textContent = "No scans recorded yet.";
                        return;
                    }
                    const running = Boolean(status.running);
                    const lastStamp = status.finishedAt || status.startedAt;
                    const summary =
                        "messagesChecked" in status
                            ? "- " +
                              (status.messagesChecked?.toLocaleString?.() ||
                                  status.messagesChecked ||
                                  0) +
                              " scanned"
                            : "";
                    if (running) {
                        footprintStatus.textContent =
                            "Scanning behavior history… " + summary;
                        return;
                    }
                    if (lastStamp) {
                        const ts = new Date(lastStamp).toLocaleString();
                        footprintStatus.textContent = "Last scan: " + ts + " " + summary;
                    } else {
                        footprintStatus.textContent = "No scans recorded yet.";
                    }
                    if (status.queued) {
                        footprintStatus.textContent += " - next scan queued";
                    }
                };

                const renderFootprints = () => {
                    if (!footprintTable) return;
                    if (!footprintData.length) {
                        footprintTable.innerHTML = '<p class="subtle">No members captured yet.</p>';
                        return;
                    }
                    const query =
                        footprintFilter && footprintFilter.value
                            ? footprintFilter.value.toLowerCase().trim()
                            : "";
                    const severityFilter =
                        footprintSeverity && footprintSeverity.value
                            ? footprintSeverity.value
                            : "all";

                    const severityTone = {
                        alert: "Warning",
                        watch: "Pending",
                        clean: "Success",
                    };

                    const filtered = footprintData.filter((entry) => {
                        const matchesSeverity =
                            severityFilter === "all" ||
                            entry.severity === severityFilter;
                        const blob = [
                            entry.discordId,
                            entry.username || "",
                            entry.robloxId || "",
                            ...(entry.keywords || []),
                            ...(entry.guilds || []),
                        ]
                            .join(" ")
                            .toLowerCase();
                        const matchesQuery = query ? blob.includes(query) : true;
                        return matchesSeverity && matchesQuery;
                    });

                    if (!filtered.length) {
                        footprintTable.innerHTML = '<p class="subtle">No matches. Adjust filters to see members.</p>';
                        return;
                    }

                    const rows = filtered
                        .map((entry) => {
                            const keywords =
                                entry.keywords && entry.keywords.length
                                    ? entry.keywords
                                          .map(
                                              (kw) =>
                                                  '<span class="status-pill" data-status="Pending">' +
                                                  escapeHtml(kw) +
                                                  "</span>"
                                          )
                                          .join(" ")
                                    : '<span class="subtle">None</span>';
                            const severityLabel =
                                entry.severity === "alert"
                                    ? "Alert"
                                    : entry.severity === "watch"
                                    ? "Watch"
                                    : "Clean";
                            const lastSeen = entry.lastActivity
                                ? new Date(entry.lastActivity).toLocaleString()
                                : "—";
                            const guilds =
                                entry.guilds && entry.guilds.length
                                    ? entry.guilds
                                          .map((id) => "<code>" + escapeHtml(id) + "</code>")
                                          .join(" ")
                                    : "—";
                            const displayName = entry.username || entry.discordId;
                            const fallbackInitial = String(displayName || "?")
                                .trim()
                                .slice(0, 1)
                                .toUpperCase();
                            const avatarMarkup = entry.avatarUrl
                                ? '<span class="avatar-chip"><img src="' +
                                  escapeHtml(entry.avatarUrl) +
                                  '" alt="" /></span>'
                                : '<span class="avatar-chip avatar-chip--fallback">' +
                                  escapeHtml(fallbackInitial) +
                                  "</span>";
                            return (
                                "<tr>" +
                                "<td><div class=\"footprint-member\">" +
                                avatarMarkup +
                                "<div><strong>" +
                                escapeHtml(displayName) +
                                "</strong><div class=\"subtle\"><code>" +
                                escapeHtml(entry.discordId) +
                                "</code></div></div></div></td>" +
                                "<td><span class=\"status-pill\" data-status=\"" +
                                (severityTone[entry.severity] || "Pending") +
                                '">' +
                                escapeHtml(severityLabel) +
                                "</span></td>" +
                                "<td>" +
                                escapeHtml(entry.flaggedCount || 0) +
                                "</td>" +
                                "<td>" +
                                escapeHtml(entry.infractionCount || 0) +
                                "</td>" +
                                "<td>" +
                                keywords +
                                "</td>" +
                                "<td>" +
                                guilds +
                                "</td>" +
                                "<td>" +
                                escapeHtml(lastSeen) +
                                "</td>" +
                                "</tr>"
                            );
                        })
                        .join("");

                    footprintTable.innerHTML =
                        '<div class="table-wrapper"><table><thead><tr><th>Member</th><th>Severity</th><th>Flags</th><th>Infractions</th><th>Keywords</th><th>Guilds</th><th>Last seen</th></tr></thead><tbody>' +
                        rows +
                        "</tbody></table></div>";
                };

                const loadFootprints = async () => {
                    if (!footprintTable) return;
                    footprintTable.setAttribute("aria-busy", "true");
                    footprintTable.innerHTML = '<div class="table-loading-skeleton" aria-label="Loading digital footprints"><span></span><span></span><span></span><span></span><span></span></div>';
                    try {
                        const resp = await fetch("/api/staff/behavior/footprints");
                        const data = await resp.json().catch(() => null);
                        // Not being allowed to see this is a state, not a
                        // failure: 401/403 got the same red error treatment as
                        // a broken server.
                        if (resp.status === 401 || resp.status === 403) {
                            footprintTable.innerHTML =
                                '<p class="subtle">' +
                                escapeHtml(
                                    (data && data.error) ||
                                        "You do not have access to digital footprints."
                                ) +
                                "</p>";
                            return;
                        }
                        if (!resp.ok || !data || !data.success) {
                            throw new Error(
                                (data && data.error) ||
                                    "Unable to load digital footprints."
                            );
                        }
                        footprintData = Array.isArray(data.footprints)
                            ? data.footprints
                            : [];
                        renderFootprintStatus(data.status);
                        renderFootprints();
                    } catch (error) {
                        footprintTable.innerHTML =
                            '<p class="subtle vs-error">' +
                            escapeHtml(
                                error && error.message
                                    ? error.message
                                    : String(error || "")
                            ) +
                            "</p>";
                    } finally {
                        footprintTable.setAttribute("aria-busy", "false");
                    }
                };

                const getCountryName = (code) => {
                    const normalized = String(code || "").trim().toUpperCase();
                    if (!normalized || normalized === "ZZ") return "Unknown";
                    if (normalized === "LOCAL") return "Local or private network";
                    try {
                        if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
                            const displayNames = new Intl.DisplayNames(["en"], {
                                type: "region",
                            });
                            return displayNames.of(normalized) || normalized;
                        }
                    } catch {
                        /* no-op */
                    }
                    return normalized;
                };

                const formatLocation = (entry) => {
                    if (!entry || typeof entry !== "object") return "Unknown";
                    if (
                        entry.originSource === "private_network" ||
                        entry.source === "private_network"
                    ) {
                        return "Local or private network";
                    }
                    const parts = [
                        entry.city,
                        entry.region,
                        entry.country ? getCountryName(entry.country) : "",
                    ].filter(Boolean);
                    return parts.length ? parts.join(", ") : "Unknown";
                };

                const ensureVinSecLeafletStyles = () => {
                    if (document.getElementById("vinsec-leaflet-theme")) {
                        return;
                    }
                    const style = document.createElement("style");
                    style.id = "vinsec-leaflet-theme";
                    style.textContent = `
                        .vinsec-map-shell {
                            position: relative;
                            border-radius: 18px;
                            overflow: hidden;
                            border: 1px solid rgba(255,255,255,0.08);
                            background:
                                radial-gradient(circle at 18% 18%, rgba(56, 117, 176, 0.34), transparent 34%),
                                linear-gradient(180deg, rgba(20, 28, 39, 0.98), rgba(9, 12, 18, 0.98));
                            box-shadow: inset 0 1px 0 rgba(255,255,255,0.04);
                        }
                        .vinsec-map-shell .leaflet-container {
                            background: transparent;
                            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
                        }
                        .vinsec-map-shell .leaflet-tile-pane {
                            filter: grayscale(0.35) saturate(0.82) hue-rotate(185deg) brightness(0.52) contrast(1.1);
                        }
                        .vinsec-map-shell .leaflet-container img,
                        .vinsec-map-shell .leaflet-pane img,
                        .vinsec-map-shell .leaflet-tile,
                        .vinsec-map-shell .leaflet-marker-icon,
                        .vinsec-map-shell .leaflet-marker-shadow {
                            max-width: none !important;
                        }
                        .vinsec-map-shell .leaflet-control-zoom a,
                        .vinsec-map-shell .leaflet-bar a {
                            background: rgba(16, 22, 31, 0.92);
                            color: #f2f2f2;
                            border-color: rgba(255,255,255,0.08);
                        }
                        .vinsec-map-shell .leaflet-control-zoom a:hover,
                        .vinsec-map-shell .leaflet-bar a:hover {
                            background: rgba(34, 46, 61, 0.96);
                            color: #ffffff;
                        }
                        .vinsec-map-shell .leaflet-popup-content-wrapper,
                        .vinsec-map-shell .leaflet-popup-tip {
                            background: rgba(16, 22, 31, 0.96);
                            color: #f2f2f2;
                        }
                        .vinsec-map-shell .leaflet-control-attribution {
                            background: rgba(11, 14, 20, 0.74);
                            color: rgba(242,242,242,0.84);
                        }
                        .vinsec-map-shell .leaflet-control-attribution a {
                            color: #8ed7ff;
                        }
                        .vinsec-map-point {
                            position: relative;
                            display: inline-flex;
                            width: 26px;
                            height: 26px;
                            align-items: center;
                            justify-content: center;
                        }
                        .vinsec-map-point::before {
                            content: "";
                            position: absolute;
                            inset: 3px;
                            border-radius: var(--ds-radius-sm, 3px);
                            border: 2px solid rgba(78, 205, 196, 0.68);
                            background: rgba(78, 205, 196, 0.18);
                            animation: vinsecPulse 1.9s ease-out infinite;
                        }
                        .vinsec-map-point__core {
                            width: 10px;
                            height: 10px;
                            border-radius: var(--ds-radius-sm, 3px);
                            background: #ffe082;
                            box-shadow: 0 0 0 3px rgba(255, 224, 130, 0.18);
                        }
                        .vinsec-map-point__badge {
                            position: absolute;
                            top: -4px;
                            right: -8px;
                            min-width: 18px;
                            height: 18px;
                            padding: 0 5px;
                            border-radius: var(--ds-radius-sm, 3px);
                            background: rgba(11, 14, 20, 0.94);
                            border: 1px solid rgba(255,255,255,0.08);
                            color: #f2f2f2;
                            font-size: 10px;
                            font-weight: 700;
                            line-height: 16px;
                            text-align: center;
                        }
                        @keyframes vinsecPulse {
                            0% {
                                transform: scale(0.9);
                                opacity: 0.92;
                            }
                            100% {
                                transform: scale(1.85);
                                opacity: 0;
                            }
                        }
                    `;
                    document.head.appendChild(style);
                };

                const ensureLeaflet = async () => {
                    ensureVinSecLeafletStyles();
                    if (window.L && typeof window.L.map === "function") {
                        return window.L;
                    }
                    if (window.__vinSecLeafletPromise) {
                        return window.__vinSecLeafletPromise;
                    }

                    window.__vinSecLeafletPromise = new Promise((resolve, reject) => {
                        const stylesheetHref =
                            "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
                        if (
                            !document.querySelector(
                                'link[data-vinsec-leaflet="true"]'
                            )
                        ) {
                            const link = document.createElement("link");
                            link.rel = "stylesheet";
                            link.href = stylesheetHref;
                            link.crossOrigin = "";
                            link.setAttribute("data-vinsec-leaflet", "true");
                            document.head.appendChild(link);
                        }

                        const existing = document.querySelector(
                            'script[data-vinsec-leaflet="true"]'
                        );
                        if (existing) {
                            existing.addEventListener("load", () => resolve(window.L), {
                                once: true,
                            });
                            existing.addEventListener(
                                "error",
                                () => reject(new Error("Leaflet failed to load.")),
                                { once: true }
                            );
                            return;
                        }

                        const script = document.createElement("script");
                        script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
                        script.async = true;
                        script.crossOrigin = "";
                        script.setAttribute("data-vinsec-leaflet", "true");
                        script.onload = () => resolve(window.L);
                        script.onerror = () =>
                            reject(new Error("Leaflet failed to load."));
                        document.body.appendChild(script);
                    });

                    return window.__vinSecLeafletPromise;
                };

                const renderVinSecSummary = (data) => {
                    if (!vinSecSummary) return;
                    const summary = data && data.summary ? data.summary : {};
                    const cards = [
                        {
                            label: "Events (24h)",
                            value: summary.last24h || 0,
                            tone: "Pending",
                        },
                        {
                            label: "Blocked (24h)",
                            value: summary.blocked24h || 0,
                            tone: "Rejected",
                        },
                        {
                            label: "Risky (24h)",
                            value: summary.risky24h || 0,
                            tone: "Warning",
                        },
                        {
                            label: "Origins",
                            value: summary.countries24h || 0,
                            tone: "Approved",
                        },
                    ];
                    vinSecSummary.innerHTML = cards
                        .map((card) => {
                            return (
                                '<article class="card">' +
                                '<span class="status-pill" data-status="' +
                                card.tone +
                                '">' +
                                escapeHtml(card.label) +
                                "</span>" +
                                '<div class="vs-metric">' +
                                escapeHtml(Number(card.value || 0).toLocaleString()) +
                                "</div>" +
                                "</article>"
                            );
                        })
                        .join("");
                };

                const renderVinSecMap = async (data) => {
                    if (!vinSecMap) return;
                    const points = Array.isArray(data && data.map) ? data.map : [];
                    if (vinSecLeafletResizeObserver) {
                        vinSecLeafletResizeObserver.disconnect();
                        vinSecLeafletResizeObserver = null;
                    }
                    if (vinSecLeafletMap) {
                        vinSecLeafletMap.remove();
                        vinSecLeafletMap = null;
                        vinSecLeafletLayer = null;
                    }
                    if (!points.length) {
                        vinSecMap.innerHTML =
                            '<p class="subtle">No VinSec origin data recorded yet.</p>';
                        return;
                    }

                    const mappedPoints = points
                        .filter((entry) => {
                            return (
                                typeof entry.latitude === "number" &&
                                Number.isFinite(entry.latitude) &&
                                typeof entry.longitude === "number" &&
                                Number.isFinite(entry.longitude)
                            );
                        })
                        .slice(0, 64);
                    const unmappedCount = points.reduce((sum, entry) => {
                        const hasCoordinates =
                            typeof entry.latitude === "number" &&
                            Number.isFinite(entry.latitude) &&
                            typeof entry.longitude === "number" &&
                            Number.isFinite(entry.longitude);
                        return hasCoordinates ? sum : sum + Number(entry.count || 0);
                    }, 0);

                    const ranked = points
                        .slice(0, 6)
                        .map((entry) => {
                            const providers = Array.isArray(entry.providers)
                                ? entry.providers
                                      .slice(0, 2)
                                      .map((provider) => {
                                          return (
                                              '<span class="status-pill" data-status="Pending">' +
                                              escapeHtml(provider) +
                                              "</span>"
                                          );
                                      })
                                      .join(" ")
                                : "";
                            return (
                                '<div class="vs-item vs-item--tight">' +
                                '<div class="vs-row">' +
                                "<span>" +
                                escapeHtml(getCountryName(entry.country)) +
                                "</span>" +
                                '<strong>' +
                                escapeHtml(Number(entry.count || 0).toLocaleString()) +
                                "</strong></div>" +
                                (providers
                                    ? '<div class="vs-chips">' +
                                      providers +
                                      "</div>"
                                    : "") +
                                "</div>"
                            );
                        })
                        .join("");

                    vinSecMap.innerHTML =
                        '<div class="vinsec-map-layout">' +
                        '<div class="vinsec-map-shell">' +
                        '<div data-vinsec-leaflet style="height:460px;width:100%;"></div>' +
                        (unmappedCount
                            ? '<div class="subtle vs-footnote">Unmapped traffic left off the map: ' +
                              escapeHtml(Number(unmappedCount).toLocaleString()) +
                              ' event(s).</div>'
                            : "") +
                        "</div>" +
                        '<div class="card vs-card--fill">' +
                        "<strong>Top origins</strong>" +
                        '<p class="subtle" style="margin:4px 0 10px;">Recent VinSec events by resolved country or fallback region.</p>' +
                        ranked +
                        "</div></div>";

                    if (!mappedPoints.length) {
                        const mapNode = vinSecMap.querySelector("[data-vinsec-leaflet]");
                        if (mapNode) {
                            mapNode.innerHTML =
                                '<div class="vs-empty">No public IP origins are available for plotting yet. Current traffic is local/private or missing geo metadata.</div>';
                        }
                        return;
                    }

                    try {
                        const L = await ensureLeaflet();
                        const mapNode = vinSecMap.querySelector("[data-vinsec-leaflet]");
                        if (!mapNode) return;

                        vinSecLeafletMap = L.map(mapNode, {
                            zoomControl: true,
                            scrollWheelZoom: true,
                            worldCopyJump: true,
                        });
                        vinSecLeafletLayer = L.tileLayer(
                            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
                            {
                                maxZoom: 19,
                                attribution:
                                    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
                            }
                        ).addTo(vinSecLeafletMap);

                        const bounds = [];
                        const applyViewport = () => {
                            if (!vinSecLeafletMap || !bounds.length) return;
                            vinSecLeafletMap.invalidateSize(false);
                            if (bounds.length === 1) {
                                vinSecLeafletMap.setView(bounds[0], 5);
                            } else {
                                vinSecLeafletMap.fitBounds(bounds, {
                                    padding: [34, 34],
                                    maxZoom: 5,
                                });
                            }
                        };

                        mappedPoints.forEach((entry) => {
                            const label = getCountryName(entry.country);
                            const markerBadge =
                                Number(entry.count || 0) > 1
                                    ? '<span class="vinsec-map-point__badge">' +
                                      escapeHtml(
                                          Number(entry.count || 0).toLocaleString()
                                      ) +
                                      "</span>"
                                    : "";
                            const providerLabel = Array.isArray(entry.providers) && entry.providers.length
                                ? "<br>Providers: " +
                                  escapeHtml(entry.providers.slice(0, 3).join(", "))
                                : "";
                            const marker = L.marker(
                                [entry.latitude, entry.longitude],
                                {
                                    icon: L.divIcon({
                                        className: "",
                                        html:
                                            '<span class="vinsec-map-point">' +
                                            '<span class="vinsec-map-point__core"></span>' +
                                            markerBadge +
                                            "</span>",
                                        iconSize: [26, 26],
                                        iconAnchor: [13, 13],
                                    }),
                                }
                            ).addTo(vinSecLeafletMap);
                            L.circleMarker([entry.latitude, entry.longitude], {
                                radius: Math.max(
                                    8,
                                    Math.min(20, 6 + Number(entry.count || 0) * 1.4)
                                ),
                                color:
                                    Number(entry.blockedCount || 0) > 0
                                        ? "rgba(255, 122, 122, 0.68)"
                                        : "rgba(78, 205, 196, 0.66)",
                                weight: 2,
                                fillColor:
                                    Number(entry.blockedCount || 0) > 0
                                        ? "rgba(255, 158, 128, 0.16)"
                                        : "rgba(78, 205, 196, 0.12)",
                                fillOpacity: 0.9,
                                interactive: false,
                            }).addTo(vinSecLeafletMap);
                            marker.bindPopup(
                                "<strong>" +
                                    escapeHtml(label) +
                                    "</strong><br>" +
                                    escapeHtml(
                                        Number(entry.count || 0).toLocaleString()
                                    ) +
                                    " event(s)<br>" +
                                    escapeHtml(
                                        Number(entry.blockedCount || 0).toLocaleString()
                                    ) +
                                    " blocked" +
                                    providerLabel
                            );
                            bounds.push([entry.latitude, entry.longitude]);
                        });

                        if (typeof ResizeObserver === "function") {
                            vinSecLeafletResizeObserver = new ResizeObserver(() => {
                                applyViewport();
                            });
                            vinSecLeafletResizeObserver.observe(mapNode);
                        }
                        vinSecLeafletMap.whenReady(() => applyViewport());
                        window.requestAnimationFrame(() => applyViewport());
                        window.setTimeout(() => applyViewport(), 120);
                        window.setTimeout(() => applyViewport(), 360);
                    } catch (error) {
                        vinSecMap.innerHTML =
                            '<p class="subtle vs-error">' +
                            escapeHtml(
                                error && error.message
                                    ? error.message
                                    : "Leaflet could not be loaded."
                            ) +
                            "</p>";
                    }
                };

                const renderVinSecClusters = (data) => {
                    if (!vinSecClusters) return;
                    const clusters = Array.isArray(data && data.clusters) ? data.clusters : [];
                    if (!clusters.length) {
                        vinSecClusters.innerHTML =
                            '<p class="subtle">No reused devices or browser clusters are standing out yet.</p>';
                        return;
                    }
                    vinSecClusters.innerHTML = clusters
                        .map((cluster) => {
                            return (
                                '<article class="vs-item">' +
                                '<div class="vs-row">' +
                                '<code>' +
                                escapeHtml(String(cluster.deviceId || "").slice(0, 36)) +
                                "</code>" +
                                '<span class="status-pill" data-status="Warning">' +
                                escapeHtml(String(cluster.hits || 0)) +
                                " hits</span></div>" +
                                '<p class="subtle" style="margin:6px 0 0;">' +
                                escapeHtml(String(cluster.userCount || 0)) +
                                " user session(s) across " +
                                escapeHtml(String(cluster.ipCount || 0)) +
                                " network pseudonym(s).</p></article>"
                            );
                        })
                        .join("");
                };

                const renderVinSecDetail = (event) => {
                    if (!vinSecDetail) return;
                    if (!event) {
                        vinSecDetail.innerHTML =
                            '<p class="subtle">Choose a VinSec incident to inspect it.</p>';
                        return;
                    }

                    const field = (label, value, options = {}) => {
                        const normalized =
                            value === undefined || value === null || value === ""
                                ? "—"
                                : value;
                        const body = options.code
                            ? '<code class="vs-break">' +
                              escapeHtml(String(normalized)) +
                              "</code>"
                            : escapeHtml(String(normalized));
                        return (
                            '<div class="vs-tile">' +
                            '<div class="subtle">' +
                            escapeHtml(label) +
                            "</div>" +
                            '<div class="vs-tile__value">' +
                            body +
                            "</div></div>"
                        );
                    };

                    const booleanLabel = (value) =>
                        value === true ? "Yes" : value === false ? "No" : "—";
                    const reasons = Array.isArray(event.reasons) ? event.reasons : [];
                    const client = event.client && typeof event.client === "object" ? event.client : {};
                    const behavior =
                        client.behavior && typeof client.behavior === "object"
                            ? client.behavior
                            : {};
                    const typing = behavior.typing && typeof behavior.typing === "object" ? behavior.typing : {};
                    const mouse = behavior.mouse && typeof behavior.mouse === "object" ? behavior.mouse : {};
                    const scroll = behavior.scroll && typeof behavior.scroll === "object" ? behavior.scroll : {};
                    const click = behavior.click && typeof behavior.click === "object" ? behavior.click : {};
                    const form = behavior.form && typeof behavior.form === "object" ? behavior.form : {};
                    const textStyle =
                        behavior.textStyle && typeof behavior.textStyle === "object"
                            ? behavior.textStyle
                            : {};
                    const navigation =
                        behavior.navigation && typeof behavior.navigation === "object"
                            ? behavior.navigation
                            : {};
                    const origin = event.origin && typeof event.origin === "object" ? event.origin : {};
                    const identifiers =
                        event.identifiers && typeof event.identifiers === "object"
                            ? event.identifiers
                            : {};
                    const market = event.market && typeof event.market === "object" ? event.market : {};
                    const enforcement =
                        event.enforcement && typeof event.enforcement === "object"
                            ? event.enforcement
                            : {};
                    const correlations =
                        event.correlations && typeof event.correlations === "object"
                            ? event.correlations
                            : {};
                    const relatedEvents = Array.isArray(correlations.relatedEvents)
                        ? correlations.relatedEvents
                        : [];
                    const trail = Array.isArray(navigation.trail)
                        ? navigation.trail.filter(Boolean).join(" → ")
                        : "—";
                    const featureSupportCount =
                        client.featureSupport && typeof client.featureSupport === "object"
                            ? Object.keys(client.featureSupport).length
                            : 0;

                    vinSecDetail.innerHTML =
                        '<div class="vs-row vs-row--top vs-row--wrap">' +
                        '<div><strong class="vs-title">' +
                        escapeHtml(
                            (event.method ? event.method + " " : "") +
                                (event.route || "Unknown route")
                        ) +
                        '</strong><p class="subtle" style="margin:4px 0 0;">' +
                        escapeHtml(
                            new Date(event.capturedAt).toLocaleString()
                        ) +
                        "</p></div>" +
                        '<span class="status-pill" data-status="' +
                        (enforcement.blocked
                            ? "Rejected"
                            : Number(event.riskScore || 0) >= 70
                            ? "Warning"
                            : "Pending") +
                        '">' +
                        escapeHtml(String(event.riskScore || 0)) +
                        "</span></div>" +
                        (reasons.length
                            ? '<div class="vs-chips vs-chips--spaced">' +
                              reasons
                                  .map(
                                      (reason) =>
                                          '<span class="status-pill" data-status="Pending">' +
                                          escapeHtml(reason) +
                                          "</span>"
                                  )
                                  .join("") +
                              "</div>"
                            : '<p class="subtle" style="margin-top:12px;">No signals listed.</p>') +
                        '<div class="vs-grid vs-grid--tight">' +
                        field("Origin", formatLocation(origin)) +
                        field("Source", origin.source || "—") +
                        field("Classification", event.classification || "—") +
                        field("Action", enforcement.action || "logged_only") +
                        "</div>" +
                        '<div class="vs-group"><strong>Identifiers</strong><div class="vs-grid">' +
                        field("IP pseudonym", identifiers.ipHash, { code: true }) +
                        field("IP decrypt token", identifiers.ipEncrypted, { code: true }) +
                        field("Device", identifiers.deviceId, { code: true }) +
                        field("User agent hash", identifiers.userAgentHash, { code: true }) +
                        field("Header hash", identifiers.headerHash, { code: true }) +
                        field("TLS hash", identifiers.tlsHash, { code: true }) +
                        field("Workflow hash", identifiers.workflowHash, { code: true }) +
                        "</div></div>" +
                        '<div class="vs-group"><strong>Network and origin</strong><div class="vs-grid">' +
                        field("Country", getCountryName(origin.country)) +
                        field("Region", origin.region) +
                        field("City", origin.city) +
                        field("Timezone", origin.timezone) +
                        field("ASN", origin.asn) +
                        field("Network org", origin.asOrg) +
                        field("Carrier", origin.carrier) +
                        field("Hosting/VPN hint", origin.hostingProvider) +
                        field(
                            "Coordinates",
                            origin.latitude != null && origin.longitude != null
                                ? String(origin.latitude) + ", " + String(origin.longitude)
                                : "—"
                        ) +
                        "</div></div>" +
                        '<div class="vs-group"><strong>Browser and device</strong><div class="vs-grid">' +
                        field("Client id", client.clientId, { code: true }) +
                        field("Session id", client.sessionId, { code: true }) +
                        field("Browser", client.browserFamily) +
                        field("Platform", client.platform) +
                        field("OS family", client.osFamily) +
                        field("Locale", client.locale) +
                        field("Timezone", client.timezone) +
                        field(
                            "Viewport",
                            client.viewport && client.viewport.width
                                ? String(client.viewport.width) +
                                      " × " +
                                      String(client.viewport.height || 0)
                                : "—"
                        ) +
                        field(
                            "Screen",
                            client.screen && client.screen.width
                                ? String(client.screen.width) +
                                      " × " +
                                      String(client.screen.height || 0)
                                : "—"
                        ) +
                        field("Color depth", client.colorDepth) +
                        field("Touch points", client.touchPoints) +
                        field("CPU cores", client.hardwareConcurrency) +
                        field("Device memory", client.deviceMemory) +
                        field("Font count", client.fontCount) +
                        field("Browser fingerprint", client.browserFingerprintHash, { code: true }) +
                        field("Canvas hash", client.canvasHash, { code: true }) +
                        field("WebGL hash", client.webglHash, { code: true }) +
                        field("WebGL renderer", client.webglRendererHint) +
                        field("Audio hash", client.audioHash, { code: true }) +
                        field("Font hash", client.fontHash, { code: true }) +
                        "</div></div>" +
                        '<div class="vs-group"><strong>Storage, privacy, and network</strong><div class="vs-grid">' +
                        field("Persistent cookie", booleanLabel(client.persistentCookiePresent)) +
                        field("LocalStorage id", booleanLabel(client.localStorageIdPresent)) +
                        field("Remembered trust", booleanLabel(client.rememberedTrustState)) +
                        field(
                            "Storage support",
                            [
                                client.storage && client.storage.cookies ? "cookies" : "",
                                client.storage && client.storage.localStorage ? "localStorage" : "",
                                client.storage && client.storage.sessionStorage ? "sessionStorage" : "",
                                client.storage && client.storage.indexedDb ? "indexedDb" : "",
                            ]
                                .filter(Boolean)
                                .join(", ") || "—"
                        ) +
                        field("Features tracked", featureSupportCount) +
                        field(
                            "Do Not Track",
                            booleanLabel(
                                client.privacy ? client.privacy.doNotTrack : undefined
                            )
                        ) +
                        field(
                            "Incognito hint",
                            booleanLabel(
                                client.privacy
                                    ? client.privacy.incognitoLikely
                                    : undefined
                            )
                        ) +
                        field("Clock skew (ms)", client.clockSkewMs) +
                        field(
                            "WebRTC profile",
                            [
                                client.network && client.network.hostCandidate ? "host" : "",
                                client.network && client.network.srflxCandidate ? "srflx" : "",
                                client.network && client.network.relayCandidate ? "relay" : "",
                            ]
                                .filter(Boolean)
                                .join(", ") || "—"
                        ) +
                        field(
                            "WebRTC hash",
                            client.network ? client.network.webrtcHash : null,
                            { code: true }
                        ) +
                        "</div></div>" +
                        '<div class="vs-group"><strong>Behavior aggregates</strong><div class="vs-grid">' +
                        field(
                            "Typing cadence",
                            typing.keyCount
                                ? String(typing.keyCount) +
                                      " keys, avg " +
                                      String(typing.averageIntervalMs ?? "—") +
                                      " ms"
                                : "—"
                        ) +
                        field(
                            "Typing variance",
                            typing.varianceMs != null
                                ? String(typing.varianceMs) + " ms"
                                : "—"
                        ) +
                        field(
                            "Mouse movement",
                            mouse.moveCount
                                ? String(mouse.moveCount) +
                                      " moves, avg " +
                                      String(mouse.averageSpeed ?? "—")
                                : "—"
                        ) +
                        field(
                            "Mouse hesitation",
                            mouse.hesitationMs != null
                                ? String(mouse.hesitationMs) + " ms"
                                : "—"
                        ) +
                        field(
                            "Scroll profile",
                            scroll.maxDepth != null
                                ? "depth " +
                                      String(scroll.maxDepth) +
                                      ", pauses " +
                                      String(scroll.pauseCount ?? 0)
                                : "—"
                        ) +
                        field(
                            "Click timing",
                            click.count
                                ? String(click.count) +
                                      " clicks, avg " +
                                      String(click.averageIntervalMs ?? "—") +
                                      " ms"
                                : "—"
                        ) +
                        field(
                            "Form order hash",
                            form.focusOrderHash,
                            { code: true }
                        ) +
                        field("Form focus count", form.focusCount) +
                        field("Submit count", form.submitCount) +
                        field(
                            "Text signature",
                            textStyle.signatureHash,
                            { code: true }
                        ) +
                        field("Average word length", textStyle.averageWordLength) +
                        field("Punctuation ratio", textStyle.punctuationRatio) +
                        field("Navigation trail", trail) +
                        field("Navigation hash", navigation.trailHash, { code: true }) +
                        "</div></div>" +
                        '<div class="vs-group"><strong>Marketplace and correlation</strong><div class="vs-grid">' +
                        field("Market signature", market.signatureHash, { code: true }) +
                        field("Category", market.category) +
                        field("Price band", market.priceBand) +
                        field("Role", market.productRole) +
                        field("Referral code", market.referralCode) +
                        field("Invite code", market.inviteCode) +
                        field(
                            "Related account ids",
                            Array.isArray(market.relatedAccountIds)
                                ? market.relatedAccountIds.join(", ")
                                : "—"
                        ) +
                        field("Network reuse", correlations.networkReuseCount) +
                        field("Network users", correlations.networkUserCount) +
                        field("Device reuse", correlations.deviceReuseCount) +
                        field("Device users", correlations.deviceUserCount) +
                        field("Browser reuse", correlations.browserReuseCount) +
                        field("Browser users", correlations.browserUserCount) +
                        field("Workflow reuse", correlations.workflowReuseCount) +
                        field("Market reuse", correlations.marketReuseCount) +
                        "</div></div>" +
                        '<div class="vs-group"><strong>Related events</strong>' +
                        (relatedEvents.length
                            ? '<div class="vs-stack">' +
                              relatedEvents
                                  .map((related) => {
                                      return (
                                          '<div class="vs-tile">' +
                                          '<div class="vs-row vs-row--top">' +
                                          '<div><strong>' +
                                          escapeHtml(
                                              (related.method ? related.method + " " : "") +
                                                  (related.route || "Unknown route")
                                          ) +
                                          '</strong><div class="subtle" style="margin-top:4px;">' +
                                          escapeHtml(
                                              new Date(related.capturedAt).toLocaleString()
                                          ) +
                                          "</div></div>" +
                                          '<span class="status-pill" data-status="' +
                                          (related.blocked ? "Rejected" : "Pending") +
                                          '">' +
                                          escapeHtml(String(related.riskScore || 0)) +
                                          "</span></div>" +
                                          '<div class="subtle" style="margin-top:8px;">' +
                                          escapeHtml(
                                              Array.isArray(related.matches)
                                                  ? related.matches.join(", ")
                                                  : "—"
                                          ) +
                                          "</div></div>"
                                      );
                                  })
                                  .join("") +
                              "</div>"
                            : '<p class="subtle" style="margin-top:10px;">No related events were found for this incident.</p>') +
                        "</div>";
                };

                const renderVinSecIncidents = (data) => {
                    if (!vinSecIncidents) return;
                    const incidents = Array.isArray(data && data.incidents) ? data.incidents : [];
                    if (!incidents.length) {
                        vinSecIncidents.innerHTML =
                            '<p class="subtle">No VinSec incidents have been recorded yet.</p>';
                        renderVinSecDetail(null);
                        return;
                    }

                    vinSecIncidents.innerHTML =
                        '<div class="table-wrapper"><table><thead><tr><th>When</th><th>Request</th><th>Origin</th><th>Score</th><th>Signals</th><th>Check</th></tr></thead><tbody>' +
                        incidents
                            .map((incident) => {
                                const reasonSummary = Array.isArray(incident.reasons)
                                    ? incident.reasons.slice(0, 2)
                                    : [];
                                const extraCount = Array.isArray(incident.reasons)
                                    ? Math.max(0, incident.reasons.length - reasonSummary.length)
                                    : 0;
                                return (
                                    "<tr" +
                                    (incident.id === vinSecSelectedIncidentId
                                        ? ' style="background:rgba(78,205,196,0.06);"'
                                        : "") +
                                    ">" +
                                    "<td>" +
                                    escapeHtml(
                                        new Date(incident.capturedAt).toLocaleString()
                                    ) +
                                    "</td>" +
                                    "<td><strong>" +
                                    escapeHtml(
                                        (incident.method ? incident.method + " " : "") +
                                            (incident.route || "Unknown route")
                                    ) +
                                    '</strong><div class="subtle" style="margin-top:4px;">' +
                                    escapeHtml(incident.source || "request") +
                                    "</div></td>" +
                                    "<td>" +
                                    escapeHtml(formatLocation(incident)) +
                                    "</td>" +
                                    '<td><span class="status-pill" data-status="' +
                                    (incident.blocked
                                        ? "Rejected"
                                        : Number(incident.riskScore || 0) >= 70
                                        ? "Warning"
                                        : "Pending") +
                                    '">' +
                                    escapeHtml(String(incident.riskScore || 0)) +
                                    "</span></td>" +
                                    "<td>" +
                                    (reasonSummary.length
                                        ? reasonSummary
                                              .map((reason) => escapeHtml(reason))
                                              .join(", ") +
                                          (extraCount ? " +" + extraCount : "")
                                        : "—") +
                                    "</td>" +
                                    '<td><button type="button" class="ghost-button" data-vinsec-check data-event-id="' +
                                    escapeHtml(incident.id) +
                                    '">Check</button></td>' +
                                    "</tr>"
                                );
                            })
                            .join("") +
                        "</tbody></table></div>";

                    qsa("[data-vinsec-check]").forEach((button) => {
                        button.addEventListener("click", () => {
                            const eventId = button.getAttribute("data-event-id") || "";
                            if (!eventId) return;
                            vinSecSelectedIncidentId = eventId;
                            renderVinSecIncidents(vinSecOverviewData || data);
                        });
                    });

                    const shouldLoadFirst =
                        !vinSecSelectedIncidentId ||
                        !incidents.some((incident) => incident.id === vinSecSelectedIncidentId);
                    if (shouldLoadFirst) {
                        vinSecSelectedIncidentId = incidents[0].id || "";
                    }
                    if (vinSecSelectedIncidentId) {
                        loadVinSecIncident(vinSecSelectedIncidentId);
                    }
                };

                const loadVinSecIncident = async (eventId) => {
                    if (!vinSecDetail || !eventId) return;
                    vinSecDetail.setAttribute("aria-busy", "true");
                    vinSecDetail.innerHTML =
                        '<div class="staff-loading-skeleton u-grid-10" aria-label="Loading incident details"><span></span><span></span><span></span></div>';
                    try {
                        const resp = await fetch(
                            "/api/staff/vinsec/event?id=" +
                                encodeURIComponent(eventId)
                        );
                        const data = await resp.json().catch(() => null);
                        if (!resp.ok || !data || !data.success || !data.event) {
                            throw new Error(
                                (data && data.error) ||
                                    "Unable to load VinSec incident."
                            );
                        }
                        renderVinSecDetail(data.event);
                    } catch (error) {
                        vinSecDetail.innerHTML =
                            '<p class="subtle vs-error">' +
                            escapeHtml(
                                error && error.message
                                    ? error.message
                                    : "Unable to load VinSec incident."
                            ) +
                            "</p>";
                    } finally {
                        vinSecDetail.setAttribute("aria-busy", "false");
                    }
                };

                const loadVinSecOverview = async () => {
                    if (!vinSecSummary && !vinSecMap && !vinSecIncidents) return;
                    try {
                        const resp = await fetch("/api/staff/vinsec/overview");
                        const data = await resp.json().catch(() => null);
                        if (!resp.ok || !data || !data.success) {
                            throw new Error(
                                (data && data.error) || "Unable to load VinSec overview."
                            );
                        }
                        vinSecOverviewData = data;
                        renderVinSecSummary(data);
                        await renderVinSecMap(data);
                        renderVinSecClusters(data);
                        renderVinSecIncidents(data);
                    } catch (error) {
                        const message = escapeHtml(
                            error && error.message ? error.message : "Unable to load VinSec overview."
                        );
                        if (vinSecSummary) {
                            vinSecSummary.innerHTML =
                                '<article class="card"><strong style="color:#ff5c5c;">' +
                                message +
                                "</strong></article>";
                        }
                        if (vinSecMap) {
                            vinSecMap.innerHTML =
                                '<p class="subtle vs-error">' +
                                message +
                                "</p>";
                        }
                        if (vinSecClusters) {
                            vinSecClusters.innerHTML =
                                '<p class="subtle vs-error">' +
                                message +
                                "</p>";
                        }
                        if (vinSecIncidents) {
                            vinSecIncidents.innerHTML =
                                '<p class="subtle vs-error">' +
                                message +
                                "</p>";
                        }
                        if (vinSecDetail) {
                            vinSecDetail.innerHTML =
                                '<p class="subtle vs-error">' +
                                message +
                                "</p>";
                        }
                    }
                };

                const renderKeywordSummary = () => {
                    if (!keywordSummary) return;
                    if (!keywordRules.length) {
                        keywordSummary.innerHTML = '<span class="subtle">No keywords configured.</span>';
                        return;
                    }
                    keywordSummary.innerHTML = keywordRules
                        .map(
                            (rule) =>
                                '<span class="status-pill" data-status="Pending">' +
                                escapeHtml(rule.term || "") +
                                " - " +
                                escapeHtml(rule.rating || 1) +
                                "/5</span>"
                        )
                        .join(" ");
                };

                const renderKeywords = () => {
                    if (!keywordRows) return;
                    keywordRows.innerHTML = "";
                    keywordRules.forEach((rule, idx) => {
                        const row = document.createElement("div");
                        row.className = "keyword-row";
                        row.setAttribute("data-keyword-row", String(idx));
                        row.innerHTML =
                            '<input type="text" data-term placeholder="keyword" value="' +
                            escapeHtml(rule.term || "") +
                            '" />' +
                            '<input type="number" data-rating min="1" max="5" value="' +
                            escapeHtml(rule.rating || 1) +
                            '" />' +
                            '<button type="button" class="ghost-button" data-remove>Remove</button>';
                        const remove = row.querySelector("[data-remove]");
                        if (remove) {
                            remove.addEventListener("click", function () {
                                keywordRules.splice(idx, 1);
                                renderKeywords();
                            });
                        }
                        keywordRows.appendChild(row);
                    });
                    renderKeywordSummary();
                };

                const renderSignals = (payload) => {
                    const signals = (payload && payload.signals) || [];
                    if (!resultsRoot) return;
                    if (!signals.length) {
                        resultsRoot.innerHTML = '<p class="subtle">No signals found.</p>';
                        return;
                    }
                    const cards = signals
                        .slice(0, 12)
                        .map(function (signal) {
                            const keywords = signal.keywordHits && signal.keywordHits.length
                                ? signal.keywordHits
                                      .map(function (hit) {
                                          return (
                                              '<span class="status-pill" data-status="Pending">' +
                                              escapeHtml(hit.term) +
                                              " (" +
                                              escapeHtml(hit.rating) +
                                              ")</span>"
                                          );
                                      })
                                      .join(" ")
                                : '<span class="subtle">No keyword hits</span>';
                            const label =
                                signal.label ||
                                (signal.subjectIds && signal.subjectIds[0]) ||
                                signal.type;
                            const ts = signal.timestamp ? new Date(signal.timestamp).toLocaleString() : "";
                            const link = signal.link
                                ? '<div class="subtle"><a href="' +
                                  escapeHtml(signal.link) +
                                  '" target="_blank" rel="noopener">Open source</a></div>'
                                : "";
                            return (
                                '<article class="card signal-card">' +
                                '<header class="signal-card__header">' +
                                '<span class="status-pill" data-status="' +
                                (typeTone[signal.type] || "Pending") +
                                '">' +
                                escapeHtml(String(signal.type || "").toUpperCase()) +
                                "</span>" +
                                '<span class="subtle">' +
                                escapeHtml(ts) +
                                "</span>" +
                                "</header>" +
                                '<h4 class="vs-heading">' +
                                escapeHtml(label) +
                                "</h4>" +
                                '<p style="margin:0 0 8px;color:rgba(242,242,242,0.74);line-height:1.4;">' +
                                escapeHtml(
                                    signal.summary && signal.summary.length > 220
                                        ? signal.summary.slice(0, 217) + "…"
                                        : signal.summary || "No details"
                                ) +
                                "</p>" +
                                '<div class="signal-card__meta">' +
                                '<div class="subtle">Subjects: ' +
                                (signal.subjectIds && signal.subjectIds.length
                                    ? signal.subjectIds
                                          .map((id) => "<code>" + escapeHtml(id) + "</code>")
                                          .join(" ")
                                    : "N/A") +
                                "</div>" +
                                '<div class="signal-keywords">' +
                                keywords +
                                "</div>" +
                                link +
                                "</div>" +
                                "</article>"
                            );
                        })
                        .join("");
                    resultsRoot.innerHTML = '<div class="signal-grid">' + cards + "</div>";
                };

                const renderMessageList = (messages, empty) => {
                    if (!messages || !messages.length) return '<p class="subtle">' + empty + "</p>";
                    const rows = messages
                        .map(function (msg) {
                            const ts = msg.deleted ? msg.deletedAt || msg.createdAt : msg.createdAt;
                            const stamp = ts ? new Date(ts).toLocaleString() : "";
                            const keywords =
                                msg.keywords && msg.keywords.length
                                    ? msg.keywords
                                          .map(
                                              (kw) =>
                                                  '<span class="status-pill" data-status="Pending">' +
                                                  escapeHtml(kw) +
                                                  "</span>"
                                          )
                                          .join(" ")
                                    : "";
                            const jump = msg.jumpUrl
                                ? '<a href="' +
                                  escapeHtml(msg.jumpUrl) +
                                  '" target="_blank" rel="noopener">Open</a>'
                                : "";
                            return (
                                "<tr><td>" +
                                (msg.deleted ? "Deleted" : "Live") +
                                "</td><td>" +
                                escapeHtml(msg.content || "") +
                                "</td><td>" +
                                escapeHtml(stamp) +
                                "</td><td>" +
                                (keywords || "—") +
                                "</td><td>" +
                                (jump || "—") +
                                "</td></tr>"
                            );
                        })
                        .join("");
                    return (
                        '<div class="table-wrapper"><table><thead><tr><th>Status</th><th>Message</th><th>Timestamp</th><th>Keywords</th><th>Jump</th></tr></thead><tbody>' +
                        rows +
                        "</tbody></table></div>"
                    );
                };

                const renderUserbaseResults = (payload) => {
                    if (!userbaseResults) return;
                    if (!payload || payload.success === false) {
                        userbaseResults.innerHTML =
                            '<p class="subtle vs-error">' +
                            escapeHtml(payload?.error || "No user found.") +
                            "</p>";
                        return;
                    }

                    const user = payload.user || {};
                    const infractions = (payload.infractions && payload.infractions.entries) || [];
                    const flagged = payload.flaggedMessages || [];
                    const deleted = flagged.filter((m) => m.deleted);
                    const active = flagged.filter((m) => !m.deleted);
                    const ledger = payload.ledger || [];
                    const identities = payload.identitySnapshots || [];
                    const suggestions = payload.suggestions || [];
                    const profile = payload.profile || null;
                    const guildSnapshots = Array.isArray(payload.guildSnapshots)
                        ? payload.guildSnapshots
                        : [];
                    const portfolios = Array.isArray(payload.portfolios)
                        ? payload.portfolios
                        : [];
                    const sellerLicense = payload.sellerLicense || null;
                    const skillApplications = Array.isArray(payload.skillApplications)
                        ? payload.skillApplications
                        : [];
                    const canRevoke = Boolean(payload.canRevoke);
                    const marketplaceStats = payload.marketplaceStats || {};
                    const vouchStats = payload.vouchStats || {};
                    const middlemanStats = payload.middlemanStats || {};
                    const usernameHistory = identities
                        .map((snap) => snap.username)
                        .filter((val, idx, arr) => val && arr.indexOf(val) === idx);
                    const avatarHistory = identities
                        .map((snap) => snap.avatarUrl)
                        .filter((val, idx, arr) => val && arr.indexOf(val) === idx);
                    const formatStamp = (value) =>
                        value ? new Date(value).toLocaleString() : "—";
                    const primaryAvatar = avatarHistory[0] || "";
                    const avatarFallback = String(
                        user.username || user.discordId || "?"
                    )
                        .trim()
                        .slice(0, 1)
                        .toUpperCase();
                    const primaryAvatarMarkup = primaryAvatar
                        ? '<span class="userbase-avatar"><img src="' +
                          escapeHtml(primaryAvatar) +
                          '" alt="avatar" /></span>'
                        : '<span class="userbase-avatar userbase-avatar--fallback">' +
                          escapeHtml(avatarFallback) +
                          "</span>";

                    const infractionsBlock = infractions.length
                        ? '<div class="table-wrapper"><table><thead><tr><th>Type</th><th>Reason</th><th>Issued</th></tr></thead><tbody>' +
                          infractions
                              .map((inf) => {
                                  const ts = inf.issuedTimestamp
                                      ? new Date(inf.issuedTimestamp).toLocaleString()
                                      : "";
                                  const reason =
                                      inf.infractionReason && inf.infractionReason.length > 160
                                          ? inf.infractionReason.slice(0, 157) + "…"
                                          : inf.infractionReason || "No reason provided.";
                                  return (
                                      "<tr><td>" +
                                      escapeHtml(inf.infractionType || "INFRACTION") +
                                      "</td><td>" +
                                      escapeHtml(reason) +
                                      "</td><td>" +
                                      escapeHtml(ts) +
                                      "</td></tr>"
                                  );
                              })
                              .join("") +
                          "</tbody></table></div>"
                        : '<p class="subtle">No infractions found.</p>';

                    const ledgerBlock = ledger.length
                        ? '<div class="card-grid">' +
                          ledger
                              .map((entry) => {
                                  const type = entry.source === "banlog" ? "Banlog" : "Scamlog";
                                  const reason =
                                      entry.reason && entry.reason.length > 160
                                          ? entry.reason.slice(0, 157) + "…"
                                          : entry.reason || "No details.";
                                  const link = entry.link
                                      ? '<p class="subtle" style="margin:0;"><a href="' +
                                        escapeHtml(entry.link) +
                                        '" target="_blank" rel="noopener">Open source</a></p>'
                                      : "";
                                  return (
                                      '<article class="card"><h4 style="margin:0 0 6px;">' +
                                      escapeHtml(type + " - #" + entry.id) +
                                      '</h4><p class="subtle" style="margin:0 0 6px;">' +
                                      escapeHtml(entry.guilds?.join(", ") || "Network-wide") +
                                      '</p><p class="subtle" style="margin:0 0 8px;">' +
                                      escapeHtml(reason) +
                                      "</p>" +
                                      link +
                                      "</article>"
                                  );
                              })
                              .join("") +
                          "</div>"
                        : '<p class="subtle">No scamlog/banlog matches.</p>';

                    const altBlock = payload.altRestricted
                        ? '<p class="subtle">Alt account data is restricted to HPR/admins.</p>'
                        : payload.altAccounts && payload.altAccounts.length
                        ? '<ul class="subtle">' +
                          payload.altAccounts
                              .map(
                                  (alt) =>
                                      "<li><code>" +
                                      escapeHtml(alt.discordId || "") +
                                      "</code> - Roblox: " +
                                      (alt.robloxId
                                          ? "<code>" + escapeHtml(alt.robloxId) + "</code>"
                                          : "N/A") +
                                      "</li>"
                              )
                              .join("") +
                          "</ul>"
                        : '<p class="subtle">No alt accounts detected.</p>';

                    const identityBlock =
                        '<div class="card"><h4 style="margin:0 0 6px;">Identity history</h4><p class="subtle" style="margin:0 0 6px;">Usernames:</p>' +
                        (usernameHistory.length
                            ? '<p class="subtle" style="margin:0 0 8px;">' +
                              usernameHistory
                                  .map((name) => "<code>" + escapeHtml(name) + "</code>")
                                  .join(" ") +
                              "</p>"
                            : '<p class="subtle" style="margin:0 0 8px;">No username history.</p>') +
                        '<p class="subtle" style="margin:0 0 6px;">Profile pictures:</p>' +
                        (avatarHistory.length
                            ? '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
                              avatarHistory
                                  .map(
                                      (url) =>
                                          '<a href="' +
                                          escapeHtml(url) +
                                          '" target="_blank" rel="noopener"><img src="' +
                                          escapeHtml(url) +
                                          '" alt="avatar" style="width:32px;height:32px;border-radius:var(--ds-radius-sm, 3px);object-fit:cover;border:1px solid rgba(255,255,255,0.1);" /></a>'
                                  )
                                  .join("") +
                              "</div>"
                            : '<p class="subtle" style="margin:0 0 8px;">No avatar history.</p>') +
                        "</div>";

                    const profileBlock = profile
                        ? '<div class="card"><h4 style="margin:0 0 10px;">Background profile</h4>' +
                          '<div class="detail-grid">' +
                          '<div class="detail-item"><span>Premium</span><strong>' +
                          escapeHtml(
                              profile.premiumAccess
                                  ? (profile.premiumTier || "premium") +
                                        (profile.premiumExpiresAt
                                            ? " - expires " + formatStamp(profile.premiumExpiresAt)
                                            : "")
                                  : "No"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Hype mode</span><strong>' +
                          escapeHtml(profile.hypeModeEnabled ? "Enabled" : "Disabled") +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Vinyls</span><strong>' +
                          escapeHtml(
                              profile.balances
                                  ? String(profile.balances.vinyls ?? 0)
                                  : "0"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>VinTokens</span><strong>' +
                          escapeHtml(
                              profile.balances
                                  ? String(profile.balances.vinTokens ?? 0)
                                  : "0"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Asset USD</span><strong>' +
                          escapeHtml(
                              profile.balances
                                  ? String(profile.balances.assetsUsd ?? 0)
                                  : "0"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Alt detection</span><strong>' +
                          escapeHtml(
                              profile.altDetectionStatus
                                  ? profile.altDetectionStatus +
                                        (profile.altDetectionHandledAt
                                            ? " - " +
                                              formatStamp(profile.altDetectionHandledAt)
                                            : "")
                                        + (profile.altDetectionHandledBy
                                            ? " - " + profile.altDetectionHandledBy
                                            : "")
                                  : "None"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Marketplace mute</span><strong>' +
                          escapeHtml(
                              profile.marketplaceMuteUntil
                                  ? "Until " +
                                        formatStamp(profile.marketplaceMuteUntil) +
                                        (profile.marketplaceMuteReason
                                            ? " - " + profile.marketplaceMuteReason
                                            : "")
                                        + (profile.marketplaceMuteById
                                            ? " - by " + profile.marketplaceMuteById
                                            : "")
                                  : "None"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Portfolio mute</span><strong>' +
                          escapeHtml(
                              profile.portfolioMuteUntil
                                  ? "Until " +
                                        formatStamp(profile.portfolioMuteUntil) +
                                        (profile.portfolioMuteReason
                                            ? " - " + profile.portfolioMuteReason
                                            : "")
                                        + (profile.portfolioMuteById
                                            ? " - by " + profile.portfolioMuteById
                                            : "")
                                  : "None"
                          ) +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Marketplace terms</span><strong>' +
                          escapeHtml(
                              profile.marketplaceTermsAcceptedAt
                                  ? formatStamp(profile.marketplaceTermsAcceptedAt)
                                  : "Not accepted"
                          ) +
                          "</strong></div>" +
                          "</div></div>"
                        : '<div class="card"><h4 style="margin:0 0 6px;">Background profile</h4><p class="subtle">No profile record found.</p></div>';

                    const sensitiveBlock = payload.canSeeSensitive
                        ? '<div class="card"><h4 style="margin:0 0 10px;">Sensitive identifiers</h4>' +
                          '<div class="detail-grid">' +
                          '<div class="detail-item"><span>IP address</span><strong>' +
                          (profile && profile.ipAddress
                              ? "<code>" + escapeHtml(profile.ipAddress) + "</code>"
                              : "—") +
                          "</strong></div>" +
                          '<div class="detail-item"><span>Previous IPs</span><strong>' +
                          (profile &&
                          profile.previousIpAddresses &&
                          profile.previousIpAddresses.length
                              ? profile.previousIpAddresses
                                    .slice(0, 4)
                                    .map((ip) => "<code>" + escapeHtml(ip) + "</code>")
                                    .join(" ")
                              : "—") +
                          "</strong></div>" +
                          '<div class="detail-item"><span>User agent hash</span><strong>' +
                          (profile && profile.userAgentHash
                              ? "<code>" + escapeHtml(profile.userAgentHash) + "</code>"
                              : "—") +
                          "</strong></div>" +
                          "</div></div>"
                        : '<div class="card"><h4 style="margin:0 0 6px;">Sensitive identifiers</h4><p class="subtle">Restricted to HPR/admins.</p></div>';

                    const marketplaceBlock =
                        '<div class="card"><h4 style="margin:0 0 10px;">Marketplace activity</h4>' +
                        '<div class="detail-grid">' +
                        '<div class="detail-item"><span>Listings</span><strong>' +
                        escapeHtml(String(marketplaceStats.listingCount ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Listings pending</span><strong>' +
                        escapeHtml(String(marketplaceStats.listingPending ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Purchases</span><strong>' +
                        escapeHtml(String(marketplaceStats.purchases ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Purchase disputes</span><strong>' +
                        escapeHtml(String(marketplaceStats.purchaseDisputes ?? 0)) +
                        "</strong></div>" +
                        "</div></div>";

                    const vouchBlock =
                        '<div class="card"><h4 style="margin:0 0 10px;">Vouch activity</h4>' +
                        '<div class="detail-grid">' +
                        '<div class="detail-item"><span>Vouches given</span><strong>' +
                        escapeHtml(String(vouchStats.given ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Vouches received</span><strong>' +
                        escapeHtml(String(vouchStats.received ?? 0)) +
                        "</strong></div>" +
                        "</div></div>";

                    const middlemanBlock =
                        '<div class="card"><h4 style="margin:0 0 10px;">Protected deals</h4>' +
                        '<div class="detail-grid">' +
                        '<div class="detail-item"><span>Requester</span><strong>' +
                        escapeHtml(String(middlemanStats.requester ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Client</span><strong>' +
                        escapeHtml(String(middlemanStats.client ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Developer</span><strong>' +
                        escapeHtml(String(middlemanStats.developer ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Dispute staff</span><strong>' +
                        escapeHtml(String(middlemanStats.middleman ?? 0)) +
                        "</strong></div>" +
                        '<div class="detail-item"><span>Open cases</span><strong>' +
                        escapeHtml(String(middlemanStats.open ?? 0)) +
                        "</strong></div>" +
                        "</div></div>";

                    const uniqueGuilds = [];
                    const seenGuilds = new Set();
                    guildSnapshots.forEach((snap) => {
                        if (!snap || !snap.guildId || seenGuilds.has(snap.guildId)) return;
                        seenGuilds.add(snap.guildId);
                        uniqueGuilds.push(snap);
                    });
                    const guildBlock =
                        '<div class="card"><h4 style="margin:0 0 10px;">Guild footprint</h4>' +
                        (uniqueGuilds.length
                            ? '<ul class="detail-list">' +
                              uniqueGuilds
                                  .map(
                                      (snap) =>
                                          "<li><code>" +
                                          escapeHtml(snap.guildId) +
                                          "</code> - " +
                                          escapeHtml(formatStamp(snap.takenAt)) +
                                          (snap.roles && snap.roles.length
                                              ? " - " +
                                                escapeHtml(String(snap.roles.length)) +
                                                " roles"
                                              : "") +
                                          "</li>"
                                  )
                                  .join("") +
                              "</ul>"
                            : '<p class="subtle">No guild snapshots recorded.</p>') +
                        "</div>";

                    const portfolioBlock =
                        '<div class="card"><h4 style="margin:0 0 10px;">Portfolio activity</h4>' +
                        (portfolios.length
                            ? '<ul class="detail-list">' +
                              portfolios
                                  .map(
                                      (entry) =>
                                          "<li><a href=\"/portfolios/" +
                                          escapeHtml(entry.slug) +
                                          "\" class=\"ghost-link\">" +
                                          escapeHtml(entry.title || "Untitled portfolio") +
                                          "</a> - " +
                                          escapeHtml(entry.status || "Unknown") +
                                          " - " +
                                          escapeHtml(formatStamp(entry.createdAt)) +
                                          "</li>"
                                  )
                                  .join("") +
                              "</ul>"
                            : '<p class="subtle">No portfolio submissions found.</p>') +
                        "</div>";

                    const approvedSkills = skillApplications.filter((app) => {
                        const status = String(app.status || "").toLowerCase();
                        return status === "approved";
                    });
                    const skillRoleList = approvedSkills.length
                        ? '<ul class="detail-list">' +
                          approvedSkills
                              .map((app) => {
                                  const label = app.skillLabel || app.skillKey || "Skill role";
                                  const approvedAt = app.approvedAt || app.updatedAt;
                                  const approvedStamp = approvedAt
                                      ? " - " + escapeHtml(formatStamp(approvedAt))
                                      : "";
                                  const revokeButton =
                                      canRevoke
                                          ? ' <button class="ghost-button danger" data-revoke-skill data-user="' +
                                            escapeHtml(user.discordId || "") +
                                            '" data-skill="' +
                                            escapeHtml(app.skillKey || "") +
                                            '">Revoke</button>'
                                          : "";
                                  return (
                                      "<li><strong>" +
                                      escapeHtml(label) +
                                      "</strong>" +
                                      approvedStamp +
                                      revokeButton +
                                      "</li>"
                                  );
                              })
                              .join("") +
                          "</ul>"
                        : '<p class="subtle">No approved skill roles found.</p>';

                    const licenseStatus = sellerLicense?.status
                        ? String(sellerLicense.status)
                        : "None";
                    const licenseTier = sellerLicense?.tier ? " (" + sellerLicense.tier + ")" : "";
                    const revokeLicenseButton =
                        canRevoke && sellerLicense?.status === "APPROVED"
                            ? '<button class="ghost-button danger" data-revoke-license data-user="' +
                              escapeHtml(user.discordId || "") +
                              '">Revoke license</button>'
                            : "";
                    const applicationsBlock =
                        '<div class="card" data-apps-panel data-target-id="' +
                        escapeHtml(user.discordId || "") +
                        '">' +
                        '<h4 style="margin:0 0 10px;">Applications & licenses</h4>' +
                        '<div class="detail-grid" style="margin-bottom:10px;">' +
                        '<div class="detail-item"><span>Seller license</span><strong>' +
                        escapeHtml(licenseStatus + licenseTier) +
                        "</strong></div>" +
                        "</div>" +
                        (revokeLicenseButton
                            ? '<div style="margin-bottom:10px;">' + revokeLicenseButton + "</div>"
                            : "") +
                        '<div><strong>Approved skill roles</strong></div>' +
                        skillRoleList +
                        '<p class="form-status" data-apps-status style="display:none;margin-top:8px;"></p>' +
                        "</div>";

                    const suggestionBlock =
                        suggestions && suggestions.length
                            ? '<div class="card"><h4 style="margin:0 0 6px;">Other matches</h4><ul class="subtle">' +
                              suggestions
                                  .map(
                                      (s) =>
                                          "<li><code>" +
                                          escapeHtml(s.discordId || "") +
                                          "</code> - Roblox: " +
                                          (s.robloxId
                                              ? "<code>" + escapeHtml(s.robloxId) + "</code>"
                                              : "N/A") +
                                          "</li>"
                                  )
                                  .join("") +
                              "</ul></div>"
                            : "";

                    const moderationBlock =
                        '<div class="card" data-mute-panel data-target-id="' +
                        escapeHtml(user.discordId || "") +
                        '">' +
                        '<h4 style="margin:0 0 6px;">Moderation</h4>' +
                        '<p class="subtle" style="margin:0 0 8px;">Mute this account or all detected alts across the guilds you staff.</p>' +
                        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
                        '<input type="text" data-mute-duration value="12h" placeholder="Length (e.g. 30m, 6h, 2d, perm)" style="flex:1;min-width:180px;" />' +
                        '<input type="text" data-mute-reason placeholder="Reason (required)" style="flex:1;min-width:200px;" />' +
                        "</div>" +
                        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
                        '<button type="button" class="ghost-button" data-mute-button data-scope="single">Mute</button>' +
                        '<button type="button" class="ghost-button danger" data-mute-button data-scope="alts">Mute all accounts (check alts)</button>' +
                        '<p class="form-status" data-mute-status style="display:none;margin:0 0 0 8px;"></p>' +
                        "</div>" +
                        '<p class="subtle" style="margin:8px 0 0;">Permanent mutes are capped at the Discord timeout limit.</p>' +
                        "</div>";

                    userbaseResults.innerHTML =
                        '<div class="card-grid" style="margin-top:12px;">' +
                        '<div class="card"><div class="userbase-hero">' +
                        primaryAvatarMarkup +
                        '<div><h4 style="margin:0 0 6px;">User base</h4><p class="subtle" style="margin:0 0 12px;">Discord ID: <code>' +
                        escapeHtml(user.discordId || "unknown") +
                        "</code></p><p style=\"margin:0 0 6px;\">Username: <strong>" +
                        escapeHtml(user.username || "Unknown") +
                        '</strong></p><p style="margin:0 0 6px;">Roblox ID: ' +
                        (user.robloxId ? "<code>" + escapeHtml(user.robloxId) + "</code>" : "N/A") +
                        '</p><p style="margin:0 0 6px;">Previous usernames (Roblox): ' +
                        (user.previousRobloxIds && user.previousRobloxIds.length
                            ? user.previousRobloxIds
                                  .map((id) => "<code>" + escapeHtml(id) + "</code>")
                                  .join(" ")
                            : "None recorded") +
                        '</p><p class="subtle" style="margin:0;">' +
                        (user.profileFound
                            ? "Profile found in database."
                            : "No profile on record; showing live lookups.") +
                        "</p></div></div></div>" +
                        identityBlock +
                        profileBlock +
                        marketplaceBlock +
                        vouchBlock +
                        middlemanBlock +
                        guildBlock +
                        portfolioBlock +
                        applicationsBlock +
                        sensitiveBlock +
                        suggestionBlock +
                        '<div class="card"><h4 style="margin:0 0 6px;">Infractions</h4><p class="subtle" style="margin:0 0 8px;">Total: ' +
                        escapeHtml(payload.infractions?.total ?? infractions.length) +
                        "</p>" +
                        infractionsBlock +
                        "</div>" +
                        '<div class="card"><h4 style="margin:0 0 6px;">Alt accounts</h4>' +
                        altBlock +
                        "</div>" +
                        moderationBlock +
                        "</div>" +
                        '<section class="panel" style="margin-top:12px;"><h4 style="margin-top:0;">Flagged messages</h4>' +
                        renderMessageList(active, "No flagged messages yet.") +
                        "</section>" +
                        '<section class="panel"><h4 style="margin-top:0;">Deleted messages</h4>' +
                        renderMessageList(deleted, "No deleted messages captured.") +
                        "</section>" +
                        '<section class="panel"><h4 style="margin-top:0;">Scamlog & Banlog</h4>' +
                        ledgerBlock +
                        "</section>";

                    const bindMuteActions = () => {
                        const panel = userbaseResults.querySelector("[data-mute-panel]");
                        if (!panel) return;
                        const durationInput = panel.querySelector("[data-mute-duration]");
                        const reasonInput = panel.querySelector("[data-mute-reason]");
                        const statusNode = panel.querySelector("[data-mute-status]");
                        const buttons = panel.querySelectorAll("[data-mute-button]");
                        const targetId = panel.getAttribute("data-target-id");

                        const setMuteStatus = (message, tone = "info") => {
                            if (!statusNode) return;
                            if (!message) {
                                statusNode.style.display = "none";
                                return;
                            }
                            statusNode.textContent = message;
                            statusNode.style.display = "block";
                            statusNode.style.color =
                                tone === "error"
                                    ? "#ff5c5c"
                                    : tone === "success"
                                    ? "#16f59b"
                                    : "#c5c7ce";
                        };

                        const toggleButtons = (disabled) => {
                            buttons.forEach((btn) => {
                                if (disabled) {
                                    btn.setAttribute("disabled", "true");
                                } else {
                                    btn.removeAttribute("disabled");
                                }
                            });
                        };

                        const sendMute = async (scope) => {
                            if (!targetId) {
                                setMuteStatus("No Discord ID available for mute.", "error");
                                return;
                            }
                            const reason =
                                reasonInput && "value" in reasonInput
                                    ? String(reasonInput.value || "").trim()
                                    : "";
                            if (!reason.length) {
                                setMuteStatus("Add a reason before muting.", "error");
                                return;
                            }
                            const duration =
                                durationInput && "value" in durationInput
                                    ? String(durationInput.value || "").trim()
                                    : "";

                            setMuteStatus("Applying mute...", "info");
                            toggleButtons(true);
                            try {
                                const resp = await fetch("/api/staff/moderation/mute", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                        targetId,
                                        reason,
                                        duration: duration || undefined,
                                        includeAlts: scope === "alts",
                                    }),
                                });
                                const data = await resp.json().catch(() => null);
                                if (!resp.ok || !data?.success) {
                                    throw new Error(data?.error || "Mute failed.");
                                }
                                const mutedAccounts = Array.isArray(data.results)
                                    ? data.results.filter((entry) => entry.status === "muted").length
                                    : 0;
                                const mutedGuilds = Array.isArray(data.results)
                                    ? data.results.reduce((sum, entry) => {
                                          const guilds = Array.isArray(entry.guilds)
                                              ? entry.guilds.filter((g) => g.status === "muted").length
                                              : 0;
                                          return sum + guilds;
                                      }, 0)
                                    : 0;
                                const warningText =
                                    Array.isArray(data.warnings) && data.warnings.length
                                        ? " " + data.warnings.join(" ")
                                        : "";
                                const message =
                                    data.message ||
                                    "Mute applied. Accounts: " +
                                        mutedAccounts +
                                        ", guild mutes: " +
                                        mutedGuilds +
                                        ".";
                                setMuteStatus(message + warningText, "success");
                            } catch (error) {
                                setMuteStatus(
                                    error && error.message ? error.message : "Failed to apply mute.",
                                    "error"
                                );
                            } finally {
                                toggleButtons(false);
                            }
                        };

                        buttons.forEach((btn) => {
                            const scope = btn.getAttribute("data-scope") || "single";
                            btn.addEventListener("click", function () {
                                sendMute(scope === "alts" ? "alts" : "single");
                            });
                        });
                    };

                    const bindApplicationsActions = () => {
                        const panel = userbaseResults.querySelector("[data-apps-panel]");
                        if (!panel) return;
                        const statusNode = panel.querySelector("[data-apps-status]");
                        const revokeSkillButtons = panel.querySelectorAll("[data-revoke-skill]");
                        const revokeLicenseButton = panel.querySelector("[data-revoke-license]");

                        const setStatus = (message, tone = "info") => {
                            if (!statusNode) return;
                            if (!message) {
                                statusNode.style.display = "none";
                                return;
                            }
                            statusNode.textContent = message;
                            statusNode.style.display = "block";
                            statusNode.style.color =
                                tone === "error"
                                    ? "#ff5c5c"
                                    : tone === "success"
                                    ? "#16f59b"
                                    : "#c5c7ce";
                        };

                        const toggleButtons = (disabled) => {
                            revokeSkillButtons.forEach((btn) => {
                                if (disabled) {
                                    btn.setAttribute("disabled", "true");
                                } else {
                                    btn.removeAttribute("disabled");
                                }
                            });
                            if (revokeLicenseButton) {
                                if (disabled) {
                                    revokeLicenseButton.setAttribute("disabled", "true");
                                } else {
                                    revokeLicenseButton.removeAttribute("disabled");
                                }
                            }
                        };

                        const revokeSkillRole = async (userId, skillKey) => {
                            const reason =
                                (await window.VinDialog.prompt({
                                    title: "Revoke skill role",
                                    label: "Reason for revoking this skill role (required):",
                                    multiline: true,
                                    confirmLabel: "Revoke",
                                })) || "";
                            if (!reason.trim().length) {
                                setStatus("A reason is required to revoke a skill role.", "error");
                                return;
                            }
                            setStatus("Revoking skill role...", "info");
                            toggleButtons(true);
                            try {
                                const resp = await fetch("/api/staff/skills/revoke", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ userId, skillKey, reason }),
                                });
                                const data = await resp.json().catch(() => null);
                                if (!resp.ok || !data?.success) {
                                    throw new Error(data?.error || "Failed to revoke skill role.");
                                }
                                setStatus("Skill role revoked.", "success");
                            } catch (error) {
                                setStatus(
                                    error && error.message ? error.message : "Failed to revoke skill role.",
                                    "error"
                                );
                            } finally {
                                toggleButtons(false);
                            }
                        };

                        const revokeSellerLicense = async (userId) => {
                            const reason =
                                (await window.VinDialog.prompt({
                                    title: "Revoke seller license",
                                    label: "Reason for revoking the seller license (required):",
                                    multiline: true,
                                    confirmLabel: "Revoke",
                                })) || "";
                            if (!reason.trim().length) {
                                setStatus("A reason is required to revoke a seller license.", "error");
                                return;
                            }
                            setStatus("Revoking seller license...", "info");
                            toggleButtons(true);
                            try {
                                const resp = await fetch(
                                    "/api/staff/assets/licenses/" + encodeURIComponent(userId),
                                    {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ status: "REVOKED", notes: reason }),
                                    }
                                );
                                const data = await resp.json().catch(() => null);
                                if (!resp.ok || !data?.success) {
                                    throw new Error(data?.error || "Failed to revoke seller license.");
                                }
                                setStatus("Seller license revoked.", "success");
                            } catch (error) {
                                setStatus(
                                    error && error.message ? error.message : "Failed to revoke seller license.",
                                    "error"
                                );
                            } finally {
                                toggleButtons(false);
                            }
                        };

                        revokeSkillButtons.forEach((btn) => {
                            btn.addEventListener("click", () => {
                                const userId = btn.getAttribute("data-user");
                                const skillKey = btn.getAttribute("data-skill");
                                if (!userId || !skillKey) return;
                                revokeSkillRole(userId, skillKey);
                            });
                        });

                        if (revokeLicenseButton) {
                            revokeLicenseButton.addEventListener("click", () => {
                                const userId = revokeLicenseButton.getAttribute("data-user");
                                if (!userId) return;
                                revokeSellerLicense(userId);
                            });
                        }
                    };

                    bindMuteActions();
                    bindApplicationsActions();
                };

                const setStatus = (message, success = true) => {
                    if (!keywordStatus) return;
                    keywordStatus.textContent = message;
                    keywordStatus.style.display = "block";
                    keywordStatus.style.color = success ? "#16f59b" : "#ff5c5c";
                };

                const loadBehavior = async (query) => {
                    if (!resultsRoot) return;
                    resultsRoot.innerHTML = '<p class="subtle">Scanning behavior signals…</p>';
                    try {
                        const resp = await fetch(
                            "/api/staff/behavior?q=" + encodeURIComponent(query || "")
                        );
                        const data = await resp.json().catch(() => null);
                        if (!resp.ok || !data || !data.success) {
                            throw new Error((data && data.error) || "Unable to search behavior signals.");
                        }
                        keywordRules = data.keywords || keywordRules;
                        renderKeywords();
                        renderSignals(data);
                    } catch (error) {
                        resultsRoot.innerHTML =
                            '<p class="subtle vs-error">' +
                            escapeHtml(error && error.message ? error.message : String(error || "")) +
                            "</p>";
                    }
                };

                if (behaviorForm) {
                    behaviorForm.addEventListener("submit", function (e) {
                        e.preventDefault();
                        loadBehavior(behaviorInput && behaviorInput.value ? behaviorInput.value : "");
                    });
                }

                if (userbaseForm) {
                    userbaseForm.addEventListener("submit", async function (e) {
                        e.preventDefault();
                        if (!userbaseResults) return;
                        const field = userbaseForm.querySelector('input[name="q"]');
                        const value = field && field.value ? field.value.trim() : "";
                        if (!value.length) {
                            userbaseResults.innerHTML =
                                '<p class="subtle vs-error">Enter a Discord ID, Roblox ID, or username.</p>';
                            return;
                        }
                        userbaseResults.innerHTML = '<p class="subtle">Searching user base…</p>';
                        try {
                            const resp = await fetch(
                                "/api/staff/userbase?q=" + encodeURIComponent(value)
                            );
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data || !data.success) {
                                throw new Error((data && data.error) || "Unable to load user base results.");
                            }
                            renderUserbaseResults(data);
                        } catch (error) {
                            userbaseResults.innerHTML =
                                '<p class="subtle vs-error">' +
                                escapeHtml(error && error.message ? error.message : String(error || "")) +
                                "</p>";
                        }
                    });
                }

                if (footprintFilter) {
                    footprintFilter.addEventListener("input", renderFootprints);
                }

                if (footprintSeverity) {
                    footprintSeverity.addEventListener("change", renderFootprints);
                }

                if (footprintRefresh) {
                    footprintRefresh.addEventListener("click", async function () {
                        if (footprintStatus) {
                            footprintStatus.textContent = "Queuing rescan…";
                        }
                        try {
                            const resp = await fetch("/api/staff/behavior/rescan", {
                                method: "POST",
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data || !data.success) {
                                throw new Error((data && data.error) || "Unable to queue rescan.");
                            }
                            renderFootprintStatus(data.status);
                            setTimeout(loadFootprints, 1200);
                        } catch (error) {
                            if (footprintStatus) {
                                footprintStatus.textContent =
                                    "Rescan failed: " +
                                    (error && error.message
                                        ? error.message
                                        : String(error || ""));
                                footprintStatus.style.color = "#ff5c5c";
                            }
                        }
                    });
                }

                const addButton = document.querySelector("[data-keyword-add]");
                if (addButton) {
                    addButton.addEventListener("click", function () {
                        keywordRules.push({ term: "", rating: 1 });
                        renderKeywords();
                    });
                }

                const saveButton = document.querySelector("[data-keyword-save]");
                if (saveButton) {
                    saveButton.addEventListener("click", async function () {
                        if (!keywordRows) return;
                        const collected = [];
                        keywordRows.querySelectorAll("[data-keyword-row]").forEach((row) => {
                            const term = row.querySelector("[data-term]")?.value?.trim();
                            const rating = Number(row.querySelector("[data-rating]")?.value || 1);
                            if (term) {
                                collected.push({
                                    term,
                                    rating: Number.isFinite(rating) ? rating : 1,
                                });
                            }
                        });

                        try {
                            const resp = await fetch("/api/staff/behavior/keywords", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ keywords: collected }),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data || !data.success) {
                                throw new Error((data && data.error) || "Failed to save keyword logger.");
                            }
                            keywordRules = data.keywords || collected;
                            renderKeywords();
                            setStatus(data.message || "Keyword logger saved.", true);
                        } catch (error) {
                            setStatus(
                                error && error.message ? error.message : "Failed to save keyword logger.",
                                false
                            );
                        }
                    });
                }

                renderKeywords();
                loadFootprints();
                loadVinSecOverview();
                renderSignals(preview);
                if (userbaseResults) {
                    userbaseResults.innerHTML =
                        '<p class="subtle">Search above to load member intel.</p>';
                }
                initCenterTabs();
                initMiniTabs();
                initPanelControls();

                const invalidateVinSecMap = () => {
                    if (!vinSecLeafletMap) return;
                    window.setTimeout(() => {
                        if (vinSecLeafletMap) vinSecLeafletMap.invalidateSize();
                    }, 60);
                    window.setTimeout(() => {
                        if (vinSecLeafletMap) vinSecLeafletMap.invalidateSize();
                    }, 220);
                };

                qsa('[data-center-tab="research"]').forEach((tab) => {
                    tab.addEventListener("click", invalidateVinSecMap);
                });

                if (vinSecRefresh) {
                    vinSecRefresh.addEventListener("click", () => {
                        loadVinSecOverview();
                    });
                }

                const setPortfolioStatus = (message, tone = "info") => {
                    const node = document.querySelector("[data-portfolio-status]");
                    if (!node) return;
                    if (!message) {
                        node.style.display = "none";
                        return;
                    }
                    node.textContent = message;
                    node.style.display = "block";
                    node.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const portfolioTable = document.querySelector("[data-portfolio-table]");
                const pendingPortfolioReviews = new Set();
                if (portfolioTable && !window.__vinStaffPortfolioReviewBound) {
                    window.__vinStaffPortfolioReviewBound = true;
                    portfolioTable.addEventListener("click", async (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        const trigger = target.closest("[data-portfolio-review]");
                        if (!(trigger instanceof HTMLElement)) return;

                        const action = trigger.getAttribute("data-portfolio-review");
                        const id = trigger.getAttribute("data-portfolio-id");
                        if (!action || !id) return;
                        if (pendingPortfolioReviews.has(id)) return;

                        const row = trigger.closest("tr");
                        const noteInput = row
                            ? row.querySelector("[data-portfolio-note]")
                            : null;
                        const noteValue =
                            noteInput instanceof HTMLInputElement
                                ? noteInput.value.trim()
                                : "";
                        const note = noteValue.length ? noteValue : null;

                        if (action !== "approve" && (!note || note.length < 4)) {
                            setPortfolioStatus(
                                "A reviewer note is required for this action.",
                                "error"
                            );
                            if (noteInput instanceof HTMLElement) noteInput.focus();
                            return;
                        }

                        pendingPortfolioReviews.add(id);
                        const rowButtons = row
                            ? Array.from(row.querySelectorAll("[data-portfolio-review]"))
                            : [trigger];
                        rowButtons.forEach((button) => {
                            if (!(button instanceof HTMLElement)) return;
                            button.setAttribute("disabled", "true");
                            button.setAttribute("data-pending", "true");
                        });

                        setPortfolioStatus("Updating portfolio status...", "info");
                        try {
                            const resp = await fetch("/api/staff/portfolios/" + encodeURIComponent(id) + "/review", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "same-origin",
                                body: JSON.stringify({ action, note }),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to update portfolio.");
                            }
                            if (row && row.parentElement) {
                                const parent = row.parentElement;
                                parent.removeChild(row);
                                if (!parent.children.length) {
                                    const tableWrapper = portfolioTable.closest(".table-wrapper");
                                    if (tableWrapper) {
                                        tableWrapper.outerHTML =
                                            '<p class="subtle">No portfolios are waiting for review.</p>';
                                    }
                                }
                            }
                            if (data?.duplicate) {
                                setPortfolioStatus("This review action was already processed.", "info");
                            } else {
                                setPortfolioStatus(
                                    "Portfolio updated: " + (data.status || action),
                                    "success"
                                );
                            }
                        } catch (error) {
                            setPortfolioStatus(
                                error && error.message ? error.message : "Failed to update portfolio.",
                                "error"
                            );
                        } finally {
                            pendingPortfolioReviews.delete(id);
                            rowButtons.forEach((button) => {
                                if (!(button instanceof HTMLElement)) return;
                                button.removeAttribute("disabled");
                                button.removeAttribute("data-pending");
                            });
                        }
                    });
                }

                const setMarketplacePostStatus = (message, tone = "info") => {
                    const node = document.querySelector("[data-marketplace-post-status]");
                    if (!node) return;
                    if (!message) {
                        node.style.display = "none";
                        return;
                    }
                    node.textContent = message;
                    node.style.display = "block";
                    node.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const setMarketplaceReviewStatus = (message, tone = "info") => {
                    const node = document.querySelector("[data-marketplace-review-status]");
                    if (!node) return;
                    if (!message) {
                        node.style.display = "none";
                        return;
                    }
                    node.textContent = message;
                    node.style.display = "block";
                    node.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const marketplaceReviewTable = document.querySelector("[data-marketplace-review-table]");
                const pendingMarketplaceReviews = new Set();
                if (marketplaceReviewTable && !window.__vinStaffMarketplaceReviewBound) {
                    window.__vinStaffMarketplaceReviewBound = true;
                    marketplaceReviewTable.addEventListener("click", async (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        const trigger = target.closest("[data-marketplace-review]");
                        if (!(trigger instanceof HTMLElement)) return;

                        const action = trigger.getAttribute("data-marketplace-review");
                        const id = trigger.getAttribute("data-marketplace-id");
                        if (!action || !id) return;
                        if (pendingMarketplaceReviews.has(id)) return;

                        const row = trigger.closest("tr");
                        const noteInput = row
                            ? row.querySelector("[data-marketplace-note]")
                            : null;
                        const noteValue =
                            noteInput instanceof HTMLInputElement
                                ? noteInput.value.trim()
                                : "";
                        const note = noteValue.length ? noteValue : null;

                        if (action !== "approve" && (!note || note.length < 4)) {
                            setMarketplaceReviewStatus(
                                "A reviewer note is required for this action.",
                                "error"
                            );
                            if (noteInput instanceof HTMLElement) noteInput.focus();
                            return;
                        }

                        pendingMarketplaceReviews.add(id);
                        const rowButtons = row
                            ? Array.from(row.querySelectorAll("[data-marketplace-review]"))
                            : [trigger];
                        rowButtons.forEach((button) => {
                            if (!(button instanceof HTMLElement)) return;
                            button.setAttribute("disabled", "true");
                            button.setAttribute("data-pending", "true");
                        });

                        setMarketplaceReviewStatus("Updating marketplace review...", "info");
                        try {
                            const resp = await fetch(
                                "/api/staff/marketplace/posts/" +
                                    encodeURIComponent(id) +
                                    "/review",
                                {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "same-origin",
                                    body: JSON.stringify({ action, note }),
                                }
                            );
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(
                                    data?.error || "Failed to update marketplace review."
                                );
                            }
                            if (row && row.parentElement) {
                                const parent = row.parentElement;
                                parent.removeChild(row);
                                if (!parent.children.length) {
                                    const wrapper =
                                        marketplaceReviewTable.closest(".table-wrapper");
                                    if (wrapper) {
                                        wrapper.outerHTML =
                                            '<p class="subtle">No marketplace listings are waiting for review.</p>';
                                    }
                                }
                            }
                            if (data?.duplicate) {
                                setMarketplaceReviewStatus(
                                    "This review action was already processed.",
                                    "info"
                                );
                            } else {
                                setMarketplaceReviewStatus(
                                    "Marketplace post updated: " +
                                        (data.status || action),
                                    "success"
                                );
                            }
                        } catch (error) {
                            setMarketplaceReviewStatus(
                                error && error.message
                                    ? error.message
                                    : "Failed to update marketplace review.",
                                "error"
                            );
                        } finally {
                            pendingMarketplaceReviews.delete(id);
                            rowButtons.forEach((button) => {
                                if (!(button instanceof HTMLElement)) return;
                                button.removeAttribute("disabled");
                                button.removeAttribute("data-pending");
                            });
                        }
                    });
                }

                const marketplacePostTable = document.querySelector("[data-marketplace-post-table]");
                if (marketplacePostTable) {
                    marketplacePostTable.addEventListener("click", async (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        if (!target.hasAttribute("data-marketplace-remove")) return;
                        const postId = target.getAttribute("data-post-id");
                        if (!postId) return;
                        const reason =
                            (await window.VinDialog.prompt({
                                title: "Remove marketplace post",
                                label: "Reason for removal (required):",
                                multiline: true,
                                confirmLabel: "Remove",
                            })) || "";
                        if (!reason.trim().length) {
                            setMarketplacePostStatus("Removal reason is required.", "error");
                            return;
                        }
                        target.setAttribute("disabled", "true");
                        setMarketplacePostStatus("Removing marketplace post...", "info");
                        try {
                            const resp = await fetch(
                                "/api/staff/marketplace/posts/" + encodeURIComponent(postId),
                                {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "same-origin",
                                    body: JSON.stringify({ reason: reason.trim() }),
                                }
                            );
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to remove post.");
                            }
                            const row = target.closest("tr");
                            if (row && row.parentElement) {
                                const parent = row.parentElement;
                                parent.removeChild(row);
                                if (!parent.children.length) {
                                    const wrapper = marketplacePostTable.closest(".table-wrapper");
                                    if (wrapper) {
                                        wrapper.innerHTML =
                                            '<p class="subtle">No active marketplace posts found.</p>';
                                    }
                                }
                            }
                            setMarketplacePostStatus("Marketplace post removed.", "success");
                        } catch (error) {
                            setMarketplacePostStatus(
                                error && error.message ? error.message : "Failed to remove post.",
                                "error"
                            );
                        } finally {
                            target.removeAttribute("disabled");
                        }
                    });
                }

                const setMoonRatingStatus = (message, tone = "info") => {
                    const node = document.querySelector("[data-moon-rating-status]");
                    if (!node) return;
                    if (!message) {
                        node.style.display = "none";
                        return;
                    }
                    node.textContent = message;
                    node.style.display = "block";
                    node.style.color =
                        tone === "error"
                            ? "#ff5c5c"
                            : tone === "success"
                            ? "#16f59b"
                            : "#c5c7ce";
                };

                const moonRatingTable = document.querySelector("[data-moon-rating-table]");
                const pendingMoonReviews = new Set();
                if (moonRatingTable) {
                    moonRatingTable.addEventListener("click", async (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        const trigger = target.closest("[data-moon-review-action]");
                        if (!(trigger instanceof HTMLElement)) return;

                        const action = trigger.getAttribute("data-moon-review-action");
                        const id = trigger.getAttribute("data-moon-review-id");
                        if (!action || !id) return;
                        if (pendingMoonReviews.has(id)) return;

                        const row = trigger.closest("tr");
                        if (!row) return;

                        const resolveField = (field, fallback) => {
                            const node = row.querySelector('[data-moon-field=\"' + field + '\"]');
                            if (node instanceof HTMLSelectElement) {
                                return node.value || fallback;
                            }
                            if (node instanceof HTMLInputElement) {
                                return node.value || fallback;
                            }
                            return fallback;
                        };

                        const note = String(resolveField("note", "")).trim();
                        if (action === "reject" && note.length < 4) {
                            setMoonRatingStatus(
                                "A reviewer note is required to reject a moon rating.",
                                "error"
                            );
                            const noteInput = row.querySelector('[data-moon-field=\"note\"]');
                            if (noteInput instanceof HTMLElement) noteInput.focus();
                            return;
                        }

                        const payload = {
                            decision: action,
                            infractionsCheck: resolveField("infractions", "pending"),
                            backgroundCheck: resolveField("background", "pending"),
                            riskScore: resolveField("risk", "medium"),
                            vouchAction: resolveField("vouch", "none"),
                            note,
                        };

                        pendingMoonReviews.add(id);
                        const rowActions = Array.from(
                            row.querySelectorAll("[data-moon-review-action]")
                        );
                        rowActions.forEach((button) => {
                            if (!(button instanceof HTMLElement)) return;
                            button.setAttribute("disabled", "true");
                            button.setAttribute("data-pending", "true");
                        });

                        setMoonRatingStatus("Updating moon rating review...", "info");

                        try {
                            const resp = await fetch(
                                "/api/staff/moon-ratings/" + encodeURIComponent(id) + "/review",
                                {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "same-origin",
                                    body: JSON.stringify(payload),
                                }
                            );
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to review moon rating.");
                            }

                            if (row && row.parentElement) {
                                const parent = row.parentElement;
                                parent.removeChild(row);
                                if (!parent.children.length) {
                                    const wrapper = moonRatingTable.closest(".table-wrapper");
                                    if (wrapper) {
                                        wrapper.outerHTML =
                                            '<p class=\"subtle\">No pending moon ratings are waiting for staff review.</p>';
                                    }
                                }
                            }
                            setMoonRatingStatus(
                                action === "approve"
                                    ? "Moon rating approved and published."
                                    : "Moon rating rejected.",
                                "success"
                            );
                        } catch (error) {
                            setMoonRatingStatus(
                                error && error.message
                                    ? error.message
                                    : "Failed to review moon rating.",
                                "error"
                            );
                        } finally {
                            pendingMoonReviews.delete(id);
                            rowActions.forEach((button) => {
                                if (!(button instanceof HTMLElement)) return;
                                button.removeAttribute("disabled");
                                button.removeAttribute("data-pending");
                            });
                        }
                    });
                }

                const setRobuxReviewStatus = (message, tone = "info") => {
                    const node = document.querySelector("[data-robux-review-status]");
                    if (!node) return;
                    if (!message) {
                        node.style.display = "none";
                        return;
                    }
                    node.textContent = message;
                    node.style.display = "block";
                    node.style.color =
                        tone === "error"
                            ? "#ff5c5c"
                            : tone === "success"
                            ? "#16f59b"
                            : "#c5c7ce";
                };

                const robuxReviewTable = document.querySelector("[data-robux-review-table]");
                const pendingRobuxReviews = new Set();
                if (robuxReviewTable) {
                    robuxReviewTable.addEventListener("click", async (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        const trigger = target.closest("[data-robux-review-action]");
                        if (!(trigger instanceof HTMLElement)) return;

                        const action = trigger.getAttribute("data-robux-review-action");
                        const id = trigger.getAttribute("data-robux-review-id");
                        if (!action || !id) return;
                        if (pendingRobuxReviews.has(id)) return;

                        const row = trigger.closest("tr");
                        if (!row) return;
                        const noteInput = row.querySelector("[data-robux-review-note]");
                        const note =
                            noteInput instanceof HTMLInputElement
                                ? noteInput.value.trim()
                                : "";

                        if (action === "reject" && note.length < 4) {
                            setRobuxReviewStatus(
                                "A reviewer note is required to reject this Robux payment.",
                                "error"
                            );
                            if (noteInput instanceof HTMLElement) noteInput.focus();
                            return;
                        }

                        pendingRobuxReviews.add(id);
                        const rowActions = Array.from(
                            row.querySelectorAll("[data-robux-review-action]")
                        );
                        rowActions.forEach((button) => {
                            if (!(button instanceof HTMLElement)) return;
                            button.setAttribute("disabled", "true");
                            button.setAttribute("data-pending", "true");
                        });

                        setRobuxReviewStatus("Updating Robux payment review...", "info");
                        try {
                            const resp = await fetch(
                                "/api/staff/payments/robux/" +
                                    encodeURIComponent(id) +
                                    "/review",
                                {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "same-origin",
                                    body: JSON.stringify({ action, note }),
                                }
                            );
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to review Robux payment.");
                            }

                            if (row && row.parentElement) {
                                const parent = row.parentElement;
                                parent.removeChild(row);
                                if (!parent.children.length) {
                                    const wrapper = robuxReviewTable.closest(".table-wrapper");
                                    if (wrapper) {
                                        wrapper.outerHTML =
                                            '<p class="subtle">No Robux payments are waiting for review.</p>';
                                    }
                                }
                            }
                            setRobuxReviewStatus(
                                action === "approve"
                                    ? "Robux payment approved."
                                    : "Robux payment rejected.",
                                "success"
                            );
                        } catch (error) {
                            setRobuxReviewStatus(
                                error && error.message
                                    ? error.message
                                    : "Failed to review Robux payment.",
                                "error"
                            );
                        } finally {
                            pendingRobuxReviews.delete(id);
                            rowActions.forEach((button) => {
                                if (!(button instanceof HTMLElement)) return;
                                button.removeAttribute("disabled");
                                button.removeAttribute("data-pending");
                            });
                        }
                    });
                }

                const muteForm = document.getElementById("submission-mute-form");
                const muteStatus = document.getElementById("submission-mute-status");
                const muteTable = document.getElementById("submission-mute-table");

                const renderMutes = (mutes) => {
                    if (!muteTable) return;
                    if (!Array.isArray(mutes) || !mutes.length) {
                        muteTable.innerHTML = '<p class="subtle">No active submission mutes.</p>';
                        return;
                    }
                    const rows = mutes
                        .map((mute) => {
                            const until = mute.until
                                ? new Date(mute.until).toLocaleString()
                                : "n/a";
                            const reason = mute.reason ? mute.reason : "—";
                            return (
                                "<tr>" +
                                "<td><code>" +
                                escapeHtml(mute.userId) +
                                "</code></td>" +
                                "<td>" +
                                escapeHtml(mute.scope) +
                                "</td>" +
                                "<td>" +
                                escapeHtml(until) +
                                "</td>" +
                                "<td>" +
                                escapeHtml(reason) +
                                "</td>" +
                                "</tr>"
                            );
                        })
                        .join("");
                    muteTable.innerHTML =
                        "<table>" +
                        "<thead>" +
                        "<tr>" +
                        "<th>User</th>" +
                        "<th>Scope</th>" +
                        "<th>Until</th>" +
                        "<th>Reason</th>" +
                        "</tr>" +
                        "</thead>" +
                        "<tbody>" +
                        rows +
                        "</tbody>" +
                        "</table>";
                };

                const loadMutes = async () => {
                    try {
                        const [marketResp, portfolioResp] = await Promise.all([
                            fetch("/api/staff/submission-mutes?scope=marketplace"),
                            fetch("/api/staff/submission-mutes?scope=portfolio"),
                        ]);
                        const marketData = await marketResp.json().catch(() => null);
                        const portfolioData = await portfolioResp.json().catch(() => null);
                        if (!marketResp.ok || !portfolioResp.ok) {
                            throw new Error("Failed to load active mutes.");
                        }
                        const combined = [
                            ...(marketData?.mutes || []),
                            ...(portfolioData?.mutes || []),
                        ];
                        renderMutes(combined);
                    } catch (error) {
                        if (muteTable) {
                            muteTable.innerHTML =
                                '<p class="subtle">Unable to load submission mutes.</p>';
                        }
                    }
                };

                if (muteForm) {
                    const clearButton = muteForm.querySelector("[data-mute-action='clear']");
                    const handleSubmit = async (action) => {
                        if (!muteStatus) return;
                        const payload = {
                            userId: muteForm.userId?.value || "",
                            scope: muteForm.scope?.value || "marketplace",
                            duration: muteForm.duration?.value || "",
                            reason: muteForm.reason?.value || "",
                            action,
                        };
                        muteStatus.textContent = "Updating mute...";
                        muteStatus.style.display = "block";
                        muteStatus.style.color = "#c5c7ce";
                        try {
                            const resp = await fetch("/api/staff/submission-mutes", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify(payload),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to update mute.");
                            }
                            muteStatus.textContent = action === "clear" ? "Mute cleared." : "Mute applied.";
                            muteStatus.style.color = "#16f59b";
                            await loadMutes();
                        } catch (error) {
                            muteStatus.textContent =
                                error && error.message ? error.message : "Failed to update mute.";
                            muteStatus.style.color = "#ff5c5c";
                        }
                    };

                    muteForm.addEventListener("submit", (event) => {
                        event.preventDefault();
                        handleSubmit("set");
                    });
                    if (clearButton) {
                        clearButton.addEventListener("click", (event) => {
                            event.preventDefault();
                            handleSubmit("clear");
                        });
                    }
                }

                const revealForm = document.getElementById("security-reveal-form");
                const revealStatus = document.getElementById("security-reveal-status");
                const revealOutput = document.getElementById("security-reveal-output");
                const vinSecDecryptForm = document.getElementById("vinsec-decrypt-form");
                const vinSecDecryptStatus = document.getElementById("vinsec-decrypt-status");
                const vinSecDecryptOutput = document.getElementById("vinsec-decrypt-output");
                const unbanForm = document.getElementById("security-unban-form");
                const unbanStatus = document.getElementById("security-unban-status");
                const resetPseudonymsForm = document.getElementById(
                    "security-reset-pseudonyms-form"
                );
                const resetPseudonymsStatus = document.getElementById(
                    "security-reset-pseudonyms-status"
                );
                const globalBanForm = document.getElementById("security-global-ban-form");
                const globalBanStatus = document.getElementById("security-global-ban-status");

                const setSecurityStatus = (node, message, tone) => {
                    if (!node) return;
                    node.textContent = message || "";
                    node.style.display = message ? "block" : "none";
                    node.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const renderIdentifiers = (data) => {
                    if (!revealOutput) return;
                    if (!data) {
                        revealOutput.textContent = "";
                        return;
                    }
                    const lines = [];
                    if (data.ipDecrypted) {
                        lines.push(
                            "Current IP: <code>" + escapeHtml(data.ipDecrypted) + "</code>"
                        );
                    } else if (data.ipHash) {
                        lines.push(
                            "Current IP (pseudonym): <code>" +
                                escapeHtml(data.ipHash) +
                                "</code>"
                        );
                    }
                    if (Array.isArray(data.ipHistoryDecrypted) && data.ipHistoryDecrypted.length) {
                        lines.push(
                            "Previous IPs: <code>" +
                                escapeHtml(data.ipHistoryDecrypted.join(", ")) +
                                "</code>"
                        );
                    } else if (
                        Array.isArray(data.ipHistoryHash) &&
                        data.ipHistoryHash.length
                    ) {
                        lines.push(
                            "Previous IPs (pseudonym): <code>" +
                                escapeHtml(data.ipHistoryHash.join(", ")) +
                                "</code>"
                        );
                    }
                    if (data.userAgentDecrypted) {
                        lines.push(
                            "Current User Agent: <code>" +
                                escapeHtml(data.userAgentDecrypted) +
                                "</code>"
                        );
                    } else if (data.userAgentHash) {
                        lines.push(
                            "Current User Agent (pseudonym): <code>" +
                                escapeHtml(data.userAgentHash) +
                                "</code>"
                        );
                    }
                    if (
                        Array.isArray(data.userAgentHistoryDecrypted) &&
                        data.userAgentHistoryDecrypted.length
                    ) {
                        lines.push(
                            "Previous User Agents: <code>" +
                                escapeHtml(data.userAgentHistoryDecrypted.join(", ")) +
                                "</code>"
                        );
                    } else if (
                        Array.isArray(data.userAgentHistoryHash) &&
                        data.userAgentHistoryHash.length
                    ) {
                        lines.push(
                            "Previous User Agents (pseudonym): <code>" +
                                escapeHtml(data.userAgentHistoryHash.join(", ")) +
                                "</code>"
                        );
                    }
                    revealOutput.innerHTML = lines.length ? lines.join("<br />") : "<span class=\"subtle\">No identifiers stored.</span>";
                };

                if (revealForm) {
                    revealForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const userId = revealForm.userId?.value?.trim() || "";
                        if (!userId) {
                            setSecurityStatus(revealStatus, "User ID is required.", "error");
                            return;
                        }
                        setSecurityStatus(revealStatus, "Decrypting identifiers...", "info");
                        renderIdentifiers(null);
                        try {
                            const resp = await fetch(
                                "/api/staff/security/identifiers?userId=" + encodeURIComponent(userId)
                            );
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Unable to fetch identifiers.");
                            }
                            renderIdentifiers(data);
                            setSecurityStatus(revealStatus, "Identifiers loaded.", "success");
                        } catch (error) {
                            setSecurityStatus(
                                revealStatus,
                                error && error.message ? error.message : "Failed to load identifiers.",
                                "error"
                            );
                        }
                    });
                }

                if (vinSecDecryptForm) {
                    vinSecDecryptForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const valueField = vinSecDecryptForm.querySelector('[name="value"]');
                        const value =
                            valueField && "value" in valueField
                                ? String(valueField.value || "").trim()
                                : "";
                        if (!value) {
                            setSecurityStatus(
                                vinSecDecryptStatus,
                                "An encrypted or pseudonymized value is required.",
                                "error"
                            );
                            if (vinSecDecryptOutput) vinSecDecryptOutput.innerHTML = "";
                            return;
                        }
                        setSecurityStatus(vinSecDecryptStatus, "Decoding with VinSec...", "info");
                        if (vinSecDecryptOutput) vinSecDecryptOutput.innerHTML = "";
                        try {
                            const resp = await fetch("/api/staff/vinsec/decrypt", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ value }),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to decode identifier.");
                            }
                            if (vinSecDecryptOutput) {
                                const parts = [];
                                if (data.decrypted) {
                                    parts.push(
                                        "Decrypted: <code>" +
                                            escapeHtml(data.decrypted) +
                                            "</code>"
                                    );
                                }
                                if (data.hash) {
                                    parts.push(
                                        "Hash: <code>" + escapeHtml(data.hash) + "</code>"
                                    );
                                }
                                if (data.encrypted) {
                                    parts.push(
                                        "Encrypted: <code>" +
                                            escapeHtml(String(data.encrypted).slice(0, 120)) +
                                            (String(data.encrypted).length > 120 ? "…" : "") +
                                            "</code>"
                                    );
                                }
                                vinSecDecryptOutput.innerHTML = parts.length
                                    ? parts.join("<br />")
                                    : '<span class="subtle">No decrypted output was produced.</span>';
                            }
                            setSecurityStatus(vinSecDecryptStatus, "VinSec identifier decoded.", "success");
                        } catch (error) {
                            setSecurityStatus(
                                vinSecDecryptStatus,
                                error && error.message
                                    ? error.message
                                    : "Failed to decode identifier.",
                                "error"
                            );
                        }
                    });
                }

                if (unbanForm) {
                    unbanForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const banId = unbanForm.banId?.value?.trim() || "";
                        const userId = unbanForm.userId?.value?.trim() || "";
                        if (!banId && !userId) {
                            setSecurityStatus(
                                unbanStatus,
                                "Provide a ban ID or user ID.",
                                "error"
                            );
                            return;
                        }
                        setSecurityStatus(unbanStatus, "Lifting ban...", "info");
                        try {
                            const resp = await fetch("/api/staff/security/unban", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ banId, userId }),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to lift ban.");
                            }
                            const message = banId
                                ? "Ban lifted."
                                : "Ban lift completed. Removed " + (data.removedCount || 0) + " record(s).";
                            setSecurityStatus(unbanStatus, message, "success");
                        } catch (error) {
                            setSecurityStatus(
                                unbanStatus,
                                error && error.message ? error.message : "Failed to lift ban.",
                                "error"
                            );
                        }
                    });
                }

                if (resetPseudonymsForm) {
                    resetPseudonymsForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const confirmed = await window.VinDialog.confirm({
                            title: "Reset pseudonyms",
                            body: "Reset all stored pseudonyms now? Undecodable legacy pseudonyms will be cleared.",
                            confirmLabel: "Reset pseudonyms",
                            danger: true,
                        });
                        if (!confirmed) return;
                        setSecurityStatus(
                            resetPseudonymsStatus,
                            "Resetting pseudonyms...",
                            "info"
                        );
                        try {
                            const resp = await fetch("/api/staff/security/reset-pseudonyms", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to reset pseudonyms.");
                            }
                            const profiles = data?.result?.profiles || {};
                            const blocklist = data?.result?.blocklist || {};
                            const global = data?.result?.globalBans || {};
                            const summary =
                                "Reset complete. Profiles updated: " +
                                (profiles.updatedProfiles || 0) +
                                ", local bans updated: " +
                                (blocklist.updated || 0) +
                                ", global bans updated: " +
                                (global.updated || 0) +
                                ".";
                            setSecurityStatus(resetPseudonymsStatus, summary, "success");
                        } catch (error) {
                            setSecurityStatus(
                                resetPseudonymsStatus,
                                error && error.message
                                    ? error.message
                                    : "Failed to reset pseudonyms.",
                                "error"
                            );
                        }
                    });
                }

                if (globalBanForm) {
                    globalBanForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const discordId = globalBanForm.discordId?.value?.trim() || "";
                        const robloxId = globalBanForm.robloxId?.value?.trim() || "";
                        const region = globalBanForm.region?.value?.trim() || "";
                        const message = globalBanForm.message?.value?.trim() || "";
                        const reason = globalBanForm.reason?.value?.trim() || "";
                        const appealable = Boolean(globalBanForm.appealable?.checked);
                        if (!discordId && !robloxId && !region) {
                            setSecurityStatus(
                                globalBanStatus,
                                "Provide a Discord ID, Roblox ID, or region.",
                                "error"
                            );
                            return;
                        }
                        if (!message) {
                            setSecurityStatus(
                                globalBanStatus,
                                "Custom ban message is required.",
                                "error"
                            );
                            return;
                        }
                        setSecurityStatus(globalBanStatus, "Applying global ban...", "info");
                        try {
                            const resp = await fetch("/api/staff/security/global-ban", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    discordId,
                                    robloxId,
                                    region,
                                    message,
                                    reason,
                                    appealable,
                                }),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to apply global ban.");
                            }
                            const totals = data?.totals || {};
                            const enforcement = data?.enforcement || {};
                            const summary =
                                "Global ban applied. " +
                                "IDs: " +
                                (totals.discordIds || 0) +
                                " Discord, " +
                                (totals.robloxIds || 0) +
                                " Roblox. " +
                                "Region: " +
                                (totals.regions || 0) +
                                ". " +
                                "Enforced in " +
                                (enforcement.guilds || 0) +
                                " guilds (" +
                                (enforcement.bans || 0) +
                                " bans, " +
                                (enforcement.errors || 0) +
                                " errors).";
                            setSecurityStatus(globalBanStatus, summary, "success");
                        } catch (error) {
                            setSecurityStatus(
                                globalBanStatus,
                                error && error.message ? error.message : "Failed to apply global ban.",
                                "error"
                            );
                        }
                    });
                }

                const guideForm = document.getElementById("verification-guide-form");
                const guideStatus = document.getElementById("verification-guide-status");
                if (guideForm) {
                    const setGuideStatus = (message, tone = "info") => {
                        if (!guideStatus) return;
                        guideStatus.textContent = message || "";
                        guideStatus.style.display = message ? "block" : "none";
                        guideStatus.style.color =
                            tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                    };

                    const parseActions = (raw) =>
                        String(raw || "")
                            .split(/\r?\n/)
                            .map((line) => line.trim())
                            .filter(Boolean)
                            .map((line) => {
                                const parts = line.split("|");
                                if (!parts.length) return null;
                                const label = String(parts[0] || "").trim();
                                const href = String(parts.slice(1).join("|") || "").trim();
                                if (!label || !href) return null;
                                return { label, href };
                            })
                            .filter(Boolean);

                    guideForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const getValue = (fieldName) => {
                            const field = guideForm.querySelector('[name="' + fieldName + '"]');
                            return field && "value" in field ? field.value.trim() : "";
                        };
                        const getChecked = (fieldName) => {
                            const field = guideForm.querySelector('[name="' + fieldName + '"]');
                            return Boolean(field && "checked" in field && field.checked);
                        };
                        const payload = {
                            title: getValue("title"),
                            body: getValue("body"),
                            footer: getValue("footer"),
                            onboardingTitle: getValue("onboardingTitle"),
                            onboardingDescription: getValue("onboardingDescription"),
                            onboardingTermsLabel: getValue("onboardingTermsLabel"),
                            onboardingTermsUrl: getValue("onboardingTermsUrl"),
                            onboardingTermsRequired: getChecked("onboardingTermsRequired"),
                            creatorPath: {
                                description: getValue("creatorDescription"),
                                quickGuide: getValue("creatorQuickGuide"),
                                actions: parseActions(getValue("creatorActions")),
                            },
                            buyerPath: {
                                description: getValue("buyerDescription"),
                                quickGuide: getValue("buyerQuickGuide"),
                                actions: parseActions(getValue("buyerActions")),
                            },
                            bothPath: {
                                description: getValue("bothDescription"),
                                quickGuide: getValue("bothQuickGuide"),
                                actions: parseActions(getValue("bothActions")),
                            },
                        };
                        if (
                            !payload.title ||
                            !payload.body ||
                            !payload.onboardingTitle ||
                            !payload.onboardingDescription ||
                            !payload.onboardingTermsLabel ||
                            !payload.onboardingTermsUrl
                        ) {
                            setGuideStatus("Title, body, onboarding copy, and terms fields are required.", "error");
                            return;
                        }
                        if (
                            !payload.creatorPath.description ||
                            !payload.creatorPath.quickGuide ||
                            !payload.buyerPath.description ||
                            !payload.buyerPath.quickGuide ||
                            !payload.bothPath.description ||
                            !payload.bothPath.quickGuide
                        ) {
                            setGuideStatus("Each role path requires a description and tiny guide.", "error");
                            return;
                        }
                        setGuideStatus("Saving guide…", "info");
                        try {
                            const resp = await fetch("/api/staff/verification-guide", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify(payload),
                            });
                            const data = await resp.json().catch(() => null);
                            if (!resp.ok || !data?.success) {
                                throw new Error(data?.error || "Failed to save guide.");
                            }
                            setGuideStatus("Guide saved.", "success");
                        } catch (error) {
                            setGuideStatus(
                                error && error.message ? error.message : "Failed to save guide.",
                                "error"
                            );
                        }
                    });
                }

                loadMutes();
            });
        
