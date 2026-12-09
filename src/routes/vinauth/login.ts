import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import { load } from "@/views/vinauth/login";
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
    safeVinAuthRedirect,
    signInWithOrgCredentials,
} from "@/actions/vinauth/signInWithOrgCredentials";
import { renderVinAuthPage, vinauthNotice } from "./_shell";
import { escapeHtml } from "@/utils/render";

const renderLogin = (
    res: Response,
    shell: ViewShell,
    redirect: string,
    opts: { error?: string; notice?: string; email?: string } = {},
    status = 200,
) => {
    const main = `
        <div class="vinauth-card">
            <p class="vinauth-eyebrow">VinAuth - Business</p>
            <h1>Sign in to your organization</h1>
            <p class="vinauth-sub">Use your organization email and password. Personal Discord/Google/GitHub sign-in lives on the <a href="/login">main login</a>.</p>
            ${vinauthNotice(opts.error, "error")}
            ${vinauthNotice(opts.notice, "info")}
            <form method="post" action="/vinauth/login">
                <input type="hidden" name="redirect" value="${escapeHtml(redirect)}" />
                <label class="vinauth-field"><span>Work email</span>
                    <input type="email" name="email" autocomplete="email" required value="${escapeHtml(opts.email ?? "")}" placeholder="you@company.com" />
                </label>
                <label class="vinauth-field"><span>Password</span>
                    <input type="password" name="password" autocomplete="current-password" required placeholder="••••••••" />
                </label>
                <button class="vinauth-btn" type="submit">Sign in</button>
            </form>
            <p class="vinauth-alt"><a href="/vinauth/reset">Forgot password?</a></p>
            <p class="vinauth-alt">New here? <a href="/vinauth/register">Create an organization</a></p>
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
    return renderLogin(res, result.envelope.shell, result.envelope.data.redirect, result.envelope.data);
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    // Everything this used to decide now lives in
    // src/actions/vinauth/signInWithOrgCredentials.ts, which /api/vinauth/login
    // also calls. This handler only knows how to draw the form again.
    const result = await signInWithOrgCredentials(
        buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
    );
    if (respondToPage(result, req, res)) return;
    if (result.ok || result.kind !== "rerender") return;
    return renderLogin(
        res, { title: "Organization sign in", navActive: "/login", sessionUser: buildSessionUser(resolveSessionFromRequest(req)) },
        safeVinAuthRedirect(req.query.redirect),
        {
            error: result.message,
            email:
                typeof result.values?.email === "string"
                    ? result.values.email
                    : undefined,
        },
        result.status,
    );
}
