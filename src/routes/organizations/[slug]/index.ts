import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgOverview } from "@/views/organizations/[slug]/index";
import { escapeHtml } from "@/utils/render";
import {
    onlineUserIds,
} from "@/services/OrgActivityService";
import { renderOrgHq, ORG_ICONS, orgInitials, kindLabel, orgRelativeTime } from "../_shell";
import {
    orgSection,
    orgEmpty,
    renderActivityFeed,
    statusPill,
} from "../_ui";
import { respondOrgNonView } from "../_context";

const monthYear = (value: Date | string) =>
    new Date(value).toLocaleDateString("en-US", { month: "short", year: "numeric" });

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/index.ts.
    const result = await loadOrgOverview(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        members,
        cases,
        projects,
        listings,
        docs,
        assets,
        activity,
        names: nameEntries,
        onlineUserIds: onlineIds,
        summary,
        can,
    } = result.envelope.data;
    const { org, csrf, isOwner } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;
    const names = new Map(nameEntries);
    const online = new Set(onlineIds);
    const canManageMembers = can.manageMembers;
    const canPost = can.post;
    const canManageOrg = can.manageOrg;
    const canRunProjects = can.runProjects;
    const completedDeals = summary.completedDeals;
    const activeMembers = summary.activeMembers;

    /* --------------------------------------------------------------- hero */
    const avatar = org.logoUrl
        ? `<img class="org-hero__avatar" src="${escapeHtml(org.logoUrl)}" alt="" />`
        : `<div class="org-hero__avatar">${escapeHtml(orgInitials(org.name))}</div>`;
    const bannerStyle = org.headerUrl
        ? ` style="background-image:url('${escapeHtml(org.headerUrl)}')"`
        : "";

    const heroActions = [
        canPost
            ? `<a class="org-btn org-btn--gold" href="/marketplace/create">${ORG_ICONS.listings}Post a listing</a>`
            : "",
        canManageMembers
            ? `<a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/members">${ORG_ICONS.members}Invite</a>`
            : "",
        canManageOrg
            ? `<a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/settings">${ORG_ICONS.settings}Edit</a>`
            : "",
    ]
        .filter(Boolean)
        .join("");

    const trust = [
        { value: monthYear(org.createdAt), label: "Since" },
        { value: String(activeMembers), label: activeMembers === 1 ? "Member" : "Members" },
        { value: String(summary.activeDeals), label: "Active deals" },
        { value: String(completedDeals), label: "Completed" },
        { value: String(summary.listings), label: "Listings" },
        {
            value: String((org.skillRoles ?? []).length),
            label: "Skills",
        },
    ]
        .map(
            (t) =>
                `<div class="org-trust__item"><span class="org-trust__value">${escapeHtml(t.value)}</span><span class="org-trust__label">${escapeHtml(t.label)}</span></div>`,
        )
        .join("");

    const hero = `
        <div class="org-hero">
            <div class="org-hero__banner"${bannerStyle}></div>
            <div class="org-hero__body">
                ${avatar}
                <div class="org-hero__identity">
                    <p class="org-hero__eyebrow"><span class="org-pill org-pill--gold">${escapeHtml(kindLabel(org.kind))}</span>${
                        org.verified ? '<span class="org-pill org-pill--ok">Verified</span>' : ""
                    }${org.availability ? `<span class="org-pill">${escapeHtml(org.availability)}</span>` : ""}</p>
                    <h1 class="org-hero__name">${escapeHtml(org.name)}</h1>
                    ${org.tagline ? `<p class="org-hero__tagline">${escapeHtml(org.tagline)}</p>` : ""}
                </div>
                <div class="org-hero__actions">${heroActions}</div>
            </div>
            <div class="org-trust">${trust}</div>
        </div>`;

    /* ------------------------------------------------------ quick actions */
    const quickActions = [
        canRunProjects
            ? `<a class="org-action" href="/organizations/${escapeHtml(org.slug)}/projects">${ORG_ICONS.projects}New project</a>`
            : "",
        canRunProjects
            ? `<a class="org-action" href="/organizations/${escapeHtml(org.slug)}/documents">${ORG_ICONS.documents}New document</a>`
            : "",
        canPost
            ? `<a class="org-action" href="/marketplace/create">${ORG_ICONS.listings}New listing</a>`
            : "",
        canManageMembers
            ? `<a class="org-action" href="/organizations/${escapeHtml(org.slug)}/members">${ORG_ICONS.members}Invite member</a>`
            : "",
        `<a class="org-action" href="/organizations/${escapeHtml(org.slug)}/knowledge">${ORG_ICONS.knowledge}Knowledge graph</a>`,
        `<a class="org-action" href="/organizations/${escapeHtml(org.slug)}/portfolio">${ORG_ICONS.portfolio}Portfolio</a>`,
    ]
        .filter(Boolean)
        .join("");

    const quick = orgSection({
        title: "Quick actions",
        icon: "overview",
        body: `<div class="org-actions">${quickActions}</div>`,
    });

    /* ------------------------------------------------------- work cards */
    const cardGrid = (items: string[]) =>
        items.length ? `<div class="org-grid">${items.join("")}</div>` : "";

    const projectCards = projects.slice(0, 4).map(
        (p) => `<a class="org-card" href="/organizations/${escapeHtml(org.slug)}/projects">
            <div class="org-card__title">${escapeHtml(p.name)}</div>
            <div class="org-card__meta">${statusPill(p.status)}</div>
            <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(p.updatedAt))}</span></div>
        </a>`,
    );
    const projectsSection = orgSection({
        title: "Projects",
        icon: "projects",
        count: projects.length,
        href: `/organizations/${org.slug}/projects`,
        body: projects.length
            ? cardGrid(projectCards)
            : orgEmpty({
                  icon: "projects",
                  title: "No projects yet",
                  hint: canRunProjects
                      ? "Group workspaces, docs and boards under a project."
                      : "Projects your team creates will appear here.",
              }),
    });

    const dealCards = cases.slice(0, 4).map(
        (c) => `<div class="org-card">
            <div class="org-card__title">${escapeHtml(c.title)}</div>
            <div class="org-card__meta">${statusPill(c.status)}${c.dealValue ? `<span class="org-pill org-pill--gold">${escapeHtml(c.dealValue)}</span>` : ""}</div>
            <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(c.updatedAt))}</span></div>
        </div>`,
    );
    const workspacesSection = orgSection({
        title: "Workspaces & deals",
        icon: "workspaces",
        count: cases.length,
        href: `/organizations/${org.slug}/workspaces`,
        body: cases.length
            ? cardGrid(dealCards)
            : orgEmpty({
                  icon: "workspaces",
                  title: "No protected deals yet",
                  hint: "Deals your org takes part in appear here, grouped by status.",
              }),
    });

    const listingCards = listings.slice(0, 4).map(
        (l) => `<div class="org-card">
            <div class="org-card__title">${escapeHtml(l.title)}</div>
            <div class="org-card__meta">${statusPill(l.status)}${l.role ? `<span class="org-chip">${escapeHtml(l.role)}</span>` : ""}</div>
            <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(l.createdAt))}</span></div>
        </div>`,
    );
    const listingsSection = orgSection({
        title: "Marketplace listings",
        icon: "listings",
        count: listings.length,
        href: `/organizations/${org.slug}/listings`,
        actions: canPost
            ? `<a class="org-section__link" href="/marketplace/create">+ New</a>`
            : "",
        body: listings.length
            ? cardGrid(listingCards)
            : orgEmpty({
                  icon: "listings",
                  title: "No listings yet",
                  hint: canPost
                      ? "Publish work to hire talent or offer services as the org."
                      : "Listings published under the org will appear here.",
              }),
    });

    const docCards = docs.slice(0, 4).map(
        (d) => `<div class="org-card">
            <div class="org-card__title">${d.icon ? `${escapeHtml(d.icon)} ` : ""}${escapeHtml(d.title)}</div>
            ${d.summary ? `<div class="org-card__meta">${escapeHtml(d.summary.slice(0, 70))}</div>` : ""}
            <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(d.updatedAt))}</span></div>
        </div>`,
    );
    const docsSection = orgSection({
        title: "Documents",
        icon: "documents",
        count: docs.length,
        href: `/organizations/${org.slug}/documents`,
        body: docs.length
            ? cardGrid(docCards)
            : orgEmpty({ icon: "documents", title: "No documents yet" }),
    });

    const assetCards = assets.slice(0, 4).map(
        (a) => `<div class="org-card">
            <div class="org-card__title">${escapeHtml(a.title)}</div>
            <div class="org-card__meta">${statusPill(a.status)}</div>
        </div>`,
    );
    const assetsSection = assets.length
        ? orgSection({
              title: "Assets",
              icon: "assets",
              count: assets.length,
              href: `/organizations/${org.slug}/assets`,
              body: cardGrid(assetCards),
          })
        : "";

    /* -------------------------------------------------- members + activity */
    const memberRows = members
        .slice(0, 6)
        .map((m) => {
            const isOnline = online.has(m.userId);
            const roleLabel =
                m.role === "owner" && org.ownerUserId === m.userId ? "owner" : m.role;
            return `<div class="org-member">
                <div class="org-member__avatar">${escapeHtml(orgInitials(names.get(m.userId) ?? m.userId))}<span class="org-member__presence${isOnline ? " is-online" : ""}"></span></div>
                <div class="org-member__main">
                    <div class="org-member__name">${escapeHtml(names.get(m.userId) ?? m.userId)}${
                        m.status === "invited" ? '<span class="org-pill org-pill--warn">Pending</span>' : ""
                    }</div>
                    <div class="org-card__meta"><span class="org-pill org-pill--role">${escapeHtml(roleLabel)}</span>${
                        m.title ? `<span class="org-pill">${escapeHtml(m.title)}</span>` : ""
                    }</div>
                </div>
            </div>`;
        })
        .join("");
    const membersSection = orgSection({
        title: "Members",
        icon: "members",
        count: activeMembers,
        href: `/organizations/${org.slug}/members`,
        linkLabel: canManageMembers ? "Manage" : "View all",
        body: `<div style="display:flex;flex-direction:column;gap:8px">${memberRows}</div>`,
    });

    const activitySection = orgSection({
        title: "Recent activity",
        icon: "activity",
        actions: `<span class="org-activity__live" data-org-presence>${online.size} online</span>`,
        href: `/organizations/${org.slug}/activity`,
        body: renderActivityFeed(activity, names, { live: true }),
    });

    /* ------------------------------------------------------------- layout */
    const main = `
        ${hero}
        ${quick}
        <div class="org-home-grid">
            <div style="display:flex;flex-direction:column;gap:var(--org-gap)">
                ${projectsSection}
                ${workspacesSection}
                ${listingsSection}
                ${docsSection}
                ${assetsSection}
            </div>
            <div style="display:flex;flex-direction:column;gap:var(--org-gap)">
                ${activitySection}
                ${membersSection}
            </div>
        </div>
        <script>window.__ORG_HQ__=${JSON.stringify({ slug: org.slug, id: org.id }).replace(/</g, "\\u003c")};</script>`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "overview",
            sessionUser,
            title: org.name,
            description: org.tagline ?? `${kindLabel(org.kind)} on VinDevs`,
            main,
            csrfToken: csrf,
        }),
    );
    void isOwner;
}
