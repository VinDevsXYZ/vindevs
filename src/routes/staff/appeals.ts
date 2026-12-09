import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/appeals";
import { respondStaffNonView } from "./_denied";
import {
    renderButton,
    renderHero,
    renderPage,
    renderSection,
    escapeHtml,
} from "@/utils/render";

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
        ? "—"
        : date.toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
          });
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body:
                    renderHero({
                        eyebrow: "Staff",
                        title: "Appeal review access required",
                        description:
                            "Senior-and-above moderation (or administration) access is required to review appeals.",
                    }) +
                    renderSection({
                        tone: "surface",
                        body: `<p>Ask administration to confirm your staff department assignment if this looks wrong.</p>`,
                    }),
            })
        );
    }

    const { status, actionType, appeals } = data;

    const rows = appeals.length
        ? appeals
              .map(
                  (appeal) => `
                    <tr data-appeal-row="${escapeHtml(appeal.id)}">
                        <td>
                            <strong>${escapeHtml(appeal.actionType)}</strong>
                            <span class="subtle" style="display:block;">${escapeHtml(
                                appeal.actionSubtype ?? "general"
                            )}</span>
                        </td>
                        <td>
                            ${appeal.referenceId ? `<code>${escapeHtml(appeal.referenceId)}</code>` : "—"}
                            ${
                                appeal.targetId
                                    ? `<span class="subtle" style="display:block;">Target ${escapeHtml(
                                          appeal.targetId
                                      )}</span>`
                                    : ""
                            }
                        </td>
                        <td>${escapeHtml(appeal.summary)}</td>
                        <td>${escapeHtml(appeal.contact ?? appeal.submittedById ?? "—")}</td>
                        <td>${escapeHtml(appeal.status)}</td>
                        <td>${escapeHtml(formatDate(appeal.createdAt))}</td>
                        <td>
                            <div class="setup-utility-actions" style="gap:8px;">
                                <button class="button button--ghost button--sm" type="button" data-appeal-status="UNDER_REVIEW">Review</button>
                                <button class="button button--primary button--sm" type="button" data-appeal-status="ACCEPTED">Accept</button>
                                <button class="button button--danger button--sm" type="button" data-appeal-status="REJECTED">Reject</button>
                            </div>
                        </td>
                    </tr>
                `
              )
              .join("")
        : `<tr><td colspan="7"><span class="subtle">No appeals match this filter.</span></td></tr>`;

    const filters = `
        <form class="card" method="GET" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;padding:18px;">
            <label class="field-group" style="min-width:180px;">
                <span class="field-label">Status</span>
                <select name="status">
                    ${["PENDING", "UNDER_REVIEW", "ACCEPTED", "REJECTED", "CLOSED"]
                        .map(
                            (entry) =>
                                `<option value="${entry}" ${
                                    entry === status ? "selected" : ""
                                }>${entry}</option>`
                        )
                        .join("")}
                </select>
            </label>
            <label class="field-group" style="min-width:180px;">
                <span class="field-label">Action type</span>
                <select name="actionType">
                    <option value="">All</option>
                    ${["moderation", "scam", "security"]
                        .map(
                            (entry) =>
                                `<option value="${entry}" ${
                                    entry === actionType ? "selected" : ""
                                }>${entry}</option>`
                        )
                        .join("")}
                </select>
            </label>
            ${renderButton({ label: "Filter", type: "submit", size: "sm" })}
        </form>
    `;

    const body =
        renderHero({
            eyebrow: "Staff",
            title: "Appeal queue",
            description:
                "Review moderation, scam, banlog, and VinSec appeals from one queue. Accepting a queue appeal records the decision; VinSec ban lifting still uses the signed webhook action or security unban tools.",
        }) +
        renderSection({
            tone: "surface",
            body: `
                ${filters}
                <p class="form-status" data-appeal-status-message style="display:none;margin:14px 0 0;"></p>
                <div class="table-wrap" style="margin-top:16px;">
                    <table>
                        <thead>
                            <tr>
                                <th>Type</th>
                                <th>Reference</th>
                                <th>Appeal</th>
                                <th>Contact</th>
                                <th>Status</th>
                                <th>Submitted</th>
                                <th>Decision</th>
                            </tr>
                        </thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
                <script>
                    (() => {
                        const statusEl = document.querySelector("[data-appeal-status-message]");
                        const setStatus = (message, ok) => {
                            if (!statusEl) return;
                            statusEl.textContent = message;
                            statusEl.style.display = "block";
                            statusEl.style.color = ok ? "#16f59b" : "#ff5c5c";
                        };
                        document.addEventListener("click", async (event) => {
                            const button = event.target?.closest?.("[data-appeal-status]");
                            if (!button) return;
                            const row = button.closest("[data-appeal-row]");
                            const appealId = row?.getAttribute("data-appeal-row");
                            const status = button.getAttribute("data-appeal-status");
                            if (!appealId || !status) return;
                            const note = status === "UNDER_REVIEW" ? "" : await window.VinDialog.prompt({
                                title: "Decision note",
                                label: "Decision note",
                                initial: "",
                                required: false,
                                confirmLabel: "Save"
                            });
                            if (note === null) return;
                            button.setAttribute("disabled", "disabled");
                            try {
                                const response = await fetch("/api/staff/appeals", {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "include",
                                    body: JSON.stringify({ appealId, status, note })
                                });
                                const payload = await response.json().catch(() => null);
                                if (!response.ok || !payload?.success) {
                                    throw new Error(payload?.error || "The appeal was not updated. Your note is still in the field, so you can retry.");
                                }
                                setStatus("Appeal updated to " + status + ".", true);
                                window.location.reload();
                            } catch (error) {
                                setStatus(error?.message || "The appeal was not updated. Your note is still in the field, so you can retry.", false);
                                button.removeAttribute("disabled");
                            }
                        });
                    })();
                </script>
            `,
        });

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
