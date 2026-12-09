import type { Request, Response } from "express";
import {
    renderPage,
    escapeHtml,
    serializeJsonForScript,
} from "@/utils/render";
import { orgEmpty } from "@/routes/organizations/_ui";
import { ORG_ASSET_VERSION } from "@/routes/organizations/_shell";
import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import { load as loadOrgView } from "@/views/orgs/[slug]";
import type { OrgViewData } from "@contracts/orgs";

// Every read, gate and disclosure decision for this page lives in
// src/views/orgs/[slug].ts. What is left here is the markup.

const errorPage = (
    res: Response,
    status: number,
    shell: Partial<ViewShell>,
    heading: string,
    message: string,
    action: { href: string; label: string } | null,
) =>
    res.status(status).send(
        renderPage({
            title: heading,
            navActive: "/marketplace",
            ...shell,
            body: `<div style="max-width:560px;margin:12vh auto;text-align:center;padding:0 24px">
                <h1>${escapeHtml(heading)}</h1>
                <p style="color:var(--text-muted)">${escapeHtml(message)}</p>
                ${
                    action
                        ? `<a class="button button-secondary button-md" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`
                        : ""
                }
            </div>`,
        }),
    );

const renderBody = (data: OrgViewData) => {
    const { org } = data;

    const avatar = org.logoUrl
        ? `<img class="org-hero__avatar" src="${escapeHtml(org.logoUrl)}" alt="" />`
        : `<div class="org-hero__avatar">${escapeHtml(org.initials)}</div>`;
    const bannerStyle = org.headerUrl
        ? ` style="background-image:url('${escapeHtml(org.headerUrl)}')"`
        : "";

    const heroActions = [
        data.hire.href
            ? `<a class="org-btn org-btn--gold" href="${escapeHtml(data.hire.href)}">Work with ${escapeHtml(org.name)}</a>`
            : "",
        data.portfolio
            ? `<a class="org-btn" href="/portfolios/${escapeHtml(data.portfolio.slug)}">See their work</a>`
            : "",
        data.isMember
            ? `<a class="org-btn" href="/organizations/${encodeURIComponent(org.slug)}">Open HQ</a>`
            : "",
    ]
        .filter(Boolean)
        .join("");

    const trust = data.trust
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
                    <p class="org-hero__eyebrow"><span class="org-pill org-pill--gold">${escapeHtml(org.kindLabel)}</span>${
                        org.verified
                            ? '<span class="org-pill org-pill--ok">Verified</span>'
                            : ""
                    }${org.availability ? `<span class="org-pill">${escapeHtml(org.availability)}</span>` : ""}${
                        !org.discoverable
                            ? '<span class="org-pill org-pill--warn">Preview, not public</span>'
                            : ""
                    }</p>
                    <h1 class="org-hero__name">${escapeHtml(org.name)}</h1>
                    ${org.tagline ? `<p class="org-hero__tagline">${escapeHtml(org.tagline)}</p>` : ""}
                </div>
                <div class="org-hero__actions">${heroActions}</div>
            </div>
            <div class="org-trust">${trust}</div>
        </div>`;

    const degraded = data.loadFailed
        ? `<div class="org-note org-note--warn" style="margin-top:24px">Part of this page could not be loaded just now. Reload to see the rest.</div>`
        : "";

    const about = org.about
        ? `<section class="org-section" style="margin-top:24px">
            <div class="org-section__head"><h2 class="org-section__title">About ${escapeHtml(org.name)}</h2></div>
            <div class="org-section__body"><p class="org-billing__renewal">${escapeHtml(org.about)}</p></div>
        </section>`
        : "";

    const skills = data.skills
        .map((s) => `<span class="org-chip">${escapeHtml(s)}</span>`)
        .join("");
    const focus = data.focusAreas
        .map((f) => `<span class="org-pill">${escapeHtml(f)}</span>`)
        .join("");
    const capabilities =
        skills || focus
            ? `<section class="org-section" style="margin-top:24px">
                <div class="org-section__head"><h2 class="org-section__title">What they do</h2></div>
                <div class="org-section__body">
                    ${skills ? `<div style="display:flex;gap:8px;flex-wrap:wrap${focus ? ";margin-bottom:12px" : ""}">${skills}</div>` : ""}
                    ${focus ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${focus}</div>` : ""}
                </div>
            </section>`
            : "";

    const { shown, total } = data.listings;
    const listingCards = shown
        .map((post) => {
            const thumb = post.thumbnailUrl
                ? `<div style="height:132px;border-radius:10px;background:center/cover url('${escapeHtml(post.thumbnailUrl)}'),var(--bg-surface);margin-bottom:8px"></div>`
                : "";
            return `<a class="org-card" href="${escapeHtml(post.path)}">
                ${thumb}
                <div class="org-card__title">${escapeHtml(post.title)}</div>
                ${post.shortDescription ? `<div class="org-card__meta">${escapeHtml(post.shortDescription.slice(0, 110))}</div>` : ""}
                <div class="org-card__foot"><span>${escapeHtml(post.paymentSummary ?? "")}</span>${
                    post.roleLabel
                        ? `<span class="org-pill">${escapeHtml(post.roleLabel)}</span>`
                        : ""
                }</div>
            </a>`;
        })
        .join("");

    const listingsSection = `
        <section class="org-section" style="margin-top:24px">
            <div class="org-section__head">
                <h2 class="org-section__title">Open listings</h2>
                <span class="org-section__count">${total}</span>
            </div>
            <div class="org-section__body">${
                shown.length
                    ? `<div class="org-grid">${listingCards}</div>${
                          total > shown.length
                              ? `<p class="org-field__hint">Showing the ${shown.length} most recent of ${total} listings.</p>`
                              : ""
                      }`
                    : orgEmpty({
                          icon: "listings",
                          title: "Nothing listed right now",
                          hint: `${org.name} has no open marketplace listings today. Their past work and the people behind it are below.`,
                      })
            }</div>
        </section>`;

    const portfolioSection = data.portfolio
        ? `<section class="org-section" style="margin-top:24px">
            <div class="org-section__head"><h2 class="org-section__title">Portfolio</h2></div>
            <div class="org-section__body">
                <a class="org-card" href="/portfolios/${escapeHtml(data.portfolio.slug)}" style="flex-direction:row;align-items:center;gap:16px">
                    ${
                        data.portfolio.thumbnailUrl
                            ? `<span style="flex:none;width:96px;height:96px;border-radius:12px;background:center/cover url('${escapeHtml(data.portfolio.thumbnailUrl)}'),var(--bg-surface)"></span>`
                            : ""
                    }
                    <span style="min-width:0">
                        <span class="org-card__title" style="display:block">${escapeHtml(data.portfolio.title)}</span>
                        ${data.portfolio.tagline ? `<span class="org-card__meta">${escapeHtml(data.portfolio.tagline)}</span>` : ""}
                        ${data.portfolio.availability ? `<span class="org-pill" style="margin-top:8px">${escapeHtml(data.portfolio.availability)}</span>` : ""}
                    </span>
                </a>
            </div>
        </section>`
        : "";

    const rosterRows = data.roster
        .map((member) => {
            const picture = member.avatarUrl
                ? `<img class="org-member__avatar" style="object-fit:cover" src="${escapeHtml(member.avatarUrl)}" alt="" />`
                : `<div class="org-member__avatar">${escapeHtml(member.initials)}</div>`;
            return `<div class="org-member">
                ${picture}
                <div class="org-member__main">
                    <div class="org-member__name">${escapeHtml(member.name)}${
                        member.isOwner
                            ? '<span class="org-pill org-pill--gold">Owner</span>'
                            : ""
                    }</div>
                    <div class="org-card__meta">${
                        member.title
                            ? `<span class="org-pill">${escapeHtml(member.title)}</span>`
                            : member.isOwner
                              ? ""
                              : `<span class="org-pill org-pill--role">${escapeHtml(member.role)}</span>`
                    }</div>
                </div>
            </div>`;
        })
        .join("");

    const teamSection = `
        <section class="org-section" style="margin-top:24px">
            <div class="org-section__head">
                <h2 class="org-section__title">The team</h2>
                <span class="org-section__count">${data.roster.length}</span>
            </div>
            <div class="org-section__body">${
                data.roster.length
                    ? `<div style="display:flex;flex-direction:column;gap:8px">${rosterRows}</div>`
                    : orgEmpty({
                          icon: "members",
                          title: "No one listed yet",
                          hint: "People appear here once they accept their invitation.",
                      })
            }</div>
        </section>`;

    const closing = data.hire.href
        ? `<section class="org-section" style="margin-top:24px">
            <div class="org-section__body" style="display:flex;gap:16px;flex-wrap:wrap;align-items:center;justify-content:space-between">
                <div style="min-width:0">
                    <h2 class="org-billing__tier" style="margin:0 0 8px">Work with ${escapeHtml(org.name)}</h2>
                    <p class="org-billing__renewal">Every deal opened here runs as a protected deal: the budget is secured before work starts and released after you have reviewed the delivery.</p>
                </div>
                <a class="org-btn org-btn--gold" href="${escapeHtml(data.hire.href)}">Start a protected deal</a>
            </div>
        </section>`
        : `<section class="org-section" style="margin-top:24px">
            <div class="org-section__body">
                <h2 class="org-billing__tier" style="margin:0 0 8px">${
                    data.hire.isHiringOnly
                        ? `${escapeHtml(org.name)} is hiring, not selling`
                        : "Not taking work through VinDevs right now"
                }</h2>
                <p class="org-billing__renewal">${
                    data.hire.isHiringOnly
                        ? `The open listings above are roles ${escapeHtml(org.name)} wants to fill, so a protected deal started from here would put them on the paying side. Answer one of their listings instead.`
                        : `${escapeHtml(org.name)} has no open listing to start a protected deal against. Browse organizations that do, or check back when they post one.`
                }</p>
                <a class="org-btn" href="/marketplace/studios" style="margin-top:16px">Browse organizations</a>
            </div>
        </section>`;

    return `
        <link rel="stylesheet" href="/ux/org-hq.css?v=${ORG_ASSET_VERSION}" />
        <div class="org-hq" style="max-width:1120px;margin:0 auto;padding:clamp(16px,3vw,32px)">
            ${hero}
            ${degraded}
            ${about}
            ${capabilities}
            ${listingsSection}
            ${portfolioSection}
            ${teamSection}
            ${closing}
        </div>`;
};

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store");
    const view = await loadOrgView(buildViewContext(req));

    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);

    if (view.kind === "error") {
        if (view.status === 429) {
            res.setHeader("Retry-After", String(view.retryAfterSeconds ?? 60));
            return errorPage(
                res,
                429,
                view.shell ?? {},
                "Too many requests",
                view.message,
                null,
            );
        }
        return errorPage(
            res,
            view.status,
            view.shell ?? {},
            "Organization not found",
            view.message,
            { href: "/marketplace", label: "Back to marketplace" },
        );
    }

    const { shell, data } = view.envelope;
    const headExtra = `
        <script type="application/ld+json">${serializeJsonForScript(data.schema.organization)}</script>
        <script type="application/ld+json">${serializeJsonForScript(data.schema.breadcrumb)}</script>`;

    res.send(renderPage({ ...shell, headExtra, body: renderBody(data) }));
}
