import { escapeHtml } from "@/utils/render";
import {
    ORG_PERMISSIONS,
    ORG_ROLES,
    ROLE_PERMISSIONS,
    type OrgPermission,
} from "@/services/OrganizationService/permissions";
import type { OrgActivityEntry } from "@/services/OrgActivityService";
import { ORG_ICONS, orgRelativeTime, type OrgSection } from "./_shell";

/* ============================ friendly capabilities ====================== */

type CapabilityDef = {
    key: OrgPermission;
    title: string;
    can: string;
    icon: string;
};

// Human-readable capability catalog over the raw ORG_PERMISSIONS. Presentation
// only, the guard-first service layer is unchanged. Raw keys live behind the
// Advanced expand.
export const CAPABILITY_CATALOG: CapabilityDef[] = [
    {
        key: "org.manage",
        title: "Manage the organization",
        can: "Edit the org's identity, profile, skills and settings.",
        icon: ORG_ICONS.settings,
    },
    {
        key: "org.members.manage",
        title: "Manage the team",
        can: "Invite people, set roles, and remove members.",
        icon: ORG_ICONS.members,
    },
    {
        key: "marketplace.post",
        title: "Publish work",
        can: "Post listings and represent the org in the marketplace.",
        icon: ORG_ICONS.listings,
    },
    {
        key: "marketplace.manage",
        title: "Curate all listings",
        can: "Edit and archive every org listing, not just your own.",
        icon: ORG_ICONS.listings,
    },
    {
        key: "workspaces.manage",
        title: "Run projects",
        can: "Create workspaces, projects, boards and documents.",
        icon: ORG_ICONS.projects,
    },
    {
        key: "org.billing",
        title: "Handle billing",
        can: "See the plan, buy or extend a term, and read past receipts.",
        icon: ORG_ICONS.assets,
    },
];

const capCard = (def: CapabilityDef, held: boolean) => `
    <div class="cap-card ${held ? "cap-card--can" : "cap-card--cannot"}">
        <span class="cap-card__icon">${def.icon}</span>
        <div>
            <div class="cap-card__title">${escapeHtml(def.title)}</div>
            <p class="cap-card__desc">${escapeHtml(def.can)}</p>
            ${held ? "" : '<p class="cap-card__ask">Ask an admin to grant this.</p>'}
        </div>
    </div>`;

/** Render the friendly capability view for a viewer's effective permissions,
 *  plus an Advanced expand exposing the raw keys + role→permission matrix. */
export const renderCapabilities = (
    permissions: Set<OrgPermission>,
    isOwner: boolean,
): string => {
    const ownerBanner = isOwner
        ? `<div class="cap-owner-banner">${ORG_ICONS.overview}<span>Owner, full access to everything in this organization.</span></div>`
        : "";
    const cards = CAPABILITY_CATALOG.map((def) =>
        capCard(def, isOwner || permissions.has(def.key)),
    ).join("");

    const matrixHead = ORG_ROLES.map(
        (r) => `<th>${escapeHtml(r)}</th>`,
    ).join("");
    const matrixRows = ORG_PERMISSIONS.map((perm) => {
        const cells = ORG_ROLES.map((role) => {
            const has = ROLE_PERMISSIONS[role].includes(perm);
            return `<td class="${has ? "yes" : "no"}">${has ? "✓" : "-"}</td>`;
        }).join("");
        return `<tr><td><code>${escapeHtml(perm)}</code></td>${cells}</tr>`;
    }).join("");

    return `
        ${ownerBanner}
        <div class="cap-grid">${cards}</div>
        <details class="cap-advanced">
            <summary>Advanced, raw permissions &amp; role matrix</summary>
            <table class="cap-matrix">
                <thead><tr><th>Permission</th>${matrixHead}</tr></thead>
                <tbody>${matrixRows}</tbody>
            </table>
        </details>`;
};

/* ================================ section shell ========================== */

export const orgSection = (opts: {
    title: string;
    icon?: OrgSection;
    count?: number | null;
    href?: string;
    linkLabel?: string;
    actions?: string;
    body: string;
}): string => {
    const icon = opts.icon ? ORG_ICONS[opts.icon] : "";
    const count =
        typeof opts.count === "number"
            ? `<span class="org-section__count">${opts.count}</span>`
            : "";
    const link = opts.href
        ? `<a class="org-section__link" href="${escapeHtml(opts.href)}">${escapeHtml(
              opts.linkLabel ?? "View all",
          )}</a>`
        : "";
    return `
        <section class="org-section">
            <div class="org-section__head">
                <h2 class="org-section__title">${icon}${escapeHtml(opts.title)}</h2>
                ${count}
                <div class="org-section__actions">${opts.actions ?? ""}${link}</div>
            </div>
            <div class="org-section__body">${opts.body}</div>
        </section>`;
};

export const orgEmpty = (opts: {
    icon?: OrgSection;
    title: string;
    hint?: string;
}): string => `
    <div class="org-empty">
        <span class="org-empty__icon">${opts.icon ? ORG_ICONS[opts.icon] : ORG_ICONS.overview}</span>
        <span class="org-empty__title">${escapeHtml(opts.title)}</span>
        ${opts.hint ? `<span class="org-empty__hint">${escapeHtml(opts.hint)}</span>` : ""}
    </div>`;

/** Page header for a section sub-page (eyebrow + title + right-side actions). */
export const orgPageHead = (opts: {
    eyebrow: string;
    title: string;
    actions?: string;
}): string => `
    <div class="org-page-head">
        <div class="org-page-head__titles">
            <p class="org-page-head__eyebrow">${escapeHtml(opts.eyebrow)}</p>
            <h1>${escapeHtml(opts.title)}</h1>
        </div>
        ${opts.actions ? `<div class="org-page-head__actions">${opts.actions}</div>` : ""}
    </div>`;

/* ================================ activity feed ========================== */

// Maps action verbs to a human template. {actor} and {target} are substituted
// with escaped, bolded names. Unlisted actions fall back to a generic line.
const ACTIVITY_TEMPLATES: Record<string, string> = {
    "org.created": "{actor} created the organization",
    "org.updated": "{actor} updated the organization profile",
    "org.ownership_transferred": "{actor} transferred ownership to {target}",
    "org.archived": "{actor} archived the organization",
    "org.restored": "{actor} restored the organization",
    "member.added": "{actor} added {target}",
    "member.invited": "{actor} invited {target}",
    "member.joined": "{target} joined the organization",
    "member.role_changed": "{actor} changed {target}'s role",
    "member.permissions_changed": "{actor} updated {target}'s permissions",
    "member.removed": "{actor} removed {target}",
    "member.left": "{actor} left the organization",
    "invite.created": "{actor} created an invite",
    "invite.accepted": "{actor} accepted an invite",
    "project.created": "{actor} created project {target}",
    "project.updated": "{actor} updated project {target}",
    "document.created": "{actor} created document {target}",
    "document.updated": "{actor} updated {target}",
    "listing.published": "{actor} published listing {target}",
    "listing.updated": "{actor} updated listing {target}",
    "asset.added": "{actor} added asset {target}",
    "workspace.created": "{actor} started workspace {target}",
    "skills.updated": "{actor} updated the org's skills",
    "discovery.enabled": "{actor} made the org discoverable in the marketplace",
    "discovery.disabled": "{actor} turned off marketplace discovery",
    "portfolio.published": "{actor} published the org portfolio",
};

export const describeActivity = (
    entry: OrgActivityEntry,
    names: Map<string, string>,
): string => {
    const actor = `<b>${escapeHtml(names.get(entry.actorId) ?? entry.actorId)}</b>`;
    const targetText = entry.targetLabel
        ? entry.targetHref
            ? `<b><a href="${escapeHtml(entry.targetHref)}" style="color:inherit">${escapeHtml(entry.targetLabel)}</a></b>`
            : `<b>${escapeHtml(entry.targetLabel)}</b>`
        : "";
    const template =
        ACTIVITY_TEMPLATES[entry.action] ??
        `${actor} - ${escapeHtml(entry.action)}`;
    return template.replace("{actor}", actor).replace("{target}", targetText || "an item");
};

export const renderActivityFeed = (
    entries: OrgActivityEntry[],
    names: Map<string, string>,
    opts?: { live?: boolean },
): string => {
    if (!entries.length) {
        return orgEmpty({
            icon: "activity",
            title: "No activity yet",
            hint: "As your team invites people, ships work and posts listings, it shows up here in real time.",
        });
    }
    const items = entries
        .map(
            (entry) => `
        <div class="org-activity__item" data-activity-id="${escapeHtml(entry.id)}">
            <span class="org-activity__dot"><span></span></span>
            <div class="org-activity__body">
                <div class="org-activity__text">${describeActivity(entry, names)}</div>
                <div class="org-activity__time">${escapeHtml(orgRelativeTime(entry.createdAt))}</div>
            </div>
        </div>`,
        )
        .join("");
    return `<div class="org-activity" data-org-activity${opts?.live ? " data-live" : ""}>${items}</div>`;
};

/* ================================ misc pills ============================== */

export const statusPill = (status: string): string => {
    const s = status.toLowerCase();
    let tone = "";
    if (s === "completed" || s === "shipped" || s === "approved" || s === "active") tone = "org-pill--ok";
    else if (s === "disputed" || s === "rejected") tone = "org-pill--danger";
    else if (s.startsWith("awaiting") || s === "revision requested" || s === "paused" || s === "pending_review") tone = "org-pill--warn";
    return `<span class="org-pill ${tone}">${escapeHtml(status)}</span>`;
};
