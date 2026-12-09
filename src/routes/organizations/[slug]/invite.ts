import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    getOrgWithMembership,
    requireOrgPermission,
    OrgPermissionError,
    ORG_ROLES,
} from "@/services/OrganizationService";
import { buildActionContext } from "@/actions/_express";
import { inviteOrgMember } from "@/actions/organizations/inviteOrgMember";
import { renderVinAuthPage, vinauthNotice } from "../../vinauth/_shell";
import { escapeHtml } from "@/utils/render";
import Configuration from "@/Configuration";

const errorStatus = (reason: OrgPermissionError["reason"]) =>
    reason === "no-session" ? 401 : reason === "not-found" ? 404 : 403;

const renderInvite = (
    session: ReturnType<typeof resolveSessionFromRequest>,
    res: Response,
    org: { slug: string; name: string },
    opts: {
        error?: string;
        inviteLink?: string;
        sent?: string;
        discordId?: string;
    } = {},
    status = 200,
) => {
    const csrf = createCsrfToken(session!.id);
    const roleOptions = ORG_ROLES.filter((r) => r !== "owner")
        .map((r) => `<option value="${r}"${r === "member" ? " selected" : ""}>${r}</option>`)
        .join("");
    const main = `
        <div class="vinauth-card">
            <p class="vinauth-eyebrow">${escapeHtml(org.name)}</p>
            <h1>Invite a member</h1>
            <p class="vinauth-sub">Invite by Discord user ID. They'll see a pending invitation under <strong>Account menu → Organizations</strong> and join with the role you choose, even if they haven't signed into VinDevs yet.</p>
            ${vinauthNotice(opts.error, "error")}
            ${opts.sent ? vinauthNotice(opts.sent, "ok") : ""}
            <form method="post" action="/organizations/${escapeHtml(org.slug)}/invite" style="margin-top:16px">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <input type="hidden" name="mode" value="discord" />
                <label class="vinauth-field"><span>Discord user ID</span>
                    <input name="discordId" required inputmode="numeric" placeholder="e.g. 990000000000000000" value="${escapeHtml(opts.discordId ?? "")}" />
                </label>
                <label class="vinauth-field"><span>Role</span>
                    <select name="role">${roleOptions}</select>
                </label>
                <button class="vinauth-btn" type="submit">Send invite</button>
            </form>

            <details style="margin-top:18px">
                <summary style="cursor:pointer;color:var(--text-muted,#a7b2c4);font-size:13px">Or create a shareable invite link</summary>
                <p class="vinauth-hint" style="margin-top:8px">Use a link when you don't have the person's Discord ID. Anyone with the link can join with the chosen role.</p>
                ${
                    opts.inviteLink
                        ? `${vinauthNotice("Link created, copy it now, it won't be shown again.", "ok")}<div class="vinauth-copy">${escapeHtml(opts.inviteLink)}</div>`
                        : ""
                }
                <form method="post" action="/organizations/${escapeHtml(org.slug)}/invite" style="margin-top:10px">
                    <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                    <input type="hidden" name="mode" value="link" />
                    <label class="vinauth-field"><span>Role</span>
                        <select name="role">${roleOptions}</select>
                    </label>
                    <button class="vinauth-btn vinauth-btn--ghost" type="submit">Create shareable link</button>
                </form>
            </details>
            <p class="vinauth-alt"><a href="/organizations/${escapeHtml(org.slug)}/members">Back to members</a></p>
        </div>`;
    res
        .status(status)
        .send(
            renderVinAuthPage({
                title: "Invite member",
                main,
                sessionUser: buildSessionUser(session),
                navActive: "/profile",
                csrfToken: csrf,
            }),
        );
};

const guard = async (req: Request, res: Response) => {
    const session = resolveSessionFromRequest(req);
    const slug = String(req.params.slug ?? "");
    if (!session) {
        res.redirect(`/login?redirect=/organizations/${encodeURIComponent(slug)}/invite`);
        return null;
    }
    const found = await getOrgWithMembership(slug, session.user.id);
    if (!found) {
        res.status(404).send("Organization not found");
        return null;
    }
    try {
        await requireOrgPermission(session, found.org.id, "org.members.manage");
    } catch (error) {
        if (error instanceof OrgPermissionError) {
            res.status(errorStatus(error.reason)).send(
                renderVinAuthPage({
                    title: "No access",
                    main: `<div class="vinauth-card"><h1>No access</h1>${vinauthNotice(
                        error.message,
                        "error",
                    )}</div>`,
                    sessionUser: buildSessionUser(session),
                    navActive: "/profile",
                }),
            );
            return null;
        }
        throw error;
    }
    return { session, org: found.org };
};

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const ctx = await guard(req, res);
    if (!ctx) return;
    renderInvite(ctx.session, res, ctx.org);
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    const slug = String(req.params.slug ?? "");
    if (!session) {
        return res.redirect(
            `/login?redirect=/organizations/${encodeURIComponent(slug)}/invite`,
        );
    }

    // src/actions/organizations/inviteOrgMember.ts owns the permission check,
    // the role clamp and both invite paths; /api/orgs/:slug/invite calls the
    // same action. Every outcome of this form is the form again, so none of
    // them is handled by the generic responder.
    const result = await inviteOrgMember(buildActionContext(req, session));
    const found = await getOrgWithMembership(slug, session.user.id);
    const org = found?.org;

    if (!result.ok && result.kind === "reject") {
        // Same answers the page's own guard gave before the port.
        if (result.status === 404) {
            return res.status(404).send("Organization not found");
        }
        return res.status(result.status).send(
            renderVinAuthPage({
                title: "No access",
                main: `<div class="vinauth-card"><h1>No access</h1>${vinauthNotice(
                    result.message,
                    "error",
                )}</div>`,
                sessionUser: buildSessionUser(session),
                navActive: "/profile",
            }),
        );
    }
    if (!org) return res.status(404).send("Organization not found");

    if (result.ok) {
        return renderInvite(session, res, org, {
            sent:
                typeof result.data?.sent === "string"
                    ? result.data.sent
                    : undefined,
            inviteLink:
                typeof result.data?.inviteLink === "string"
                    ? result.data.inviteLink
                    : undefined,
        });
    }
    if (result.kind !== "rerender") return;
    return renderInvite(
        session,
        res,
        org,
        {
            error: result.message,
            discordId:
                typeof result.values?.discordId === "string"
                    ? result.values.discordId
                    : undefined,
        },
        result.status,
    );
}
