import type { Request, Response } from "express";
import {
    renderButton,
    renderCard,
    renderCardGrid,
    renderHero,
    renderPage,
    renderSection,
    renderSkillRoleBadge,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadSkillsView } from "@/views/skills/[guildId]";

// The guild guard, the network-wide configured-key roll-up and the per-role
// status live in src/views/skills/[guildId].ts.

const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const questionnaireStyles = `
    <style>
        #skill-apply-modal .modal-content { width:min(980px, calc(100vw - 32px)); max-height:calc(100dvh - 32px); overflow:auto; }
        .skill-questionnaire-head { display:grid; gap:8px; padding:16px; border-left:3px solid var(--accent-primary); background:rgba(95,227,197,.07); }
        .skill-questionnaire-head h3 { margin:0; }
        .skill-questionnaire-progress { display:grid; gap:7px; margin-top:4px; }
        .skill-questionnaire-progress div { height:5px; overflow:hidden; border-radius:var(--ds-radius-sm, 3px); background:rgba(255,255,255,.08); }
        .skill-questionnaire-progress span { display:block; width:0; height:100%; background:var(--accent-primary); transition:width 180ms ease; }
        .skill-questionnaire-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
        .skill-question { display:grid; gap:8px; align-content:start; padding:14px; border:1px solid rgba(255,255,255,.1); border-radius:12px; background:rgba(255,255,255,.025); }
        .skill-question--wide { grid-column:1/-1; }
        .skill-question strong { color:var(--text-strong); }
        .skill-question small { color:var(--text-subtle); line-height:1.5; }
        .skill-rating { display:grid; grid-template-columns:repeat(10,minmax(0,1fr)); gap:5px; }
        .skill-rating label { display:grid; place-items:center; min-width:0; }
        .skill-rating input { position:absolute; opacity:0; pointer-events:none; }
        .skill-rating span { display:grid; place-items:center; width:100%; min-height:34px; border:1px solid rgba(255,255,255,.12); border-radius:8px; cursor:pointer; }
        .skill-rating input:checked + span { border-color:var(--accent-primary); background:rgba(95,227,197,.16); color:#fff; }
        .skill-practical-brief { grid-column:1/-1; display:grid; gap:6px; padding:14px; border:1px solid rgba(243,192,97,.28); border-radius:12px; background:rgba(243,192,97,.07); }
        .skill-drawing-pad { grid-column:1/-1; display:grid; gap:10px; padding:14px; border:1px solid rgba(255,255,255,.12); border-radius:12px; background:rgba(7,10,14,.84); }
        .skill-drawing-toolbar,.skill-drawing-layers { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
        .skill-drawing-toolbar input[type="range"] { width:130px; }
        .skill-drawing-stage { position:relative; aspect-ratio:12/7; overflow:hidden; border:1px solid rgba(255,255,255,.14); border-radius:10px; background:#f2eee5; touch-action:none; }
        .skill-drawing-stage canvas { position:absolute; inset:0; width:100%; height:100%; }
        .skill-layer-button.is-active { border-color:var(--accent-primary); color:#fff; background:rgba(95,227,197,.14); }
        @media(max-width:720px) {
            .skill-questionnaire-grid { grid-template-columns:1fr; }
            .skill-question--wide { grid-column:auto; }
            .skill-rating { grid-template-columns:repeat(5,minmax(0,1fr)); }
        }
    </style>
`;

const renderMarkdown = (value: string | null | undefined) => {
    if (!value || !value.trim()) return "";
    const escaped = escapeHtml(value);
    const codeBlocks: string[] = [];
    let working = escaped.replace(/```([\s\S]*?)```/g, (_match, code) => {
        const token = `@@CODEBLOCK${codeBlocks.length}@@`;
        codeBlocks.push(code);
        return token;
    });
    const inlineCodes: string[] = [];
    working = working.replace(/`([^`\n]+)`/g, (_match, code) => {
        const token = `@@INLINECODE${inlineCodes.length}@@`;
        inlineCodes.push(code);
        return token;
    });

    const linkify = (text: string) =>
        text.replace(/https?:\/\/[^\s<]+/g, (match) => {
            const trimmed = match.replace(/[),.?!]+$/, "");
            const suffix = match.slice(trimmed.length);
            return `<a href="${trimmed}" target="_blank" rel="noopener">${trimmed}</a>${suffix}`;
        });
    const applyInline = (text: string) =>
        linkify(
            text
                .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
                .replace(/__(.+?)__/g, "<strong>$1</strong>")
                .replace(/\*(.+?)\*/g, "<em>$1</em>")
                .replace(/_(.+?)_/g, "<em>$1</em>")
        );

    const lines = working.split(/\r?\n/);
    const html: string[] = [];
    let listType: "ul" | "ol" | null = null;
    const closeList = () => {
        if (!listType) return;
        html.push(`</${listType}>`);
        listType = null;
    };
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            closeList();
            continue;
        }
        const codeTokenMatch = line.match(/^@@CODEBLOCK(\d+)@@$/);
        if (codeTokenMatch) {
            closeList();
            const idx = Number.parseInt(codeTokenMatch[1] ?? "", 10);
            html.push(`<pre><code>${codeBlocks[idx] ?? ""}</code></pre>`);
            continue;
        }
        if (line.startsWith("### ")) {
            closeList();
            html.push("<h3>" + applyInline(line.slice(4).trim()) + "</h3>");
        } else if (line.startsWith("## ")) {
            closeList();
            html.push("<h2>" + applyInline(line.slice(3).trim()) + "</h2>");
        } else if (line.startsWith("# ")) {
            closeList();
            html.push("<h1>" + applyInline(line.slice(2).trim()) + "</h1>");
        } else if (line.startsWith("> ")) {
            closeList();
            html.push("<blockquote>" + applyInline(line.slice(2).trim()) + "</blockquote>");
        } else if (/^[-*+]\s+/.test(line)) {
            if (listType !== "ul") {
                closeList();
                html.push("<ul>");
                listType = "ul";
            }
            html.push("<li>" + applyInline(line.replace(/^[-*+]\s+/, "")) + "</li>");
        } else if (/^\d+\.\s+/.test(line)) {
            if (listType !== "ol") {
                closeList();
                html.push("<ol>");
                listType = "ol";
            }
            html.push("<li>" + applyInline(line.replace(/^\d+\.\s+/, "")) + "</li>");
        } else {
            closeList();
            html.push("<p>" + applyInline(line) + "</p>");
        }
    }
    closeList();

    let output = html.join("");
    output = output.replace(/@@INLINECODE(\d+)@@/g, (_match, idx) => `<code>${inlineCodes[idx] ?? ""}</code>`);
    return output;
};

export async function GET(req: Request, res: Response) {
    const view = await loadSkillsView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);
    if (view.kind === "error") {
        return res.status(view.status).send(
            renderPage({
                title: "Skill Roles",
                body: renderSection({
                    title: "Skill roles unavailable",
                    body: `<p>${escapeHtml(view.message)}</p>`,
                    tone: "surface",
                }),
                navActive: "/skills",
            }),
        );
    }

    const { shell, data } = view.envelope;
    const session = data.signedIn;
    const admissionsConfig = data.admissionsConfig;
    const admissionsRoleCategories = data.roleCategories;
    const roleQuestionnaires = data.questionnaires;

    const roleCards = data.roles.map((role) => {
        const { statusLabel, buttonLabel } = role;
        const disabled = role.disabled ? "disabled" : "";

        const action = session
            ? renderButton({
                  label: buttonLabel,
                  tone: "primary",
                  type: "button",
                  attributes: {
                      class: "skill-apply",
                      "data-key": role.key,
                      disabled: disabled || undefined,
                  },
              })
            : renderButton({
                  label: "Sign in to apply",
                  href: "/login/start",
                  tone: "ghost",
              });

        const family = role.family;
        return renderCard({
            title: role.label,
            subtitle: family.label,
            body: `
                <div class="skill-role-card__badge">${renderSkillRoleBadge({
                    key: role.key,
                    label: role.label,
                })}</div>
                <p>${escapeHtml(role.description)}</p>
            `,
            badges: [
                `<span class="badge neutral">${escapeHtml(statusLabel)}</span>`,
            ],
            actions: [action],
            attributes: {
                class: "skill-role-card",
                "data-role-family": family.key,
                style: `--role-accent:${family.accent};`,
            },
        });
    });

    const heroActions = [
        renderButton({ label: "Back to skill roles", href: "/skills", tone: "ghost" }),
    ];
    if (!session) {
        heroActions.push(
            renderButton({ label: "Sign in to apply", href: "/login/start", tone: "primary" })
        );
    }

    const hero = renderHero({
        eyebrow: "Skill Roles",
        title: "Network applications",
        description: session
            ? "Review the role descriptions below and submit one application that applies across every server."
            : "Sign in with your Discord account to apply for network skill roles.",
        actions: heroActions,
    });

    const contentSection = renderSection({
        title: "Available roles",
        tone: "surface",
        body: roleCards.length
            ? renderCardGrid(roleCards)
            : `<p>No skill roles have been configured yet.</p>`,
    });

    const admissionsBulletin = admissionsConfig?.bulletin
        ? renderMarkdown(admissionsConfig.bulletin)
        : "";

    const admissionsConfigScript = `<script type="application/json" id="admissions-config">${JSON.stringify(
        admissionsConfig
    ).replace(/</g, "\\u003c")}</script>`;
    const admissionsCategoriesScript = `<script type="application/json" id="admissions-role-categories">${JSON.stringify(
        admissionsRoleCategories
    ).replace(/</g, "\\u003c")}</script>`;
    const roleQuestionnairesScript = `<script type="application/json" id="skill-role-questionnaires">${JSON.stringify(
        roleQuestionnaires
    ).replace(/</g, "\\u003c")}</script>`;

    const modal = session
        ? `
        <div id="skill-apply-modal" class="modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content">
                <button class="modal-close" type="button">&times;</button>
                <div class="skill-questionnaire-head">
                    <span class="subtle">Role assessment</span>
                    <h3 data-questionnaire-title>Apply for Skill Role</h3>
                    <p class="subtle" data-questionnaire-intro>Your application is shared across all servers.</p>
                    <div class="skill-questionnaire-progress">
                        <small data-questionnaire-progress-label>0 of 0 assessment answers complete</small>
                        <div><span data-questionnaire-progress-bar></span></div>
                    </div>
                </div>
                <form id="skill-apply-form" style="display:flex;flex-direction:column;gap:14px;">
                    <input type="hidden" name="guildId" value="${escapeHtml(data.guildId)}" />
                    <input type="hidden" name="skillKey" />
                    ${
                        admissionsBulletin
                            ? `<div class="builder-card" style="margin:4px 0 8px;">
                                <header class="builder-card-header">
                                    <h2>Admissions bulletin</h2>
                                    <p>Review the current rules before you submit.</p>
                                </header>
                                <div class="policy-content markdown-body">${admissionsBulletin}</div>
                            </div>`
                            : ""
                    }
                    <div id="skill-questionnaire-fields" class="skill-questionnaire-grid"></div>
                    <div id="skill-apply-dynamic"></div>
                    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
                        ${renderButton({ label: "Submit Application", type: "submit", tone: "primary" })}
                        ${renderButton({ label: "Cancel", type: "button", tone: "ghost", attributes: { id: "skill-apply-cancel" } })}
                    </div>
                    <p id="skill-apply-status" class="form-status" style="display:none;"></p>
                </form>
            </div>
        </div>
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                const modal = document.getElementById("skill-apply-modal");
                const form = document.getElementById("skill-apply-form");
                const status = document.getElementById("skill-apply-status");
                const cancelBtn = document.getElementById("skill-apply-cancel");
                const closeBtn = modal?.querySelector(".modal-close");
                const backdrop = modal?.querySelector(".modal-backdrop");
                const dynamicFields = document.getElementById("skill-apply-dynamic");
                const questionnaireFields = document.getElementById("skill-questionnaire-fields");
                const configEl = document.getElementById("admissions-config");
                const categoryEl = document.getElementById("admissions-role-categories");
                const questionnaireEl = document.getElementById("skill-role-questionnaires");
                const parseJson = (element, fallback) => {
                    if (!element?.textContent) return fallback;
                    try {
                        return JSON.parse(element.textContent);
                    } catch (error) {
                        return fallback;
                    }
                };
                const admissionsConfig = parseJson(configEl, null);
                const roleCategories = parseJson(categoryEl, {});
                const roleQuestionnaires = parseJson(questionnaireEl, {});
                const questionnaireTitle = modal?.querySelector("[data-questionnaire-title]");
                const questionnaireIntro = modal?.querySelector("[data-questionnaire-intro]");
                const questionnaireProgressLabel = modal?.querySelector("[data-questionnaire-progress-label]");
                const questionnaireProgressBar = modal?.querySelector("[data-questionnaire-progress-bar]");
                let activeQuestionnaire = null;
                let exportPracticalDrawing = () => "";
                const motivationInput = form
                    ? form.querySelector('textarea[name="motivation"]')
                    : null;
                const motivationPreview = document.getElementById("admissions-motivation-preview");
                const templateToolbar = document.getElementById("admissions-template-toolbar");

                const safeText = (value) =>
                    String(value || "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");

                const renderMarkdown = (value) => {
                    if (!value || !String(value).trim()) return "";
                    const escaped = safeText(value);
                    const codeBlocks = [];
                    let working = escaped.replace(/\\x60\\x60\\x60([\\s\\S]*?)\\x60\\x60\\x60/g, (_match, code) => {
                        const token = "@@CODEBLOCK" + codeBlocks.length + "@@";
                        codeBlocks.push(code);
                        return token;
                    });
                    const inlineCodes = [];
                    working = working.replace(/\\x60([^\\x60\\n]+)\\x60/g, (_match, code) => {
                        const token = "@@INLINECODE" + inlineCodes.length + "@@";
                        inlineCodes.push(code);
                        return token;
                    });
                    const linkify = (text) =>
                        text.replace(/https?:\\/\\/[^\\s<]+/g, (match) => {
                            const trimmed = match.replace(/[),.?!]+$/, "");
                            const suffix = match.slice(trimmed.length);
                            return '<a href="' + trimmed + '" target="_blank" rel="noopener">' + trimmed + "</a>" + suffix;
                        });
                    const applyInline = (text) =>
                        linkify(
                            text
                                .replace(/\\*\\*(.+?)\\*\\*/g, "<strong>$1</strong>")
                                .replace(/__(.+?)__/g, "<strong>$1</strong>")
                                .replace(/\\*(.+?)\\*/g, "<em>$1</em>")
                                .replace(/_(.+?)_/g, "<em>$1</em>")
                        );
                    const lines = working.split(/\\r?\\n/);
                    const html = [];
                    let listType = null;
                    const closeList = () => {
                        if (!listType) return;
                        html.push("</" + listType + ">");
                        listType = null;
                    };
                    for (const rawLine of lines) {
                        const line = rawLine.trim();
                        if (!line) {
                            closeList();
                            continue;
                        }
                        const codeTokenMatch = line.match(/^@@CODEBLOCK(\\d+)@@$/);
                        if (codeTokenMatch) {
                            closeList();
                            const idx = Number.parseInt(codeTokenMatch[1] || "", 10);
                            html.push("<pre><code>" + (codeBlocks[idx] || "") + "</code></pre>");
                            continue;
                        }
                        if (line.startsWith("### ")) {
                            closeList();
                            html.push("<h3>" + applyInline(line.slice(4).trim()) + "</h3>");
                        } else if (line.startsWith("## ")) {
                            closeList();
                            html.push("<h2>" + applyInline(line.slice(3).trim()) + "</h2>");
                        } else if (line.startsWith("# ")) {
                            closeList();
                            html.push("<h1>" + applyInline(line.slice(2).trim()) + "</h1>");
                        } else if (line.startsWith("> ")) {
                            closeList();
                            html.push("<blockquote>" + applyInline(line.slice(2).trim()) + "</blockquote>");
                        } else if (/^[-*+]\\s+/.test(line)) {
                            if (listType !== "ul") {
                                closeList();
                                html.push("<ul>");
                                listType = "ul";
                            }
                            html.push("<li>" + applyInline(line.replace(/^[-*+]\\s+/, "")) + "</li>");
                        } else if (/^\\d+\\.\\s+/.test(line)) {
                            if (listType !== "ol") {
                                closeList();
                                html.push("<ol>");
                                listType = "ol";
                            }
                            html.push("<li>" + applyInline(line.replace(/^\\d+\\.\\s+/, "")) + "</li>");
                        } else {
                            closeList();
                            html.push("<p>" + applyInline(line) + "</p>");
                        }
                    }
                    closeList();
                    let output = html.join("");
                    inlineCodes.forEach((code, idx) => {
                        const token = "@@INLINECODE" + idx + "@@";
                        output = output.split(token).join("<code>" + code + "</code>");
                    });
                    return output;
                };

                const updateMotivationPreview = () => {
                    if (!motivationPreview || !motivationInput) return;
                    const raw = motivationInput.value || "";
                    const trimmed = raw.trim();
                    motivationPreview.innerHTML = trimmed
                        ? renderMarkdown(trimmed)
                        : "<p class='subtle'>Start typing above to see a live preview.</p>";
                };

                const describeAllowed = (hosts) => {
                    if (!Array.isArray(hosts) || !hosts.length) return "";
                    const preview = hosts.slice(0, 5).join(", ");
                    return hosts.length > 5 ? preview + ", ..." : preview;
                };

                const buildSampleHint = (linkHosts, imageHosts) => {
                    const linkHint = describeAllowed(linkHosts);
                    const imageHint = describeAllowed(imageHosts);
                    if (linkHint && imageHint) {
                        return "Links: " + linkHint + " - Images: " + imageHint;
                    }
                    if (linkHint) return "Links: " + linkHint;
                    if (imageHint) return "Images: " + imageHint;
                    return "";
                };

                const buildExampleFields = (type, count, label, hint) => {
                    const fields = [];
                    for (let i = 0; i < count; i += 1) {
                        const hostType = type === "model" ? "model" : "sample";
                        fields.push(
                            '<div class="builder-card admissions-example" data-example-type="' +
                                safeText(type) +
                                '" data-example-index="' +
                                i +
                                '">' +
                                '<header class="builder-card-header">' +
                                '<h4>' +
                                safeText(label + " " + (i + 1)) +
                                '</h4>' +
                                (hint ? "<p>" + safeText(hint) + "</p>" : "") +
                                "</header>" +
                                '<label class="host-field">' +
                                "<span>Link or image URL</span>" +
                                '<div class="host-input-row">' +
                                '<input type="url" data-example-url data-host-type="' +
                                safeText(hostType) +
                                '" placeholder="https://..." required />' +
                                '<span class="host-badge" data-host-badge data-tone="warn">Required</span>' +
                                "</div>" +
                                "</label>" +
                                '<label>' +
                                "<span>Notes</span>" +
                                '<textarea data-example-notes rows="3" placeholder="What should reviewers look for?"></textarea>' +
                                "</label>" +
                                "</div>"
                        );
                    }
                    return fields.join("");
                };

                let hostRules = { sample: [], model: [], video: [] };
                let imageHostRules = [];

                const normalizeHost = (value) => {
                    const raw = String(value || "").trim();
                    if (!raw) return { host: "", error: "empty" };
                    try {
                        const url = raw.includes("://") ? new URL(raw) : new URL("https://" + raw);
                        return { host: url.hostname.replace(/^www\\./, "") };
                    } catch (error) {
                        return { host: "", error: "invalid" };
                    }
                };

                const isHostAllowed = (host, allowed) =>
                    allowed.some((entry) => host === entry || host.endsWith("." + entry));

                const resolveHostType = (input) => {
                    const explicit = input.getAttribute("data-host-type");
                    if (explicit) return explicit;
                    const block = input.closest(".admissions-example");
                    const exampleType = block ? block.getAttribute("data-example-type") : "";
                    return exampleType === "model" ? "model" : "sample";
                };

                const ensureHostBadge = (input) => {
                    if (!(input instanceof HTMLInputElement)) return null;
                    let row = input.closest(".host-input-row");
                    if (!row) {
                        row = document.createElement("div");
                        row.className = "host-input-row";
                        const parent = input.parentElement;
                        if (parent) {
                            parent.insertBefore(row, input);
                            row.appendChild(input);
                        }
                    }
                    let badge = row ? row.querySelector("[data-host-badge]") : null;
                    if (!badge) {
                        badge = document.createElement("span");
                        badge.className = "host-badge";
                        badge.setAttribute("data-host-badge", "");
                        badge.setAttribute("data-tone", "warn");
                        badge.textContent = "Required";
                        row?.appendChild(badge);
                    }
                    return badge;
                };

                const ensureHostPreview = (input) => {
                    if (!(input instanceof HTMLInputElement)) return null;
                    const field = input.closest(".host-field") || input.parentElement;
                    if (!field) return null;
                    let preview = field.querySelector(".host-preview");
                    if (!preview) {
                        preview = document.createElement("div");
                        preview.className = "host-preview";
                        field.appendChild(preview);
                    }
                    return preview;
                };

                const updateHostPreview = (input, parsed, allowed) => {
                    const preview = ensureHostPreview(input);
                    if (!preview) return;
                    const value = input.value.trim();
                    if (!value) {
                        preview.innerHTML = "";
                        preview.style.display = "none";
                        return;
                    }
                    if (!parsed.host) {
                        preview.innerHTML = "<span class='subtle'>Invalid URL.</span>";
                        preview.style.display = "block";
                        return;
                    }
                    if (allowed.length && !isHostAllowed(parsed.host, allowed)) {
                        preview.innerHTML = "<span class='subtle'>Host not allowed.</span>";
                        preview.style.display = "block";
                        return;
                    }
                    const isImageHost = imageHostRules.some(
                        (entry) => parsed.host === entry || parsed.host.endsWith("." + entry)
                    );
                    const imageExt = value.toLowerCase().match(/\\.(png|jpe?g|gif|webp|bmp|svg)(\\?|#|$)/);
                    if (isImageHost || imageExt) {
                        preview.innerHTML =
                            '<img src="' +
                            safeText(value) +
                            '" alt="Image preview" loading="lazy" />' +
                            "<span class='subtle'>Image preview</span>";
                    } else {
                        preview.innerHTML =
                            '<a href="' +
                            safeText(value) +
                            '" target="_blank" rel="noopener">Open link</a>' +
                            "<span class='subtle'>" +
                            safeText(parsed.host) +
                            "</span>";
                    }
                    preview.style.display = "flex";
                };

                const updateHostBadge = (input) => {
                    const badge = ensureHostBadge(input);
                    if (!badge) return;
                    const value = input.value.trim();
                    if (!value) {
                        badge.textContent = "Required";
                        badge.setAttribute("data-tone", "warn");
                        badge.title = "Add a link from an allowed host.";
                        updateHostPreview(input, { host: "" }, []);
                        return;
                    }
                    const parsed = normalizeHost(value);
                    if (!parsed.host) {
                        badge.textContent = "Invalid";
                        badge.setAttribute("data-tone", "error");
                        badge.title = "Enter a full URL including the host.";
                        updateHostPreview(input, parsed, []);
                        return;
                    }
                    const rule = resolveHostType(input);
                    const allowed = hostRules[rule] || [];
                    if (!allowed.length) {
                        badge.textContent = "Allowed";
                        badge.setAttribute("data-tone", "ok");
                        badge.title = "Host allowed.";
                        updateHostPreview(input, parsed, allowed);
                        return;
                    }
                    if (isHostAllowed(parsed.host, allowed)) {
                        badge.textContent = "Allowed";
                        badge.setAttribute("data-tone", "ok");
                        badge.title = "Host allowed.";
                        updateHostPreview(input, parsed, allowed);
                        return;
                    }
                    badge.textContent = "Blocked";
                    badge.setAttribute("data-tone", "error");
                    badge.title =
                        "Host not allowed. Use: " + allowed.slice(0, 6).join(", ");
                    updateHostPreview(input, parsed, allowed);
                };

                const initHostValidation = () => {
                    if (!dynamicFields) return;
                    dynamicFields.querySelectorAll("input[type='url']").forEach((input) => {
                        if (input instanceof HTMLInputElement) {
                            updateHostBadge(input);
                        }
                    });
                };

                if (dynamicFields) {
                    dynamicFields.addEventListener("input", (event) => {
                        const target = event.target;
                        if (target instanceof HTMLInputElement && target.type === "url") {
                            updateHostBadge(target);
                        }
                    });
                }

                const updateQuestionnaireProgress = () => {
                    const questions = activeQuestionnaire?.questions || [];
                    const answered = questions.filter((question) => {
                        const selector = '[name="questionnaire.' + question.id + '"]';
                        if (question.type === "rating") {
                            return Boolean(form?.querySelector(selector + ":checked"));
                        }
                        const field = form?.querySelector(selector);
                        return Boolean(field && "value" in field && String(field.value || "").trim());
                    }).length;
                    if (questionnaireProgressLabel) {
                        questionnaireProgressLabel.textContent =
                            answered + " of " + questions.length + " assessment answers complete";
                    }
                    if (questionnaireProgressBar) {
                        questionnaireProgressBar.style.width =
                            (questions.length ? Math.round((answered / questions.length) * 100) : 0) + "%";
                    }
                };

                const initDrawingPad = () => {
                    const pad = questionnaireFields?.querySelector("[data-drawing-pad]");
                    if (!pad) {
                        exportPracticalDrawing = () => "";
                        return;
                    }
                    const canvases = Array.from(pad.querySelectorAll("canvas"));
                    const stage = pad.querySelector("[data-drawing-stage]");
                    const colour = pad.querySelector("[data-brush-colour]");
                    const size = pad.querySelector("[data-brush-size]");
                    let activeLayer = 1;
                    let drawing = false;
                    let hasDrawing = false;
                    const usedLayers = new Set();
                    let previous = null;

                    const setActiveLayer = (index) => {
                        activeLayer = index;
                        pad.querySelectorAll("[data-layer]").forEach((button) => {
                            button.classList.toggle(
                                "is-active",
                                Number(button.getAttribute("data-layer")) === activeLayer
                            );
                        });
                    };
                    const pointFromEvent = (event) => {
                        const canvas = canvases[activeLayer];
                        const rect = stage.getBoundingClientRect();
                        return {
                            x: ((event.clientX - rect.left) / rect.width) * canvas.width,
                            y: ((event.clientY - rect.top) / rect.height) * canvas.height,
                        };
                    };
                    const drawTo = (event) => {
                        if (!drawing) return;
                        const canvas = canvases[activeLayer];
                        const context = canvas.getContext("2d");
                        const point = pointFromEvent(event);
                        context.strokeStyle = colour?.value || "#20242b";
                        context.lineWidth = Number(size?.value || 8);
                        context.lineCap = "round";
                        context.lineJoin = "round";
                        context.beginPath();
                        context.moveTo(previous?.x ?? point.x, previous?.y ?? point.y);
                        context.lineTo(point.x, point.y);
                        context.stroke();
                        previous = point;
                        hasDrawing = true;
                        usedLayers.add(activeLayer);
                    };
                    stage.addEventListener("pointerdown", (event) => {
                        drawing = true;
                        previous = pointFromEvent(event);
                        stage.setPointerCapture?.(event.pointerId);
                        drawTo(event);
                    });
                    stage.addEventListener("pointermove", drawTo);
                    ["pointerup", "pointercancel", "pointerleave"].forEach((name) => {
                        stage.addEventListener(name, () => {
                            drawing = false;
                            previous = null;
                        });
                    });
                    pad.querySelectorAll("[data-layer]").forEach((button) => {
                        button.addEventListener("click", () =>
                            setActiveLayer(Number(button.getAttribute("data-layer") || 0))
                        );
                    });
                    pad.querySelector("[data-clear-layer]")?.addEventListener("click", () => {
                        const canvas = canvases[activeLayer];
                        canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
                        usedLayers.delete(activeLayer);
                    });
                    exportPracticalDrawing = () => {
                        if (!hasDrawing || usedLayers.size < 3 || !canvases.length) return "";
                        const output = document.createElement("canvas");
                        output.width = canvases[0].width;
                        output.height = canvases[0].height;
                        const context = output.getContext("2d");
                        context.fillStyle = "#f2eee5";
                        context.fillRect(0, 0, output.width, output.height);
                        canvases.forEach((canvas) => context.drawImage(canvas, 0, 0));
                        return output.toDataURL("image/webp", 0.82);
                    };
                    setActiveLayer(activeLayer);
                };

                const buildQuestionField = (question) => {
                    const name = "questionnaire." + question.id;
                    const required = question.required ? " required" : "";
                    const minLength = question.minLength ? ' minlength="' + question.minLength + '"' : "";
                    const placeholder = question.placeholder
                        ? ' placeholder="' + safeText(question.placeholder) + '"'
                        : "";
                    const help = question.help ? "<small>" + safeText(question.help) + "</small>" : "";
                    const isWide = question.type === "textarea" ? " skill-question--wide" : "";
                    let control = "";
                    if (question.type === "textarea") {
                        control = '<textarea name="' + safeText(name) + '" rows="4"' + required + minLength + placeholder + "></textarea>";
                    } else if (question.type === "select") {
                        control =
                            '<select name="' + safeText(name) + '"' + required + ">" +
                            '<option value="">Choose one</option>' +
                            (question.options || []).map((option) =>
                                '<option value="' + safeText(option) + '">' + safeText(option) + "</option>"
                            ).join("") +
                            "</select>";
                    } else if (question.type === "rating") {
                        const ratings = [];
                        for (let value = question.min || 1; value <= (question.max || 10); value += 1) {
                            ratings.push(
                                '<label><input type="radio" name="' + safeText(name) + '" value="' + value + '"' + required + ' /><span>' + value + "</span></label>"
                            );
                        }
                        control = '<div class="skill-rating">' + ratings.join("") + "</div>";
                    } else {
                        const type = question.type === "number" ? "number" : "text";
                        const step = question.id === "yearsExperience" ? ' step="0.5"' : "";
                        const min = typeof question.min === "number" ? ' min="' + question.min + '"' : "";
                        const max = typeof question.max === "number" ? ' max="' + question.max + '"' : "";
                        control = '<input type="' + type + '" name="' + safeText(name) + '"' + required + minLength + min + max + step + placeholder + " />";
                    }
                    const practicalBrief =
                        question.id === "practicalResponse"
                            ? '<div class="skill-practical-brief"><strong>Practical brief</strong><span>' +
                              safeText(activeQuestionnaire?.practicalPrompt || "") +
                              "</span></div>" +
                              (activeQuestionnaire?.practicalMode === "drawing"
                                  ? '<div class="skill-drawing-pad" data-drawing-pad>' +
                                    '<div class="skill-drawing-toolbar"><strong>Mini drawing test</strong><label>Colour <input type="color" value="#20242b" data-brush-colour /></label><label>Brush <input type="range" min="2" max="36" value="8" data-brush-size /></label><button type="button" class="ghost-button" data-clear-layer>Clear active layer</button></div>' +
                                    '<div class="skill-drawing-layers"><span class="subtle">Layers:</span><button type="button" class="ghost-button skill-layer-button" data-layer="0">Background</button><button type="button" class="ghost-button skill-layer-button is-active" data-layer="1">Form</button><button type="button" class="ghost-button skill-layer-button" data-layer="2">Detail</button></div>' +
                                    '<div class="skill-drawing-stage" data-drawing-stage><canvas width="720" height="420"></canvas><canvas width="720" height="420"></canvas><canvas width="720" height="420"></canvas></div>' +
                                    '<small>Use all three layers to show separation, structure, and detail. Your flattened result is sent with the application.</small></div>'
                                  : "")
                            : "";
                    return practicalBrief +
                        '<label class="skill-question' + isWide + '">' +
                        "<strong>" + safeText(question.prompt) + "</strong>" +
                        control + help + "</label>";
                };

                const renderQuestionnaire = (skillKey) => {
                    activeQuestionnaire = roleQuestionnaires?.[skillKey] || null;
                    if (!questionnaireFields || !activeQuestionnaire) return;
                    if (questionnaireTitle) {
                        questionnaireTitle.textContent = "Apply for " + activeQuestionnaire.roleLabel;
                    }
                    if (questionnaireIntro) questionnaireIntro.textContent = activeQuestionnaire.intro;
                    questionnaireFields.innerHTML = (activeQuestionnaire.questions || [])
                        .map(buildQuestionField)
                        .join("");
                    initDrawingPad();
                    updateQuestionnaireProgress();
                };

                questionnaireFields?.addEventListener("input", updateQuestionnaireProgress);
                questionnaireFields?.addEventListener("change", updateQuestionnaireProgress);

                const renderDynamicFields = (skillKey) => {
                    if (!dynamicFields) return;
                    const category = roleCategories?.[skillKey] || "general";
                    const allowedLinks = admissionsConfig?.allowedLinkHosts || [];
                    const allowedImages = admissionsConfig?.allowedImageHosts || [];
                    const allowedVideos = admissionsConfig?.allowedVideoHosts || [];
                    const allowedModels = admissionsConfig?.allowedModelHosts || [];
                    const allowedSampleHosts = Array.from(
                        new Set([...allowedLinks, ...allowedImages])
                    );
                    imageHostRules = allowedImages;
                    hostRules = {
                        sample: skillKey === "artist" ? allowedImages : allowedSampleHosts,
                        model: allowedModels,
                        video: allowedVideos,
                    };
                    const linkHint = buildSampleHint(allowedLinks, allowedImages);
                    const videoHint = describeAllowed(allowedVideos);
                    const modelHint = describeAllowed(allowedModels);

                    let markup = "";
                    if (category === "coding") {
                        markup += buildExampleFields(
                            "code",
                            admissionsConfig?.codeExampleCount || 3,
                            "Code Example",
                            linkHint ? "Allowed: " + linkHint : ""
                        );
                        markup +=
                            '<label class="host-field">' +
                            "<span>Output demo video</span>" +
                            '<div class="host-input-row">' +
                            '<input type="url" name="outputVideoUrl" data-host-type="video" placeholder="https://..." required />' +
                            '<span class="host-badge" data-host-badge data-tone="warn">Required</span>' +
                            "</div>" +
                            (videoHint ? "<small>Allowed: " + safeText(videoHint) + "</small>" : "") +
                            "</label>" +
                            '<label>' +
                            "<span>Expected output walkthrough</span>" +
                            '<textarea name="outputNotes" rows="4" placeholder="Explain what the output should do and how to test it." required></textarea>' +
                            "</label>";
                        if (admissionsConfig?.requireEnsurers) {
                            markup +=
                                '<label>' +
                                "<span>Ensurers (references who can verify your work)</span>" +
                                '<input type="text" name="ensurers" placeholder="Discord IDs or contacts" required />' +
                                "</label>";
                        }
                    } else if (category === "modeling") {
                        markup += buildExampleFields(
                            "model",
                            admissionsConfig?.modelExampleCount || 3,
                            "Model Example",
                            modelHint ? "Allowed: " + modelHint : "Provide direct .glb/.gltf/.fbx/.obj links when possible."
                        );
                        markup +=
                            '<label>' +
                            "<span>Model notes</span>" +
                            '<textarea name="modelNotes" rows="4" placeholder="Share poly counts, textures, or pipeline details." required></textarea>' +
                            "</label>";
                    } else {
                        const isArtist = skillKey === "artist";
                        markup += buildExampleFields(
                            "general",
                            isArtist ? 2 : admissionsConfig?.generalExampleCount || 2,
                            isArtist ? "Artwork Photo" : "Work Sample",
                            isArtist
                                ? (describeAllowed(allowedImages)
                                    ? "Image hosts: " + describeAllowed(allowedImages)
                                    : "Provide a direct image URL.")
                                : (linkHint ? "Allowed: " + linkHint : "")
                        );
                        markup +=
                            '<label>' +
                            "<span>Role-specific notes</span>" +
                            '<textarea name="generalNotes" rows="4" placeholder="Explain your process and responsibilities for the samples." required></textarea>' +
                            "</label>";
                    }
                    dynamicFields.innerHTML = markup;
                    initHostValidation();
                };

                if (motivationInput) {
                    motivationInput.addEventListener("input", () => {
                        updateMotivationPreview();
                    });
                    updateMotivationPreview();
                }

                if (templateToolbar) {
                    templateToolbar.addEventListener("click", (event) => {
                        const button = event.target?.closest("[data-template]");
                        if (!button || !(button instanceof HTMLElement) || !motivationInput) return;
                        const type = button.getAttribute("data-template") || "";
                        const templates = {
                            summary:
                                "## Experience\\n- Role and years of experience\\n- Primary tools/skills\\n\\n## Highlights\\n- Project 1 (what you delivered)\\n- Project 2 (impact or scope)\\n\\n## Availability\\n- Weekly hours\\n- Timezone",
                            checklist:
                                "- Core skills\\n- Best sample link\\n- Availability\\n- Contact method",
                        };
                        const snippet = templates[type];
                        if (!snippet) return;
                        const current = motivationInput.value || "";
                        motivationInput.value = current.trim()
                            ? current.trim() + "\\n\\n" + snippet
                            : snippet;
                        updateMotivationPreview();
                    });
                }

                const closeModal = () => {
                    if (!modal || !form || !status) return;
                    modal.classList.remove("active");
                    form.reset();
                    status.style.display = "none";
                    if (dynamicFields) {
                        dynamicFields.innerHTML = "";
                    }
                    if (questionnaireFields) {
                        questionnaireFields.innerHTML = "";
                    }
                    activeQuestionnaire = null;
                    exportPracticalDrawing = () => "";
                    updateMotivationPreview();
                };

                document.querySelectorAll(".skill-apply").forEach((button) => {
                    button.addEventListener("click", () => {
                        if (!modal || !form || button.hasAttribute("disabled")) return;
                        const keyInput = form.querySelector("input[name='skillKey']");
                        const skillKey = button.getAttribute("data-key");
                        if (!keyInput || !skillKey) return;
                        keyInput.value = skillKey;
                        renderQuestionnaire(skillKey);
                        renderDynamicFields(skillKey);
                        modal.classList.add("active");
                        updateMotivationPreview();
                    });
                });

                [cancelBtn, closeBtn, backdrop].forEach((el) => el?.addEventListener("click", closeModal));

                form?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (!form || !status) return;
                    const submitButton = form.querySelector("button[type='submit']");
                    if (submitButton) {
                        submitButton.disabled = true;
                        submitButton.textContent = "Submitting...";
                    }

                    const getFieldValue = (selector) => {
                        const el = form.querySelector(selector);
                        return el && "value" in el ? el.value.trim() : "";
                    };

                    const collectExamples = (type) => {
                        const entries = [];
                        form.querySelectorAll('.admissions-example[data-example-type="' + type + '"]').forEach((block) => {
                            const urlInput = block.querySelector("[data-example-url]");
                            const notesInput = block.querySelector("[data-example-notes]");
                            const url = (urlInput && "value" in urlInput) ? urlInput.value.trim() : "";
                            const notes = (notesInput && "value" in notesInput) ? notesInput.value.trim() : "";
                            entries.push({ url, notes });
                        });
                        return entries;
                    };

                    const skillKeyValue = getFieldValue("input[name='skillKey']");
                    const category = roleCategories?.[skillKeyValue || ""] || "general";
                    const questionnaireAnswers = {};
                    (activeQuestionnaire?.questions || []).forEach((question) => {
                        const selector = '[name="questionnaire.' + question.id + '"]';
                        const field =
                            question.type === "rating"
                                ? form.querySelector(selector + ":checked")
                                : form.querySelector(selector);
                        if (!field || !("value" in field)) return;
                        questionnaireAnswers[question.id] =
                            question.type === "number" || question.type === "rating"
                                ? Number(field.value)
                                : field.value.trim();
                    });
                    const applicationData = {
                        category,
                        questionnaireAnswers,
                        practicalDrawing: exportPracticalDrawing(),
                        codeExamples: category === "coding" ? collectExamples("code") : undefined,
                        modelExamples: category === "modeling" ? collectExamples("model") : undefined,
                        workSamples: category === "general" ? collectExamples("general") : undefined,
                        outputVideoUrl: getFieldValue("input[name='outputVideoUrl']"),
                        outputNotes: getFieldValue("textarea[name='outputNotes']"),
                        ensurers: getFieldValue("input[name='ensurers']"),
                        modelNotes: getFieldValue("textarea[name='modelNotes']"),
                        generalNotes: getFieldValue("textarea[name='generalNotes']"),
                    };

                    const payload = {
                        guildId: getFieldValue("input[name='guildId']"),
                        skillKey: skillKeyValue,
                        motivation: String(questionnaireAnswers.contribution || ""),
                        applicationData,
                    };

                    try {
                        const response = await fetch("/api/skills/apply", {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                            },
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(result?.error ?? "Failed to submit application.");
                        }
                        status.textContent =
                            "Application submitted. Admissions reviewers will follow up soon.";
                        status.style.color = "#16f59b";
                        status.style.display = "block";
                        form.reset();
                        setTimeout(closeModal, 1200);
                    } catch (error) {
                        status.textContent = error?.message ?? "Failed to submit application.";
                        status.style.color = "#ff5c5c";
                        status.style.display = "block";
                    } finally {
                        if (submitButton) {
                            submitButton.disabled = false;
                            submitButton.textContent = "Submit Application";
                        }
                    }
                });
            });
        </script>
        `
        : "";

    const body = `${questionnaireStyles}${hero}${contentSection}${modal}${admissionsConfigScript}${admissionsCategoriesScript}${roleQuestionnairesScript}`;

    return res.send(
        renderPage({ ...shell, body })
    );
}
