import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgProjectsView } from "@/views/organizations/[slug]/projects";
import { escapeHtml } from "@/utils/render";
import {
    createOrgProject,
    normalizeProjectStatus,
    PROJECT_STATUS_LABELS,
} from "@/services/OrgProjectService";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { createProject } from "@/actions/organizations/createOrgProject";
import { renderOrgHq, ORG_ICONS, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty, statusPill } from "../_ui";
import { respondOrgNonView } from "../_context";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/projects.ts.
    const result = await loadOrgProjectsView(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        projects,
        dealCounts: dealCountEntries,
        docCounts: docCountEntries,
        loadFailed,
        canManage,
    } = result.envelope.data;
    const { org, csrf } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;
    const dealCounts = new Map(dealCountEntries);
    const docCounts = new Map(docCountEntries);

    const cards = projects
        .map((p) => {
            const deals = dealCounts.get(p.id) ?? 0;
            const documents = docCounts.get(p.id) ?? 0;
            const contents = [
                `${deals} deal${deals === 1 ? "" : "s"}`,
                `${documents} document${documents === 1 ? "" : "s"}`,
            ].join(" - ");
            return `<a class="org-card" href="/organizations/${encodeURIComponent(org.slug)}/projects/${encodeURIComponent(p.id)}">
                <div class="org-card__title">${escapeHtml(p.name)}</div>
                ${p.description ? `<div class="org-card__meta">${escapeHtml(p.description.slice(0, 90))}</div>` : ""}
                <div class="org-card__meta">${escapeHtml(contents)}</div>
                <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(p.updatedAt))}</span>${statusPill(
                    PROJECT_STATUS_LABELS[normalizeProjectStatus(p.status)],
                )}</div>
            </a>`;
        })
        .join("");

    const degraded = loadFailed
        ? `<div class="org-note org-note--warn" style="margin-bottom:16px">Project contents could not be counted just now, so these cards show no work. Reload to try again.</div>`
        : "";

    const createForm = canManage
        ? `<form method="post" action="/organizations/${escapeHtml(org.slug)}/projects" style="margin-bottom:16px">
            <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
                <label class="org-field" style="flex:1 1 240px;margin:0"><span>New project name</span>
                    <input class="org-input" name="name" required maxlength="80" placeholder="Tower Defense X" />
                </label>
                <button class="org-btn org-btn--gold" type="submit">${ORG_ICONS.plus}Create project</button>
            </div>
        </form>`
        : "";

    const body = orgSection({
        title: "Projects",
        icon: "projects",
        count: projects.length,
        body: `${degraded}${createForm}${
            projects.length
                ? `<div class="org-grid">${cards}</div>`
                : orgEmpty({
                      icon: "projects",
                      title: "No projects yet",
                      hint: canManage
                          ? "Create a project to group workspaces, docs and boards under one roof."
                          : "Projects your team creates will appear here.",
                  })
        }`,
    });

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Projects",
    })}${body}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "projects",
            sessionUser,
            title: `Projects - ${org.name}`,
            main,
            csrfToken: csrf,
        }),
    );
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    // src/actions/organizations/createOrgProject.ts owns the org lookup, the
    // mutation-token check, the permission and the write;
    // /api/orgs/:slug/projects calls the same action.
    respondToPage(await createProject(buildActionContext(req, session)), req, res);
}
