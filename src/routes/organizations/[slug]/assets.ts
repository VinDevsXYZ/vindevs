import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgAssetsView } from "@/views/organizations/[slug]/assets";
import { escapeHtml } from "@/utils/render";
import {
    FEATURE_UPGRADE_COPY,
} from "@/services/OrganizationService";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { attachOrgAsset } from "@/actions/organizations/attachOrgAsset";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { renderOrgHq, ORG_ICONS, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty, statusPill } from "../_ui";
import { respondOrgNonView } from "../_context";

const usd = (v: number | null) =>
    typeof v === "number" && v > 0 ? `$${v.toLocaleString("en-US")}` : null;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/assets.ts.
    const result = await loadOrgAssetsView(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        assets,
        personal,
        canPublish,
        orgOwnedAssets,
        canOwnAssets,
    } = result.envelope.data;
    const { org, csrf, isArchived, permissions } = orgChrome;
    const canSeePlans = permissions.includes("org.billing");
    const sessionUser = result.envelope.shell.sessionUser;

    const cards = assets
        .map((a) => {
            const price = usd(a.priceUsd);
            const thumb = a.thumbnailUrl
                ? `<div style="height:120px;border-radius:10px;background:center/cover url('${escapeHtml(a.thumbnailUrl)}'),var(--bg-surface);margin-bottom:8px"></div>`
                : "";
            return `<div class="org-card">
                ${thumb}
                <div class="org-card__title">${escapeHtml(a.title)}</div>
                <div class="org-card__meta">${statusPill(a.status)}${
                    price ? `<span class="org-pill org-pill--gold">${escapeHtml(price)}</span>` : ""
                }</div>
                <div class="org-card__foot"><span>${escapeHtml(orgRelativeTime(a.createdAt))}</span></div>
            </div>`;
        })
        .join("");

    // The seller wizard is the only asset creation surface and it publishes to
    // the seller, not the org, so the listing is brought in through the move-in
    // section below. Ownership is stamped server-side either way.
    const newBtn = canOwnAssets
        ? `<a class="org-btn org-btn--gold" href="/marketplace/assets/create">${ORG_ICONS.plus}Sell an asset</a>`
        : "";

    const upgrade =
        !orgOwnedAssets && !isArchived
            ? `<div class="org-card" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:12px">
                <span class="org-card__meta">${escapeHtml(FEATURE_UPGRADE_COPY["assets.orgOwned"])}</span>
                ${
                    canSeePlans
                        ? `<a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/billing">See plans</a>`
                        : ""
                }
            </div>`
            : "";

    const body = orgSection({
        title: "Assets owned by the organization",
        icon: "assets",
        count: assets.length,
        body: `${upgrade}${
            assets.length
                ? `<div class="org-grid">${cards}</div>`
                : orgEmpty({
                      icon: "assets",
                      title: "No assets yet",
                      hint:
                          canPublish && orgOwnedAssets
                              ? "Publish an asset, then move it in below to have it listed under the organization."
                              : "Asset-store listings owned by the org will appear here.",
                  })
        }`,
    });

    const moveIn = personal.length
        ? orgSection({
              title: "Your assets, not owned by the organization",
              icon: "assets",
              count: personal.length,
              body: `<div class="org-grid">${personal
                  .map((a) => {
                      const price = usd(a.priceUsd);
                      return `<div class="org-card">
                        <div class="org-card__title">${escapeHtml(a.title)}</div>
                        <div class="org-card__meta">${statusPill(a.status)}${
                            price ? `<span class="org-pill org-pill--gold">${escapeHtml(price)}</span>` : ""
                        }</div>
                        <div class="org-card__foot">
                            <form method="post" action="/organizations/${escapeHtml(org.slug)}/assets">
                                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                                <input type="hidden" name="listingId" value="${escapeHtml(a.id)}" />
                                <button class="org-btn" type="submit">${ORG_ICONS.plus}Move to ${escapeHtml(org.name)}</button>
                            </form>
                        </div>
                    </div>`;
                  })
                  .join("")}</div>`,
          })
        : "";

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Assets",
        actions: newBtn,
    })}${body}${moveIn}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "assets",
            sessionUser,
            title: `Assets - ${org.name}`,
            main,
            csrfToken: csrf,
        }),
    );
}

/** Move one of the viewer's own asset listings under this organization. */
export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    // src/actions/organizations/attachOrgAsset.ts owns the org lookup, the
    // permission and plan gates, and the attach; /api/orgs/:slug/assets calls
    // the same action.
    respondToPage(
        await attachOrgAsset(buildActionContext(req, session)),
        req,
        res,
    );
}
