import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgMembersView } from "@/views/organizations/[slug]/members";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { manageOrgMember } from "@/actions/organizations/manageOrgMember";
import {
    OrgPermissionError,
} from "@/services/OrganizationService";
import {
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import { escapeHtml } from "@/utils/render";
import { renderOrgHq, ORG_ICONS, orgInitials, kindLabel } from "../_shell";
import {
    orgPageHead,
    orgSection,
    renderCapabilities,
    orgEmpty,
} from "../_ui";
import { respondOrgNonView } from "../_context";

const errorStatus = (reason: OrgPermissionError["reason"]) =>
    reason === "no-session" ? 401 : reason === "not-found" ? 404 : 403;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/members.ts, including the
    // rule that managers also see the rows kept as history (declined, left).
    const result = await loadOrgMembersView(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        members,
        activeCount,
        canManage,
        roles,
        permissionKeys,
    } = result.envelope.data;
    const { org, csrf, permissions, isOwner } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;

    /* -------- your access (friendly capabilities, everyone sees this) ---- */
    const capabilities = orgSection({
        title: "Your access",
        icon: "settings",
        body: renderCapabilities(new Set(permissions), isOwner),
    });

    /* ---------------------------- team roster / management -------------- */
    let teamBody: string;
    if (canManage) {
        teamBody = members
            .map((m) => {
                const memberIsOwner = m.isRegisteredOwner;
                const grants = new Set(m.grants);
                const roleOptions = roles.map(
                    (r) => `<option value="${r}"${m.role === r ? " selected" : ""}>${r}</option>`,
                ).join("");
                const perms = permissionKeys.map(
                    (p) =>
                        `<label class="org-permline"><input type="checkbox" name="permissions" value="${p}"${
                            grants.has(p) ? " checked" : ""
                        }${memberIsOwner ? " disabled" : ""} /> <code>${escapeHtml(p)}</code></label>`,
                ).join("");
                const name = escapeHtml(m.name);
                const isOnline = m.online;
                const statusPill =
                    m.status === "invited"
                        ? '<span class="org-pill org-pill--warn">Pending</span>'
                        : m.status === "suspended"
                          ? '<span class="org-pill org-pill--danger">Suspended</span>'
                          : m.status === "declined"
                            ? '<span class="org-pill">Declined invite</span>'
                            : m.status === "left"
                              ? '<span class="org-pill">Left</span>'
                              : "";
                // Both decided in the loader: a history row resolves no
                // permissions, so a role picker on one would be a control that
                // changes nothing, and suspension only applies to a member who
                // currently holds (or is held from) a seat.
                const isHistory = m.isHistory;
                const statusAction = m.statusAction;
                return `<div class="org-member" style="align-items:flex-start;flex-wrap:wrap">
                    <div class="org-member__avatar">${escapeHtml(orgInitials(m.name))}<span class="org-member__presence${isOnline ? " is-online" : ""}"></span></div>
                    <div class="org-member__main" style="flex:1 1 240px">
                        <div class="org-member__name">${name}${statusPill}${
                            memberIsOwner ? '<span class="org-pill org-pill--gold">Owner</span>' : ""
                        }</div>
                        <div class="vinauth-hint" style="font-size:11.5px;color:var(--text-subtle)">${escapeHtml(m.userId)}</div>
                        ${
                            memberIsOwner
                                ? '<p class="cap-card__desc">Owner, full access, cannot be changed here.</p>'
                                : isHistory
                                  ? `<p class="cap-card__desc">${
                                        m.status === "declined"
                                            ? "Declined the invitation. Kept as a record, remove it to clear the row."
                                            : "Left the organization. Kept as a record, remove it to clear the row."
                                    }</p>`
                                  : `<form method="post" action="/organizations/${escapeHtml(org.slug)}/members" style="margin-top:8px">
                                    <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                                    <input type="hidden" name="action" value="update" />
                                    <input type="hidden" name="userId" value="${escapeHtml(m.userId)}" />
                                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                                        <select name="role" class="org-select">${roleOptions}</select>
                                        <button class="org-btn" type="submit">Save</button>
                                    </div>
                                    <details class="cap-advanced" style="margin-top:8px;padding-top:8px">
                                        <summary>Advanced permissions</summary>
                                        <div class="org-permgrid">${perms}</div>
                                    </details>
                                </form>`
                        }
                    </div>
                    ${
                        memberIsOwner
                            ? ""
                            : `<div style="display:flex;gap:8px;align-items:flex-start">
                                ${
                                    statusAction
                                        ? `<form method="post" action="/organizations/${escapeHtml(org.slug)}/members">
                                    <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                                    <input type="hidden" name="action" value="${statusAction.action}" />
                                    <input type="hidden" name="userId" value="${escapeHtml(m.userId)}" />
                                    <button class="org-btn" type="submit">${statusAction.label}</button>
                                </form>`
                                        : ""
                                }
                                <form method="post" action="/organizations/${escapeHtml(org.slug)}/members" data-confirm-remove="Remove ${name} from the organization?">
                                    <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                                    <input type="hidden" name="action" value="remove" />
                                    <input type="hidden" name="userId" value="${escapeHtml(m.userId)}" />
                                    <button class="org-btn" type="submit" style="color:var(--ds-danger,#ff6b6b)">Remove</button>
                                </form>
                            </div>`
                    }
                </div>`;
            })
            .join("");
    } else {
        teamBody = members.length
            ? members
                  .map((m) => {
                      const isOnline = m.online;
                      const roleLabel = m.isRegisteredOwner ? "owner" : m.role;
                      return `<div class="org-member">
                        <div class="org-member__avatar">${escapeHtml(orgInitials(m.name))}<span class="org-member__presence${isOnline ? " is-online" : ""}"></span></div>
                        <div class="org-member__main">
                            <div class="org-member__name">${escapeHtml(m.name)}</div>
                            <div class="org-card__meta"><span class="org-pill org-pill--role">${escapeHtml(roleLabel)}</span>${
                                m.title ? `<span class="org-pill">${escapeHtml(m.title)}</span>` : ""
                            }</div>
                        </div>
                    </div>`;
                  })
                  .join("")
            : orgEmpty({ icon: "members", title: "No members yet" });
    }

    const team = orgSection({
        title: canManage ? "Team management" : "Team",
        icon: "members",
        count: activeCount,
        actions: canManage
            ? `<a class="org-btn org-btn--gold" href="/organizations/${escapeHtml(org.slug)}/invite">${ORG_ICONS.plus}Invite</a>`
            : "",
        body: `<div style="display:flex;flex-direction:column;gap:10px">${teamBody}</div>`,
    });

    const done =
        req.query.saved === "1"
            ? "Member updated."
            : req.query.removed === "1"
              ? "Member removed."
              : req.query.suspended === "1"
                ? "Member suspended. Their access is off, nothing was deleted."
                : req.query.reinstated === "1"
                  ? "Member reinstated."
                  : "";
    // POST failures come back here as ?error= so a refused action reads inline
    // on the page that offered it instead of as a raw JSON body.
    const failure = typeof req.query.error === "string" ? req.query.error.slice(0, 240) : "";
    const notice = failure
        ? `<div class="cap-owner-banner" style="background:color-mix(in srgb,var(--ds-danger,#ff6b6b) 14%,transparent);border-color:color-mix(in srgb,var(--ds-danger,#ff6b6b) 40%,transparent)">${escapeHtml(failure)}</div>`
        : done
          ? `<div class="cap-owner-banner" style="background:color-mix(in srgb,var(--ds-success,#4ade9d) 14%,transparent);border-color:color-mix(in srgb,var(--ds-success,#4ade9d) 40%,transparent)">${done}</div>`
          : "";

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Members & roles",
    })}${notice}
        <div style="display:flex;flex-direction:column;gap:var(--org-gap)">
            ${capabilities}
            ${team}
        </div>
        <script>
            document.addEventListener("submit", async (event) => {
                const form = event.target;
                if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-confirm-remove")) return;
                event.preventDefault();
                const ok = await window.VinDialog.confirm({
                    title: "Remove member",
                    body: form.getAttribute("data-confirm-remove") || "Remove this member?",
                    danger: true,
                    confirmLabel: "Remove",
                });
                if (ok) form.submit();
            });
        </script>`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "members",
            sessionUser,
            title: `Members - ${org.name}`,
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
    // src/actions/organizations/manageOrgMember.ts owns the permission check, the privilege-escalation guards and every branch;
    // /api/orgs/:slug/members calls the same action.
    respondToPage(await manageOrgMember(buildActionContext(req, session)), req, res);
}
