import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgListings } from "@/views/organizations/[slug]/listings";
import { escapeHtml } from "@/utils/render";
import {
    FEATURE_UPGRADE_COPY,
} from "@/services/OrganizationService";
import { renderOrgHq, ORG_ICONS, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty, statusPill } from "../_ui";
import { respondOrgNonView } from "../_context";

const AUDIENCE_LABEL: Record<string, string> = {
    b2b: "Studios",
    b2c: "Talent",
    c2c: "Community",
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/listings.ts.
    const result = await loadOrgListings(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        listings,
        canPost,
        orgListingsEnabled: orgListings,
        canPublish,
    } = result.envelope.data;
    const { org, csrf, isArchived, permissions } = orgChrome;
    const canSeePlans = permissions.includes("org.billing");
    const sessionUser = result.envelope.shell.sessionUser;

    const cards = (listings ?? [])
        .map(
            (l) => `<a class="org-card" href="/marketplace">
                <div class="org-card__title">${escapeHtml(l.title)}</div>
                <div class="org-card__meta">${statusPill(l.status)}${
                    l.role ? `<span class="org-chip">${escapeHtml(l.role)}</span>` : ""
                }${l.audience ? `<span class="org-pill">${escapeHtml(AUDIENCE_LABEL[l.audience] ?? l.audience)}</span>` : ""}</div>
                <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(l.createdAt))}</span></div>
            </a>`,
        )
        .join("");

    // Listings already published stay published and stay visible here; the
    // plan boundary is on publishing new ones, not on what the org has done.
    const locked =
        !orgListings && !isArchived
            ? `<div class="org-note org-note--warn" style="margin-bottom:16px">
                <p style="margin:0">${escapeHtml(FEATURE_UPGRADE_COPY["marketplace.listings"])}</p>
                <p style="margin:8px 0 0">Listings already published under ${escapeHtml(org.name)} stay where they are, you just can't publish new ones as the organization until the plan is active. You can still post them under your own account.</p>
                ${
                    canSeePlans
                        ? `<p style="margin:8px 0 0"><a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/billing">See plans</a></p>`
                        : ""
                }
            </div>`
            : "";

    const archivedNote = isArchived
        ? `<div class="org-note" style="margin-bottom:16px">This organization is archived, so it is read-only. Its listings are kept exactly as they were.</div>`
        : "";

    const errorState = `<div class="org-note org-note--warn">
        <p style="margin:0">The organization's listings could not be read just now. Nothing has been unpublished.</p>
        <p style="margin:8px 0 0"><a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/listings">Try again</a></p>
    </div>`;

    const empty = orgEmpty({
        icon: "listings",
        title: "No listings yet",
        hint: canPublish
            ? "Publish a role you are hiring for, or a service the organization offers, and it appears here under the org's name."
            : orgListings
              ? "Listings published under the org will appear here. Ask an owner or admin for the publishing capability to add one."
              : "Listings published under the org will appear here.",
    });

    const body = orgSection({
        title: "Listings published as the organization",
        icon: "listings",
        count: listings ? listings.length : null,
        body: !listings
            ? errorState
            : `${archivedNote}${locked}${
                  listings.length ? `<div class="org-grid">${cards}</div>` : empty
              }`,
    });

    const actions = canPublish
        ? `<a class="org-btn org-btn--gold" href="/marketplace/create">${ORG_ICONS.plus}New listing</a>`
        : "";

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${org.name}`,
        title: "Marketplace listings",
        actions,
    })}${body}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "listings",
            sessionUser,
            title: `Listings - ${org.name}`,
            main,
            csrfToken: csrf,
        }),
    );
}
