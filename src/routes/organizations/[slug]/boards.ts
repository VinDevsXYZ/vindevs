import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgBoards } from "@/views/organizations/[slug]/boards";
import { escapeHtml } from "@/utils/render";
import { renderOrgHq, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty, statusPill } from "../_ui";
import { respondOrgNonView } from "../_context";

const COLUMNS: Array<{ key: string; label: string }> = [
    { key: "todo", label: "To do" },
    { key: "in_progress", label: "In progress" },
    { key: "review", label: "In review" },
    { key: "done", label: "Done" },
];

const normStatus = (s: string) => {
    const v = s.toLowerCase();
    if (v.includes("progress") || v === "doing") return "in_progress";
    if (v.includes("review")) return "review";
    if (v === "done" || v === "completed") return "done";
    return "todo";
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/boards.ts.
    const result = await loadOrgBoards(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const { org: orgChrome, columns, taskCount } = result.envelope.data;
    const { org, csrf } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;
    const tasks = columns.flatMap((column) => column.tasks);

    const body = tasks.length
        ? `<div class="org-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">${COLUMNS.map(
              (col) => {
                  const items = tasks.filter((t) => normStatus(t.status) === col.key);
                  return orgSection({
                      title: col.label,
                      count: items.length,
                      body: items.length
                          ? `<div style="display:flex;flex-direction:column;gap:8px">${items
                                .map(
                                    (t) => `<div class="org-card"><div class="org-card__title">${escapeHtml(
                                        t.title,
                                    )}</div><div class="org-card__foot"><span>${escapeHtml(
                                        orgRelativeTime(t.updatedAt),
                                    )}</span>${statusPill(t.status)}</div></div>`,
                                )
                                .join("")}</div>`
                          : `<p style="color:var(--text-subtle);font-size:13px;margin:0">—</p>`,
                  });
              },
          ).join("")}</div>`
        : orgSection({
              title: "Boards",
              icon: "boards",
              body: orgEmpty({
                  icon: "boards",
                  title: "No board tasks yet",
                  hint: "Task boards live inside your organization's workspaces. Once a workspace has tasks, they roll up here across the whole org.",
              }),
          });

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Boards",
    })}${body}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "boards",
            sessionUser,
            title: `Boards - ${org.name}`,
            main,
            csrfToken: csrf,
        }),
    );
}
