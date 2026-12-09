import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import { load, ORGANIZATION_KINDS } from "@/views/vinauth/register";
import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import {
    applyActionEffects,
    buildAnonymousActionContext,
    respondToPage,
} from "@/actions/_express";
import { registerOrgAccount } from "@/actions/vinauth/registerOrgAccount";
import { renderVinAuthPage, vinauthNotice } from "./_shell";
import { escapeHtml } from "@/utils/render";

type FormValues = { orgName?: string; kind?: string; email?: string; rep?: string };

const renderRegister = (
    res: Response,
    shell: ViewShell,
    kinds: typeof ORGANIZATION_KINDS,
    opts: { error?: string; values?: FormValues } = {},
    status = 200,
) => {
    const v = opts.values ?? {};
    const kindOption = (value: string, label: string) =>
        `<option value="${value}"${v.kind === value ? " selected" : ""}>${label}</option>`;
    const main = `
        <div class="vinauth-card">
            <p class="vinauth-eyebrow">VinAuth - Business</p>
            <h1>Create an organization</h1>
            <p class="vinauth-sub">Register a business, agency, or studio account. You'll be the owner and can add teammates with roles and permissions.</p>
            ${vinauthNotice(opts.error, "error")}
            <form method="post" action="/vinauth/register">
                <label class="vinauth-field"><span>Organization name</span>
                    <input name="orgName" required maxlength="80" value="${escapeHtml(v.orgName ?? "")}" placeholder="Northstar Studios" />
                </label>
                <label class="vinauth-field"><span>Type</span>
                    <select name="kind">
                        ${kinds.map(({ value, label }) => kindOption(value, label)).join("\n                        ")}
                    </select>
                </label>
                <div class="vinauth-row">
                    <label class="vinauth-field"><span>Your name</span>
                        <input name="rep" maxlength="80" value="${escapeHtml(v.rep ?? "")}" placeholder="Representative" />
                    </label>
                    <label class="vinauth-field"><span>Work email</span>
                        <input type="email" name="email" required value="${escapeHtml(v.email ?? "")}" placeholder="you@company.com" />
                    </label>
                </div>
                <label class="vinauth-field"><span>Password</span>
                    <input type="password" name="password" autocomplete="new-password" required minlength="8" placeholder="At least 8 characters" />
                    <p class="vinauth-hint">Minimum 8 characters. Stored with per-account salted scrypt hashing.</p>
                </label>
                <button class="vinauth-btn vinauth-btn--gold" type="submit">Create organization</button>
            </form>
            <p class="vinauth-alt">Already have an account? <a href="/vinauth/login">Sign in</a></p>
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
    return renderRegister(res, result.envelope.shell, result.envelope.data.kinds);
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    // Validation, the rate limit, the credential write and the session now all
    // live in src/actions/vinauth/registerOrgAccount.ts, which
    // /api/vinauth/register calls too. This handler draws the two outcomes.
    const result = await registerOrgAccount(
        buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
    );

    if (result.ok) {
        applyActionEffects(result.effects, req, res);
        const verifyUrl = String(result.data?.verifyUrl ?? "");
        const orgName = String(result.data?.orgName ?? "");
        // Re-resolved after the cookie swap so the shell shows the new owner.
        const sessionUser = buildSessionUser(resolveSessionFromRequest(req));
        const main = `
        <div class="vinauth-card">
            <p class="vinauth-eyebrow">VinAuth - Business</p>
            <h1>Organization created</h1>
            <p class="vinauth-sub">You're signed in as the owner of <strong>${escapeHtml(
                orgName || "your organization",
            )}</strong>.</p>
            ${vinauthNotice(
                "Verify your email to finish setup. (Email delivery is being connected, use the link below for now.)",
                "info",
            )}
            <div class="vinauth-copy">${escapeHtml(verifyUrl)}</div>
            <div class="vinauth-inline" style="margin-top:16px">
                <a class="vinauth-btn" href="${escapeHtml(verifyUrl)}" style="width:auto;padding:11px 18px">Verify email</a>
                <a class="vinauth-btn vinauth-btn--ghost" href="/organizations" style="width:auto;padding:11px 18px">Go to dashboard</a>
            </div>
        </div>`;
        return res.status(result.status ?? 201).send(
            renderVinAuthPage({
                title: "Organization created",
                main,
                sessionUser,
                navActive: "/login",
            }),
        );
    }

    if (respondToPage(result, req, res)) return;
    if (result.kind !== "rerender") return;
    const values = (result.values ?? {}) as Partial<FormValues>;
    return renderRegister(
        res,
        {
            title: "Create an organization",
            navActive: "/login",
            sessionUser: buildSessionUser(resolveSessionFromRequest(req)),
        },
        ORGANIZATION_KINDS,
        { error: result.message, values },
        result.status,
    );
}
