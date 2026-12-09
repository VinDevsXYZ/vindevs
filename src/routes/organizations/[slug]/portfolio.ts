import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgPortfolio } from "@/views/organizations/[slug]/portfolio";
import { escapeHtml } from "@/utils/render";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { buildActionContext, respondToPage } from "@/actions/_express";
import {
    manageOrgPortfolio,
} from "@/actions/organizations/manageOrgPortfolio";
import { renderOrgHq, ORG_ICONS, orgInitials, kindLabel } from "../_shell";
import { orgPageHead, orgSection, orgEmpty } from "../_ui";
import { respondOrgNonView } from "../_context";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/portfolio.ts.
    const result = await loadOrgPortfolio(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        portfolio,
        contributors: contributorRows,
        canManage,
    } = result.envelope.data;
    const { org, csrf } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;

    const contributors = contributorRows
        .map(
            (member) => `<div class="org-member" style="flex:0 0 auto">
                <div class="org-member__avatar">${escapeHtml(orgInitials(member.name))}</div>
                <div class="org-member__main">
                    <div class="org-member__name">${escapeHtml(member.name)}</div>
                    <div class="org-card__meta"><span class="org-pill org-pill--role">${escapeHtml(
                        member.isRegisteredOwner ? "owner" : member.role,
                    )}</span>${member.title ? `<span class="org-pill">${escapeHtml(member.title)}</span>` : ""}</div>
                </div>
            </div>`,
        )
        .join("");

    let body: string;
    if (portfolio) {
        const skills = (org.skillRoles ?? [])
            .map((s) => `<span class="org-chip">${escapeHtml(s)}</span>`)
            .join("");
        const editForm = canManage
            ? `<form method="post" action="/organizations/${escapeHtml(org.slug)}/portfolio">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <input type="hidden" name="action" value="update" />
                <input type="hidden" name="id" value="${escapeHtml(portfolio.id)}" />
                <label class="org-field"><span>Title</span>
                    <input class="org-input" name="title" maxlength="120" value="${escapeHtml(portfolio.title ?? org.name)}" /></label>
                <label class="org-field"><span>Tagline</span>
                    <input class="org-input" name="tagline" maxlength="160" value="${escapeHtml(portfolio.tagline ?? "")}" /></label>
                <label class="org-field"><span>About</span>
                    <textarea class="org-textarea" name="bio" maxlength="2000">${escapeHtml(portfolio.bio ?? "")}</textarea></label>
                <label class="org-toggle" style="margin-bottom:12px">
                    <div><div class="org-toggle__label">Publish portfolio</div><div class="org-toggle__hint">When on, anyone can view it at the public link below.</div></div>
                    <input type="checkbox" name="isPublic" value="1"${portfolio.isPublic ? " checked" : ""} />
                </label>
                <button class="org-btn org-btn--gold" type="submit">Save portfolio</button>
            </form>`
            : "";
        body = `
            ${orgSection({
                title: "Organization portfolio",
                icon: "portfolio",
                actions: `<a class="org-btn" href="/portfolios/${escapeHtml(portfolio.slug)}" target="_blank" rel="noopener">${ORG_ICONS.portfolio}View public page</a>`,
                body: `
                    <div class="cap-owner-banner" style="background:color-mix(in srgb,var(--org-gold) 12%,transparent)">
                        <span>${portfolio.isPublic ? "Published" : "Draft, not yet public"}</span>
                        <span class="org-pill">/portfolios/${escapeHtml(portfolio.slug)}</span>
                    </div>
                    ${skills ? `<p class="org-field__hint">Skills demonstrated</p><div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">${skills}</div>` : ""}
                    ${editForm}`,
            })}
            ${orgSection({
                title: "Contributors",
                icon: "members",
                count: contributorRows.length,
                body: `<p class="org-field__hint" style="margin-top:0">Members credited on this organization's work.</p><div style="display:flex;gap:10px;flex-wrap:wrap">${contributors}</div>`,
            })}`;
    } else {
        const createBtn = canManage
            ? `<form method="post" action="/organizations/${escapeHtml(org.slug)}/portfolio">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <input type="hidden" name="action" value="create" />
                <button class="org-btn org-btn--gold" type="submit">${ORG_ICONS.plus}Create organization portfolio</button>
            </form>`
            : "";
        body = orgSection({
            title: "Organization portfolio",
            icon: "portfolio",
            body: `${orgEmpty({
                icon: "portfolio",
                title: "No portfolio yet",
                hint: "Create a public portfolio for the whole organization, showcase projects, credit contributors, and build reputation independent of any one member.",
            })}<div style="display:flex;justify-content:center;margin-top:6px">${createBtn}</div>`,
        });
    }

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Portfolio",
    })}${body}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "portfolio",
            sessionUser,
            title: `Portfolio - ${org.name}`,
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
    // src/actions/organizations/manageOrgPortfolio.ts owns the org lookup, the
    // permission check and both branches; /api/orgs/:slug/portfolio calls the
    // same action.
    respondToPage(
        await manageOrgPortfolio(buildActionContext(req, session)),
        req,
        res,
    );
}
