import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgSettings } from "@/views/organizations/[slug]/settings";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { updateOrgSettings } from "@/actions/organizations/updateOrgSettings";
import { escapeHtml } from "@/utils/render";
import {
    requireOrgOwner,
    OrgPermissionError,
    FEATURE_UPGRADE_COPY,
    TIER_LABELS,
    ORG_KINDS,
    ORG_KIND_LABELS,
} from "@/services/OrganizationService";
import { listSkillRoles } from "@/services/SkillRoleService";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { renderOrgHq, kindLabel } from "../_shell";
import { orgPageHead, orgSection } from "../_ui";
import { respondOrgNonView } from "../_context";

const asArray = (value: unknown): string[] =>
    Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];

const errorStatus = (reason: OrgPermissionError["reason"]) =>
    reason === "no-session" ? 401 : reason === "not-found" ? 404 : 403;

const longDate = (value: Date | string | null | undefined) =>
    value
        ? new Date(value).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
          })
        : "";

const DONE_COPY: Record<string, string> = {
    saved: "Saved.",
    transferred:
        "Ownership transferred. You stay in the organization as an admin; the new owner now holds everything.",
    archived:
        "Archived. Every member, document, listing, deal and activity record is retained, read-only, until an owner restores it.",
    restored: "Restored. Access is back exactly as it was before archiving.",
};

/**
 * A form that asks before it submits. The dialog copy lives on the element that
 * performs the action so a confirmation can never drift from what the POST does,
 * and window.VinDialog is the only prompt allowed on this surface.
 */
const confirmAttrs = (opts: {
    title: string;
    body: string;
    label: string;
    danger?: boolean;
}) =>
    `data-vd-confirm="${escapeHtml(opts.body)}" data-vd-confirm-title="${escapeHtml(
        opts.title,
    )}" data-vd-confirm-label="${escapeHtml(opts.label)}"${opts.danger ? ' data-vd-confirm-danger="1"' : ""}`;

const CONFIRM_SCRIPT = `
    <script>
        document.addEventListener("submit", async (event) => {
            const form = event.target;
            if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-vd-confirm")) return;
            event.preventDefault();
            let body = form.getAttribute("data-vd-confirm") || "";
            // Name the person the transfer actually hands the org to.
            const picked = form.querySelector("select[name=toUserId]");
            if (picked && picked.selectedOptions[0]) {
                body += "\\n\\nNew owner: " + picked.selectedOptions[0].textContent.trim();
            }
            const ok = await window.VinDialog.confirm({
                title: form.getAttribute("data-vd-confirm-title") || "Please confirm",
                body,
                danger: form.hasAttribute("data-vd-confirm-danger"),
                confirmLabel: form.getAttribute("data-vd-confirm-label") || "Confirm",
            });
            if (ok) form.submit();
        });
    </script>`;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/settings.ts, including the
    // canManage / canEdit split the archived case depends on.
    const result = await loadOrgSettings(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        canManage,
        canEdit,
        transferCandidates,
        done: doneKey,
        failure,
    } = result.envelope.data;
    const { org, csrf, entitlements, isArchived, isOwner, features } =
        orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;

    const formAction = `/organizations/${escapeHtml(org.slug)}/settings`;
    const billingHref = `/organizations/${escapeHtml(org.slug)}/billing`;
    const done = doneKey ? (DONE_COPY[doneKey] ?? "") : "";
    const notice = failure
        ? `<div class="org-note org-note--warn" role="alert">${escapeHtml(failure)}</div>`
        : req.query.saved === "1" || done
          ? `<div class="org-note org-note--ok" role="status">${escapeHtml(done || DONE_COPY.saved)}</div>`
          : "";

    const archivedOn = longDate(org.archivedAt);
    const archivedBanner = isArchived
        ? `<div class="org-note org-note--warn" role="status">
                <strong>This organization is archived${archivedOn ? ` (${escapeHtml(archivedOn)})` : ""}.</strong>
                Nothing was deleted. Members, documents, listings, deals and activity are all still here and still readable,
                but nothing can be changed, it is hidden from marketplace discovery and its public page, and it cannot be
                used for new work. ${
                    isOwner
                        ? "Restoring it below switches everything back on."
                        : "Only the owner can restore it."
                }
           </div>`
        : "";

    if (!canManage && !isArchived) {
        const main = `${orgPageHead({
            eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
            title: "Settings",
        })}${notice}${orgSection({
            title: "Settings",
            icon: "settings",
            body: `<p class="org-field__hint" style="margin:0">Only members who can manage the organization can edit these settings. Ask an owner or admin for the "Manage the organization" capability.</p>`,
        })}${membershipSection({ org, csrf, isOwner, formAction, isArchived })}${CONFIRM_SCRIPT}`;
        return res.send(
            renderOrgHq({
                org,
                activeSection: "settings",
                sessionUser,
                title: `Settings - ${org.name}`,
                main,
                csrfToken: csrf,
            }),
        );
    }

    const currentSkills = new Set(org.skillRoles ?? []);
    const kindOptions = ORG_KINDS.map(
        (k) => `<option value="${k}"${org.kind === k ? " selected" : ""}>${escapeHtml(ORG_KIND_LABELS[k])}</option>`,
    ).join("");
    const skillChecks = listSkillRoles()
        .map(
            (r) =>
                `<label class="org-check"><input type="checkbox" name="skillRoles" value="${escapeHtml(r.key)}"${
                    currentSkills.has(r.key) ? " checked" : ""
                } /> ${escapeHtml(r.label)}</label>`,
        )
        .join("");

    /* ------------------------------------------------------------ discovery */
    // The directory query filters on `discoverable` alone, and every card it
    // renders links to /orgs/:slug, a page that 404s without org.publicPage.
    // A free Workroom that could switch this on would put a card into the
    // marketplace that leads nowhere, so the switch itself is the gate.
    const canDiscover = features.includes("org.discoverable");
    const staleListing =
        !canDiscover && org.discoverable
            ? `<div class="org-note org-note--warn" style="margin-top:12px">This organization is still flagged as listed from an earlier term, but its public page is closed, so the card leads nowhere. Saving these settings switches the listing off.</div>`
            : "";
    const discoveryBody = isArchived
        ? // An archived org holds no feature at all, so an upgrade prompt here
          // would blame the plan for something archiving did.
          `<p class="org-field__hint" style="margin:0">Archiving removed this organization from marketplace discovery. Restore it to choose whether it is listed again.</p>`
        : canDiscover
          ? `<label class="org-toggle">
                <div>
                    <div class="org-toggle__label">List this organization in the marketplace</div>
                    <div class="org-toggle__hint">When on, your org appears as its own result alongside individual developers, filterable by the skills above and your org type. Off by default, nothing about your org is public until you opt in.</div>
                </div>
                <input type="checkbox" name="discoverable" value="1"${org.discoverable ? " checked" : ""} />
             </label>`
          : `<div class="org-toggle">
                <div>
                    <div class="org-toggle__label">List this organization in the marketplace</div>
                    <div class="org-toggle__hint">${escapeHtml(FEATURE_UPGRADE_COPY["org.discoverable"])} A directory card links to your public organization page, which the ${escapeHtml(TIER_LABELS.organization)} plan opens up as well, listing a free ${escapeHtml(TIER_LABELS.workroom)} would send people to a page that does not exist.</div>
                </div>
                <a class="org-btn" href="${billingHref}">See plans</a>
             </div>
             ${staleListing}`;

    const fields = `
        ${orgSection({
            title: "Identity",
            icon: "settings",
            body: `
                <label class="org-field"><span>Name</span>
                    <input class="org-input" name="name" maxlength="80" value="${escapeHtml(org.name)}" required />
                </label>
                <label class="org-field"><span>Type</span>
                    <select class="org-select" name="kind" style="width:auto">${kindOptions}</select>
                </label>
                <label class="org-field"><span>Tagline</span>
                    <input class="org-input" name="tagline" maxlength="160" value="${escapeHtml(org.tagline ?? "")}" placeholder="What your team does, in one line" />
                </label>
                <label class="org-field"><span>About</span>
                    <textarea class="org-textarea" name="about" maxlength="2000" placeholder="Tell people about the organization">${escapeHtml(org.about ?? "")}</textarea>
                </label>
                <label class="org-field"><span>Availability</span>
                    <input class="org-input" name="availability" maxlength="80" value="${escapeHtml(org.availability ?? "")}" placeholder="e.g. Open for work" />
                </label>
                <label class="org-field"><span>Logo URL</span>
                    <input class="org-input" name="logoUrl" maxlength="400" value="${escapeHtml(org.logoUrl ?? "")}" placeholder="https://…" />
                </label>
                <label class="org-field" style="margin:0"><span>Header / banner URL</span>
                    <input class="org-input" name="headerUrl" maxlength="400" value="${escapeHtml(org.headerUrl ?? "")}" placeholder="https://…" />
                </label>`,
        })}
        ${orgSection({
            title: "Skills & capabilities",
            icon: "portfolio",
            body: `
                <p class="org-field__hint" style="margin:0 0 10px">What the organization can deliver, used by marketplace search exactly like an individual's skills.</p>
                <div class="org-checkgrid">${skillChecks}</div>
                <label class="org-field" style="margin:14px 0 0"><span>Focus areas (comma-separated)</span>
                    <input class="org-input" name="focusAreas" maxlength="400" value="${escapeHtml((org.focusAreas ?? []).join(", "))}" placeholder="e.g. Tower defense, Simulators, UI" />
                </label>`,
        })}
        ${orgSection({ title: "Discovery", icon: "listings", body: discoveryBody })}`;

    // A disabled fieldset is the whole read-only story for an archived org: the
    // page keeps its shape so members can still read what they had, and not one
    // control can be operated. Its UA border/padding is reset, it is not chrome.
    // The wash stops at 0.85 because reading is the point of this state: the
    // 13px hints are already --text-subtle, and dimming them further drops them
    // under 4.5:1 on the panel background.
    const form = canEdit
        ? `<form method="post" action="${formAction}">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <input type="hidden" name="action" value="save" />
                ${fields}
                <div style="margin-top:16px"><button class="org-btn org-btn--gold" type="submit">Save changes</button></div>
           </form>`
        : `<fieldset disabled style="border:0;padding:0;margin:0;min-width:0;opacity:0.85">${fields}</fieldset>`;

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Settings",
    })}${notice}${archivedBanner}${form}${membershipSection({
        org,
        csrf,
        isOwner,
        formAction,
        isArchived,
        members: transferCandidates,
    })}${CONFIRM_SCRIPT}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "settings",
            sessionUser,
            title: `Settings - ${org.name}`,
            description: "Organization identity, discovery, ownership and wind-down.",
            main,
            csrfToken: csrf,
        }),
    );
}

/**
 * Ownership, wind-down and leaving.
 *
 * Owner-only actions are gated by requireOrgOwner on the POST, never by a
 * grantable permission, an org that can hand out "manage" must not be able to
 * hand out "give yourself the org". The owner sees why they cannot leave rather
 * than a missing button, because a hidden control reads as a bug.
 */
const membershipSection = (opts: {
    org: { slug: string; name: string; ownerUserId: string };
    csrf: string;
    isOwner: boolean;
    formAction: string;
    isArchived: boolean;
    members?: Array<{ userId: string; label: string }>;
}): string => {
    const { org, csrf, isOwner, formAction, isArchived } = opts;
    const token = `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />`;
    const divider = `padding-top:24px;border-top:1px solid var(--border-soft,rgba(255,255,255,0.08))`;
    const heading = `margin:0 0 8px;font-size:18px;font-weight:600`;

    if (!isOwner) {
        if (isArchived) {
            return orgSection({
                title: "Your membership",
                icon: "members",
                body: `<p class="org-field__hint" style="margin:0">This organization is archived, so its membership is frozen along with everything else. If you need to leave it, ask the owner to restore it first.</p>`,
            });
        }
        return orgSection({
            title: "Your membership",
            icon: "members",
            body: `
                <h3 style="${heading}">Leave ${escapeHtml(org.name)}</h3>
                <p class="org-field__hint" style="margin:0 0 12px">You lose access to this organization's workspaces, documents, deals and listings straight away. Your past activity stays on the record so the org's history still reads correctly, and an admin can invite you back.</p>
                <form method="post" action="${formAction}" ${confirmAttrs({
                    title: "Leave organization",
                    label: "Leave",
                    danger: true,
                    body: `You will leave ${org.name}.\n\nYou lose access to its workspaces, documents, deals and listings immediately. Nothing you contributed is deleted, your past activity stays on the organization's record, and an admin can invite you back later.`,
                })}>
                    ${token}
                    <input type="hidden" name="action" value="leave" />
                    <button class="org-btn" type="submit" style="color:var(--ds-danger,#ff6b6b)">Leave organization</button>
                </form>`,
        });
    }

    if (isArchived) {
        return orgSection({
            title: "Restore this organization",
            icon: "settings",
            body: `
                <p class="org-field__hint" style="margin:0 0 12px">Restoring makes ${escapeHtml(org.name)} writable again. Every member gets their previous role and permissions back, and its plan and term are untouched, archiving never changed them.</p>
                <form method="post" action="${formAction}" ${confirmAttrs({
                    title: "Restore organization",
                    label: "Restore",
                    body: `${org.name} becomes writable again for everyone who was a member when it was archived, with their previous roles and permissions.\n\nIts plan and remaining term are unchanged. Marketplace listing stays off until you switch it back on.`,
                })}>
                    ${token}
                    <input type="hidden" name="action" value="restore" />
                    <button class="org-btn org-btn--gold" type="submit">Restore organization</button>
                </form>`,
        });
    }

    const members = opts.members ?? [];
    const transferBlock = members.length
        ? `<form method="post" action="${formAction}" ${confirmAttrs({
              title: "Transfer ownership",
              label: "Transfer ownership",
              danger: true,
              body: `Ownership of ${org.name} moves to the member you picked.\n\nThey immediately hold every permission, including billing and the ability to archive the organization. You stay a member as an admin, and nothing else changes, members, documents, listings, deals and activity are all untouched.\n\nOnly the new owner can transfer it back.`,
          })}>
                ${token}
                <input type="hidden" name="action" value="transfer" />
                <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
                    <label class="org-field" style="margin:0"><span>New owner</span>
                        <select class="org-select" name="toUserId" required>
                            ${members
                                .map(
                                    (m) =>
                                        `<option value="${escapeHtml(m.userId)}">${escapeHtml(m.label)}</option>`,
                                )
                                .join("")}
                        </select>
                    </label>
                    <button class="org-btn" type="submit" style="color:var(--ds-danger,#ff6b6b)">Transfer ownership</button>
                </div>
           </form>`
        : `<p class="org-field__hint" style="margin:0">There is no one to transfer to yet. Ownership can only move to a member who has accepted their invitation, so invite someone and wait for them to join first.</p>`;

    return orgSection({
        title: "Ownership and wind-down",
        icon: "settings",
        body: `
            <div>
                <h3 style="${heading}">Transfer ownership</h3>
                <p class="org-field__hint" style="margin:0 0 12px">Only the owner can do this, and it cannot be granted as a capability. The outgoing owner stays in the organization as an admin.</p>
                ${transferBlock}
            </div>
            <div style="${divider};margin-top:24px">
                <h3 style="${heading}">Archive this organization</h3>
                <p class="org-field__hint" style="margin:0 0 12px">Archiving makes ${escapeHtml(org.name)} read-only for everyone. Nothing is deleted: members, documents, listings, deals and activity are all retained, and you can restore it from this page at any time.</p>
                <form method="post" action="${formAction}" ${confirmAttrs({
                    title: "Archive organization",
                    label: "Archive",
                    danger: true,
                    body: `${org.name} becomes read-only for everyone, including you.\n\nNothing is deleted. Every member, document, listing, deal and activity record is retained exactly as it is, and stays readable. The organization is removed from marketplace discovery and its public page, and cannot be used for new work.\n\nYou can restore it from this page at any time and everything comes back.`,
                })}>
                    ${token}
                    <input type="hidden" name="action" value="archive" />
                    <button class="org-btn" type="submit" style="color:var(--ds-danger,#ff6b6b)">Archive organization</button>
                </form>
            </div>
            <div style="${divider};margin-top:24px">
                <h3 style="${heading}">Leaving</h3>
                <p class="org-field__hint" style="margin:0">You own this organization, so you cannot leave it, that would leave it with nobody able to administer it, pay for it or answer for its deals. Transfer ownership to another member first, or archive it if the work is finished.</p>
            </div>`,
    });
};

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    // src/actions/organizations/updateOrgSettings.ts owns the mutation-token check, the ownership gate and every branch;
    // /api/orgs/:slug/settings calls the same action.
    respondToPage(await updateOrgSettings(buildActionContext(req, session)), req, res);
}
