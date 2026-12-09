import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import {
    load as loadOrganizationsList,
    type OrgListCard,
} from "@/views/organizations/index";

/** The card's last-touched phrase; the model carries the date, not the words. */
const cardLastActivity = (card: OrgListCard) =>
    card.lastActivityAt ? orgRelativeTime(card.lastActivityAt) : "not yet";
import {
    TIER_LABELS,
    WORKROOM_ACTIVITY_DAYS,
    WORKROOM_SEAT_LIMIT,
} from "@/services/OrganizationService";
import { renderPage, escapeHtml } from "@/utils/render";
import {
    ORG_ASSET_VERSION,
    ORG_ICONS,
    kindLabel,
    orgInitials,
    orgRelativeTime,
} from "./_shell";
import { orgPageHead, orgSection } from "./_ui";

/**
 * Every organization the signed-in person belongs to.
 *
 * This is the front door to the org surface, so it renders in the org's own
 * visual language on the app shell rather than in the centred VinAuth
 * credential card it used to share with the password login form: an
 * organization is a place people work, not a setting.
 */

const cardMarkup = (card: OrgListCard) => `
    <a class="org-card" href="/organizations/${encodeURIComponent(card.slug)}">
        <div class="org-card__meta">
            <span class="org-pill${card.isPaid ? " org-pill--gold" : ""}">${escapeHtml(card.tier)}</span>
            <span>${escapeHtml(kindLabel(card.kind))}</span>
            ${card.verified ? '<span class="org-pill org-pill--ok">Verified</span>' : ""}
            ${card.isActive ? '<span class="org-pill">Acting as</span>' : ""}
        </div>
        <h3 class="org-card__title">${escapeHtml(card.name)}</h3>
        <div class="org-card__meta">Your role: ${escapeHtml(card.role)} - ${escapeHtml(card.seats)}</div>
        <div class="org-card__foot">
            <span>Last activity ${escapeHtml(cardLastActivity(card))}</span>
            <span aria-hidden="true">→</span>
        </div>
    </a>`;

const inviteMarkup = (
    invite: {
        orgId: string;
        role: string;
        joinedAt: Date | string | null;
        organization?: { name: string; kind: string } | null;
    },
    csrf: string,
) => {
    const name = invite.organization?.name ?? "An organization";
    const respond = (action: "accept" | "decline", label: string, primary: boolean) => `
        <form method="post" action="/organizations/respond">
            <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
            <input type="hidden" name="orgId" value="${escapeHtml(invite.orgId)}" />
            <input type="hidden" name="action" value="${action}" />
            <input type="hidden" name="redirect" value="/organizations" />
            <button class="org-btn${primary ? " org-btn--gold" : ""}" type="submit">${escapeHtml(label)}</button>
        </form>`;
    return `
        <div class="org-member">
            <div class="org-member__avatar" aria-hidden="true">${escapeHtml(orgInitials(name))}</div>
            <div class="org-member__main">
                <div class="org-member__name">${escapeHtml(name)}${
                    invite.organization
                        ? `<span class="org-pill">${escapeHtml(kindLabel(invite.organization.kind))}</span>`
                        : ""
                }</div>
                <div class="org-card__meta">Invited as ${escapeHtml(invite.role)} - ${escapeHtml(
                    orgRelativeTime(invite.joinedAt),
                )}</div>
            </div>
            ${respond("accept", "Accept", true)}
            ${respond("decline", "Decline", false)}
        </div>`;
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/index.ts.
    res.setHeader("Cache-Control", "no-store, private");
    const result = await loadOrganizationsList(buildViewContext(req));
    if (result.kind === "redirect") {
        return res.redirect(result.status ?? 302, result.location);
    }
    if (result.kind !== "view") {
        return res.status(result.status).send(result.message);
    }
    const { cards, invites, activeOrgId, csrf, showVerifyNotice, archived } =
        result.envelope.data;
    const { shell } = result.envelope;
    const sessionUser = shell.sessionUser;

    const verifyNotice = showVerifyNotice
            ? '<div class="org-note">Verify your email to finish setting up your account.</div>'
            : "";

    // Kept out of the main grid: these are not places work happens. The list
    // itself comes from the view model, with the reasoning.
    const archivedRows = archived.map((org) => ({ org }));

    const archivedSection = archivedRows.length
        ? orgSection({
              title: "Archived",
              icon: "settings",
              count: archivedRows.length,
              body: `
                <p class="org-field__hint" style="margin:0 0 12px">Read-only and hidden from discovery. Nothing was deleted, and the owner can restore one from its settings at any time.</p>
                <div class="org-actions">${archivedRows
                    .map(
                        ({ org }) =>
                            `<a class="org-action" href="/organizations/${encodeURIComponent(org.slug)}/settings">${ORG_ICONS.settings}${escapeHtml(org.name)}</a>`,
                    )
                    .join("")}</div>`,
          })
        : "";

    const invitesSection = invites.length
        ? orgSection({
              title: invites.length === 1 ? "An invitation" : "Invitations",
              icon: "members",
              count: invites.length,
              body: invites.map((invite) => inviteMarkup(invite, csrf)).join(""),
          })
        : "";

    const listSection = cards.length
        ? orgSection({
              title: "Your organizations",
              icon: "overview",
              count: cards.length,
              body: `<div class="org-grid">${cards.map(cardMarkup).join("")}</div>`,
          })
        : orgSection({
              title: "You are not in an organization yet",
              icon: "overview",
              body: `
                <p class="org-billing__renewal">A ${escapeHtml(TIER_LABELS.workroom)} is the free tier: up to ${WORKROOM_SEAT_LIMIT} people sharing projects, workspaces, documents and boards, with ${WORKROOM_ACTIVITY_DAYS} days of activity history. It takes a name and a type to start one, and nothing is charged for it.</p>
                <div class="org-actions">
                    <a class="org-action" href="/organizations/new">${ORG_ICONS.plus}Create a ${escapeHtml(TIER_LABELS.workroom)}</a>
                    <a class="org-action" href="/organizations/plans">${ORG_ICONS.billing}Compare the two tiers</a>
                </div>`,
          });

    const main = `
        ${orgPageHead({
            eyebrow: "Where your team's work, people and deals live",
            title: "Organizations",
            actions: `
                <a class="org-btn org-btn--gold" href="/organizations/new">${ORG_ICONS.plus}New organization</a>
                <a class="org-btn" href="/organizations/plans">${ORG_ICONS.billing}Plans</a>`,
        })}
        ${verifyNotice}
        ${invitesSection}
        ${listSection}
        ${archivedSection}`;

    res.send(
        renderPage({
            ...shell,
            csrfToken: csrf,
            body: `
                <link rel="stylesheet" href="/ux/org-hq.css?v=${ORG_ASSET_VERSION}" />
                <div class="org-hq">
                    <div class="hq-main">${main}</div>
                </div>`,
        }),
    );
}
