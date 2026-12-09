(() => {
    "use strict";

    const root = document.querySelector("[data-security-center]");
    if (!(root instanceof HTMLElement)) return;

    const ENDPOINT = "/api/staff/security-center";
    const POLL_INTERVAL_MS = 20_000;
    const csrfToken =
        document.querySelector('meta[name="csrf-token"]')?.getAttribute("content")?.trim() ||
        "";

    const elements = {
        liveStatus: root.querySelector("[data-live-status]"),
        authoritySummary: root.querySelector("[data-authority-summary]"),
        refresh: root.querySelector("[data-security-refresh]"),
        controlState: root.querySelector("[data-control-state]"),
        riskScore: root.querySelector("[data-risk-score]"),
        emergencyMode: root.querySelector("[data-emergency-mode]"),
        controlUpdated: root.querySelector("[data-control-updated]"),
        diagnostic: root.querySelector("[data-diagnostic]"),
        diagnosticText: root.querySelector("[data-diagnostic-text]"),
        eventCount: root.querySelector("[data-event-count]"),
        eventsBody: root.querySelector("[data-events-body]"),
        recoverySummary: root.querySelector("[data-recovery-summary]"),
        recoverySteps: root.querySelector("[data-recovery-steps]"),
        healthChecks: root.querySelector("[data-health-checks]"),
        recoveryControls: root.querySelector("[data-recovery-controls]"),
        approvalGuidance: root.querySelector("[data-approval-guidance]"),
        approvalButton: root.querySelector("[data-recovery-approval]"),
        compromiseForm: root.querySelector("[data-compromise-form]"),
        tokenForm: root.querySelector("[data-token-form]"),
        tokenSubmit: root.querySelector("[data-token-submit]"),
        secureContext: root.querySelector("[data-secure-context]"),
        actionStatus: root.querySelector("[data-action-status]"),
        map: root.querySelector("[data-security-map]"),
        mapStatus: root.querySelector("[data-map-status]"),
        mapTableBody: root.querySelector("[data-map-table-body]"),
        vinsecSummary: root.querySelector("[data-vinsec-summary]"),
        vinsecIncidents: root.querySelector("[data-vinsec-incidents]"),
        altClusters: root.querySelector("[data-alt-clusters]"),
        auditCount: root.querySelector("[data-audit-count]"),
        auditList: root.querySelector("[data-audit-list]"),
    };

    let currentApprovalId = null;
    let loading = false;
    let pollTimer = null;
    let leafletPromise = null;
    let leafletMap = null;
    let leafletResizeObserver = null;
    let renderedMapSignature = "";
    let mapRenderSequence = 0;

    const isRecord = (value) =>
        Boolean(value) && typeof value === "object" && !Array.isArray(value);

    const asRecord = (value) => (isRecord(value) ? value : {});
    const asArray = (value) => (Array.isArray(value) ? value : []);

    const firstDefined = (...values) => {
        for (const value of values) {
            if (value !== undefined && value !== null) return value;
        }
        return undefined;
    };

    const redactSecrets = (value) =>
        value
            .replace(
                /\b(?:discord[ _-]?token|bot[ _-]?token|authorization)\s*[:=]\s*\S+/gi,
                "[sensitive value removed]",
            )
            .replace(
                /\b(?:mfa\.)?[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}\b/g,
                "[sensitive value removed]",
            );

    const displayText = (value, fallback = "Not available", maxLength = 1600) => {
        if (typeof value === "number" && Number.isFinite(value)) {
            return String(value);
        }
        if (typeof value === "boolean") return value ? "Yes" : "No";
        if (typeof value !== "string") return fallback;
        const normalized = redactSecrets(value.trim()).slice(0, maxLength);
        return normalized || fallback;
    };

    const finiteNumber = (value, fallback = 0) => {
        const parsed = typeof value === "number" ? value : Number(value);
        return Number.isFinite(parsed) ? parsed : fallback;
    };

    const boundedCount = (value) =>
        Math.max(0, Math.min(999_999_999, Math.round(finiteNumber(value, 0))));

    const booleanValue = (value) =>
        value === true || value === "true" || value === 1 || value === "1";

    const humanize = (value, fallback = "Unknown") => {
        const raw = displayText(value, fallback, 120);
        if (raw === fallback) return fallback;
        return raw
            .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
            .replace(/[_-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .replace(/\b\w/g, (character) => character.toUpperCase());
    };

    const formatDate = (value) => {
        if (!value) return "Not available";
        const date = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(date.getTime())) return "Not available";
        return date.toLocaleString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    const createElement = (tagName, className, text) => {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    };

    const replaceWithEmpty = (container, message) => {
        if (!(container instanceof Element)) return;
        const empty = createElement("p", "sc-empty", message);
        container.replaceChildren(empty);
    };

    const appendEmptyTableRow = (body, message, columns) => {
        if (!(body instanceof HTMLTableSectionElement)) return;
        const row = document.createElement("tr");
        const cell = createElement("td", "sc-empty", message);
        cell.colSpan = columns;
        row.appendChild(cell);
        body.replaceChildren(row);
    };

    const setLiveStatus = (message, tone = "info") => {
        if (!(elements.liveStatus instanceof HTMLElement)) return;
        elements.liveStatus.textContent = message;
        elements.liveStatus.dataset.tone = tone;
    };

    const setActionStatus = (message, tone = "info") => {
        if (!(elements.actionStatus instanceof HTMLElement)) return;
        elements.actionStatus.textContent = message;
        elements.actionStatus.dataset.tone = tone;
    };

    const normalizeTone = (value) => {
        const normalized = String(value || "").toLowerCase();
        if (
            normalized.includes("critical") ||
            normalized.includes("compromised") ||
            normalized.includes("danger") ||
            normalized.includes("blocked")
        ) {
            return "critical";
        }
        if (normalized.includes("fail") || normalized.includes("error")) return "failed";
        if (
            normalized.includes("high") ||
            normalized.includes("suspicious") ||
            normalized.includes("warning") ||
            normalized.includes("pending") ||
            normalized.includes("waiting") ||
            normalized.includes("deploy")
        ) {
            return "warning";
        }
        if (
            normalized.includes("pass") ||
            normalized.includes("success") ||
            normalized.includes("healthy") ||
            normalized.includes("recover") ||
            normalized.includes("normal") ||
            normalized.includes("complete")
        ) {
            return "success";
        }
        return "neutral";
    };

    const stateTone = (value) => {
        const normalized = String(value || "").toLowerCase();
        if (normalized.includes("compromised")) return "compromised";
        if (normalized.includes("fail")) return "failed";
        if (normalized.includes("deploy")) return "deploying";
        if (normalized.includes("suspicious") || normalized.includes("waiting")) {
            return "suspicious";
        }
        if (normalized.includes("recover")) return "recovered";
        if (normalized.includes("normal")) return "normal";
        return "neutral";
    };

    const appendBadge = (container, label, tone) => {
        const badge = createElement("span", "sc-badge", label);
        badge.dataset.tone = tone;
        container.appendChild(badge);
        return badge;
    };

    const renderControl = (controlValue) => {
        const control = asRecord(controlValue);
        const state = humanize(control.state, "Unknown");
        const tone = stateTone(control.state);
        const riskScore = Math.max(0, Math.round(finiteNumber(control.riskScore, 0)));
        const emergencyMode = booleanValue(control.emergencyMode);

        if (elements.controlState instanceof HTMLElement) {
            elements.controlState.textContent = state;
            elements.controlState.dataset.tone = tone;
        }
        if (elements.riskScore instanceof HTMLElement) {
            elements.riskScore.textContent = riskScore.toLocaleString();
            elements.riskScore.dataset.tone =
                riskScore >= 100 ? "danger" : riskScore >= 50 ? "warning" : "normal";
        }
        if (elements.emergencyMode instanceof HTMLElement) {
            elements.emergencyMode.textContent = emergencyMode ? "Enabled" : "Inactive";
            elements.emergencyMode.dataset.tone = emergencyMode ? "danger" : "normal";
        }
        if (elements.controlUpdated instanceof HTMLElement) {
            elements.controlUpdated.textContent = formatDate(control.updatedAt);
        }

        const diagnostic = displayText(control.lastDiagnostic, "", 2200);
        if (elements.diagnostic instanceof HTMLElement) {
            elements.diagnostic.hidden = !diagnostic;
        }
        if (elements.diagnosticText instanceof HTMLElement) {
            elements.diagnosticText.textContent = diagnostic;
        }
    };

    const eventSeverity = (event) =>
        firstDefined(event.severity, event.level, event.riskLevel, event.status, "Unknown");

    const renderEvents = (eventsValue) => {
        if (!(elements.eventsBody instanceof HTMLTableSectionElement)) return;
        const events = asArray(eventsValue).slice(0, 200);
        if (elements.eventCount instanceof HTMLElement) {
            elements.eventCount.textContent = `${events.length.toLocaleString()} active`;
        }
        if (!events.length) {
            appendEmptyTableRow(elements.eventsBody, "No active security events.", 5);
            return;
        }

        const fragment = document.createDocumentFragment();
        events.forEach((eventValue) => {
            const event = asRecord(eventValue);
            const row = document.createElement("tr");
            const severityCell = document.createElement("td");
            const severity = humanize(eventSeverity(event), "Unknown");
            appendBadge(severityCell, severity, normalizeTone(severity));

            const sourceCell = createElement(
                "td",
                "",
                displayText(firstDefined(event.source, event.type, event.kind), "Unknown", 160),
            );
            const descriptionCell = createElement(
                "td",
                "",
                displayText(
                    firstDefined(event.description, event.summary, event.message, event.title),
                    "No description supplied",
                    1400,
                ),
            );
            const timeCell = createElement(
                "td",
                "",
                formatDate(firstDefined(event.timestamp, event.createdAt, event.occurredAt)),
            );
            const idCell = document.createElement("td");
            idCell.appendChild(
                createElement(
                    "code",
                    "",
                    displayText(firstDefined(event.id, event.eventId), "Not assigned", 180),
                ),
            );
            row.append(severityCell, sourceCell, descriptionCell, timeCell, idCell);
            fragment.appendChild(row);
        });
        elements.eventsBody.replaceChildren(fragment);
    };

    const renderRecovery = (recoveryValue) => {
        const recovery = asRecord(recoveryValue);
        const approval = asRecord(recovery.approval);
        const attemptId = displayText(recovery.attemptId, "", 180);
        currentApprovalId =
            displayText(
                firstDefined(recovery.approvalId, approval.approvalId, approval.id),
                "",
                180,
            ) || null;

        if (elements.recoverySummary instanceof HTMLElement) {
            const approvalStatus = humanize(
                firstDefined(approval.status, recovery.approvalStatus),
                "No approval state",
            );
            elements.recoverySummary.textContent = attemptId
                ? `Attempt ${attemptId}. ${approvalStatus}.`
                : "No recovery attempt is active.";
        }

        if (!(elements.recoverySteps instanceof HTMLOListElement)) return;
        const steps = asArray(recovery.steps).slice(0, 30);
        if (!steps.length) {
            replaceWithEmpty(elements.recoverySteps, "No recovery steps have been recorded.");
            return;
        }

        const fragment = document.createDocumentFragment();
        steps.forEach((stepValue, index) => {
            const step = asRecord(stepValue);
            const item = createElement("li", "sc-step");
            const copy = createElement("div", "sc-step__copy");
            copy.appendChild(
                createElement(
                    "strong",
                    "",
                    displayText(
                        firstDefined(step.label, step.name, step.step),
                        `Recovery step ${index + 1}`,
                        180,
                    ),
                ),
            );
            const detail = displayText(
                firstDefined(step.detail, step.description, step.message),
                "",
                700,
            );
            if (detail) copy.appendChild(createElement("small", "", detail));
            const status = humanize(step.status, "Pending");
            const badge = createElement("span", "sc-badge", status);
            badge.dataset.tone = normalizeTone(status);
            item.append(copy, badge);
            fragment.appendChild(item);
        });
        elements.recoverySteps.replaceChildren(fragment);
    };

    const renderHealth = (healthValue) => {
        if (!(elements.healthChecks instanceof HTMLUListElement)) return;
        const health = asRecord(healthValue);
        const checks = asArray(health.checks).slice(0, 30);
        if (!checks.length) {
            replaceWithEmpty(elements.healthChecks, "No health checks have been reported.");
            return;
        }

        const fragment = document.createDocumentFragment();
        checks.forEach((checkValue, index) => {
            const check = asRecord(checkValue);
            const item = createElement("li", "sc-check");
            const copy = createElement("div", "sc-check__copy");
            copy.appendChild(
                createElement(
                    "strong",
                    "",
                    displayText(
                        firstDefined(check.label, check.name, check.check),
                        `Health check ${index + 1}`,
                        180,
                    ),
                ),
            );
            const detail = displayText(
                firstDefined(check.detail, check.description, check.message),
                "",
                700,
            );
            if (detail) copy.appendChild(createElement("small", "", detail));
            const status = humanize(
                firstDefined(check.status, check.result, check.healthy === true ? "Passed" : undefined),
                "Pending",
            );
            const badge = createElement("span", "sc-badge", status);
            badge.dataset.tone = normalizeTone(status);
            item.append(copy, badge);
            fragment.appendChild(item);
        });
        elements.healthChecks.replaceChildren(fragment);
    };

    const resolveApprovalComplete = (approvalValue) => {
        const approval = asRecord(approvalValue);
        if (booleanValue(approval.complete) || booleanValue(approval.approved)) return true;
        const status = String(approval.status || "").toLowerCase();
        return status.includes("approved") || status.includes("complete") || status.includes("satisfied");
    };

    const renderAuthority = (authorityValue, recoveryValue) => {
        const authority = asRecord(authorityValue);
        const recovery = asRecord(recoveryValue);
        const canRecover = booleanValue(authority.canRecover);
        const isSuperuser = booleanValue(authority.isSuperuser);
        const role = displayText(authority.role, isSuperuser ? "SuperUser" : "Security viewer", 120);
        const requiredApprovals = Math.max(
            1,
            Math.round(finiteNumber(authority.requiredApprovals, 1)),
        );

        if (elements.authoritySummary instanceof HTMLElement) {
            elements.authoritySummary.textContent = isSuperuser
                ? "SuperUser authority confirmed. All recovery operations are available."
                : canRecover
                  ? `${role} recovery authority confirmed.`
                  : `${role} access is view-only. Recovery controls are restricted.`;
        }

        if (elements.recoveryControls instanceof HTMLElement) {
            elements.recoveryControls.hidden = !canRecover;
            elements.recoveryControls.setAttribute("aria-hidden", canRecover ? "false" : "true");
        }

        if (elements.approvalGuidance instanceof HTMLElement) {
            elements.approvalGuidance.textContent = isSuperuser
                ? `SuperUser confirmation fulfills the complete ${requiredApprovals}-owner approval requirement.`
                : requiredApprovals > 1
                  ? `${requiredApprovals} owner approvals are required before token deployment can begin.`
                  : "One authorized owner approval is required before token deployment can begin.";
        }

        if (elements.approvalButton instanceof HTMLButtonElement) {
            const complete = resolveApprovalComplete(recovery.approval);
            elements.approvalButton.disabled = complete;
            elements.approvalButton.textContent = complete
                ? "Recovery approval confirmed"
                : isSuperuser
                  ? "Confirm as SuperUser"
                  : "Confirm recovery approval";
        }
    };

    const renderAudit = (auditValue) => {
        if (!(elements.auditList instanceof HTMLOListElement)) return;
        const entries = asArray(auditValue).slice(0, 120);
        if (elements.auditCount instanceof HTMLElement) {
            elements.auditCount.textContent = `${entries.length.toLocaleString()} ${
                entries.length === 1 ? "entry" : "entries"
            }`;
        }
        if (!entries.length) {
            replaceWithEmpty(elements.auditList, "No security audit entries are available.");
            return;
        }

        const fragment = document.createDocumentFragment();
        entries.forEach((entryValue, index) => {
            const entry = asRecord(entryValue);
            const item = createElement("li", "sc-audit-entry");
            const time = createElement(
                "time",
                "",
                formatDate(firstDefined(entry.timestamp, entry.createdAt, entry.occurredAt)),
            );
            const copy = createElement("div", "sc-audit-entry__copy");
            copy.appendChild(
                createElement(
                    "strong",
                    "",
                    displayText(
                        firstDefined(entry.action, entry.type, entry.title, entry.event),
                        `Audit entry ${index + 1}`,
                        220,
                    ),
                ),
            );
            const detail = displayText(
                firstDefined(entry.description, entry.summary, entry.message, entry.reason),
                "No additional safe detail supplied",
                1100,
            );
            copy.appendChild(createElement("span", "", detail));
            const actor = displayText(
                firstDefined(entry.actorLabel, entry.actor, entry.actorId, entry.source),
                "System",
                180,
            );
            item.append(time, copy, createElement("small", "", actor));
            fragment.appendChild(item);
        });
        elements.auditList.replaceChildren(fragment);
    };

    const safeSummaryEntries = (summaryValue) => {
        const summary = asRecord(summaryValue);
        const priority = [
            "last24h",
            "blocked24h",
            "risky24h",
            "countries24h",
            "activeIncidents",
            "totalEvents",
            "clusters",
        ];
        const blockedKey = /(token|secret|password|authorization|cookie|useragent|ipaddress)/i;
        const entries = [];
        const seen = new Set();
        const add = (key) => {
            if (seen.has(key) || blockedKey.test(key)) return;
            const value = summary[key];
            if (!["string", "number", "boolean"].includes(typeof value)) return;
            seen.add(key);
            entries.push([key, value]);
        };
        priority.forEach(add);
        Object.keys(summary).forEach(add);
        return entries.slice(0, 8);
    };

    const renderVinsecSummary = (summaryValue) => {
        if (!(elements.vinsecSummary instanceof HTMLDListElement)) return;
        const entries = safeSummaryEntries(summaryValue);
        if (!entries.length) {
            const row = document.createElement("div");
            row.append(
                createElement("dt", "", "Status"),
                createElement("dd", "", "No summary data"),
            );
            elements.vinsecSummary.replaceChildren(row);
            return;
        }

        const fragment = document.createDocumentFragment();
        entries.forEach(([key, value]) => {
            const row = document.createElement("div");
            const output =
                typeof value === "number"
                    ? finiteNumber(value).toLocaleString()
                    : displayText(value, "Not available", 100);
            row.append(createElement("dt", "", humanize(key)), createElement("dd", "", output));
            fragment.appendChild(row);
        });
        elements.vinsecSummary.replaceChildren(fragment);
    };

    const renderVinsecContext = (vinsecValue) => {
        if (!(elements.vinsecIncidents instanceof HTMLElement)) return;
        const vinsec = asRecord(vinsecValue);
        const incidents = asArray(vinsec.incidents).map((entry) => ({
            kind: "Incident",
            value: entry,
        }));
        const clusters = asArray(vinsec.clusters).map((entry) => ({
            kind: "Cluster",
            value: entry,
        }));
        const records = incidents.concat(clusters).slice(0, 40);
        if (!records.length) {
            replaceWithEmpty(elements.vinsecIncidents, "No VinSec incidents or network clusters are active.");
            return;
        }

        const fragment = document.createDocumentFragment();
        records.forEach((record, index) => {
            const value = asRecord(record.value);
            const article = createElement("article", "sc-cluster-record");
            const head = createElement("div", "sc-cluster-record__head");
            const title = displayText(
                firstDefined(value.label, value.title, value.name, value.id),
                `${record.kind} ${index + 1}`,
                180,
            );
            head.appendChild(createElement("strong", "", title));
            const state = humanize(
                firstDefined(value.severity, value.status, value.riskLevel),
                record.kind,
            );
            appendBadge(head, state, normalizeTone(state));
            article.appendChild(head);

            const description = displayText(
                firstDefined(value.description, value.summary, value.reason),
                "No additional context supplied",
                700,
            );
            article.appendChild(createElement("p", "", description));

            const count = firstDefined(value.count, value.eventCount, value.membersCount);
            const time = firstDefined(value.updatedAt, value.lastSeenAt, value.timestamp);
            const metadata = [];
            if (count !== undefined) metadata.push(`${boundedCount(count).toLocaleString()} records`);
            if (time) metadata.push(`Updated ${formatDate(time)}`);
            if (metadata.length) article.appendChild(createElement("small", "", metadata.join(". ")));
            fragment.appendChild(article);
        });
        elements.vinsecIncidents.replaceChildren(fragment);
    };

    const countryName = (code) => {
        const normalized = displayText(code, "", 12).toUpperCase();
        if (!normalized || normalized === "ZZ") return "Unknown location";
        if (normalized === "LOCAL") return "Local or private network";
        try {
            if (typeof Intl.DisplayNames === "function" && /^[A-Z]{2}$/.test(normalized)) {
                return new Intl.DisplayNames(["en"], { type: "region" }).of(normalized) || normalized;
            }
        } catch {
            return normalized;
        }
        return normalized;
    };

    const mapEntries = (mapValue) => {
        if (Array.isArray(mapValue)) return mapValue;
        const map = asRecord(mapValue);
        return asArray(
            firstDefined(map.points, map.locations, map.entries, map.clusters, map.data),
        );
    };

    const normalizeAccuracy = (entry) => {
        const raw = displayText(
            firstDefined(
                entry.accuracyLabel,
                entry.accuracy,
                entry.precisionLabel,
                entry.precision,
                entry.accuracyTier,
            ),
            "",
            100,
        );
        if (raw) {
            const normalized = raw.toLowerCase();
            if (/(verified|precise|exact coordinate)/.test(normalized)) {
                return { label: raw, tone: "precise" };
            }
            if (/(country|region|city|centroid|approx)/.test(normalized)) {
                return { label: raw, tone: "regional" };
            }
            return { label: raw, tone: "unknown" };
        }
        if (entry.country || entry.countryCode) {
            return { label: "Country centroid, approximate", tone: "regional" };
        }
        return { label: "Unknown accuracy", tone: "unknown" };
    };

    const locationLabel = (entry) => {
        const direct = displayText(
            firstDefined(entry.locationLabel, entry.label, entry.location, entry.name),
            "",
            180,
        );
        if (direct) return direct;
        const parts = [
            displayText(entry.city, "", 80),
            displayText(entry.region, "", 80),
            entry.country || entry.countryCode
                ? countryName(firstDefined(entry.country, entry.countryCode))
                : "",
        ].filter(Boolean);
        return parts.length ? parts.join(", ") : "Unknown location";
    };

    const normalizeMapPoint = (entryValue, index) => {
        const entry = asRecord(entryValue);
        const coordinates = asRecord(entry.coordinates);
        const center = asArray(entry.center);
        const latitude = finiteNumber(
            firstDefined(entry.latitude, entry.lat, coordinates.latitude, coordinates.lat, center[0]),
            Number.NaN,
        );
        const longitude = finiteNumber(
            firstDefined(
                entry.longitude,
                entry.lng,
                entry.lon,
                coordinates.longitude,
                coordinates.lng,
                coordinates.lon,
                center[1],
            ),
            Number.NaN,
        );
        const hasCoordinates =
            Number.isFinite(latitude) &&
            Number.isFinite(longitude) &&
            latitude >= -90 &&
            latitude <= 90 &&
            longitude >= -180 &&
            longitude <= 180;
        const accuracy = normalizeAccuracy(entry);
        const count = boundedCount(firstDefined(entry.count, entry.eventCount, entry.events, 0));
        const blocked = boundedCount(firstDefined(entry.blockedCount, entry.blocked, 0));
        const risky = boundedCount(firstDefined(entry.riskyCount, entry.riskCount, entry.flaggedCount, 0));
        return {
            id: displayText(firstDefined(entry.id, entry.clusterId), `map-point-${index + 1}`, 140),
            label: locationLabel(entry),
            latitude: hasCoordinates ? latitude : null,
            longitude: hasCoordinates ? longitude : null,
            accuracy,
            source: displayText(
                firstDefined(
                    entry.accuracySource,
                    entry.geoSource,
                    entry.originSource,
                    entry.source,
                ),
                "Not supplied",
                120,
            ),
            count,
            blocked,
            risky,
        };
    };

    const coordinateLabel = (point) => {
        if (point.latitude === null || point.longitude === null) return "Not mapped";
        const digits = point.accuracy.tone === "precise" ? 4 : 2;
        return `${point.latitude.toFixed(digits)}, ${point.longitude.toFixed(digits)}`;
    };

    const renderMapTable = (points) => {
        if (!(elements.mapTableBody instanceof HTMLTableSectionElement)) return;
        if (!points.length) {
            appendEmptyTableRow(elements.mapTableBody, "No location evidence is available.", 6);
            return;
        }

        const fragment = document.createDocumentFragment();
        points.slice(0, 300).forEach((point) => {
            const row = document.createElement("tr");
            const accuracyCell = document.createElement("td");
            const accuracy = createElement("span", "sc-badge", point.accuracy.label);
            accuracy.dataset.tone =
                point.accuracy.tone === "precise"
                    ? "success"
                    : point.accuracy.tone === "regional"
                      ? "warning"
                      : "neutral";
            accuracyCell.appendChild(accuracy);
            row.append(
                createElement("td", "", point.label),
                accuracyCell,
                createElement("td", "", humanize(point.source, point.source)),
                createElement("td", "", point.count.toLocaleString()),
                createElement("td", "", (point.blocked + point.risky).toLocaleString()),
                createElement("td", "", coordinateLabel(point)),
            );
            fragment.appendChild(row);
        });
        elements.mapTableBody.replaceChildren(fragment);
    };

    const ensureLeaflet = () => {
        if (window.L && typeof window.L.map === "function") return Promise.resolve(window.L);
        if (leafletPromise) return leafletPromise;

        leafletPromise = new Promise((resolve, reject) => {
            const existing = document.querySelector('script[data-security-center-leaflet="true"]');
            if (existing) {
                existing.addEventListener("load", () => resolve(window.L), { once: true });
                existing.addEventListener(
                    "error",
                    () => reject(new Error("leaflet_load_failed")),
                    { once: true },
                );
                return;
            }

            const script = document.createElement("script");
            script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
            script.integrity = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";
            script.crossOrigin = "anonymous";
            script.referrerPolicy = "no-referrer";
            script.dataset.securityCenterLeaflet = "true";
            script.addEventListener("load", () => resolve(window.L), { once: true });
            script.addEventListener(
                "error",
                () => reject(new Error("leaflet_load_failed")),
                { once: true },
            );
            document.body.appendChild(script);
        });
        return leafletPromise;
    };

    const disposeMap = () => {
        if (leafletResizeObserver) {
            leafletResizeObserver.disconnect();
            leafletResizeObserver = null;
        }
        if (leafletMap) {
            leafletMap.remove();
            leafletMap = null;
        }
    };

    const mapSignature = (points) =>
        points
            .map((point) =>
                [
                    point.id,
                    point.latitude,
                    point.longitude,
                    point.count,
                    point.blocked,
                    point.risky,
                    point.accuracy.label,
                ].join(":"),
            )
            .join("|");

    const renderMap = async (points) => {
        if (!(elements.map instanceof HTMLElement)) return;
        renderMapTable(points);
        const mapped = points.filter(
            (point) => point.latitude !== null && point.longitude !== null,
        );
        const signature = mapSignature(points);
        if (signature === renderedMapSignature && leafletMap) return;
        renderedMapSignature = signature;
        const renderSequence = ++mapRenderSequence;
        disposeMap();

        if (!mapped.length) {
            elements.map.replaceChildren(
                createElement(
                    "p",
                    "sc-map-message",
                    points.length
                        ? "Location evidence exists, but no coordinates are available for plotting."
                        : "No VinSec origin data is available for the map.",
                ),
            );
            if (elements.mapStatus instanceof HTMLElement) {
                elements.mapStatus.textContent = points.length
                    ? `${points.length.toLocaleString()} location records are available in the table without mapped coordinates.`
                    : "No location evidence is available.";
            }
            return;
        }

        elements.map.replaceChildren(
            createElement("p", "sc-map-message", "Loading the interactive map."),
        );
        try {
            const L = await ensureLeaflet();
            if (renderSequence !== mapRenderSequence) return;
            if (!L || typeof L.map !== "function") throw new Error("leaflet_unavailable");

            const canvas = createElement("div", "sc-map-canvas");
            elements.map.replaceChildren(canvas);
            leafletMap = L.map(canvas, {
                zoomControl: true,
                scrollWheelZoom: false,
                keyboard: true,
                worldCopyJump: true,
            });
            L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
                maxZoom: 19,
                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
            }).addTo(leafletMap);

            const bounds = [];
            mapped.slice(0, 300).forEach((point) => {
                const location = [point.latitude, point.longitude];
                bounds.push(location);
                const hasRisk = point.blocked + point.risky > 0;
                const precise = point.accuracy.tone === "precise";
                const marker = L.circleMarker(location, {
                    radius: Math.max(7, Math.min(19, 7 + Math.log2(point.count + 1) * 2)),
                    color: hasRisk ? "#ec7777" : precise ? "#5dd3a2" : "#e5bf62",
                    fillColor: hasRisk ? "#9f424b" : precise ? "#287f67" : "#8a6e2e",
                    fillOpacity: 0.76,
                    weight: 2,
                }).addTo(leafletMap);

                const popup = createElement("div", "sc-map-popup");
                popup.appendChild(createElement("strong", "", point.label));
                popup.appendChild(
                    createElement(
                        "span",
                        "",
                        `${point.count.toLocaleString()} events. ${point.accuracy.label}.`,
                    ),
                );
                popup.appendChild(
                    createElement(
                        "span",
                        "",
                        `${(point.blocked + point.risky).toLocaleString()} risky or blocked. Source: ${humanize(
                            point.source,
                            point.source,
                        )}.`,
                    ),
                );
                marker.bindPopup(popup);
            });

            if (bounds.length === 1) {
                leafletMap.setView(bounds[0], 5);
            } else {
                leafletMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 7 });
            }

            if (typeof ResizeObserver === "function") {
                leafletResizeObserver = new ResizeObserver(() => {
                    leafletMap?.invalidateSize(false);
                });
                leafletResizeObserver.observe(elements.map);
            }

            if (elements.mapStatus instanceof HTMLElement) {
                const unmapped = points.length - mapped.length;
                elements.mapStatus.textContent = `${mapped.length.toLocaleString()} mapped origin records. ${unmapped.toLocaleString()} records are available only in the table. Scroll-wheel zoom is disabled.`;
            }
        } catch {
            disposeMap();
            elements.map.replaceChildren(
                createElement(
                    "p",
                    "sc-map-message",
                    "The interactive map could not load. All location evidence remains available in the table below.",
                ),
            );
            if (elements.mapStatus instanceof HTMLElement) {
                elements.mapStatus.textContent =
                    "Map enhancement unavailable. Use the accessible location evidence table.";
            }
        }
    };

    const ROUTE_INTENT_RULES = [
        {
            match: (path) => path === "/marketplace/create",
            label: "Likely preparing to create a marketplace post",
        },
        {
            match: (path) => path === "/marketplace/assets/create",
            label: "Likely preparing to create a marketplace asset listing",
        },
        {
            match: (path) => /^\/marketplace\/assets\/[^/]+$/.test(path),
            label: "Likely reviewing a specific marketplace asset listing",
        },
        {
            match: (path) => path === "/marketplace" || path.startsWith("/marketplace/"),
            label: "Likely browsing or managing marketplace activity",
        },
        {
            match: (path) => path === "/portfolios/create",
            label: "Likely preparing to create a portfolio",
        },
        {
            match: (path) => path.startsWith("/portfolios/"),
            label: "Likely viewing or managing a portfolio",
        },
        {
            match: (path) => path === "/cases/new",
            label: "Likely preparing to open a case",
        },
        {
            match: (path) => path.startsWith("/cases/"),
            label: "Likely reviewing or participating in a case",
        },
        {
            match: (path) => path === "/staff/security",
            label: "Likely reviewing security operations",
        },
        {
            match: (path) => path.startsWith("/staff/tickets"),
            label: "Likely reviewing staff support tickets",
        },
        {
            match: (path) => path.startsWith("/staff/assets"),
            label: "Likely reviewing marketplace moderation queues",
        },
        {
            match: (path) => path.startsWith("/applications/apply"),
            label: "Likely preparing an application submission",
        },
        {
            match: (path) => path.startsWith("/help"),
            label: "Likely consulting help or documentation",
        },
        {
            match: (path) => path.startsWith("/login"),
            label: "Likely attempting to sign in",
        },
        {
            match: (path) => path === "/",
            label: "Likely visiting the VinDevs home page",
        },
    ];

    const normalizedPath = (value) => {
        if (typeof value !== "string" || !value.trim()) return "";
        try {
            const parsed = new URL(value, window.location.origin);
            return parsed.origin === window.location.origin ? parsed.pathname : "";
        } catch {
            const trimmed = value.trim().split(/[?#]/, 1)[0];
            return trimmed.startsWith("/") ? trimmed.slice(0, 300) : "";
        }
    };

    const extractObservedPaths = (clusterValue) => {
        const cluster = asRecord(clusterValue);
        const intent = asRecord(cluster.likelyIntent);
        const sources = [
            intent.path,
            intent.route,
            cluster.latestPath,
            cluster.lastPath,
            cluster.path,
            ...asArray(cluster.recentPaths),
            ...asArray(cluster.paths),
            ...asArray(cluster.accessedPaths),
            ...asArray(cluster.routes),
            ...asArray(cluster.interactions),
        ];
        const paths = [];
        const seen = new Set();
        sources.forEach((source) => {
            const record = asRecord(source);
            const path = normalizedPath(
                typeof source === "string"
                    ? source
                    : firstDefined(record.path, record.route, record.url),
            );
            if (!path || seen.has(path)) return;
            seen.add(path);
            paths.push(path);
        });
        return paths.slice(0, 30);
    };

    const inferLikelyIntent = (clusterValue) => {
        const paths = extractObservedPaths(clusterValue);
        for (const path of paths) {
            const rule = ROUTE_INTENT_RULES.find((candidate) => candidate.match(path));
            if (rule) {
                return {
                    label: rule.label,
                    basis: `Deterministic route rule matched observed path: ${path}`,
                };
            }
        }
        return {
            label: "No supported intent inference",
            basis: paths.length
                ? `No deterministic rule matched the supplied path: ${paths[0]}`
                : "No recognized recent path was supplied for this cluster.",
        };
    };

    const relationshipLabel = (cluster) => {
        const raw = displayText(
            firstDefined(cluster.confidenceLabel, cluster.confidence, cluster.classification),
            "Needs staff review",
            120,
        );
        if (/definite|confirmed alt/i.test(raw)) return "High-confidence correlation, review required";
        return raw;
    };

    const relationshipTone = (value) => {
        const normalized = String(value || "").toLowerCase();
        if (normalized.includes("high")) return "warning";
        if (normalized.includes("medium") || normalized.includes("correlat")) return "warning";
        if (normalized.includes("low") || normalized.includes("shared")) return "neutral";
        return "neutral";
    };

    const accountMembers = (clusterValue) => {
        const cluster = asRecord(clusterValue);
        const rawMembers = [
            ...asArray(cluster.members),
            ...asArray(cluster.accounts),
            ...asArray(cluster.users),
        ];
        const subject = firstDefined(cluster.subject, cluster.primaryAccount, cluster.primaryUser);
        if (subject) rawMembers.unshift(subject);
        const seen = new Set();
        const members = [];
        rawMembers.forEach((memberValue) => {
            const member = asRecord(memberValue);
            const id = displayText(
                typeof memberValue === "string"
                    ? memberValue
                    : firstDefined(
                          member.userId,
                          member.discordId,
                          member.robloxId,
                          member.id,
                      ),
                "",
                180,
            );
            const name = displayText(
                firstDefined(member.displayName, member.username, member.name, member.label),
                id || "Unlabeled account",
                180,
            );
            const key = id || name;
            if (!key || seen.has(key)) return;
            seen.add(key);
            members.push({ id, name });
        });
        return members.slice(0, 40);
    };

    const safeEvidenceValue = (entry, label) => {
        const sensitive = /(ip|address|cookie|token|authorization|user.?agent|session)/i.test(label);
        const safe = firstDefined(
            entry.displayValue,
            entry.maskedValue,
            entry.fingerprint,
            entry.identifierHash,
            entry.idSuffix,
        );
        if (safe !== undefined) return displayText(safe, "Redacted", 180);
        if (sensitive) return "Redacted network identifier";
        return displayText(entry.value, "Observed", 180);
    };

    const normalizeEvidence = (value, index) => {
        if (typeof value === "string") {
            return { title: displayText(value, `Evidence ${index + 1}`, 220), detail: "" };
        }
        const entry = asRecord(value);
        const label = humanize(
            firstDefined(entry.label, entry.type, entry.kind, entry.signal),
            `Evidence ${index + 1}`,
        );
        const evidenceValue = safeEvidenceValue(entry, label);
        const strength = displayText(
            firstDefined(entry.strength, entry.confidence, entry.status),
            "",
            100,
        );
        const reason = displayText(
            firstDefined(entry.reason, entry.description, entry.basis),
            "",
            380,
        );
        return {
            title: evidenceValue && evidenceValue !== "Observed" ? `${label}: ${evidenceValue}` : label,
            detail: [strength, reason].filter(Boolean).join(". "),
        };
    };

    const enforcementRecords = (cluster, keys, countKeys, emptyLabel) => {
        const records = [];
        keys.forEach((key) => records.push(...asArray(cluster[key])));
        if (!records.length) {
            for (const key of countKeys) {
                const count = boundedCount(cluster[key]);
                if (count > 0) {
                    return [{ title: `${count.toLocaleString()} ${emptyLabel}`, detail: "Details not supplied" }];
                }
            }
        }
        return records.slice(0, 30).map((recordValue, index) => {
            if (typeof recordValue === "string") {
                return { title: displayText(recordValue, `${emptyLabel} ${index + 1}`, 260), detail: "" };
            }
            const record = asRecord(recordValue);
            const title = displayText(
                firstDefined(record.title, record.type, record.action, record.reason, record.label),
                `${emptyLabel} ${index + 1}`,
                260,
            );
            const status = displayText(firstDefined(record.status, record.result), "", 100);
            const timestamp = firstDefined(
                record.timestamp,
                record.createdAt,
                record.occurredAt,
                record.bannedAt,
            );
            return {
                title,
                detail: [status, timestamp ? formatDate(timestamp) : ""].filter(Boolean).join(". "),
            };
        });
    };

    const riskyInteractionRecords = (cluster) => {
        const records = [
            ...asArray(cluster.riskyInteractions),
            ...asArray(cluster.blockedInteractions),
            ...asArray(cluster.riskEvents),
        ];
        if (!records.length) {
            const count = boundedCount(
                firstDefined(cluster.riskyInteractionCount, cluster.blockedInteractionCount),
            );
            return count
                ? [{ title: `${count.toLocaleString()} risky interactions`, detail: "Details not supplied" }]
                : [];
        }
        return records.slice(0, 30).map((recordValue, index) => {
            if (typeof recordValue === "string") {
                return {
                    title: displayText(recordValue, `Risky interaction ${index + 1}`, 260),
                    detail: "",
                };
            }
            const record = asRecord(recordValue);
            const path = normalizedPath(firstDefined(record.path, record.route, record.url));
            const action = displayText(
                firstDefined(record.action, record.type, record.label, record.reason),
                path || `Risky interaction ${index + 1}`,
                260,
            );
            const result = displayText(firstDefined(record.status, record.result, record.risk), "", 100);
            const timestamp = firstDefined(record.timestamp, record.createdAt, record.occurredAt);
            return {
                title: path && action !== path ? `${action}: ${path}` : action,
                detail: [result, timestamp ? formatDate(timestamp) : ""].filter(Boolean).join(". "),
            };
        });
    };

    const appendEvidenceGroup = (container, heading, records, emptyMessage) => {
        const group = createElement("section", "sc-evidence-group");
        group.appendChild(createElement("h4", "", heading));
        const list = createElement("ul", "sc-evidence-list");
        if (!records.length) {
            list.appendChild(createElement("li", "", emptyMessage));
        } else {
            records.forEach((record) => {
                const item = document.createElement("li");
                item.appendChild(createElement("strong", "", record.title));
                if (record.detail) item.appendChild(createElement("small", "", record.detail));
                list.appendChild(item);
            });
        }
        group.appendChild(list);
        container.appendChild(group);
    };

    const renderAltClusters = (clustersValue) => {
        if (!(elements.altClusters instanceof HTMLElement)) return;
        const clusters = asArray(clustersValue).slice(0, 80);
        if (!clusters.length) {
            replaceWithEmpty(elements.altClusters, "No account-link clusters require review.");
            return;
        }

        const fragment = document.createDocumentFragment();
        clusters.forEach((clusterValue, index) => {
            const cluster = asRecord(clusterValue);
            const article = createElement("article", "sc-alt-cluster");
            const header = createElement("header", "sc-alt-header");
            const headerCopy = document.createElement("div");
            headerCopy.appendChild(
                createElement(
                    "h3",
                    "",
                    displayText(
                        firstDefined(cluster.label, cluster.name, cluster.clusterId, cluster.id),
                        `Account cluster ${index + 1}`,
                        220,
                    ),
                ),
            );
            headerCopy.appendChild(
                createElement(
                    "p",
                    "",
                    "Correlation evidence for staff review. This label is not an automatic enforcement decision.",
                ),
            );
            const confidenceLabel = relationshipLabel(cluster);
            const confidence = createElement("span", "sc-confidence", confidenceLabel);
            confidence.dataset.tone = relationshipTone(confidenceLabel);
            header.append(headerCopy, confidence);
            article.appendChild(header);

            const members = accountMembers(cluster);
            const memberList = createElement("ul", "sc-member-list");
            if (!members.length) {
                memberList.appendChild(
                    createElement("li", "sc-empty", "No account identifiers were supplied."),
                );
            } else {
                members.forEach((member) => {
                    const item = createElement("li", "sc-member");
                    item.appendChild(createElement("strong", "", member.name));
                    if (member.id) item.appendChild(createElement("small", "", member.id));
                    memberList.appendChild(item);
                });
            }
            article.appendChild(memberList);

            const grid = createElement("div", "sc-alt-grid");
            const evidenceRecords = [
                ...asArray(cluster.evidence),
                ...asArray(cluster.signals),
                ...asArray(cluster.identifiers),
            ]
                .slice(0, 40)
                .map(normalizeEvidence);
            const infractions = enforcementRecords(
                cluster,
                ["infractions", "userInfractions"],
                ["infractionCount"],
                "infractions",
            );
            const bans = enforcementRecords(
                cluster,
                ["bans", "priorBans", "activeBans", "banHistory"],
                ["banCount", "priorBanCount"],
                "bans",
            );
            const riskyInteractions = riskyInteractionRecords(cluster);
            appendEvidenceGroup(
                grid,
                "Observed identifiers",
                evidenceRecords,
                "No independent identifier evidence was supplied.",
            );
            appendEvidenceGroup(grid, "Infractions", infractions, "No infractions supplied.");
            appendEvidenceGroup(grid, "Prior or active bans", bans, "No bans supplied.");
            appendEvidenceGroup(
                grid,
                "Risky interactions",
                riskyInteractions,
                "No risky interactions supplied.",
            );
            article.appendChild(grid);

            const intent = inferLikelyIntent(cluster);
            const intentBlock = createElement("section", "sc-intent");
            intentBlock.appendChild(createElement("h4", "", "Likely intent of utility"));
            intentBlock.appendChild(createElement("strong", "", intent.label));
            intentBlock.appendChild(createElement("p", "sc-intent__basis", intent.basis));
            article.appendChild(intentBlock);
            fragment.appendChild(article);
        });
        elements.altClusters.replaceChildren(fragment);
    };

    const renderVinsec = (vinsecValue) => {
        const vinsec = asRecord(vinsecValue);
        renderVinsecSummary(vinsec.summary);
        renderVinsecContext(vinsec);
        renderAltClusters(vinsec.altClusters);
        const points = mapEntries(vinsec.map)
            .slice(0, 500)
            .map((entry, index) => normalizeMapPoint(entry, index));
        void renderMap(points);
    };

    const renderPayload = (payloadValue) => {
        const payload = asRecord(payloadValue);
        const recovery = asRecord(payload.recovery);
        renderControl(payload.control);
        renderEvents(payload.activeEvents);
        renderRecovery(recovery);
        renderHealth(payload.health);
        renderAuthority(payload.authority, recovery);
        renderAudit(payload.audit);
        renderVinsec(payload.vinsec);
    };

    const requestJson = async (url, options = {}) => {
        const response = await fetch(url, {
            credentials: "same-origin",
            cache: "no-store",
            ...options,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !isRecord(data) || data.success !== true) {
            throw new Error("security_center_request_failed");
        }
        return data;
    };

    const postJson = (path, payload) => {
        if (!csrfToken) return Promise.reject(new Error("csrf_unavailable"));
        return requestJson(`${ENDPOINT}${path}`, {
            method: "POST",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                "x-csrf-token": csrfToken,
            },
            body: JSON.stringify(payload),
        });
    };

    const loadSecurityCenter = async ({ silent = false } = {}) => {
        if (loading) return;
        loading = true;
        root.setAttribute("aria-busy", "true");
        if (elements.refresh instanceof HTMLButtonElement) elements.refresh.disabled = true;
        if (!silent) setLiveStatus("Refreshing current security controls.");
        try {
            const payload = await requestJson(ENDPOINT, {
                headers: { Accept: "application/json" },
            });
            renderPayload(payload);
            setLiveStatus(
                `Security data refreshed at ${new Date().toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                })}.`,
                "success",
            );
        } catch {
            setLiveStatus(
                "Security data could not be refreshed. Existing controls have not been changed.",
                "error",
            );
        } finally {
            loading = false;
            root.setAttribute("aria-busy", "false");
            if (elements.refresh instanceof HTMLButtonElement) elements.refresh.disabled = false;
        }
    };

    const setFormBusy = (form, busy) => {
        if (!(form instanceof HTMLFormElement)) return;
        form.setAttribute("aria-busy", busy ? "true" : "false");
        form.querySelectorAll("button, input, textarea").forEach((control) => {
            if (control instanceof HTMLButtonElement || control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
                control.disabled = busy;
            }
        });
    };

    const configureSecureTokenForm = () => {
        if (!(elements.tokenForm instanceof HTMLFormElement)) return;
        const secure = window.location.protocol === "https:";
        const tokenInput = elements.tokenForm.elements.namedItem("token");
        if (tokenInput instanceof HTMLInputElement) tokenInput.disabled = !secure;
        if (elements.tokenSubmit instanceof HTMLButtonElement) elements.tokenSubmit.disabled = !secure;
        if (elements.secureContext instanceof HTMLElement) {
            elements.secureContext.dataset.secure = secure ? "true" : "false";
            elements.secureContext.textContent = secure
                ? "HTTPS verified for this browser session. The replacement token will not be retained by the page."
                : "Token replacement is disabled because this page is not using HTTPS.";
        }
    };

    elements.refresh?.addEventListener("click", () => {
        void loadSecurityCenter();
    });

    elements.approvalButton?.addEventListener("click", async () => {
        if (!(elements.approvalButton instanceof HTMLButtonElement)) return;
        elements.approvalButton.disabled = true;
        setActionStatus("Recording recovery approval.");
        try {
            await postJson("/approval", {});
            setActionStatus("Recovery approval recorded.", "success");
            await loadSecurityCenter({ silent: true });
        } catch {
            elements.approvalButton.disabled = false;
            setActionStatus("Recovery approval could not be recorded.", "error");
        }
    });

    elements.compromiseForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!(elements.compromiseForm instanceof HTMLFormElement)) return;
        const input = elements.compromiseForm.elements.namedItem("description");
        if (!(input instanceof HTMLTextAreaElement)) return;
        const description = input.value.trim();
        input.value = "";
        if (!description) {
            setActionStatus("Describe the safe diagnostic facts before submitting.", "error");
            return;
        }
        setFormBusy(elements.compromiseForm, true);
        setActionStatus("Recording the possible compromise report.");
        try {
            await postJson("/report", { description });
            setActionStatus("Possible compromise recorded. Security controls are refreshing.", "success");
            await loadSecurityCenter({ silent: true });
        } catch {
            setActionStatus("The possible compromise report could not be recorded.", "error");
        } finally {
            setFormBusy(elements.compromiseForm, false);
        }
    });

    elements.tokenForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!(elements.tokenForm instanceof HTMLFormElement)) return;
        const input = elements.tokenForm.elements.namedItem("token");
        if (!(input instanceof HTMLInputElement)) return;

        const replacementToken = input.value;
        input.value = "";
        if (!replacementToken) {
            setActionStatus("Enter a newly rotated Discord bot token.", "error");
            return;
        }
        if (window.location.protocol !== "https:") {
            setActionStatus("Token replacement requires HTTPS.", "error");
            return;
        }

        setFormBusy(elements.tokenForm, true);
        setActionStatus("Validating the replacement and starting secure deployment.");
        try {
            await postJson("/token", {
                token: replacementToken,
                approvalId: currentApprovalId,
            });
            setActionStatus(
                "Replacement accepted for validation and deployment. The token input has been cleared.",
                "success",
            );
            await loadSecurityCenter({ silent: true });
        } catch {
            setActionStatus(
                "Token validation or deployment could not start. Review safe server diagnostics and submit a new replacement.",
                "error",
            );
        } finally {
            setFormBusy(elements.tokenForm, false);
            input.value = "";
            configureSecureTokenForm();
        }
    });

    const schedulePoll = () => {
        if (pollTimer !== null) window.clearTimeout(pollTimer);
        pollTimer = window.setTimeout(async () => {
            if (!document.hidden) await loadSecurityCenter({ silent: true });
            schedulePoll();
        }, POLL_INTERVAL_MS);
    };

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void loadSecurityCenter({ silent: true });
    });

    window.addEventListener(
        "pagehide",
        () => {
            if (pollTimer !== null) window.clearTimeout(pollTimer);
            mapRenderSequence += 1;
            disposeMap();
        },
        { once: true },
    );

    configureSecureTokenForm();
    void loadSecurityCenter();
    schedulePoll();
})();
