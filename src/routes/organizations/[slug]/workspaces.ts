import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgWorkspaces } from "@/views/organizations/[slug]/workspaces";
import { escapeHtml } from "@/utils/render";
import { renderOrgHq, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty, statusPill } from "../_ui";
import { respondOrgNonView } from "../_context";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/workspaces.ts.
    const result = await loadOrgWorkspaces(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        active,
        closed: done,
        total,
    } = result.envelope.data;
    const { org, csrf } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;

    const card = (c: (typeof active)[number]) => `
        <div class="org-card">
            <div class="org-card__title">${escapeHtml(c.title)}</div>
            <div class="org-card__meta">${statusPill(c.status)}${
                c.dealValue ? `<span class="org-pill org-pill--gold">${escapeHtml(c.dealValue)}</span>` : ""
            }</div>
            <div class="org-card__foot"><span>Updated ${escapeHtml(orgRelativeTime(c.updatedAt))}</span></div>
        </div>`;

    const body = total
        ? `
        ${orgSection({
            title: "Active",
            icon: "workspaces",
            count: active.length,
            body: active.length
                ? `<div class="org-grid">${active.map(card).join("")}</div>`
                : orgEmpty({ icon: "workspaces", title: "Nothing active right now" }),
        })}
        ${
            done.length
                ? orgSection({
                      title: "Completed & closed",
                      icon: "workspaces",
                      count: done.length,
                      body: `<div class="org-grid">${done.map(card).join("")}</div>`,
                  })
                : ""
        }`
        : orgSection({
              title: "Workspaces & protected deals",
              icon: "workspaces",
              body: orgEmpty({
                  icon: "workspaces",
                  title: "No protected deals yet",
                  hint: "When your organization takes part in a protected deal, it appears here as a workspace, with its own tasks, docs and files.",
              }),
          });

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Workspaces & deals",
    })}${body}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "workspaces",
            sessionUser,
            title: `Workspaces - ${org.name}`,
            main,
            csrfToken: csrf,
        }),
    );
}
