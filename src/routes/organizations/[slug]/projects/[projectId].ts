import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgProjectDetail } from "@/views/organizations/[slug]/projects/[projectId]";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { updateProject } from "@/actions/organizations/updateOrgProject";
import { escapeHtml } from "@/utils/render";
import {
    updateOrgProject,
    PROJECT_STATUSES,
    PROJECT_STATUS_LABELS,
    type OrgProjectPerson,
} from "@/services/OrgProjectService";
import {
    onlineUserIds,
} from "@/services/OrgActivityService";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { renderOrgHq, ORG_ICONS, orgInitials, orgRelativeTime } from "../../_shell";
import { orgPageHead, orgSection, orgEmpty, statusPill } from "../../_ui";
import { respondOrgNonView } from "../../_context";

const longDate = (value: Date | string | null | undefined) =>
    value
        ? new Date(value).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
          })
        : "—";


const personRow = (
    person: OrgProjectPerson,
    name: string,
    face: string | undefined,
    isOnline: boolean,
) => {
    const avatar = face
        ? `<img class="org-member__avatar" style="object-fit:cover" src="${escapeHtml(face)}" alt="" />`
        : `<div class="org-member__avatar">${escapeHtml(orgInitials(name))}</div>`;
    const involvement = [
        person.deals
            ? `${person.deals} deal${person.deals === 1 ? "" : "s"}`
            : "",
        person.documents
            ? `${person.documents} document${person.documents === 1 ? "" : "s"}`
            : "",
    ]
        .filter(Boolean)
        .join(" - ");
    return `<div class="org-member">
        <span style="position:relative;display:flex;flex:none">${avatar}<span class="org-member__presence${isOnline ? " is-online" : ""}"></span></span>
        <div class="org-member__main">
            <div class="org-member__name">${escapeHtml(name)}${
                person.isCreator
                    ? '<span class="org-pill">Started this project</span>'
                    : ""
            }</div>
            <div class="org-card__meta">${
                person.role
                    ? `<span class="org-pill org-pill--role">${escapeHtml(person.role)}</span>`
                    : '<span class="org-pill">Outside the organization</span>'
            }${person.title ? `<span class="org-pill">${escapeHtml(person.title)}</span>` : ""}${
                involvement ? `<span>${escapeHtml(involvement)}</span>` : ""
            }</div>
        </div>
    </div>`;
};

/**
 * The one control that puts work into a project and takes it back out.
 *
 * Nothing else in the product writes `orgProjectId`, so without this a project
 * could only ever be an empty container. Both directions are the same shape so
 * the two sections read the same way.
 */
const groupingForm = (opts: {
    action: string;
    field: string;
    csrf: string;
    href: string;
    label: string;
    submit: string;
    options: Array<{ id: string; label: string }>;
}) => {
    if (!opts.options.length) return "";
    const choices = opts.options
        .map(
            (option) =>
                `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`,
        )
        .join("");
    return `<form method="post" action="${escapeHtml(opts.href)}" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:16px">
        <input type="hidden" name="_csrf" value="${escapeHtml(opts.csrf)}" />
        <input type="hidden" name="action" value="${escapeHtml(opts.action)}" />
        <label class="org-field" style="flex:1 1 260px;margin:0"><span>${escapeHtml(opts.label)}</span>
            <select class="org-select" name="${escapeHtml(opts.field)}">${choices}</select>
        </label>
        <button class="org-btn" type="submit">${escapeHtml(opts.submit)}</button>
    </form>`;
};

// Archiving a project is reversible and destroys nothing, but it still moves
// work out of everyone's way, so it asks first. Native confirm() is banned.
const CONFIRM_SCRIPT = `
    <script>
        document.addEventListener("submit", async (event) => {
            const form = event.target;
            if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-vd-confirm")) return;
            event.preventDefault();
            const ok = await window.VinDialog.confirm({
                title: form.getAttribute("data-vd-confirm-title") || "Please confirm",
                body: form.getAttribute("data-vd-confirm") || "",
                confirmLabel: form.getAttribute("data-vd-confirm-label") || "Confirm",
            });
            if (ok) form.submit();
        });
    </script>`;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/projects/[projectId].ts.
    const result = await loadOrgProjectDetail(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        notFound,
        project,
        status: projectStatus,
        canManage,
        cases,
        docs,
        freeCases,
        freeDocs,
        orgHasCases,
        orgHasDocs,
        tasks,
        people,
        names: nameEntries,
        faces: faceEntries,
        onlineUserIds: onlineIds,
        loadFailed,
        activeDeals,
        openTasks,
        notices,
    } = result.envelope.data;
    const { org, csrf, isArchived } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;
    const projectsHref = `/organizations/${encodeURIComponent(org.slug)}/projects`;

    if (notFound || !project || !projectStatus) {
        const main = `${orgPageHead({
            eyebrow: `Projects - ${org.name}`,
            title: "Project not found",
        })}${orgSection({
            title: "Project",
            icon: "projects",
            body: orgEmpty({
                icon: "projects",
                title: "This project no longer exists",
                hint: "It may have been removed, or it belongs to a different organization.",
            }),
        })}`;
        return res.status(404).send(
            renderOrgHq({
                org,
                activeSection: "projects",
                sessionUser,
                title: `Project not found - ${org.name}`,
                main,
                csrfToken: csrf,
            }),
        );
    }

    const detailHref = `${projectsHref}/${encodeURIComponent(project.id)}`;
    const status = projectStatus;
    const names = new Map(nameEntries);
    const faces = new Map(faceEntries);
    const online = new Set(onlineIds);
    const allCases = { length: orgHasCases ? 1 : 0 };
    const allDocs = { length: orgHasDocs ? 1 : 0 };

    /* ---------------------------------------------------------- notices */
    const errorNote = notices.error
        ? `<div class="org-note org-note--warn">${escapeHtml(notices.error)}</div>`
        : "";
    const savedNote = notices.saved
        ? `<div class="org-note org-note--ok">Project updated.</div>`
        : notices.moved
          ? `<div class="org-note org-note--ok">Grouping updated. The work itself is unchanged, only which project it sits under.</div>`
          : notices.archived
            ? `<div class="org-note org-note--ok">Archived. Every deal, document and task in this project is untouched and still open from its own page.</div>`
            : notices.restored
              ? `<div class="org-note org-note--ok">Restored. This project is active again.</div>`
              : "";
    const degraded = loadFailed
        ? `<div class="org-note org-note--warn">Part of this project could not be loaded just now. Reload the page to try again, nothing has been lost.</div>`
        : "";
    const archivedNote =
        status === "archived"
            ? `<div class="org-note">This project is archived. It is kept out of the way, not deleted, and everything inside it still works.</div>`
            : isArchived
              ? `<div class="org-note">This organization is archived, so the project is read-only.</div>`
              : "";

    /* ------------------------------------------------------------ facts */
    const facts = `
        <dl class="org-billing__facts">
            <div><dt>Status</dt><dd>${escapeHtml(PROJECT_STATUS_LABELS[status])}</dd></div>
            <div><dt>Deals</dt><dd>${cases.length} - ${activeDeals} active</dd></div>
            <div><dt>Documents</dt><dd>${docs.length}</dd></div>
            <div><dt>Board tasks</dt><dd>${tasks.length} - ${openTasks} open</dd></div>
            <div><dt>Started</dt><dd>${escapeHtml(longDate(project.createdAt))}</dd></div>
        </dl>`;

    /* ----------------------------------------------------------- manage */
    const statusOptions = PROJECT_STATUSES.map(
        (value) =>
            `<option value="${escapeHtml(value)}"${
                status === value ? " selected" : ""
            }>${escapeHtml(PROJECT_STATUS_LABELS[value])}</option>`,
    ).join("");

    const archiveForm =
        status === "archived"
            ? `<form method="post" action="${escapeHtml(detailHref)}">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <input type="hidden" name="action" value="restore" />
                <button class="org-btn" type="submit">Restore project</button>
            </form>`
            : `<form method="post" action="${escapeHtml(detailHref)}" data-vd-confirm="Archiving moves this project out of the active list. Its deals, documents and tasks are untouched and you can restore it at any time." data-vd-confirm-title="Archive ${escapeHtml(project.name)}?" data-vd-confirm-label="Archive project">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <input type="hidden" name="action" value="archive" />
                <button class="org-btn" type="submit">Archive project</button>
            </form>`;

    // The archive form is a sibling, never a child: a form nested inside another
    // form is dropped by every browser, so the button would silently do nothing.
    const manageSection = canManage
        ? orgSection({
              title: "Project details",
              icon: "settings",
              body: `
                <form method="post" action="${escapeHtml(detailHref)}">
                    <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                    <input type="hidden" name="action" value="save" />
                    <label class="org-field"><span>Name</span>
                        <input class="org-input" name="name" required maxlength="80" value="${escapeHtml(project.name)}" />
                    </label>
                    <label class="org-field"><span>What this project is</span>
                        <textarea class="org-textarea" name="description" maxlength="600" placeholder="One or two lines your team will still understand in six months.">${escapeHtml(project.description ?? "")}</textarea>
                    </label>
                    <label class="org-field" style="margin-bottom:8px"><span>Status</span>
                        <select class="org-select" name="status">${statusOptions}</select>
                    </label>
                    <p class="org-field__hint" style="margin-bottom:16px">Status changes how the project reads in lists. It never closes a deal or locks a document.</p>
                    <button class="org-btn org-btn--gold" type="submit">Save changes</button>
                </form>
                <div style="margin-top:24px;padding-top:16px;border-top:1px solid var(--border-soft)">${archiveForm}</div>`,
          })
        : "";

    /* ------------------------------------------------------------ deals */
    const dealCards = cases
        .map(
            (c) => `<a class="org-card" href="/cases/${encodeURIComponent(c.id)}">
                <div class="org-card__title">${escapeHtml(c.title)}</div>
                <div class="org-card__meta">${statusPill(c.status)}${
                    c.dealValue
                        ? `<span class="org-pill org-pill--gold">${escapeHtml(c.dealValue)}</span>`
                        : ""
                }</div>
                <div class="org-card__foot"><span>Updated ${escapeHtml(orgRelativeTime(c.updatedAt))}</span></div>
            </a>`,
        )
        .join("");

    const dealForms = canManage
        ? `${groupingForm({
              action: "attach-deal",
              field: "caseId",
              csrf,
              href: detailHref,
              label: "Add one of the organization's deals",
              submit: "Add to project",
              options: freeCases.map((c) => ({ id: c.id, label: c.title })),
          })}${groupingForm({
              action: "detach-deal",
              field: "caseId",
              csrf,
              href: detailHref,
              label: "Take a deal out of this project",
              submit: "Remove",
              options: cases.map((c) => ({ id: c.id, label: c.title })),
          })}`
        : "";

    const dealsSection = orgSection({
        title: "Deals in this project",
        icon: "workspaces",
        count: cases.length,
        href: `/organizations/${encodeURIComponent(org.slug)}/workspaces`,
        linkLabel: "All deals",
        body: `${
            cases.length
                ? `<div class="org-grid">${dealCards}</div>`
                : orgEmpty({
                      icon: "workspaces",
                      title: "No deals grouped here yet",
                      hint: canManage
                          ? freeCases.length
                              ? "Add one of the organization's protected deals below. The deal itself is untouched, only where it is grouped changes."
                              : allCases.length
                                ? "Every protected deal this organization owns is already in another project."
                                : "This organization owns no protected deals yet. One opened against an org listing can be grouped here."
                          : "Someone who can run projects groups the organization's deals in here.",
                  })
        }${dealForms}`,
    });

    /* -------------------------------------------------------- documents */
    const docCards = docs
        .map(
            (d) => `<a class="org-card" href="/workspaces/documents/${encodeURIComponent(d.id)}">
                <div class="org-card__title">${d.icon ? `${escapeHtml(d.icon)} ` : ""}${escapeHtml(d.title)}</div>
                ${d.summary ? `<div class="org-card__meta">${escapeHtml(d.summary.slice(0, 90))}</div>` : ""}
                <div class="org-card__foot"><span>Updated ${escapeHtml(orgRelativeTime(d.updatedAt))}</span></div>
            </a>`,
        )
        .join("");

    const docForms = canManage
        ? `${groupingForm({
              action: "attach-doc",
              field: "docId",
              csrf,
              href: detailHref,
              label: "Add one of the organization's documents",
              submit: "Add to project",
              options: freeDocs.map((d) => ({ id: d.id, label: d.title })),
          })}${groupingForm({
              action: "detach-doc",
              field: "docId",
              csrf,
              href: detailHref,
              label: "Take a document out of this project",
              submit: "Remove",
              options: docs.map((d) => ({ id: d.id, label: d.title })),
          })}`
        : "";

    const docsSection = orgSection({
        title: "Documents",
        icon: "documents",
        count: docs.length,
        href: `/organizations/${encodeURIComponent(org.slug)}/documents`,
        linkLabel: "All documents",
        body: `${
            docs.length
                ? `<div class="org-grid">${docCards}</div>`
                : orgEmpty({
                      icon: "documents",
                      title: "No documents in this project",
                      hint: canManage
                          ? freeDocs.length
                              ? "Add one of the organization's documents below. It keeps its owner and stays where it already lives."
                              : allDocs.length
                                ? "Every document this organization owns is already in another project."
                                : "This organization owns no documents yet. Documents created under the org can be grouped here."
                          : "Someone who can run projects groups the organization's documents in here.",
                  })
        }${docForms}`,
    });

    /* ------------------------------------------------------------ board */
    // A table, not a four-column board: a project's tasks are read here to see
    // what is outstanding, and the board itself lives inside each deal room.
    const taskRows = tasks
        .slice(0, 50)
        .map(
            (t) => `<tr>
                <td>${escapeHtml(t.title)}</td>
                <td>${statusPill(t.status)}</td>
                <td><a class="org-section__link" href="/cases/${encodeURIComponent(t.caseId)}">Open deal</a></td>
                <td>${escapeHtml(orgRelativeTime(t.updatedAt))}</td>
            </tr>`,
        )
        .join("");

    const boardSection = orgSection({
        title: "Board",
        icon: "boards",
        count: tasks.length,
        body: tasks.length
            ? `<div class="org-table-wrap"><table class="org-table">
                    <thead><tr><th scope="col">Task</th><th scope="col">Status</th><th scope="col">Where</th><th scope="col">Updated</th></tr></thead>
                    <tbody>${taskRows}</tbody>
               </table></div>${
                   tasks.length > 50
                       ? `<p class="org-field__hint">Showing the 50 most recently updated of ${tasks.length} tasks.</p>`
                       : ""
               }`
            : orgEmpty({
                  icon: "boards",
                  title: "No tasks yet",
                  hint: "Tasks created in this project's deal rooms roll up here.",
              }),
    });

    /* ----------------------------------------------------------- people */
    const peopleRows = people
        .map((p) =>
            personRow(
                p,
                names.get(p.userId) ?? p.userId,
                faces.get(p.userId),
                online.has(p.userId),
            ),
        )
        .join("");

    const peopleSection = orgSection({
        title: "People on this project",
        icon: "members",
        count: people.length,
        body: people.length
            ? `<div style="display:flex;flex-direction:column;gap:8px">${peopleRows}</div>`
            : orgEmpty({
                  icon: "members",
                  title: "Nobody on this project yet",
                  hint: "Whoever stands on a deal or owns a document here is listed automatically.",
              }),
    });

    const main = `${orgPageHead({
        eyebrow: `Projects - ${org.name}`,
        title: project.name,
        actions: `${statusPill(PROJECT_STATUS_LABELS[status])}<a class="org-btn" href="${escapeHtml(projectsHref)}">${ORG_ICONS.back}All projects</a>`,
    })}
    ${errorNote}${savedNote}${degraded}${archivedNote}
    ${project.description ? `<p class="org-billing__renewal">${escapeHtml(project.description)}</p>` : ""}
    ${facts}
    ${dealsSection}
    ${docsSection}
    ${boardSection}
    ${peopleSection}
    ${manageSection}
    ${canManage ? CONFIRM_SCRIPT : ""}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "projects",
            sessionUser,
            title: `${project.name} - ${org.name}`,
            description: project.description ?? undefined,
            main,
            csrfToken: csrf,
        }),
    );
}

/**
 * Rename, re-describe, re-status, archive and restore one project, and move the
 * organization's deals and documents in and out of it.
 */
export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    // src/actions/organizations/updateOrgProject.ts owns the mutation-token
    // check, the permission and every branch;
    // /api/orgs/:slug/projects/:projectId calls the same action.
    respondToPage(await updateProject(buildActionContext(req, session)), req, res);
}
