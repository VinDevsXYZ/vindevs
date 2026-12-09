import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgDocuments } from "@/views/organizations/[slug]/documents";
import { escapeHtml } from "@/utils/render";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { createOrgDocument } from "@/actions/organizations/createOrgDocument";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { renderOrgHq, ORG_ICONS, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty } from "../_ui";
import { respondOrgNonView } from "../_context";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/documents.ts.
    const result = await loadOrgDocuments(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const { org: orgChrome, docs, canManage } = result.envelope.data;
    const { org, csrf } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;

    const cards = docs
        .map(
            (d) => `<a class="org-card" href="/workspaces/documents/${encodeURIComponent(d.id)}">
                <div class="org-card__title">${d.icon ? `${escapeHtml(d.icon)} ` : ""}${escapeHtml(d.title)}</div>
                ${d.summary ? `<div class="org-card__meta">${escapeHtml(d.summary.slice(0, 90))}</div>` : ""}
                <div class="org-card__foot"><span>Updated ${escapeHtml(orgRelativeTime(d.updatedAt))}</span></div>
            </a>`,
        )
        .join("");

    const newBtn = canManage
        ? `<form method="post" action="/organizations/${escapeHtml(org.slug)}/documents" style="display:inline">
            <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
            <button class="org-btn org-btn--gold" type="submit">${ORG_ICONS.plus}New document</button>
        </form>`
        : "";

    const body = orgSection({
        title: "Organization documents",
        icon: "documents",
        count: docs.length,
        body: docs.length
            ? `<div class="org-grid">${cards}</div>`
            : orgEmpty({
                  icon: "documents",
                  title: "No documents yet",
                  hint: canManage
                      ? "Create a shared document, specs, briefs, notes, owned by the whole organization."
                      : "Documents owned by the org will appear here.",
              }),
    });

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${escapeHtml(org.name)}`,
        title: "Documents",
        actions: newBtn,
    })}${body}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "documents",
            sessionUser,
            title: `Documents - ${org.name}`,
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
    // src/actions/organizations/createOrgDocument.ts owns the org lookup, the
    // permission check and the write; /api/orgs/:slug/documents calls it too.
    respondToPage(
        await createOrgDocument(buildActionContext(req, session)),
        req,
        res,
    );
}
