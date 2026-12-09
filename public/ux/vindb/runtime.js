(function () {
    var root = document.getElementById("vindb-app");
    var initialStateNode = document.getElementById("vindb-initial-state");
    if (!root || !initialStateNode) {
        return;
    }

    var endpoints = {
        dashboard: root.getAttribute("data-dashboard-endpoint") || "/api/special-access/vindb",
        status: root.getAttribute("data-status-endpoint") || "/api/special-access/vindb/status",
        recovery: root.getAttribute("data-recovery-endpoint") || "/api/special-access/recovery",
        export: root.getAttribute("data-export-endpoint") || "/api/special-access/vindb/export",
        file: root.getAttribute("data-file-endpoint") || "/api/special-access/vindb/file",
        page: root.getAttribute("data-page-endpoint") || "/special-access/vindb",
    };

    var dashboard = parseJson(initialStateNode.textContent) || {};
    var runtimeStatus = dashboard.runtimeStatus || null;
    var ui = {
        panel: "thread",
        search: "",
        loading: false,
        requestId: 0,
        recoveryLoading: false,
        recoveryStatus: null,
    };

    var dom = {
        modePill: document.getElementById("vindb-mode-pill"),
        commandNote: document.getElementById("vindb-command-note"),
        commandMeta: document.getElementById("vindb-command-meta"),
        commandDownload: document.getElementById("vindb-command-download-file"),
        commandExport: document.getElementById("vindb-command-export-view"),
        commandManifest: document.getElementById("vindb-command-manifest"),
        commandJournal: document.getElementById("vindb-command-journal"),
        runtimeTitle: document.getElementById("vindb-runtime-title"),
        runtimePill: document.getElementById("vindb-runtime-pill"),
        scopePill: document.getElementById("vindb-scope-pill"),
        runtimeNote: document.getElementById("vindb-runtime-note"),
        runtimeMeta: document.getElementById("vindb-runtime-meta"),
        browserForm: document.getElementById("vindb-browser-form"),
        browserStatus: document.getElementById("vindb-browser-status"),
        scopeSelect: document.getElementById("vindb-scope-select"),
        snapshotSelect: document.getElementById("vindb-snapshot-select"),
        collectionSelect: document.getElementById("vindb-collection-select"),
        collectionOptions: document.getElementById("vindb-collection-options"),
        limitSelect: document.getElementById("vindb-limit-select"),
        searchInput: document.getElementById("vindb-search-input"),
        threadTitle: document.getElementById("vindb-thread-title"),
        threadCount: document.getElementById("vindb-thread-count"),
        threadSubtitle: document.getElementById("vindb-thread-subtitle"),
        threadStage: document.getElementById("vindb-thread-stage"),
        modelBoard: document.getElementById("vindb-model-board"),
        inlineFacts: document.getElementById("vindb-inline-facts"),
        recordFeed: document.getElementById("vindb-record-feed"),
        pagination: document.getElementById("vindb-pagination"),
        collectionsGrid: document.getElementById("vindb-collections-grid"),
        snapshotsGrid: document.getElementById("vindb-snapshots-grid"),
        exportPanel: document.getElementById("vindb-export-panel"),
        railMeta: document.getElementById("vindb-rail-meta"),
        railInsights: document.getElementById("vindb-rail-insights"),
        railActions: document.getElementById("vindb-rail-actions"),
        recoveryButton: document.getElementById("vindb-marketplace-recovery-button"),
        recoveryRefreshButton: document.getElementById("vindb-recovery-refresh-button"),
        recoveryStatus: document.getElementById("vindb-recovery-status"),
        recoveryChannelInput: document.getElementById("vindb-recovery-marketplace-channels"),
        recoveryLimitInput: document.getElementById("vindb-recovery-message-limit"),
        recoveryAiAssistInput: document.getElementById("vindb-recovery-ai-assist"),
        dockButtons: Array.prototype.slice.call(
            document.querySelectorAll("[data-vindb-dock]")
        ),
        panels: Array.prototype.slice.call(
            document.querySelectorAll("[data-vindb-panel]")
        ),
        refreshButton: document.getElementById("vindb-refresh-button"),
    };

    function parseJson(value) {
        try {
            return JSON.parse(value || "{}");
        } catch (_error) {
            return null;
        }
    }

    function escapeHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function formatNumber(value) {
        var numeric = Number(value);
        if (!Number.isFinite(numeric)) {
            return "0";
        }
        return numeric.toLocaleString("en-US");
    }

    function formatBytes(value) {
        var numeric = Number(value);
        if (!Number.isFinite(numeric) || numeric <= 0) {
            return "0 B";
        }
        var units = ["B", "KB", "MB", "GB"];
        var size = numeric;
        var index = 0;
        while (size >= 1024 && index < units.length - 1) {
            size /= 1024;
            index += 1;
        }
        return (size >= 10 || index === 0 ? size.toFixed(0) : size.toFixed(1)) + " " + units[index];
    }

    function formatDateTime(value) {
        if (!value) {
            return "Unavailable";
        }
        var date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            return "Unavailable";
        }
        return date.toLocaleString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    }

    function isPlainObject(value) {
        return Boolean(value) && typeof value === "object" && !Array.isArray(value);
    }

    function humanizeKey(value) {
        return String(value || "")
            .replace(/([a-z])([A-Z])/g, "$1 $2")
            .replace(/[_-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .replace(/(^|\s)\S/g, function (match) {
                return match.toUpperCase();
            });
    }

    function summarizeScalar(value) {
        if (value == null) {
            return "null";
        }
        if (typeof value === "string") {
            var trimmed = value.trim();
            if (!trimmed) {
                return "\"\"";
            }
            return trimmed.length > 72 ? trimmed.slice(0, 69) + "..." : trimmed;
        }
        if (typeof value === "number" || typeof value === "boolean") {
            return String(value);
        }
        if (Array.isArray(value)) {
            return value.length + " item" + (value.length === 1 ? "" : "s");
        }
        if (isPlainObject(value)) {
            return Object.keys(value).length + " fields";
        }
        return String(value);
    }

    function truncate(value, length) {
        var text = String(value || "");
        return text.length > length ? text.slice(0, length - 3) + "..." : text;
    }

    function currentOverview() {
        return dashboard.overview || {
            scope: "live",
            snapshotKey: null,
            collections: [],
            snapshots: [],
        };
    }

    function currentPreview() {
        return dashboard.preview || null;
    }

    function currentCollectionName() {
        return dashboard.activeCollection || (currentPreview() && currentPreview().collection && currentPreview().collection.name) || "";
    }

    function collectionFileHref(kind, collection) {
        var overview = currentOverview();
        var search = new URLSearchParams();
        search.set("scope", overview.scope || "live");
        search.set("kind", kind);
        if (overview.snapshotKey) {
            search.set("snapshot", overview.snapshotKey);
        }
        if (collection) {
            search.set("collection", collection);
        }
        return endpoints.file + "?" + search.toString();
    }

    function currentViewExportHref() {
        var preview = currentPreview();
        var overview = currentOverview();
        var search = new URLSearchParams();
        search.set("scope", overview.scope || "live");
        if (overview.snapshotKey) {
            search.set("snapshot", overview.snapshotKey);
        }
        if (preview && preview.collection && preview.collection.name) {
            search.set("collection", preview.collection.name);
        }
        search.set("offset", String(preview ? preview.offset || 0 : 0));
        search.set("limit", String(preview ? preview.limit || 25 : 25));
        return endpoints.export + "?" + search.toString();
    }

    function preferredIdentityKeys() {
        return [
            "id",
            "_id",
            "discordId",
            "userId",
            "post_id",
            "slug",
            "caseId",
            "guildId",
            "messageId",
            "interactionId",
            "email",
            "fileName",
            "name",
            "title",
        ];
    }

    function preferredTimestampKeys() {
        return [
            "updatedAt",
            "createdAt",
            "uploadedAt",
            "expiresAt",
            "lastPrimarySuccessAt",
            "reportedAt",
        ];
    }

    function getRecordIdentity(record, absoluteIndex, collectionName) {
        var keys = preferredIdentityKeys();
        var title = "";
        var subtitle = "";
        var identityKey = "";

        if (isPlainObject(record)) {
            for (var i = 0; i < keys.length; i += 1) {
                var key = keys[i];
                var value = record[key];
                if (typeof value === "string" && value.trim()) {
                    title = value.trim();
                    identityKey = key;
                    break;
                }
            }

            if (!title) {
                var entries = Object.entries(record);
                for (var j = 0; j < entries.length; j += 1) {
                    var entry = entries[j];
                    if (
                        typeof entry[1] === "string" &&
                        entry[1].trim() &&
                        entry[0] !== "description"
                    ) {
                        title = entry[1].trim();
                        identityKey = entry[0];
                        break;
                    }
                }
            }

            var secondary = [];
            if (identityKey) {
                secondary.push(humanizeKey(identityKey));
            }
            if (typeof record.status === "string" && record.status.trim()) {
                secondary.push(record.status.trim());
            }
            if (typeof record.type === "string" && record.type.trim()) {
                secondary.push(record.type.trim());
            } else if (typeof record.role === "string" && record.role.trim()) {
                secondary.push(record.role.trim());
            }
            subtitle = secondary.filter(Boolean).slice(0, 2).join(" • ");
        }

        if (!title) {
            title = collectionName + " #" + absoluteIndex;
        }

        return {
            avatar: collectionName.slice(0, 2) || "DB",
            title: truncate(title, 84),
            subtitle: truncate(subtitle, 96),
        };
    }

    function getRecordTimestamp(record, absoluteIndex) {
        if (isPlainObject(record)) {
            var keys = preferredTimestampKeys();
            for (var i = 0; i < keys.length; i += 1) {
                var value = record[keys[i]];
                if (typeof value === "string" && value.trim()) {
                    return formatDateTime(value);
                }
            }
        }
        return "Row " + formatNumber(absoluteIndex);
    }

    function summarizeRecord(record) {
        if (!isPlainObject(record)) {
            return summarizeScalar(record);
        }

        var ignored = {
            id: true,
            _id: true,
            createdAt: true,
            updatedAt: true,
            discordId: true,
            userId: true,
        };
        var parts = [];
        Object.keys(record).forEach(function (key) {
            if (ignored[key]) {
                return;
            }
            if (parts.length >= 3) {
                return;
            }
            var value = record[key];
            if (value == null) {
                return;
            }
            if (
                typeof value === "string" ||
                typeof value === "number" ||
                typeof value === "boolean"
            ) {
                parts.push(humanizeKey(key) + ": " + summarizeScalar(value));
                return;
            }
            if (Array.isArray(value) && value.length) {
                parts.push(humanizeKey(key) + ": " + value.length + " items");
                return;
            }
        });

        if (!parts.length) {
            return Object.keys(record).length + " fields stored in this document.";
        }

        return parts.join(" • ");
    }

    function collectPills(record) {
        if (!isPlainObject(record)) {
            return [];
        }
        var pills = [];
        Object.keys(record).forEach(function (key) {
            if (pills.length >= 5) {
                return;
            }
            var value = record[key];
            if (value == null || key === "description") {
                return;
            }
            if (
                typeof value === "string" ||
                typeof value === "number" ||
                typeof value === "boolean"
            ) {
                pills.push(humanizeKey(key) + ": " + summarizeScalar(value));
                return;
            }
            if (Array.isArray(value) && value.length) {
                pills.push(humanizeKey(key) + ": " + value.length);
                return;
            }
            if (isPlainObject(value) && Object.keys(value).length) {
                pills.push(humanizeKey(key) + ": " + Object.keys(value).length + " fields");
            }
        });
        return pills;
    }

    function estimateBytes(records) {
        try {
            return new Blob([JSON.stringify(records || [])]).size;
        } catch (_error) {
            return 0;
        }
    }

    function computeInsights(records) {
        var fieldCounts = new Map();
        var shapes = new Set();
        var list = Array.isArray(records) ? records : [];

        list.forEach(function (record) {
            if (!isPlainObject(record)) {
                shapes.add(typeof record);
                return;
            }

            var keys = Object.keys(record).sort();
            shapes.add(keys.join("|"));
            keys.forEach(function (key) {
                fieldCounts.set(key, (fieldCounts.get(key) || 0) + 1);
            });
        });

        var topFields = Array.from(fieldCounts.entries())
            .sort(function (left, right) {
                if (right[1] !== left[1]) {
                    return right[1] - left[1];
                }
                return left[0].localeCompare(right[0]);
            })
            .slice(0, 8);

        return {
            recordCount: list.length,
            shapeCount: shapes.size,
            approxBytes: estimateBytes(list),
            topFields: topFields,
        };
    }

    function getVisibleRecords() {
        var preview = currentPreview();
        if (!preview || !Array.isArray(preview.records)) {
            return [];
        }
        var search = ui.search.trim().toLowerCase();
        if (!search) {
            return preview.records.slice();
        }
        return preview.records.filter(function (record) {
            try {
                return JSON.stringify(record).toLowerCase().includes(search);
            } catch (_error) {
                return false;
            }
        });
    }

    function buildHistorySearch() {
        var overview = currentOverview();
        var preview = currentPreview();
        var search = new URLSearchParams();
        search.set("scope", overview.scope || "live");
        if (overview.scope === "snapshot" && overview.snapshotKey) {
            search.set("snapshot", overview.snapshotKey);
        }
        var collection = currentCollectionName();
        if (collection) {
            search.set("collection", collection);
        }
        if (preview && preview.offset > 0) {
            search.set("offset", String(preview.offset));
        }
        if (preview && preview.limit) {
            search.set("limit", String(preview.limit));
        }
        return search.toString();
    }

    function pushHistoryState() {
        try {
            var search = buildHistorySearch();
            var nextUrl = endpoints.page + (search ? "?" + search : "");
            window.history.replaceState({}, "", nextUrl);
        } catch (_error) {
            return;
        }
    }

    function setSelectOptions(select, options, selectedValue, disabled) {
        if (!select) {
            return;
        }
        select.innerHTML = options
            .map(function (item) {
                var selected = item.value === String(selectedValue == null ? "" : selectedValue);
                return '<option value="' + escapeHtml(item.value) + '"' + (selected ? " selected" : "") + ">" + escapeHtml(item.label) + "</option>";
            })
            .join("");
        select.disabled = Boolean(disabled);
    }

    function setBusy(isBusy) {
        ui.loading = isBusy;
        if (dom.threadStage) {
            dom.threadStage.classList.toggle("vindb-loading", isBusy);
        }
        if (dom.refreshButton) {
            dom.refreshButton.disabled = isBusy;
        }
        syncRecoveryControls();
    }

    function setBrowserStatus(message, tone) {
        if (!dom.browserStatus) {
            return;
        }
        dom.browserStatus.textContent = message || "";
        if (tone === "error") {
            dom.browserStatus.style.color = "#ff8b8b";
            return;
        }
        if (tone === "success") {
            dom.browserStatus.style.color = "#7ee2bf";
            return;
        }
        dom.browserStatus.style.color = "";
    }

    function parseCommaList(value) {
        return String(value || "")
            .split(/[,\s]+/)
            .map(function (entry) {
                return entry.trim();
            })
            .filter(Boolean);
    }

    function syncRecoveryControls() {
        var running = Boolean(ui.recoveryStatus && ui.recoveryStatus.running);
        var disabled = ui.loading || ui.recoveryLoading || running;
        if (dom.recoveryButton) {
            dom.recoveryButton.disabled = disabled;
            dom.recoveryButton.textContent = running
                ? "Recovery Running..."
                : ui.recoveryLoading
                  ? "Starting Recovery..."
                  : "Recover Marketplace";
        }
        if (dom.recoveryRefreshButton) {
            dom.recoveryRefreshButton.disabled = Boolean(ui.recoveryLoading);
        }
    }

    function renderRecoveryStatus() {
        if (!dom.recoveryStatus) {
            return;
        }

        var status = ui.recoveryStatus;
        if (!status) {
            dom.recoveryStatus.textContent = "Idle. This only runs when you press the button.";
            dom.recoveryStatus.removeAttribute("data-tone");
            syncRecoveryControls();
            return;
        }

        var tone = "";
        if (Array.isArray(status.errors) && status.errors.length) {
            tone = "error";
        } else if (status.running || (Array.isArray(status.warnings) && status.warnings.length)) {
            tone = "warn";
        } else if (status.finishedAt || status.phase === "completed") {
            tone = "success";
        }

        var headline = status.running
            ? "Recovery is running now."
            : status.phase === "completed"
              ? "Last recovery completed."
              : "Recovery is idle.";
        var details = [
            "Phase: " + humanizeKey(status.phase || "idle"),
            "Channels: " + formatNumber(status.channelsScanned || 0),
            "Messages: " + formatNumber(status.messagesScanned || 0),
            "Recovered posts: " + formatNumber(status.marketplacePostsRecovered || 0),
            "Updated posts: " + formatNumber(status.marketplacePostsUpdated || 0),
            "Recovered deliveries: " + formatNumber(status.marketplaceDeliveriesRecovered || 0),
        ];
        if (status.reportPath) {
            details.push("Report: " + status.reportPath);
        }
        if (Array.isArray(status.errors) && status.errors.length) {
            details.push("Latest error: " + status.errors[status.errors.length - 1]);
        } else if (Array.isArray(status.warnings) && status.warnings.length) {
            details.push("Latest warning: " + status.warnings[status.warnings.length - 1]);
        }

        dom.recoveryStatus.innerHTML =
            "<strong>" +
            escapeHtml(headline) +
            "</strong><br>" +
            details
                .map(function (entry) {
                    return escapeHtml(entry);
                })
                .join("<br>");
        if (tone) {
            dom.recoveryStatus.setAttribute("data-tone", tone);
        } else {
            dom.recoveryStatus.removeAttribute("data-tone");
        }
        syncRecoveryControls();
    }

    async function refreshRecoveryStatus(silent) {
        try {
            var response = await fetch(endpoints.recovery, {
                credentials: "same-origin",
                headers: { Accept: "application/json" },
            });
            var payload = await response.json();
            if (!response.ok || payload.success === false) {
                throw new Error(payload.error || "Unable to read recovery status.");
            }
            ui.recoveryStatus = payload.status || null;
            renderRecoveryStatus();
        } catch (error) {
            if (!silent) {
                console.error("VinDB recovery status refresh failed:", error);
                setBrowserStatus(
                    error && error.message ? error.message : "Unable to refresh recovery status.",
                    "error"
                );
            }
        }
    }

    async function startMarketplaceRecovery() {
        ui.recoveryLoading = true;
        syncRecoveryControls();
        try {
            var rawLimit = dom.recoveryLimitInput ? Number(dom.recoveryLimitInput.value) : 2000;
            var messageLimit = Number.isFinite(rawLimit)
                ? Math.max(100, Math.min(10000, Math.trunc(rawLimit)))
                : 2000;
            var payload = {
                includeAiAssist: !dom.recoveryAiAssistInput || Boolean(dom.recoveryAiAssistInput.checked),
                messageLimitPerChannel: messageLimit,
                marketplaceChannelIds: parseCommaList(
                    dom.recoveryChannelInput ? dom.recoveryChannelInput.value : ""
                ),
                reportLabel: "manual-marketplace-recovery",
                steps: ["marketplace_history"],
            };
            var response = await fetch(endpoints.recovery, {
                method: "POST",
                credentials: "same-origin",
                headers: {
                    Accept: "application/json",
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(payload),
            });
            var body = await response.json();
            if (!response.ok || body.success === false) {
                throw new Error(body.error || "Unable to start marketplace recovery.");
            }
            ui.recoveryStatus = body.status || null;
            renderRecoveryStatus();
            setBrowserStatus(
                body.message || "Marketplace recovery queued.",
                "success"
            );
        } catch (error) {
            console.error("Failed to start marketplace recovery:", error);
            setBrowserStatus(
                error && error.message
                    ? error.message
                    : "Unable to start marketplace recovery.",
                "error"
            );
        } finally {
            ui.recoveryLoading = false;
            syncRecoveryControls();
            refreshRecoveryStatus(true);
        }
    }

    function renderRuntimeSummary() {
        var overview = currentOverview();
        var preview = currentPreview();
        var status = runtimeStatus || dashboard.runtimeStatus || {};
        var failover = Boolean(status.failoverActive);
        var scopeLabel = overview.scope === "snapshot" ? "Snapshot" : "Live Mirror";
        var collectionCount = Array.isArray(overview.collections) ? overview.collections.length : 0;
        var visibleTotal = preview ? Number(preview.total || 0) : 0;
        var lastPrimary = formatDateTime(status.lastPrimarySuccessAt || (status.manifest && status.manifest.payload && status.manifest.payload.lastPrimarySuccessAt));

        if (dom.modePill) {
            dom.modePill.textContent = failover ? "Failover Active" : "Mongo Primary Ready";
            dom.modePill.className = "case-status " + (failover ? "case-status-warning" : "case-status-info");
        }
        if (dom.commandNote) {
            dom.commandNote.textContent = failover
                ? "VinDB is currently carrying live reads and writes while MongoDB is unavailable. The room keeps exports and inspection local so operators can still move quickly."
                : "MongoDB is healthy and VinDB remains mounted as the mirrored dependency, keeping files and snapshots immediately available if the primary drops.";
        }
        if (dom.commandMeta) {
            dom.commandMeta.innerHTML = [
                "<span>" + escapeHtml(formatNumber(collectionCount)) + " collections</span>",
                "<span>" + escapeHtml(formatNumber(visibleTotal)) + " records in scope</span>",
                "<span>Last primary success " + escapeHtml(lastPrimary) + "</span>",
            ].join("");
        }
        if (dom.runtimeTitle) {
            dom.runtimeTitle.textContent = failover
                ? "VinDB Serving Live Traffic"
                : "Mongo + VinDB Healthy";
        }
        if (dom.runtimePill) {
            dom.runtimePill.textContent = failover ? "Failover Active" : "Primary Healthy";
            dom.runtimePill.className = "case-status " + (failover ? "case-status-warning" : "case-status-info");
        }
        if (dom.scopePill) {
            dom.scopePill.textContent = scopeLabel;
        }
        if (dom.runtimeNote) {
            dom.runtimeNote.textContent = failover
                ? "Reads and writes are currently serving from VinDB while MongoDB remains unavailable."
                : "MongoDB is the primary source while VinDB maintains the mirrored dependency and recovery trail.";
        }
        if (dom.runtimeMeta) {
            dom.runtimeMeta.innerHTML = [
                "<span>" + escapeHtml(formatNumber((status.models || []).length)) + " models</span>",
                "<span>" + escapeHtml(formatNumber(status.journalDepth || 0)) + " queued writes</span>",
                "<span>" + escapeHtml(formatNumber((status.supportedOperations || []).length)) + " direct ops</span>",
            ].join("");
        }
    }

    function renderThreadHeader(filteredRecords) {
        var overview = currentOverview();
        var preview = currentPreview();
        var collection = currentCollectionName();
        var visibleCount = filteredRecords.length;
        var totalCount = preview ? Number(preview.total || 0) : 0;
        var scopeText = overview.scope === "snapshot"
            ? "snapshot " + (overview.snapshotKey || "latest")
            : "live mirror";

        if (dom.threadTitle) {
            dom.threadTitle.textContent = collection || "No collection selected";
        }
        if (dom.threadCount) {
            dom.threadCount.textContent = visibleCount === totalCount
                ? formatNumber(totalCount) + " records"
                : formatNumber(visibleCount) + " of " + formatNumber(totalCount) + " visible";
        }
        if (dom.threadSubtitle) {
            dom.threadSubtitle.textContent = collection
                ? "Inspecting " + collection + " from the " + scopeText + "."
                : "Select a mirrored collection to inspect its stored documents.";
        }
    }

    function renderInlineFacts(filteredRecords) {
        if (!dom.inlineFacts) {
            return;
        }
        var preview = currentPreview();
        if (!preview) {
            dom.inlineFacts.innerHTML = "";
            return;
        }

        var insights = computeInsights(filteredRecords);
        var start = Number(preview.offset || 0) + (filteredRecords.length ? 1 : 0);
        var end = Number(preview.offset || 0) + filteredRecords.length;
        dom.inlineFacts.innerHTML = [
            renderFact("Scope", currentOverview().scope === "snapshot" ? "Snapshot" : "Live"),
            renderFact(
                "Range",
                filteredRecords.length
                    ? formatNumber(start) + " - " + formatNumber(end)
                    : "No visible rows"
            ),
            renderFact("Payload", formatBytes(insights.approxBytes)),
            renderFact("Shapes", formatNumber(insights.shapeCount)),
            renderFact("Fields", formatNumber(insights.topFields.length)),
            renderFact("File", preview.collection ? preview.collection.format.toUpperCase() : "—"),
        ].join("");
    }

    function renderFact(label, value) {
        return '<article class="case-room-fact"><span>' +
            escapeHtml(label) +
            "</span><strong>" +
            escapeHtml(value) +
            "</strong></article>";
    }

    function renderRecord(record, visibleIndex, absoluteIndex, collectionName) {
        var identity = getRecordIdentity(record, absoluteIndex, collectionName);
        var summary = summarizeRecord(record);
        var pills = collectPills(record);
        var timestamp = getRecordTimestamp(record, absoluteIndex);
        var json = "";

        try {
            json = JSON.stringify(record, null, 2);
        } catch (_error) {
            json = String(record);
        }

        return [
            '<article class="case-message" data-visible-index="',
            escapeHtml(String(visibleIndex)),
            '">',
            '<div class="case-message-avatar"><span class="vindb-record-avatar">',
            escapeHtml(identity.avatar),
            "</span></div>",
            '<div class="case-message-body">',
            '<div class="case-message-meta">',
            '<span class="case-message-meta-main">',
            "<strong>",
            escapeHtml(identity.title),
            "</strong>",
            '<span class="case-message-role-badge">',
            escapeHtml(collectionName),
            "</span>",
            "</span>",
            '<span class="case-message-time">',
            escapeHtml(timestamp),
            "</span>",
            "</div>",
            identity.subtitle
                ? '<div class="case-message-reply"><strong>' +
                  escapeHtml(identity.subtitle) +
                  "</strong><span>Stored row " +
                  escapeHtml(String(absoluteIndex)) +
                  "</span></div>"
                : "",
            '<p class="case-message-text">',
            escapeHtml(summary),
            "</p>",
            pills.length
                ? '<div class="case-message-reactions">' +
                  pills
                      .map(function (pill) {
                          return '<span class="case-reaction-pill">' + escapeHtml(pill) + "</span>";
                      })
                      .join("") +
                  "</div>"
                : "",
            '<div class="vindb-record-actions">',
            '<button class="ghost-button case-message-reply-btn" type="button" data-copy-record-index="',
            escapeHtml(String(visibleIndex)),
            '">Copy JSON</button>',
            "</div>",
            '<details class="vindb-record-json"><summary>Open document</summary><pre>',
            escapeHtml(json),
            "</pre></details>",
            "</div>",
            "</article>",
        ].join("");
    }

    function renderRecordFeed() {
        if (!dom.recordFeed || !dom.pagination) {
            return;
        }

        var preview = currentPreview();
        if (!preview || !preview.collection) {
            dom.recordFeed.innerHTML = '<p class="vindb-empty-state">No collection selected for this scope yet.</p>';
            dom.pagination.innerHTML = "";
            renderThreadHeader([]);
            renderInlineFacts([]);
            return;
        }

        var filtered = getVisibleRecords();
        renderThreadHeader(filtered);
        renderInlineFacts(filtered);

        if (!filtered.length) {
            dom.recordFeed.innerHTML = ui.search
                ? '<p class="vindb-empty-state">No rows on this page match the current search.</p>'
                : '<p class="vindb-empty-state">This collection has no rows in the current slice.</p>';
        } else {
            dom.recordFeed.innerHTML = filtered
                .map(function (record, index) {
                    var absoluteIndex = Number(preview.offset || 0) + index + 1;
                    return renderRecord(record, index, absoluteIndex, preview.collection.name);
                })
                .join("");
        }

        var start = Number(preview.offset || 0) + 1;
        var end = Math.min(Number(preview.offset || 0) + Number(preview.limit || 0), Number(preview.total || 0));
        dom.pagination.innerHTML = [
            '<span class="vindb-pagination-copy">',
            escapeHtml(
                preview.total
                    ? "Showing " + formatNumber(start) + " - " + formatNumber(end) + " of " + formatNumber(preview.total)
                    : "No records in this view"
            ),
            "</span>",
            '<div class="vindb-control-actions">',
            preview.hasPrevious
                ? '<button class="ghost-button" type="button" data-vindb-page="previous">Previous page</button>'
                : "",
            preview.hasNext
                ? '<button class="ghost-button" type="button" data-vindb-page="next">Next page</button>'
                : "",
            "</div>",
        ].join("");
    }

    function renderCollections() {
        if (!dom.collectionsGrid) {
            return;
        }
        var overview = currentOverview();
        var active = currentCollectionName();
        if (!Array.isArray(overview.collections) || !overview.collections.length) {
            dom.collectionsGrid.innerHTML = '<p class="vindb-empty-state">No VinDB collection files were found for this scope.</p>';
            return;
        }
        var rows = overview.collections
            .map(function (entry) {
                var activeClass = entry.name === active ? " is-open" : "";
                return [
                    '<tr class="vindb-row vindb-collection-row' + activeClass + '" data-open-collection="',
                    escapeHtml(entry.name),
                    '">',
                    '<td><span class="vd-id">' + escapeHtml(entry.name) + "</span></td>",
                    '<td><span class="vd-num">' + escapeHtml(formatNumber(entry.recordCount)) + "</span></td>",
                    '<td><span class="vd-text">' + escapeHtml(formatBytes(entry.sizeBytes)) + "</span></td>",
                    '<td><span class="vd-chip">' + escapeHtml(String(entry.format || "vindb").toUpperCase()) + "</span></td>",
                    '<td><span class="vd-date">' + escapeHtml(formatDateTime(entry.updatedAt)) + "</span></td>",
                    '<td><span class="vd-text">' + escapeHtml(entry.fileName) + "</span></td>",
                    '<td class="vd-actions-cell">',
                    '<button class="ghost-button vd-mini-btn" type="button">Open</button>',
                    '<a class="ghost-button vd-mini-btn" href="' + escapeHtml(collectionFileHref("collection", entry.name)) + '">Save</a>',
                    "</td>",
                    "</tr>",
                ].join("");
            })
            .join("");

        dom.collectionsGrid.innerHTML = [
            '<div class="vindb-table-shell">',
            '<div class="vindb-table-toolbar">',
            "<strong>Collections</strong>",
            '<span class="vd-dot-sep">' +
                escapeHtml(formatNumber(overview.collections.length) + " mirrored models") +
                "</span>",
            '<span class="vd-tool-spacer"></span>',
            '<span class="vd-tool-hint">Click a row to open it in Records</span>',
            "</div>",
            '<div class="vindb-table-wrap"><table class="vindb-table vindb-collections-table"><thead><tr>',
            "<th>Collection</th><th>Records</th><th>Size</th><th>Format</th><th>Updated</th><th>File</th><th>Actions</th>",
            "</tr></thead><tbody>",
            rows,
            "</tbody></table></div>",
            "</div>",
        ].join("");
    }

    function renderSnapshots() {
        if (!dom.snapshotsGrid) {
            return;
        }
        var overview = currentOverview();
        if (!Array.isArray(overview.snapshots) || !overview.snapshots.length) {
            dom.snapshotsGrid.innerHTML = '<p class="vindb-empty-state">No daily VinDB snapshots have been written yet.</p>';
            return;
        }
        dom.snapshotsGrid.innerHTML = overview.snapshots
            .map(function (entry) {
                var isActive = overview.scope === "snapshot" && overview.snapshotKey === entry.key;
                return [
                    '<article class="case-message-form case-utility-form vindb-mini-card',
                    isActive ? " is-active" : "",
                    '">',
                    '<div class="case-utility-form-head"><strong>',
                    escapeHtml(entry.key),
                    "</strong><span>",
                    escapeHtml(formatNumber(entry.collectionCount) + " collections"),
                    "</span></div>",
                    '<p class="case-form-note"><code>',
                    escapeHtml(entry.directoryPath),
                    "</code></p>",
                    '<div class="case-form-actions">',
                    '<button class="apply-button" type="button" data-open-snapshot="',
                    escapeHtml(entry.key),
                    '">Open snapshot</button>',
                    '<a class="ghost-button" href="',
                    escapeHtml(collectionFileHref("manifest", null).replace(/scope=[^&]+/, "scope=snapshot").replace(/(&snapshot=[^&]+)?$/, "&snapshot=" + encodeURIComponent(entry.key))),
                    '">Save manifest</a>',
                    "</div>",
                    "</article>",
                ].join("");
            })
            .join("");
    }

    function renderRailMeta() {
        if (!dom.railMeta) {
            return;
        }
        var preview = currentPreview();
        if (!preview || !preview.collection) {
            dom.railMeta.innerHTML = '<p class="vindb-empty-state">No file selected.</p>';
            return;
        }
        dom.railMeta.innerHTML = [
            renderRailRow("Collection", preview.collection.name),
            renderRailRow("Format", preview.collection.format.toUpperCase()),
            renderRailRow("Size", formatBytes(preview.collection.sizeBytes)),
            renderRailRow("Updated", formatDateTime(preview.collection.updatedAt)),
            renderRailRow("Checksum", preview.collection.checksum ? truncate(preview.collection.checksum, 24) : "Unavailable"),
            renderRailRow(
                "Page Slice",
                formatNumber(Number(preview.offset || 0) + 1) +
                    " - " +
                    formatNumber(
                        Math.min(
                            Number(preview.offset || 0) + Number(preview.limit || 0),
                            Number(preview.total || 0)
                        )
                    )
            ),
        ].join("");
    }

    function renderRailRow(label, value) {
        return '<div class="vindb-rail-row"><span>' +
            escapeHtml(label) +
            '</span><strong>' +
            escapeHtml(value) +
            "</strong></div>";
    }

    function renderRailInsights() {
        if (!dom.railInsights) {
            return;
        }
        var filtered = getVisibleRecords();
        var insights = computeInsights(filtered);
        var facts = [
            renderFact("Visible Rows", formatNumber(filtered.length)),
            renderFact("Approx Size", formatBytes(insights.approxBytes)),
            renderFact("Shapes", formatNumber(insights.shapeCount)),
            renderFact("Top Fields", formatNumber(insights.topFields.length)),
        ].join("");
        var chips = insights.topFields.length
            ? '<div class="case-message-reactions">' +
              insights.topFields
                  .map(function (entry) {
                      return '<span class="case-reaction-pill">' +
                          escapeHtml(humanizeKey(entry[0]) + " • " + formatNumber(entry[1])) +
                          "</span>";
                  })
                  .join("") +
              "</div>"
            : '<p class="vindb-empty-state">No field insights for this slice yet.</p>';

        dom.railInsights.innerHTML = [
            '<div class="case-room-facts-grid case-room-facts-grid-rail">',
            facts,
            "</div>",
            chips,
        ].join("");
    }

    function renderQuickSaveActions() {
        if (!dom.railActions) {
            return;
        }
        var collection = currentCollectionName();
        var preview = currentPreview();
        var manifestHref = collectionFileHref("manifest", null);
        var journalHref = collectionFileHref("journal", null);
        var fileHref = collection ? collectionFileHref("collection", collection) : manifestHref;
        var exportHref = preview ? currentViewExportHref() : manifestHref;

        var actionsMarkup = [
            '<a class="apply-button" href="' + escapeHtml(fileHref) + '">Save full .vindb</a>',
            '<a class="ghost-button" href="' + escapeHtml(exportHref) + '">Save current view</a>',
            '<a class="ghost-button" href="' + escapeHtml(manifestHref) + '">Save manifest</a>',
            '<a class="ghost-button" href="' + escapeHtml(journalHref) + '">Save journal</a>',
        ].join("");
        dom.railActions.innerHTML = actionsMarkup;

        if (dom.commandDownload) {
            dom.commandDownload.setAttribute("href", fileHref);
        }
        if (dom.commandExport) {
            dom.commandExport.setAttribute("href", exportHref);
        }
        if (dom.commandManifest) {
            dom.commandManifest.setAttribute("href", manifestHref);
        }
        if (dom.commandJournal) {
            dom.commandJournal.setAttribute("href", journalHref);
        }
    }

    function renderExportPanel() {
        if (!dom.exportPanel) {
            return;
        }
        var preview = currentPreview();
        var collection = currentCollectionName();
        var manifestHref = collectionFileHref("manifest", null);
        var journalHref = collectionFileHref("journal", null);
        var fileHref = collection ? collectionFileHref("collection", collection) : manifestHref;
        var exportHref = preview ? currentViewExportHref() : manifestHref;
        var codeSample = [
            'import { createVindbHttpClient } from "@vindevs/vindb/client";',
            "",
            'const db = createVindbHttpClient({',
            '  baseUrl: "https://vindevs.xyz",',
            "  headers: { Cookie: \"vindevs_session=...\" }",
            "});",
            "",
            "await db.findMany(" +
                JSON.stringify(collection || "UserProfile") +
                ", { take: " +
                JSON.stringify(preview ? preview.limit || 25 : 25) +
                " });",
        ].join("\n");

        dom.exportPanel.innerHTML = [
            '<section class="case-message-form case-utility-form">',
            '<div class="case-utility-form-head"><strong>Current Selection</strong><span>Save the whole collection file or just the currently loaded page.</span></div>',
            '<div class="case-form-actions">',
            '<a class="apply-button" href="' + escapeHtml(fileHref) + '">Save full .vindb</a>',
            '<a class="ghost-button" href="' + escapeHtml(exportHref) + '">Save current view</a>',
            '<a class="ghost-button" href="' + escapeHtml(manifestHref) + '">Save manifest</a>',
            '<a class="ghost-button" href="' + escapeHtml(journalHref) + '">Save journal</a>',
            "</div>",
            '<p class="case-form-note">Current view exports use the visible page slice so you can archive exactly what you are reviewing.</p>',
            "</section>",
            '<section class="case-message-form case-utility-form">',
            '<div class="case-utility-form-head"><strong>Dependency API</strong><span>Same direct VinDB dependency surface, but easier to scan than the old terminal reference.</span></div>',
            '<p class="vindb-api-note"><code>GET /api/special-access/vindb/status</code> • <code>GET /api/special-access/vindb</code> • <code>POST /api/special-access/vindb/query</code></p>',
            '<pre class="vindb-code-block">' + escapeHtml(codeSample) + "</pre>",
            "</section>",
        ].join("");
    }

    function currentSchema() {
        var preview = currentPreview();
        return preview && preview.schema ? preview.schema : null;
    }

    function buildFallbackSchema() {
        var preview = currentPreview();
        var records = preview && Array.isArray(preview.records) ? preview.records : [];
        var firstRecord = null;
        var index = 0;
        for (; index < records.length; index += 1) {
            if (isPlainObject(records[index])) {
                firstRecord = records[index];
                break;
            }
        }
        if (!firstRecord) {
            return null;
        }
        var fields = Object.keys(firstRecord).map(function (key) {
            return {
                key: key,
                label: humanizeKey(key),
                type: "Unknown",
                category: "system",
                color: "#9DAAB8",
                groupKey: "system",
                groupLabel: "System",
                groupDescription: "Fallback field grouping.",
                isList: Array.isArray(firstRecord[key]),
                isRequired: false,
                isUnique: false,
                isId: key === "id" || key === "_id",
                relationModel: null,
            };
        });
        return {
            model: currentCollectionName() || "Collection",
            entityLabel: currentCollectionName() || "Entity",
            description: "Fallback schema inferred from stored keys.",
            titleField: fields[0] ? fields[0].key : null,
            subtitleFields: fields.slice(1, 4).map(function (field) {
                return field.key;
            }),
            identityFields: fields
                .filter(function (field) {
                    return field.isId;
                })
                .map(function (field) {
                    return field.key;
                }),
            relationModels: [],
            groups: [
                {
                    key: "system",
                    label: "System",
                    description: "Fallback field grouping.",
                    color: "#9DAAB8",
                },
            ],
            fields: fields,
        };
    }

    function resolvedSchema() {
        return currentSchema() || buildFallbackSchema();
    }

    function schemaFieldsByGroup(schema) {
        var groupFields = {};
        if (!schema || !Array.isArray(schema.groups) || !Array.isArray(schema.fields)) {
            return groupFields;
        }
        schema.groups.forEach(function (group) {
            groupFields[group.key] = [];
        });
        schema.fields.forEach(function (field) {
            if (!groupFields[field.groupKey]) {
                groupFields[field.groupKey] = [];
            }
            groupFields[field.groupKey].push(field);
        });
        return groupFields;
    }

    function schemaFieldMap(schema) {
        var map = new Map();
        if (!schema || !Array.isArray(schema.fields)) {
            return map;
        }
        schema.fields.forEach(function (field) {
            map.set(field.key, field);
        });
        return map;
    }

    function hasRenderableValue(value) {
        if (value == null) {
            return false;
        }
        if (typeof value === "string") {
            return Boolean(value.trim());
        }
        if (Array.isArray(value)) {
            return value.length > 0;
        }
        if (isPlainObject(value)) {
            return Object.keys(value).length > 0;
        }
        return true;
    }

    function looksLikeIsoDate(value) {
        return (
            typeof value === "string" &&
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)
        );
    }

    function summarizeArray(value) {
        if (!Array.isArray(value)) {
            return summarizeScalar(value);
        }
        if (!value.length) {
            return "Empty list";
        }
        var scalarValues = value.filter(function (entry) {
            return (
                typeof entry === "string" ||
                typeof entry === "number" ||
                typeof entry === "boolean"
            );
        });
        if (scalarValues.length === value.length) {
            return scalarValues
                .slice(0, 3)
                .map(function (entry) {
                    return summarizeScalar(entry);
                })
                .join(", ") + (value.length > 3 ? " +" + (value.length - 3) : "");
        }
        return value.length + " linked item" + (value.length === 1 ? "" : "s");
    }

    function formatFieldValue(value) {
        if (value == null) {
            return "None";
        }
        if (looksLikeIsoDate(value)) {
            return formatDateTime(value);
        }
        if (typeof value === "boolean") {
            return value ? "Yes" : "No";
        }
        if (typeof value === "number") {
            return Number.isInteger(value) ? formatNumber(value) : String(value);
        }
        if (typeof value === "string") {
            var trimmed = value.trim();
            if (!trimmed) {
                return "Empty";
            }
            return trimmed.length > 140 ? trimmed.slice(0, 137) + "..." : trimmed;
        }
        if (Array.isArray(value)) {
            return summarizeArray(value);
        }
        if (isPlainObject(value)) {
            return Object.keys(value).length + " nested fields";
        }
        return String(value);
    }

    function extractInitials(value, fallback) {
        var source = String(value || fallback || "VD")
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map(function (part) {
                return part.slice(0, 1).toUpperCase();
            })
            .join("");
        return source || "VD";
    }

    function pickTitleValue(record, schema, fallback) {
        if (isPlainObject(record) && schema) {
            var candidateKeys = [];
            if (schema.titleField) {
                candidateKeys.push(schema.titleField);
            }
            if (Array.isArray(schema.identityFields)) {
                candidateKeys = candidateKeys.concat(schema.identityFields);
            }
            candidateKeys = candidateKeys.concat(preferredIdentityKeys());

            var seen = new Set();
            for (var i = 0; i < candidateKeys.length; i += 1) {
                var key = candidateKeys[i];
                if (!key || seen.has(key)) {
                    continue;
                }
                seen.add(key);
                var value = record[key];
                if (typeof value === "string" && value.trim()) {
                    return value.trim();
                }
                if (typeof value === "number") {
                    return String(value);
                }
            }
        }
        return fallback;
    }

    function pickSubtitleValue(record, schema) {
        if (!isPlainObject(record)) {
            return "";
        }
        var keys = schema && Array.isArray(schema.subtitleFields) && schema.subtitleFields.length
            ? schema.subtitleFields
            : ["status", "role", "type", "createdAt"];
        var parts = [];
        keys.forEach(function (key) {
            if (parts.length >= 3) {
                return;
            }
            if (!hasRenderableValue(record[key])) {
                return;
            }
            parts.push(humanizeKey(key) + ": " + formatFieldValue(record[key]));
        });
        return parts.join(" • ");
    }

    function buildEntityNarrative(record, schema) {
        if (!isPlainObject(record)) {
            return summarizeScalar(record);
        }
        var fields = schema && Array.isArray(schema.fields) ? schema.fields : [];
        var parts = [];
        fields.forEach(function (field) {
            if (parts.length >= 3) {
                return;
            }
            if (field.key === (schema && schema.titleField)) {
                return;
            }
            if (!hasRenderableValue(record[field.key])) {
                return;
            }
            parts.push(field.label + ": " + formatFieldValue(record[field.key]));
        });
        if (!parts.length) {
            return Object.keys(record).length + " fields captured in this entity.";
        }
        return parts.join(" • ");
    }

    function buildSearchText(record, schema) {
        if (!isPlainObject(record)) {
            return String(record == null ? "" : record);
        }
        var fields = schema && Array.isArray(schema.fields) && schema.fields.length
            ? schema.fields
            : Object.keys(record).map(function (key) {
                  return { key: key, label: humanizeKey(key) };
              });
        return fields
            .map(function (field) {
                if (!hasRenderableValue(record[field.key])) {
                    return "";
                }
                return field.label + " " + formatFieldValue(record[field.key]);
            })
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
    }

    function getVisibleRecords() {
        var preview = currentPreview();
        if (!preview || !Array.isArray(preview.records)) {
            return [];
        }
        var search = ui.search.trim().toLowerCase();
        if (!search) {
            return preview.records.slice();
        }
        var schema = resolvedSchema();
        return preview.records.filter(function (record) {
            return buildSearchText(record, schema).includes(search);
        });
    }

    function groupRecordFields(record, schema) {
        if (!schema || !isPlainObject(record)) {
            return [];
        }
        var fieldsByGroup = schemaFieldsByGroup(schema);
        return schema.groups
            .map(function (group) {
                var availableFields = (fieldsByGroup[group.key] || []).filter(function (field) {
                    return hasRenderableValue(record[field.key]);
                });
                return {
                    key: group.key,
                    label: group.label,
                    description: group.description,
                    color: group.color,
                    fields: availableFields,
                };
            })
            .filter(function (group) {
                return group.fields.length > 0;
            });
    }

    function renderFieldToken(field) {
        return [
            '<span class="vindb-field-token">',
            '<i style="background:',
            escapeHtml(field.color || "#9DAAB8"),
            '"></i>',
            escapeHtml(field.label),
            "</span>",
        ].join("");
    }

    function renderSchemaGroupChip(group, count) {
        return [
            '<div class="vindb-schema-chip" style="border-color:',
            escapeHtml((group.color || "#9DAAB8") + "33"),
            '; box-shadow: inset 0 0 0 1px ',
            escapeHtml((group.color || "#9DAAB8") + "12"),
            ';">',
            '<strong style="color:',
            escapeHtml(group.color || "#9DAAB8"),
            '">',
            escapeHtml(group.label),
            "</strong>",
            "<span>",
            escapeHtml(String(count) + " fields"),
            " • ",
            escapeHtml(group.description || "Grouped model fields."),
            "</span>",
            "</div>",
        ].join("");
    }

    function renderModelBoard() {
        if (!dom.modelBoard) {
            return;
        }
        var preview = currentPreview();
        if (!preview || !preview.collection) {
            dom.modelBoard.innerHTML = "";
            return;
        }

        var schema = resolvedSchema();
        if (!schema) {
            dom.modelBoard.innerHTML =
                '<article class="vindb-empty-model">No schema blueprint is available for this collection yet.</article>';
            return;
        }

        var fieldsByGroup = schemaFieldsByGroup(schema);
        var heroPills = [
            "Entity " + (schema.entityLabel || "Entity"),
            "Title " + (schema.titleField ? humanizeKey(schema.titleField) : "Auto"),
            formatNumber((schema.identityFields || []).length) + " identity fields",
            formatNumber((schema.relationModels || []).length) + " connected models",
            formatNumber(preview.total || 0) + " stored rows",
        ];

        var groupCards = (schema.groups || [])
            .map(function (group) {
                var fields = fieldsByGroup[group.key] || [];
                if (!fields.length) {
                    return "";
                }
                return [
                    '<article class="vindb-blueprint-card">',
                    '<div class="vindb-blueprint-head">',
                    '<i class="vindb-blueprint-dot" style="background:',
                    escapeHtml(group.color || "#9DAAB8"),
                    '"></i>',
                    "<h3>",
                    escapeHtml(group.label),
                    "</h3>",
                    '<span class="vindb-blueprint-count">',
                    escapeHtml(
                        formatNumber(fields.length) + (fields.length === 1 ? " field" : " fields")
                    ),
                    "</span>",
                    "</div>",
                    "<p>",
                    escapeHtml(group.description || "Grouped model fields."),
                    "</p>",
                    '<div class="vindb-field-token-list">',
                    fields.map(renderFieldToken).join(""),
                    "</div>",
                    "</article>",
                ].join("");
            })
            .join("");

        dom.modelBoard.innerHTML = [
            '<section class="vindb-model-hero">',
            "<h2>",
            escapeHtml(preview.collection.name + " • " + (schema.entityLabel || "Entity") + " Model"),
            "</h2>",
            "<p>",
            escapeHtml(
                schema.description ||
                    "Schema-first view for modeled entities, field roles, and stored relationships."
            ),
            "</p>",
            '<div class="vindb-hero-meta">',
            heroPills
                .map(function (pill) {
                    return '<span class="vindb-hero-pill">' + escapeHtml(pill) + "</span>";
                })
                .join(""),
            "</div>",
            "</section>",
            '<section class="vindb-blueprint-grid">',
            groupCards || '<article class="vindb-empty-model">No grouped fields are available for this schema.</article>',
            "</section>",
        ].join("");
    }

    function renderThreadHeader(filteredRecords) {
        var preview = currentPreview();
        var schema = resolvedSchema();
        var visibleCount = filteredRecords.length;
        var totalCount = preview ? Number(preview.total || 0) : 0;
        var scopeText = currentOverview().scope === "snapshot"
            ? "snapshot " + (currentOverview().snapshotKey || "latest")
            : "live mirror";

        if (dom.threadTitle) {
            dom.threadTitle.textContent = preview && preview.collection
                ? preview.collection.name + " model"
                : "No collection selected";
        }
        if (dom.threadCount) {
            dom.threadCount.textContent = visibleCount === totalCount
                ? formatNumber(totalCount) + " " + ((schema && schema.entityLabel) || "records").toLowerCase()
                : formatNumber(visibleCount) +
                  " of " +
                  formatNumber(totalCount) +
                  " " +
                  (((schema && schema.entityLabel) || "records").toLowerCase());
        }
        if (dom.threadSubtitle) {
            dom.threadSubtitle.textContent = preview && preview.collection
                ? "Viewing " +
                  (((schema && schema.entityLabel) || preview.collection.name).toLowerCase()) +
                  " entities from the " +
                  scopeText +
                  ". The schema board explains how each field is meant to be read."
                : "Select a mirrored collection to inspect its modeled entities.";
        }
    }

    function renderInlineFacts(filteredRecords) {
        if (!dom.inlineFacts) {
            return;
        }
        var preview = currentPreview();
        var schema = resolvedSchema();
        if (!preview) {
            dom.inlineFacts.innerHTML = "";
            return;
        }

        // Summary counts already live in the schema board hero pills; keep this
        // strip empty so the same facts are not shown twice.
        dom.inlineFacts.innerHTML = "";
    }

    function renderRecord(record, visibleIndex, absoluteIndex, collectionName) {
        var schema = resolvedSchema();
        var title = pickTitleValue(
            record,
            schema,
            collectionName + " #" + formatNumber(absoluteIndex)
        );
        var subtitle = pickSubtitleValue(record, schema);
        var narrative = buildEntityNarrative(record, schema);
        var groups = groupRecordFields(record, schema).slice(0, 4);
        var timestamp = getRecordTimestamp(record, absoluteIndex);

        return [
            '<article class="vindb-entity-card" data-visible-index="',
            escapeHtml(String(visibleIndex)),
            '">',
            '<header class="vindb-entity-header">',
            '<div class="case-message-avatar"><span class="vindb-record-avatar">',
            escapeHtml(extractInitials(title, collectionName)),
            "</span></div>",
            '<div class="vindb-entity-copy">',
            '<div class="vindb-entity-title-row">',
            "<strong>",
            escapeHtml(truncate(title, 96)),
            "</strong>",
            '<span class="vindb-model-badge">',
            escapeHtml((schema && schema.entityLabel) || collectionName),
            "</span>",
            "</div>",
            subtitle
                ? '<p class="vindb-entity-subtitle">' + escapeHtml(subtitle) + "</p>"
                : "",
            '<p class="vindb-entity-summary">',
            escapeHtml(narrative),
            "</p>",
            "</div>",
            '<div class="vindb-entity-meta">',
            "<span>Row ",
            escapeHtml(String(absoluteIndex)),
            "</span>",
            "<span>",
            escapeHtml(timestamp),
            "</span>",
            "</div>",
            "</header>",
            groups.length
                ? '<div class="vindb-entity-groups">' +
                  groups
                      .map(function (group) {
                          var renderedFields = group.fields.slice(0, 4).map(function (field) {
                              return [
                                  '<div class="vindb-entity-field">',
                                  '<span class="vindb-entity-field-label"><i style="background:',
                                  escapeHtml(field.color || "#9DAAB8"),
                                  '"></i>',
                                  escapeHtml(field.label),
                                  "</span>",
                                  '<span class="vindb-entity-field-value">',
                                  escapeHtml(formatFieldValue(record[field.key])),
                                  "</span>",
                                  "</div>",
                              ].join("");
                          });
                          if (group.fields.length > 4) {
                              renderedFields.push(
                                  '<div class="vindb-entity-field"><span class="vindb-entity-field-value">+' +
                                      escapeHtml(String(group.fields.length - 4)) +
                                      " more fields</span></div>"
                              );
                          }
                          return [
                              '<section class="vindb-entity-group" style="border-color:',
                              escapeHtml((group.color || "#9DAAB8") + "33"),
                              '">',
                              '<div class="vindb-entity-group-head"><strong>',
                              escapeHtml(group.label),
                              '</strong><i class="vindb-group-dot" style="background:',
                              escapeHtml(group.color || "#9DAAB8"),
                              '"></i></div>',
                              '<div class="vindb-entity-field-list">',
                              renderedFields.join(""),
                              "</div>",
                              "</section>",
                          ].join("");
                      })
                      .join("") +
                  "</div>"
                : '<article class="vindb-empty-model">No populated schema groups are visible for this entity.</article>',
            '<div class="vindb-record-actions">',
            '<button class="ghost-button case-message-reply-btn" type="button" data-copy-record-index="',
            escapeHtml(String(visibleIndex)),
            '">Copy JSON</button>',
            "</div>",
            '<details class="vindb-record-json" data-raw-record-index="',
            escapeHtml(String(visibleIndex)),
            '"><summary data-open-raw-record-index="',
            escapeHtml(String(visibleIndex)),
            '">Open raw .vindb payload</summary><pre hidden></pre></details>',
            "</article>",
        ].join("");
    }

    function vindbColumnMeta(schema) {
        var map = {};
        if (schema && Array.isArray(schema.fields)) {
            schema.fields.forEach(function (field) {
                if (field && field.key) {
                    map[field.key] = field;
                }
            });
        }
        return map;
    }

    function vindbOrderedColumns(records, schema) {
        var order = [];
        var seen = {};
        function add(key) {
            if (!key || seen[key]) {
                return;
            }
            seen[key] = true;
            order.push(key);
        }
        if (schema) {
            if (schema.titleField) {
                add(schema.titleField);
            }
            if (Array.isArray(schema.identityFields)) {
                schema.identityFields.forEach(add);
            }
            if (Array.isArray(schema.fields)) {
                schema.fields.forEach(function (field) {
                    add(field && field.key);
                });
            }
        }
        records.forEach(function (record) {
            if (isPlainObject(record)) {
                Object.keys(record).forEach(add);
            }
        });
        return order;
    }

    function vindbCellMeta(value) {
        if (value === null || value === undefined) {
            return { cls: "vd-null", text: "null" };
        }
        if (typeof value === "boolean") {
            return {
                cls: value ? "vd-bool vd-true" : "vd-bool vd-false",
                text: value ? "true" : "false",
            };
        }
        if (typeof value === "number") {
            return { cls: "vd-num", text: formatNumber(value) };
        }
        if (isPlainObject(value) && typeof value.$bigint === "string") {
            return { cls: "vd-num", text: value.$bigint };
        }
        if (isPlainObject(value) && typeof value.$date === "string") {
            return { cls: "vd-date", text: formatDateTime(value.$date) };
        }
        if (looksLikeIsoDate(value)) {
            return { cls: "vd-date", text: formatDateTime(value) };
        }
        if (Array.isArray(value)) {
            return { cls: "vd-chip", text: value.length + (value.length === 1 ? " item" : " items") };
        }
        if (isPlainObject(value)) {
            var count = Object.keys(value).length;
            return { cls: "vd-chip", text: count + (count === 1 ? " field" : " fields") };
        }
        var str = String(value).trim();
        if (!str) {
            return { cls: "vd-null", text: "empty" };
        }
        return { cls: "vd-text", text: str, full: str };
    }

    function vindbCellHtml(value) {
        var meta = vindbCellMeta(value);
        var display = meta.text.length > 64 ? meta.text.slice(0, 61) + "…" : meta.text;
        var title = meta.full && meta.full.length > 64 ? ' title="' + escapeHtml(meta.full) + '"' : "";
        return '<span class="' + meta.cls + '"' + title + ">" + escapeHtml(display) + "</span>";
    }

    function vindbDetailValueHtml(value) {
        if (value === null || value === undefined) {
            return '<span class="vd-null">null</span>';
        }
        if (typeof value === "boolean") {
            return '<span class="' + (value ? "vd-bool vd-true" : "vd-bool vd-false") + '">' + value + "</span>";
        }
        if (typeof value === "number") {
            return '<span class="vd-num">' + escapeHtml(formatNumber(value)) + "</span>";
        }
        if (isPlainObject(value) && typeof value.$bigint === "string") {
            return '<span class="vd-num">' + escapeHtml(value.$bigint) + "</span>";
        }
        if (isPlainObject(value) && typeof value.$date === "string") {
            return '<span class="vd-date">' + escapeHtml(formatDateTime(value.$date)) + "</span>";
        }
        if (looksLikeIsoDate(value)) {
            return '<span class="vd-date">' + escapeHtml(formatDateTime(value)) + "</span>";
        }
        if (Array.isArray(value) || isPlainObject(value)) {
            var json;
            try {
                json = JSON.stringify(value, null, 2);
            } catch (_error) {
                json = String(value);
            }
            if (json.length > 800) {
                json = json.slice(0, 797) + "…";
            }
            return "<code>" + escapeHtml(json) + "</code>";
        }
        return escapeHtml(String(value));
    }

    function vindbRenderDetail(record) {
        var schema = resolvedSchema();
        var colMeta = vindbColumnMeta(schema);
        var keys = isPlainObject(record) ? Object.keys(record) : [];
        var fields = keys
            .map(function (key) {
                var meta = colMeta[key] || {};
                var color = meta.color || "#9DAAB8";
                var label = meta.label || humanizeKey(key);
                return [
                    '<div class="vindb-detail-field"><span class="k"><i style="background:',
                    escapeHtml(color),
                    '"></i>',
                    escapeHtml(label),
                    '</span><span class="v">',
                    vindbDetailValueHtml(record[key]),
                    "</span></div>",
                ].join("");
            })
            .join("");
        var json;
        try {
            json = JSON.stringify(record, null, 2);
        } catch (_error) {
            json = String(record);
        }
        return [
            '<div class="vindb-detail">',
            '<div class="vindb-detail-fields">',
            fields ||
                '<div class="vindb-detail-field"><span class="v">No fields on this record.</span></div>',
            "</div>",
            '<div class="vindb-detail-side">',
            '<div class="vindb-detail-side-head"><strong>Raw .vindb document</strong></div>',
            '<pre class="vindb-detail-json">',
            escapeHtml(json),
            "</pre>",
            "</div>",
            "</div>",
        ].join("");
    }

    function toggleRowDetail(rowEl) {
        if (!rowEl || !dom.recordFeed) {
            return;
        }
        var existing = rowEl.nextElementSibling;
        if (existing && existing.classList.contains("vindb-detail-row")) {
            existing.parentNode.removeChild(existing);
            rowEl.classList.remove("is-open");
            return;
        }
        var openRows = dom.recordFeed.querySelectorAll(".vindb-row.is-open");
        Array.prototype.forEach.call(openRows, function (other) {
            other.classList.remove("is-open");
            var sibling = other.nextElementSibling;
            if (sibling && sibling.classList.contains("vindb-detail-row")) {
                sibling.parentNode.removeChild(sibling);
            }
        });
        var index = Number(rowEl.getAttribute("data-vindb-row"));
        var record = getVisibleRecords()[index];
        if (!record) {
            return;
        }
        var detail = document.createElement("tr");
        detail.className = "vindb-detail-row";
        detail.innerHTML =
            '<td colspan="' + rowEl.children.length + '">' + vindbRenderDetail(record) + "</td>";
        rowEl.parentNode.insertBefore(detail, rowEl.nextElementSibling);
        rowEl.classList.add("is-open");
    }

    function renderRecordFeed() {
        if (!dom.recordFeed || !dom.pagination) {
            return;
        }

        var preview = currentPreview();
        if (!preview || !preview.collection) {
            dom.recordFeed.innerHTML =
                '<div class="vindb-table-empty">No collection selected for this scope yet.</div>';
            dom.pagination.innerHTML = "";
            renderThreadHeader([]);
            renderInlineFacts([]);
            return;
        }

        var filtered = getVisibleRecords();
        renderThreadHeader(filtered);
        renderInlineFacts(filtered);

        if (!filtered.length) {
            dom.recordFeed.innerHTML =
                '<div class="vindb-table-empty">' +
                (ui.search
                    ? "No rows on this page match the current search."
                    : "This collection has no rows in the current slice. The schema board above still describes the model.") +
                "</div>";
        } else {
            var schema = resolvedSchema();
            var colMeta = vindbColumnMeta(schema);
            var columns = vindbOrderedColumns(filtered, schema);
            var offset = Number(preview.offset || 0);

            var head = columns
                .map(function (key) {
                    var meta = colMeta[key] || {};
                    var label = meta.label || humanizeKey(key);
                    var dot = meta.color
                        ? '<span class="vd-col-dot" style="background:' +
                          escapeHtml(meta.color) +
                          '"></span>'
                        : "";
                    var type = meta.type
                        ? '<span class="vd-col-type">' + escapeHtml(String(meta.type)) + "</span>"
                        : "";
                    return "<th>" + dot + escapeHtml(label) + type + "</th>";
                })
                .join("");

            var rows = filtered
                .map(function (record, index) {
                    var cells = columns
                        .map(function (key, columnIndex) {
                            var value = isPlainObject(record) ? record[key] : undefined;
                            if (columnIndex === 0) {
                                var meta0 = vindbCellMeta(value);
                                var text =
                                    meta0.text.length > 48
                                        ? meta0.text.slice(0, 45) + "…"
                                        : meta0.text;
                                return (
                                    '<td><span class="vd-row-num">' +
                                    formatNumber(offset + index + 1) +
                                    '</span><span class="vd-id" title="' +
                                    escapeHtml(meta0.full || meta0.text) +
                                    '">' +
                                    escapeHtml(text) +
                                    "</span></td>"
                                );
                            }
                            return "<td>" + vindbCellHtml(value) + "</td>";
                        })
                        .join("");
                    return '<tr class="vindb-row" data-vindb-row="' + index + '">' + cells + "</tr>";
                })
                .join("");

            dom.recordFeed.innerHTML = [
                '<div class="vindb-table-shell">',
                '<div class="vindb-table-toolbar">',
                "<strong>",
                escapeHtml(preview.collection.name),
                "</strong>",
                '<span class="vd-dot-sep">',
                escapeHtml(formatNumber(preview.total || 0) + " records"),
                "</span>",
                '<span class="vd-dot-sep">',
                escapeHtml(columns.length + " columns"),
                "</span>",
                '<span class="vd-tool-spacer"></span>',
                '<span class="vd-tool-hint">Select a row to inspect the full document</span>',
                "</div>",
                '<div class="vindb-table-wrap"><table class="vindb-table"><thead><tr>',
                head,
                "</tr></thead><tbody>",
                rows,
                "</tbody></table></div>",
                "</div>",
            ].join("");
        }

        var start = Number(preview.offset || 0) + 1;
        var end = Math.min(
            Number(preview.offset || 0) + Number(preview.limit || 0),
            Number(preview.total || 0)
        );
        dom.pagination.innerHTML = [
            '<span class="vindb-pagination-copy">',
            escapeHtml(
                preview.total
                    ? "Showing " +
                          formatNumber(start) +
                          " - " +
                          formatNumber(end) +
                          " of " +
                          formatNumber(preview.total)
                    : "No records in this view"
            ),
            "</span>",
            '<div class="vindb-control-actions">',
            preview.hasPrevious
                ? '<button class="ghost-button" type="button" data-vindb-page="previous">Previous page</button>'
                : "",
            preview.hasNext
                ? '<button class="ghost-button" type="button" data-vindb-page="next">Next page</button>'
                : "",
            "</div>",
        ].join("");
    }

    function renderRailMeta() {
        if (!dom.railMeta) {
            return;
        }
        var preview = currentPreview();
        var schema = resolvedSchema();
        if (!preview || !preview.collection) {
            dom.railMeta.innerHTML = '<p class="vindb-empty-state">No file selected.</p>';
            return;
        }
        dom.railMeta.innerHTML = [
            renderRailRow("Collection", preview.collection.name),
            renderRailRow("Entity", schema ? schema.entityLabel : "Record"),
            renderRailRow(
                "Title Field",
                schema && schema.titleField ? humanizeKey(schema.titleField) : "Auto"
            ),
            renderRailRow("Format", preview.collection.format.toUpperCase()),
            renderRailRow("Size", formatBytes(preview.collection.sizeBytes)),
            renderRailRow("Updated", formatDateTime(preview.collection.updatedAt)),
            renderRailRow(
                "Checksum",
                preview.collection.checksum
                    ? truncate(preview.collection.checksum, 24)
                    : "Unavailable"
            ),
            renderRailRow(
                "Page Slice",
                formatNumber(Number(preview.offset || 0) + 1) +
                    " - " +
                    formatNumber(
                        Math.min(
                            Number(preview.offset || 0) + Number(preview.limit || 0),
                            Number(preview.total || 0)
                        )
                    )
            ),
        ].join("");
    }

    function renderRailInsights() {
        if (!dom.railInsights) {
            return;
        }
        var filtered = getVisibleRecords();
        var insights = computeInsights(filtered);
        var schema = resolvedSchema();

        if (!schema) {
            dom.railInsights.innerHTML = [
                '<div class="case-room-facts-grid case-room-facts-grid-rail">',
                renderFact("Visible Rows", formatNumber(filtered.length)),
                renderFact("Approx Size", formatBytes(insights.approxBytes)),
                renderFact("Shapes", formatNumber(insights.shapeCount)),
                "</div>",
            ].join("");
            return;
        }

        var groupCoverage = (schema.groups || []).map(function (group) {
            var totalFields = (schema.fields || []).filter(function (field) {
                return field.groupKey === group.key;
            });
            var activeFields = totalFields.filter(function (field) {
                return filtered.some(function (record) {
                    return isPlainObject(record) && hasRenderableValue(record[field.key]);
                });
            });
            return {
                label: group.label,
                color: group.color,
                total: totalFields.length,
                active: activeFields.length,
            };
        });

        dom.railInsights.innerHTML = [
            '<div class="case-room-facts-grid case-room-facts-grid-rail">',
            renderFact("Visible Rows", formatNumber(filtered.length)),
            renderFact("Approx Size", formatBytes(insights.approxBytes)),
            renderFact("Groups", formatNumber((schema.groups || []).length)),
            renderFact("Relations", formatNumber((schema.relationModels || []).length)),
            "</div>",
            '<div class="vindb-schema-chip-row">',
            groupCoverage
                .map(function (entry) {
                    return [
                        '<div class="vindb-schema-chip" style="border-color:',
                        escapeHtml((entry.color || "#9DAAB8") + "33"),
                        '">',
                        '<strong style="color:',
                        escapeHtml(entry.color || "#9DAAB8"),
                        '">',
                        escapeHtml(entry.label),
                        "</strong>",
                        "<span>",
                        escapeHtml(
                            formatNumber(entry.active) +
                                " of " +
                                formatNumber(entry.total) +
                                " fields active"
                        ),
                        "</span></div>",
                    ].join("");
                })
                .join(""),
            "</div>",
        ].join("");
    }

    function renderRuntimeSummary() {
        var overview = currentOverview();
        var preview = currentPreview();
        var status = runtimeStatus || dashboard.runtimeStatus || {};
        var failover = Boolean(status.failoverActive);
        var scopeLabel = overview.scope === "snapshot" ? "Snapshot" : "Live Mirror";
        var collectionCount = Array.isArray(overview.collections) ? overview.collections.length : 0;
        var visibleTotal = preview ? Number(preview.total || 0) : 0;
        var lastPrimary = formatDateTime(
            status.lastPrimarySuccessAt ||
                (status.manifest &&
                    status.manifest.payload &&
                    status.manifest.payload.lastPrimarySuccessAt)
        );

        if (dom.modePill) {
            dom.modePill.textContent = failover ? "Failover Active" : "Mongo Primary Ready";
            dom.modePill.className =
                "case-status " + (failover ? "case-status-warning" : "case-status-info");
        }
        if (dom.commandNote) {
            dom.commandNote.textContent = failover
                ? "VinDB is serving in dependency mode. Schema, collections, and exports remain fully readable even while Mongo is offline."
                : "Mongo is healthy. VinDB still keeps the same modeled files and daily recovery snapshots ready.";
        }
        if (dom.commandMeta) {
            dom.commandMeta.innerHTML = [
                "<span>" + escapeHtml(formatNumber(collectionCount)) + " collections</span>",
                "<span>" + escapeHtml(formatNumber(visibleTotal)) + " rows in view</span>",
                "<span>Last primary success " + escapeHtml(lastPrimary) + "</span>",
            ].join("");
        }
        if (dom.runtimeTitle) {
            dom.runtimeTitle.textContent = failover
                ? "VinDB Serving Live Traffic"
                : "Mongo + VinDB Healthy";
        }
        if (dom.runtimePill) {
            dom.runtimePill.textContent = failover ? "Failover Active" : "Primary Healthy";
            dom.runtimePill.className =
                "case-status " + (failover ? "case-status-warning" : "case-status-info");
        }
        if (dom.scopePill) {
            dom.scopePill.textContent = scopeLabel;
        }
        if (dom.runtimeNote) {
            dom.runtimeNote.textContent = failover
                ? "VinDB is currently answering reads and writes directly."
                : "VinDB is mirrored alongside the primary and ready for instant takeover.";
        }
        if (dom.runtimeMeta) {
            dom.runtimeMeta.innerHTML = [
                "<span>" +
                    escapeHtml(formatNumber((status.models || []).length)) +
                    " models</span>",
                "<span>" +
                    escapeHtml(formatNumber(status.journalDepth || 0)) +
                    " queued writes</span>",
                "<span>" +
                    escapeHtml(formatNumber((status.supportedOperations || []).length)) +
                    " direct ops</span>",
            ].join("");
        }
    }

    function renderExportPanel() {
        if (!dom.exportPanel) {
            return;
        }
        var preview = currentPreview();
        var schema = resolvedSchema();
        var collection = currentCollectionName();
        var manifestHref = collectionFileHref("manifest", null);
        var journalHref = collectionFileHref("journal", null);
        var fileHref = collection ? collectionFileHref("collection", collection) : manifestHref;
        var exportHref = preview ? currentViewExportHref() : manifestHref;
        var codeSample = [
            'import { createVindbHttpClient } from "@vindevs/vindb/client";',
            "",
            'const db = createVindbHttpClient({',
            '  baseUrl: "https://vindevs.xyz",',
            "  headers: { Cookie: \"vindevs_session=...\" }",
            "});",
            "",
            "await db.collection(" +
                JSON.stringify(collection || "UserProfile") +
                ").findMany({ take: " +
                JSON.stringify(preview ? preview.limit || 25 : 25) +
                " });",
        ].join("\n");

        dom.exportPanel.innerHTML = [
            '<section class="case-message-form case-utility-form">',
            '<div class="case-utility-form-head"><strong>Save modeled data</strong><span>Exports preserve the entity schema, group descriptions, and per-field colors inside the .vindb file.</span></div>',
            '<div class="case-form-actions">',
            '<a class="apply-button" href="' + escapeHtml(fileHref) + '">Save full .vindb</a>',
            '<a class="ghost-button" href="' + escapeHtml(exportHref) + '">Save current view</a>',
            '<a class="ghost-button" href="' + escapeHtml(manifestHref) + '">Save manifest</a>',
            '<a class="ghost-button" href="' + escapeHtml(journalHref) + '">Save journal</a>',
            "</div>",
            '<p class="case-form-note">' +
                escapeHtml(
                    schema
                        ? "This collection exports as " +
                              schema.entityLabel +
                              " entities with a readable schema blueprint embedded in the file."
                        : "Current view exports preserve only the currently visible rows."
                ) +
                "</p>",
            "</section>",
            '<section class="case-message-form case-utility-form">',
            '<div class="case-utility-form-head"><strong>Dependency API</strong><span>Mongo-style document access, but centered on modeled entities instead of raw terminal dumps.</span></div>',
            '<p class="vindb-api-note"><code>GET /api/special-access/vindb/status</code> • <code>GET /api/special-access/vindb</code> • <code>POST /api/special-access/vindb/query</code></p>',
            '<pre class="vindb-code-block">' + escapeHtml(codeSample) + "</pre>",
            "</section>",
        ].join("");
    }

    function hydrateRawRecord(visibleIndex, detailsNode) {
        if (!detailsNode) {
            return;
        }
        var pre = detailsNode.querySelector("pre");
        if (!pre || pre.dataset.loaded === "true") {
            if (pre) {
                pre.hidden = false;
            }
            return;
        }
        var records = getVisibleRecords();
        var record = records[visibleIndex];
        if (typeof record === "undefined") {
            return;
        }
        try {
            pre.textContent = JSON.stringify(record, null, 2);
            pre.dataset.loaded = "true";
            pre.hidden = false;
        } catch (_error) {
            pre.textContent = String(record);
            pre.dataset.loaded = "true";
            pre.hidden = false;
        }
    }

    function syncControls() {
        var overview = currentOverview();
        var preview = currentPreview();
        setSelectOptions(
            dom.scopeSelect,
            [
                { value: "live", label: "Live mirror" },
                { value: "snapshot", label: "Daily snapshot" },
            ],
            overview.scope || "live",
            false
        );

        var snapshotOptions = overview.scope === "snapshot" && Array.isArray(overview.snapshots) && overview.snapshots.length
            ? overview.snapshots.map(function (entry) {
                  return {
                      value: entry.key,
                      label: entry.key + " (" + formatNumber(entry.collectionCount) + " collections)",
                  };
              })
            : [{ value: "", label: "Latest available" }];
        setSelectOptions(
            dom.snapshotSelect,
            snapshotOptions,
            overview.snapshotKey || "",
            overview.scope !== "snapshot"
        );

        var collectionOptions = Array.isArray(overview.collections) && overview.collections.length
            ? overview.collections.map(function (entry) {
                  return {
                      value: entry.name,
                      label: entry.name + " (" + formatNumber(entry.recordCount) + ")",
                  };
              })
            : [];
        // Collection is a type-ahead input backed by a datalist, so the user can
        // just type a model name instead of hunting through 130+ options.
        if (dom.collectionOptions) {
            dom.collectionOptions.innerHTML = collectionOptions
                .map(function (item) {
                    return (
                        '<option value="' +
                        escapeHtml(item.value) +
                        '">' +
                        escapeHtml(item.label) +
                        "</option>"
                    );
                })
                .join("");
        }
        // Don't clobber a field the user is actively typing into.
        if (dom.collectionSelect && document.activeElement !== dom.collectionSelect) {
            dom.collectionSelect.value = currentCollectionName() || "";
        }

        if (
            dom.limitSelect &&
            preview &&
            document.activeElement !== dom.limitSelect
        ) {
            dom.limitSelect.value = String(preview.limit || 25);
        }
    }

    function renderAll() {
        syncControls();
        renderRuntimeSummary();
        renderModelBoard();
        renderRecordFeed();
        renderCollections();
        renderSnapshots();
        renderRailMeta();
        renderRailInsights();
        renderQuickSaveActions();
        renderExportPanel();
        applyPanelState();
    }

    function applyPanelState() {
        dom.panels.forEach(function (panel) {
            var isActive = panel.getAttribute("data-vindb-panel") === ui.panel;
            panel.hidden = !isActive;
        });
        dom.dockButtons.forEach(function (button) {
            var isActive = button.getAttribute("data-vindb-dock") === ui.panel;
            button.classList.toggle("is-active", isActive);
            button.setAttribute("aria-pressed", isActive ? "true" : "false");
        });
    }

    function buildParamsFromForm(offsetOverride) {
        var params = new URLSearchParams();
        var scope = dom.scopeSelect ? dom.scopeSelect.value || "live" : "live";
        params.set("scope", scope);
        if (scope === "snapshot" && dom.snapshotSelect && dom.snapshotSelect.value) {
            params.set("snapshot", dom.snapshotSelect.value);
        }
        if (dom.collectionSelect && dom.collectionSelect.value) {
            params.set("collection", dom.collectionSelect.value);
        }
        if (typeof offsetOverride === "number" && offsetOverride > 0) {
            params.set("offset", String(offsetOverride));
        }
        if (dom.limitSelect && dom.limitSelect.value) {
            params.set("limit", dom.limitSelect.value);
        }
        return params;
    }

    async function loadDashboard(searchParams, successMessage) {
        ui.requestId += 1;
        var currentRequestId = ui.requestId;
        setBusy(true);
        setBrowserStatus("Loading VinDB view...", "info");

        try {
            var url = new URL(endpoints.dashboard, window.location.origin);
            url.search = searchParams.toString();
            var response = await fetch(url.toString(), {
                credentials: "same-origin",
                headers: {
                    Accept: "application/json",
                },
            });
            var payload = await response.json();
            if (!response.ok || payload.success === false) {
                throw new Error(payload.error || "Unable to load the requested VinDB view.");
            }
            if (currentRequestId !== ui.requestId) {
                return;
            }
            dashboard = payload;
            runtimeStatus = payload.runtimeStatus || runtimeStatus;
            ui.search = "";
            if (dom.searchInput) {
                dom.searchInput.value = "";
            }
            pushHistoryState();
            renderAll();
            setBrowserStatus(successMessage || "VinDB view updated.", "success");
        } catch (error) {
            console.error("VinDB dashboard refresh failed:", error);
            setBrowserStatus(
                error && error.message ? error.message : "Unable to update VinDB view.",
                "error"
            );
        } finally {
            if (currentRequestId === ui.requestId) {
                setBusy(false);
            }
        }
    }

    async function refreshRuntimeStatus() {
        try {
            var response = await fetch(endpoints.status, {
                credentials: "same-origin",
                headers: { Accept: "application/json" },
            });
            var payload = await response.json();
            if (!response.ok || payload.success === false) {
                return;
            }
            runtimeStatus = payload.status || runtimeStatus;
            renderRuntimeSummary();
        } catch (_error) {
            return;
        }
    }

    function activatePanel(panel) {
        ui.panel = panel;
        applyPanelState();
    }

    async function copyRecordAtIndex(visibleIndex) {
        var records = getVisibleRecords();
        var record = records[visibleIndex];
        if (typeof record === "undefined") {
            return;
        }
        try {
            await navigator.clipboard.writeText(JSON.stringify(record, null, 2));
            setBrowserStatus("Record JSON copied to clipboard.", "success");
        } catch (error) {
            console.error("Failed to copy VinDB record:", error);
            setBrowserStatus("Unable to copy record JSON.", "error");
        }
    }

    if (dom.browserForm) {
        dom.browserForm.addEventListener("submit", function (event) {
            event.preventDefault();
            loadDashboard(buildParamsFromForm(0), "VinDB selection loaded.");
        });
    }

    function knownCollectionNames() {
        var overview = currentOverview();
        return Array.isArray(overview.collections)
            ? overview.collections.map(function (entry) {
                  return entry.name;
              })
            : [];
    }

    // Apply scope/snapshot/rows changes instantly; the collection input applies
    // on a real match (datalist pick or exact type) and otherwise waits for Enter.
    [dom.scopeSelect, dom.snapshotSelect, dom.limitSelect].forEach(function (el) {
        if (!el) return;
        el.addEventListener("change", function () {
            loadDashboard(buildParamsFromForm(0), "VinDB selection loaded.");
        });
    });
    if (dom.collectionSelect) {
        dom.collectionSelect.addEventListener("change", function () {
            var value = String(dom.collectionSelect.value || "").trim();
            if (!value || knownCollectionNames().indexOf(value) !== -1) {
                loadDashboard(buildParamsFromForm(0), "Collection loaded.");
            }
        });
    }

    if (dom.searchInput) {
        dom.searchInput.addEventListener("input", function (event) {
            ui.search = event.target && typeof event.target.value === "string"
                ? event.target.value
                : "";
            renderRecordFeed();
            renderRailInsights();
            renderExportPanel();
        });
    }

    if (dom.refreshButton) {
        dom.refreshButton.addEventListener("click", function () {
            var preview = currentPreview();
            var nextOffset = preview ? Number(preview.offset || 0) : 0;
            loadDashboard(buildParamsFromForm(nextOffset), "VinDB refreshed.");
        });
    }

    if (dom.recoveryButton) {
        dom.recoveryButton.addEventListener("click", function () {
            startMarketplaceRecovery();
        });
    }

    if (dom.recoveryRefreshButton) {
        dom.recoveryRefreshButton.addEventListener("click", function () {
            refreshRecoveryStatus(false);
        });
    }

    dom.dockButtons.forEach(function (button) {
        button.addEventListener("click", function () {
            var panel = button.getAttribute("data-vindb-dock") || "thread";
            activatePanel(panel);
        });
    });

    document.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !(target instanceof HTMLElement)) {
            return;
        }

        var previousButton = target.closest("[data-vindb-page='previous']");
        if (previousButton) {
            var preview = currentPreview();
            if (!preview) return;
            var previousOffset = Math.max(0, Number(preview.offset || 0) - Number(preview.limit || 25));
            loadDashboard(buildParamsFromForm(previousOffset), "Loaded previous page.");
            return;
        }

        var nextButton = target.closest("[data-vindb-page='next']");
        if (nextButton) {
            var current = currentPreview();
            if (!current) return;
            var nextOffset = Number(current.offset || 0) + Number(current.limit || 25);
            loadDashboard(buildParamsFromForm(nextOffset), "Loaded next page.");
            return;
        }

        var collectionButton = target.closest("[data-open-collection]");
        if (collectionButton && !target.closest("a[href]")) {
            var collectionName = collectionButton.getAttribute("data-open-collection") || "";
            var params = buildParamsFromForm(0);
            if (collectionName) {
                params.set("collection", collectionName);
            }
            activatePanel("thread");
            loadDashboard(params, "Collection loaded.");
            return;
        }

        var snapshotButton = target.closest("[data-open-snapshot]");
        if (snapshotButton) {
            var snapshotKey = snapshotButton.getAttribute("data-open-snapshot") || "";
            var paramsForSnapshot = buildParamsFromForm(0);
            paramsForSnapshot.set("scope", "snapshot");
            if (snapshotKey) {
                paramsForSnapshot.set("snapshot", snapshotKey);
            }
            activatePanel("thread");
            loadDashboard(paramsForSnapshot, "Snapshot loaded.");
            return;
        }

        var copyButton = target.closest("[data-copy-record-index]");
        if (copyButton) {
            var rawIndex = Number(copyButton.getAttribute("data-copy-record-index"));
            if (Number.isFinite(rawIndex)) {
                copyRecordAtIndex(rawIndex);
            }
            return;
        }

        var tableRow = target.closest("[data-vindb-row]");
        if (tableRow && dom.recordFeed && dom.recordFeed.contains(tableRow)) {
            if (!target.closest("a, button, input, summary")) {
                toggleRowDetail(tableRow);
                return;
            }
        }

        var rawSummary = target.closest("[data-open-raw-record-index]");
        if (rawSummary) {
            var recordIndex = Number(
                rawSummary.getAttribute("data-open-raw-record-index")
            );
            if (Number.isFinite(recordIndex)) {
                hydrateRawRecord(recordIndex, rawSummary.closest("details"));
            }
        }
    });

    renderAll();
    renderRecoveryStatus();
    refreshRecoveryStatus(true);
    window.setInterval(function () {
        refreshRuntimeStatus();
        refreshRecoveryStatus(true);
    }, 10000);
})();
