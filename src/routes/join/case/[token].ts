import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadCaseInvite } from "@/views/join/case/[token]";
import { renderPage, escapeHtml } from "@/utils/render";

export async function GET(req: Request, res: Response) {
    // The accept, the consent message and the outcome all live in
    // src/views/join/case/[token].ts; opening this link is what accepts.
    const view = await loadCaseInvite(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Invitation unavailable.");
    }
    const { shell } = view.envelope;
    const { status } = view.envelope.data;

    const title =
        status === "accepted"
            ? "Invite accepted"
            : status === "expired"
              ? "Invite expired"
              : status === "wrong_user"
                ? "Invite belongs to another user"
                : "Invite not found";
    const detail =
        status === "accepted"
            ? "Your consent was recorded. The deal participants can now continue the group conversation with you."
            : status === "expired"
              ? "Ask the deal owner for a new invitation."
              : status === "wrong_user"
                ? "Sign in with the Discord account this invitation was sent to."
                : "This invitation token does not exist.";

    return res.send(
        renderPage({
            ...shell,
            title,
            body: `<section class="panel"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p><a class="apply-button" href="/workspaces">Open workspaces</a></section>`,
        })
    );
}
