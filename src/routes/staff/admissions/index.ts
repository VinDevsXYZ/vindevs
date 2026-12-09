import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
    renderSection,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/admissions";
import { respondStaffNonView } from "../_denied";

const formatDate = (value: Date | null | undefined) =>
    value ? value.toLocaleDateString() : "Unknown";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;

    if (data.state === "sign_in") {
        return res.status(401).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Admissions",
                    title: "Staff access required",
                    description:
                        "Sign in with a staffed Discord account to review admissions.",
                    actions: [
                        renderButton({
                            label: "Sign in",
                            href: "/login/start",
                            tone: "primary",
                        }),
                    ],
                }),
            })
        );
    }

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Admissions",
                    title: "Admissions access required",
                    description:
                        "You need an Admissions Evaluators assignment to view applications.",
                }),
            })
        );
    }

    const { queue, admissionsConfig } = data;
    const bulletinUpdatedAt = admissionsConfig?.updatedAt
        ? new Date(admissionsConfig.updatedAt).toLocaleString()
        : null;
    const bulletinUpdatedBy = admissionsConfig?.updatedByViewer ? "You" : admissionsConfig?.updatedBy;
    const bulletinMetaLabel = bulletinUpdatedAt
        ? "Last updated " + bulletinUpdatedAt + " - " + (bulletinUpdatedBy || "Unknown")
        : "Not saved yet.";

    const rows = queue.map((application) => `
                <tr>
                    <td>${escapeHtml(application.skillLabel)}</td>
                    <td>${escapeHtml(application.category)}</td>
                    <td><code>${escapeHtml(application.applicantId)}</code></td>
                    <td>${escapeHtml(application.guildName)}</td>
                    <td>${formatDate(application.createdAt)}</td>
                    <td class="table-actions">
                        <a class="apply-button" href="/staff/admissions/${escapeHtml(
                            application.id
                        )}">Review</a>
                    </td>
                </tr>
            `);

    const queueSection = renderSection({
        title: "Admissions queue",
        subtitle: "Pending skill applications awaiting review.",
        tone: "surface",
        body: rows.length
            ? `
            <div class="table-wrapper">
                <table>
                    <thead>
                        <tr>
                            <th>Skill</th>
                            <th>Category</th>
                            <th>Applicant</th>
                            <th>Guild</th>
                            <th>Submitted</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>${rows.join("")}</tbody>
                </table>
            </div>
        `
            : `<p class="subtle">No pending applications right now.</p>`,
    });

    const configSection = admissionsConfig
        ? renderSection({
              title: "Admissions rules",
              subtitle:
                  "Only Admissions Evaluators Department Leaders can update these.",
              tone: "surface",
              body: `
                <form id="admissions-config-form" class="builder-form" style="max-width:680px;">
                    <div class="builder-card admissions-bulletin-card">
                        <header class="builder-card-header">
                            <h3>Admissions bulletin</h3>
                            <p>Shown to applicants. Supports Markdown (###, **bold**, inline code, lists).</p>
                        </header>
                        <div class="admissions-bulletin-controls u-stack-10">
                            <div class="admissions-bulletin-toolbar u-row-8">
                                <button type="button" class="ghost-button" data-md="h1">H1</button>
                                <button type="button" class="ghost-button" data-md="h2">H2</button>
                                <button type="button" class="ghost-button" data-md="bold">Bold</button>
                                <button type="button" class="ghost-button" data-md="italic">Italic</button>
                                <button type="button" class="ghost-button" data-md="code">Code</button>
                                <button type="button" class="ghost-button" data-md="list">List</button>
                            </div>
                            <textarea name="bulletin" rows="6" placeholder="Rules for applicants...">${escapeHtml(
                            admissionsConfig.bulletin ?? ""
                        )}</textarea>
                        </div>
                        <div class="admissions-bulletin-meta" data-bulletin-meta>${escapeHtml(bulletinMetaLabel)}</div>
                        <div class="markdown-body admissions-bulletin-preview" data-bulletin-preview></div>
                    </div>
                    <div class="marketplace-create-grid">
                        <label>
                            <span>Code examples</span>
                            <input type="number" name="codeExampleCount" min="1" max="10" value="${admissionsConfig.codeExampleCount}" />
                        </label>
                        <label>
                            <span>Model examples</span>
                            <input type="number" name="modelExampleCount" min="1" max="10" value="${admissionsConfig.modelExampleCount}" />
                        </label>
                        <label>
                            <span>General samples</span>
                            <input type="number" name="generalExampleCount" min="1" max="10" value="${admissionsConfig.generalExampleCount}" />
                        </label>
                    </div>
                    <label>
                        <span>Allowed link hosts (domains only, URLs ok)</span>
                        <textarea name="allowedLinkHosts" rows="3" placeholder="github.com, pastebin.com">${escapeHtml(
                            (admissionsConfig.allowedLinkHosts ?? []).join(", ")
                        )}</textarea>
                    </label>
                    <label>
                        <span>Allowed image hosts (domains only, URLs ok)</span>
                        <textarea name="allowedImageHosts" rows="2" placeholder="imgur.com, cdn.discordapp.com">${escapeHtml(
                            (admissionsConfig.allowedImageHosts ?? []).join(", ")
                        )}</textarea>
                    </label>
                    <label>
                        <span>Allowed video hosts (domains only, URLs ok)</span>
                        <textarea name="allowedVideoHosts" rows="2" placeholder="youtube.com, streamable.com">${escapeHtml(
                            (admissionsConfig.allowedVideoHosts ?? []).join(", ")
                        )}</textarea>
                    </label>
                    <label>
                        <span>Allowed model hosts (domains only, URLs ok)</span>
                        <textarea name="allowedModelHosts" rows="2" placeholder="cdn.discordapp.com">${escapeHtml(
                            (admissionsConfig.allowedModelHosts ?? []).join(", ")
                        )}</textarea>
                    </label>
                    <label class="toggle-field">
                        <input type="checkbox" name="requireEnsurers" ${
                            admissionsConfig.requireEnsurers ? "checked" : ""
                        } />
                        <span>Require ensurers for coding roles</span>
                    </label>
                    <div class="form-actions">
                        ${renderButton({ label: "Save rules", type: "submit", tone: "primary" })}
                    </div>
                    <p id="admissions-config-status" class="form-status" style="display:none;"></p>
                </form>
                <script>
                    document.addEventListener("DOMContentLoaded", () => {
                        const form = document.getElementById("admissions-config-form");
                        const status = document.getElementById("admissions-config-status");
                        if (!form) return;

                        const normalizeHost = (value) => {
                            const raw = String(value || "").trim();
                            if (!raw) return "";
                            const lowered = raw.toLowerCase();
                            try {
                                const url = lowered.includes("://")
                                    ? new URL(lowered)
                                    : new URL("https://" + lowered);
                                return url.hostname.replace(new RegExp("^www\\."), "");
                            } catch {
                                return lowered.replace(new RegExp("^www\\."), "");
                            }
                        };

                        const parseHosts = (value) =>
                            Array.from(
                                new Set(
                                    String(value || "")
                                        .split(new RegExp("[,\\n]+"))
                                        .map((entry) => normalizeHost(entry))
                                        .filter(Boolean)
                                )
                            );

                        const renderMarkdown = (value) => {
                            if (!value || !String(value).trim()) {
                                return "<p class='subtle'>No bulletin text yet.</p>";
                            }
                            const escapeHtml = (input) => String(input)
                                .replace(/&/g, "&amp;")
                                .replace(/</g, "&lt;")
                                .replace(/>/g, "&gt;")
                                .replace(/"/g, "&quot;")
                                .replace(/'/g, "&#039;");
                            const escaped = escapeHtml(value);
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

                        const bulletinPreview = document.querySelector("[data-bulletin-preview]");
                        const bulletinMeta = document.querySelector("[data-bulletin-meta]");
                        const updateBulletinPreview = () => {
                            if (!bulletinPreview) return;
                            const text = form?.bulletin?.value || "";
                            bulletinPreview.innerHTML = renderMarkdown(text);
                        };

                        const tick = "\u0060";

                        const applyMarkdown = (type) => {
                            const textarea = form?.bulletin;
                            if (!textarea) return;
                            const start = textarea.selectionStart ?? 0;
                            const end = textarea.selectionEnd ?? 0;
                            const value = textarea.value || "";
                            const selected = value.slice(start, end) || "";
                            let insert = selected || "";
                            if (type === "h1") insert = "# " + (selected || "Heading");
                            if (type === "h2") insert = "## " + (selected || "Heading");
                            if (type === "bold") insert = "**" + (selected || "bold") + "**";
                            if (type === "italic") insert = "*" + (selected || "italic") + "*";
                            if (type === "code") insert = tick + (selected || "code") + tick;
                            if (type === "list") insert = "- " + (selected || "Item");
                            textarea.setRangeText(insert, start, end, "end");
                            textarea.focus();
                            updateBulletinPreview();
                        };

                        const toolbar = document.querySelector(".admissions-bulletin-toolbar");
                        if (toolbar) {
                            toolbar.addEventListener("click", (event) => {
                                const button = event.target.closest("[data-md]");
                                if (!button) return;
                                event.preventDefault();
                                applyMarkdown(button.getAttribute("data-md"));
                            });
                        }

                        if (form?.bulletin) {
                            form.bulletin.addEventListener("input", updateBulletinPreview);
                            updateBulletinPreview();
                        }

                        form.addEventListener("submit", async (event) => {
                            event.preventDefault();
                            if (!status) return;
                            const submitBtn = form.querySelector("button[type='submit']");
                            if (submitBtn) {
                                submitBtn.disabled = true;
                                submitBtn.textContent = "Saving...";
                            }

                            const payload = {
                                bulletin: form.bulletin?.value || "",
                                codeExampleCount: Number(form.codeExampleCount?.value || 1),
                                modelExampleCount: Number(form.modelExampleCount?.value || 1),
                                generalExampleCount: Number(form.generalExampleCount?.value || 1),
                                allowedLinkHosts: parseHosts(form.allowedLinkHosts?.value),
                                allowedImageHosts: parseHosts(form.allowedImageHosts?.value),
                                allowedVideoHosts: parseHosts(form.allowedVideoHosts?.value),
                                allowedModelHosts: parseHosts(form.allowedModelHosts?.value),
                                requireEnsurers: Boolean(form.requireEnsurers?.checked),
                            };

                            try {
                                const response = await fetch("/api/staff/admissions/config", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify(payload),
                                });
                                const data = await response.json().catch(() => null);
                                if (!response.ok) {
                                    throw new Error(data?.error || "Failed to save admissions rules.");
                                }
                                status.textContent = "Admissions rules updated.";
                                status.style.color = "#16f59b";
                                status.style.display = "block";
                                if (data?.config) {
                                    const config = data.config;
                                    if (form.allowedLinkHosts) {
                                        form.allowedLinkHosts.value = (config.allowedLinkHosts || []).join(", ");
                                    }
                                    if (form.allowedImageHosts) {
                                        form.allowedImageHosts.value = (config.allowedImageHosts || []).join(", ");
                                    }
                                    if (form.allowedVideoHosts) {
                                        form.allowedVideoHosts.value = (config.allowedVideoHosts || []).join(", ");
                                    }
                                    if (form.allowedModelHosts) {
                                        form.allowedModelHosts.value = (config.allowedModelHosts || []).join(", ");
                                    }
                                    if (bulletinMeta) {
                                        const updatedAt = config.updatedAt
                                            ? new Date(config.updatedAt).toLocaleString()
                                            : "Just now";
                                        const updatedBy = config.updatedBy || "Unknown";
                                        bulletinMeta.textContent = "Last updated " + updatedAt + " - " + updatedBy;
                                    }
                                    updateBulletinPreview();
                                }
                            } catch (error) {
                                status.textContent = error?.message || "Failed to save admissions rules.";
                                status.style.color = "#ff5c5c";
                                status.style.display = "block";
                            } finally {
                                if (submitBtn) {
                                    submitBtn.disabled = false;
                                    submitBtn.textContent = "Save rules";
                                }
                            }
                        });
                    });
                </script>
            `,
          })
        : "";

    const hero = renderHero({
        title: "Admissions evaluation",
        description:
            "Review pending skill applications and keep admissions rules aligned.",
        actions: [
            renderButton({
                label: "Back to staff dashboard",
                href: "/staff",
                tone: "ghost",
            }),
        ],
    });

    return res.send(
        renderPage({
            ...shell,
            body: `${hero}${queueSection}${configSection}`,
        })
    );
}
