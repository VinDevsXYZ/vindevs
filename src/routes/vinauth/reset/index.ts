import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import { load } from "@/views/vinauth/reset";
import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import {
    buildAnonymousActionContext,
    respondToPage,
} from "@/actions/_express";
import {
    requestPasswordResetLink,
    RESET_REQUESTED_NOTICE,
} from "@/actions/vinauth/requestPasswordResetLink";
import { renderVinAuthPage, vinauthNotice } from "./../_shell";

const renderReset = (
    res: Response,
    shell: ViewShell,
    opts: { error?: string; notice?: string } = {},
    status = 200,
) => {
    const main = `
        <div class="vinauth-card">
            <p class="vinauth-eyebrow">VinAuth - Business</p>
            <h1>Reset your password</h1>
            <p class="vinauth-sub">Enter your organization email and we'll send a reset link if an account exists.</p>
            ${vinauthNotice(opts.error, "error")}
            ${vinauthNotice(opts.notice, "ok")}
            ${
                opts.notice
                    ? ""
                    : `<form method="post" action="/vinauth/reset">
                <label class="vinauth-field"><span>Work email</span>
                    <input type="email" name="email" required placeholder="you@company.com" />
                </label>
                <button class="vinauth-btn" type="submit">Send reset link</button>
            </form>`
            }
            <p class="vinauth-alt"><a href="/vinauth/login">Back to sign in</a></p>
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
    return renderReset(res, result.envelope.shell);
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    // src/actions/vinauth/requestPasswordResetLink.ts owns the rate limit, the
    // token mint and the deliberately account-agnostic answer.
    const result = await requestPasswordResetLink(
        buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
    );
    if (result.ok) {
        // Identical response whether or not an account exists.
        return renderReset(res, { title: "Reset password", navActive: "/login", sessionUser: buildSessionUser(resolveSessionFromRequest(req)) }, {
            notice: String(result.data?.notice ?? RESET_REQUESTED_NOTICE),
        });
    }
    if (respondToPage(result, req, res)) return;
    if (result.kind !== "rerender") return;
    return renderReset(res, { title: "Reset password", navActive: "/login", sessionUser: buildSessionUser(resolveSessionFromRequest(req)) }, { error: result.message }, result.status);
}
