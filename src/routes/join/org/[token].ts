import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/join/org/[token]";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { acceptInviteToken } from "@/actions/organizations/acceptInviteToken";
import { renderVinAuthPage, vinauthNotice } from "../../vinauth/_shell";
import { escapeHtml } from "@/utils/render";

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;

    if (data.state !== "accept" && data.state !== "sign_in") {
        const message =
            data.state === "used"
                ? "This invite has already been used."
                : data.state === "expired"
                  ? "This invite has expired."
                  : "This invite link is not valid.";
        return res.status(400).send(
            renderVinAuthPage({
                ...shell,
                main: `<div class="vinauth-card"><h1>Invite unavailable</h1>${vinauthNotice(
                    message,
                    "error",
                )}<a class="vinauth-btn vinauth-btn--ghost" href="/" style="width:auto;padding:11px 18px">Home</a></div>`,
            }),
        );
    }

    const { orgName } = data;
    const main = data.state === "accept"
        ? `<div class="vinauth-card">
                <p class="vinauth-eyebrow">Organization invite</p>
                <h1>Join ${escapeHtml(orgName)}</h1>
                <p class="vinauth-sub">You've been invited to join as <span class="org-pill org-pill--role">${escapeHtml(
                    data.role,
                )}</span>.</p>
                <form method="post" action="${escapeHtml(data.action)}">
                    <input type="hidden" name="_csrf" value="${escapeHtml(data.csrfToken)}" />
                    <button class="vinauth-btn vinauth-btn--gold" type="submit">Accept invite</button>
                </form>
           </div>`
        : `<div class="vinauth-card">
                <p class="vinauth-eyebrow">Organization invite</p>
                <h1>Join ${escapeHtml(orgName)}</h1>
                <p class="vinauth-sub">Sign in or create an account to accept this invitation.</p>
                <div class="vinauth-inline">
                    <a class="vinauth-btn" href="/login?redirect=${encodeURIComponent(data.redirect)}" style="width:auto;padding:11px 18px">Sign in</a>
                    <a class="vinauth-btn vinauth-btn--ghost" href="/vinauth/register" style="width:auto;padding:11px 18px">Create account</a>
                </div>
           </div>`;

    res.send(
        renderVinAuthPage({
            ...shell,
            main,
            csrfToken: data.state === "accept" ? data.csrfToken : undefined,
        }),
    );
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const token = String(req.params.token ?? "");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.redirect(
            `/login?redirect=/join/org/${encodeURIComponent(token)}`,
        );
    }

    // src/actions/organizations/acceptInviteToken.ts owns the mutation guard
    // and the join itself; /api/orgs/join/:token calls the same action.
    const result = await acceptInviteToken(buildActionContext(req, session));
    if (respondToPage(result, req, res)) return;
    if (result.ok || result.kind !== "rerender") return;

    // Both failures render a card rather than redirecting, as before. The
    // unverified one offers the invite again; a refusal from acceptInvite
    // (expired, wrong account, seat ceiling) sends them to their orgs.
    const backLink =
        result.variant === "unverified"
            ? `<a class="vinauth-btn vinauth-btn--ghost" href="/join/org/${escapeHtml(
                  encodeURIComponent(token),
              )}" style="width:auto;padding:11px 18px">Back to invite</a>`
            : `<a class="vinauth-btn vinauth-btn--ghost" href="/organizations" style="width:auto;padding:11px 18px">Your organizations</a>`;
    return res.status(result.status).send(
        renderVinAuthPage({
            title: "Invite",
            main: `<div class="vinauth-card"><h1>Could not accept invite</h1>${vinauthNotice(
                result.message,
                "error",
            )}${backLink}</div>`,
            sessionUser: buildSessionUser(session),
            navActive: "/login",
        }),
    );
}
