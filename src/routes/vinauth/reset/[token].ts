import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import { load } from "@/views/vinauth/reset/[token]";
import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import {
    buildAnonymousActionContext,
    respondToPage,
} from "@/actions/_express";
import { completePasswordReset } from "@/actions/vinauth/completePasswordReset";
import { renderVinAuthPage, vinauthNotice } from "./../_shell";
import { escapeHtml } from "@/utils/render";

const renderForm = (
    res: Response,
    shell: ViewShell,
    action: string,
    opts: { error?: string } = {},
    status = 200,
) => {
    const main = `
        <div class="vinauth-card">
            <p class="vinauth-eyebrow">VinAuth - Business</p>
            <h1>Choose a new password</h1>
            <p class="vinauth-sub">Set a new password for your organization account.</p>
            ${vinauthNotice(opts.error, "error")}
            <form method="post" action="${escapeHtml(action)}">
                <label class="vinauth-field"><span>New password</span>
                    <input type="password" name="password" autocomplete="new-password" required minlength="8" placeholder="At least 8 characters" />
                </label>
                <label class="vinauth-field"><span>Confirm password</span>
                    <input type="password" name="confirm" autocomplete="new-password" required minlength="8" />
                </label>
                <button class="vinauth-btn" type="submit">Update password</button>
            </form>
        </div>`;
    res
        .status(status)
        .send(
            renderVinAuthPage({
                ...shell,
                main,
            }),
        );
};

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    return renderForm(res, result.envelope.shell, result.envelope.data.formAction);
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const token = String(req.params.token ?? "");
    // src/actions/vinauth/completePasswordReset.ts owns the rate limit, the
    // password rules and the session revocation.
    const result = await completePasswordReset(
        buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
    );
    if (respondToPage(result, req, res)) return;
    if (result.ok || result.kind !== "rerender") return;
    return renderForm(res, { title: "Reset password", navActive: "/login", sessionUser: buildSessionUser(resolveSessionFromRequest(req)) }, `/vinauth/reset/${encodeURIComponent(token)}`, { error: result.message }, result.status);
}
