import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { buildViewContext } from "@/views/_context";
import {
    findOwnedWorkroom,
    load as loadNewOrgView,
    paidOnlyLabels,
} from "@/views/organizations/new";
import {
    CREATE_ORG_WORKROOM_HELD,
    createOrg,
} from "@/actions/organizations/createOrg";
import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    TIER_LABELS,
    WORKROOM_ACTIVITY_DAYS,
    WORKROOM_SEAT_LIMIT,
} from "@/services/OrganizationService";
import {
    ORG_KINDS,
    ORG_KIND_LABELS,
} from "@/services/OrganizationService/organizations";
import { renderPage, escapeHtml } from "@/utils/render";
import { ORG_ASSET_VERSION, ORG_ICONS } from "./_shell";
import { orgPageHead, orgSection } from "./_ui";

/**
 * Create an organization.
 *
 * Everything created here lands on the free Workroom tier, createOrganization
 * is the only place an Organization row is born and it never mints a paid one,
 * so the page has to say what that tier actually is. The copy it replaced
 * promised "the marketplace, protected deals, and your knowledge graph" unlock
 * immediately, which is exactly the set of features the free tier does not hold.
 */

/** What needs the paid plan, read from the entitlement resolver rather than
 *  typed out, so this page cannot drift from what the gates enforce. Rows the
 *  pricing page marks as non-selling-points drop out: billing is open to a free
 *  Workroom (that is how a plan is bought) and no verification application
 *  exists, so neither is something the plan withholds. */
const page = (opts: {
    res: Response;
    req: Request;
    title?: string;
    main: string;
    csrf?: string;
    status?: number;
}) => {
    const sessionUser = buildSessionUser(resolveSessionFromRequest(opts.req));
    opts.res.status(opts.status ?? 200).send(
        renderPage({
            title: opts.title ?? "Create an organization",
            description: `Start a free ${TIER_LABELS.workroom} for up to ${WORKROOM_SEAT_LIMIT} people, and see what the ${TIER_LABELS.organization} plan adds.`,
            navActive: "/organizations",
            bodyClassName: "org-hq-page",
            sessionUser,
            csrfToken: opts.csrf,
            // The org surface's own stylesheet, minus the section rail: there is
            // no organization to navigate yet.
            body: `
                <link rel="stylesheet" href="/ux/org-hq.css?v=${ORG_ASSET_VERSION}" />
                <div class="org-hq">
                    <div class="hq-main">${opts.main}</div>
                </div>`,
        }),
    );
};

const renderForm = (
    req: Request,
    res: Response,
    sessionId: string,
    opts: { error?: string; values?: { orgName?: string; kind?: string } } = {},
    status = 200,
) => {
    const v = opts.values ?? {};
    const csrf = createCsrfToken(sessionId);
    const selectedKind =
        v.kind && (ORG_KINDS as string[]).includes(v.kind) ? v.kind : "studio";
    const kindOptions = ORG_KINDS.map(
        (value) =>
            `<option value="${value}"${selectedKind === value ? " selected" : ""}>${escapeHtml(
                ORG_KIND_LABELS[value],
            )}</option>`,
    ).join("");

    const error = opts.error
        ? `<div class="org-note org-note--warn" role="alert">${escapeHtml(opts.error)}</div>`
        : "";

    const form = orgSection({
        title: `Name your ${TIER_LABELS.workroom}`,
        icon: "overview",
        body: `
            ${error}
            <form method="post" action="/organizations/new">
                <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
                <label class="org-field"><span>Organization name</span>
                    <input class="org-input" name="orgName" required maxlength="80" value="${escapeHtml(v.orgName ?? "")}" placeholder="Northstar Studios" autofocus />
                </label>
                <label class="org-field"><span>Type</span>
                    <select class="org-select" name="kind">${kindOptions}</select>
                </label>
                <p class="org-field__hint">The name is what members, clients and invitations see. The type is a collaborative identity, not a legal classification, it only changes how the organization is presented. Both can be changed later.</p>
                <button class="org-btn org-btn--gold" type="submit" style="margin-top:16px">${ORG_ICONS.plus}Create ${escapeHtml(TIER_LABELS.workroom)}</button>
                <p class="org-plan__terms">You become the owner. Nothing is charged and no payment details are asked for.</p>
            </form>`,
    });

    const included = orgSection({
        title: `What a free ${TIER_LABELS.workroom} is`,
        icon: "members",
        body: `
            <div class="org-billing__state">
                <p class="org-billing__renewal">A ${escapeHtml(TIER_LABELS.workroom)} is the free tier, and it stays free. It is a real place to work, not a trial.</p>
                <ul class="org-plan__list">
                    <li>Up to ${WORKROOM_SEAT_LIMIT} people, the owner included</li>
                    <li>Projects, workspaces, documents and boards</li>
                    <li>Members, roles and per-person permissions</li>
                    <li>${WORKROOM_ACTIVITY_DAYS} days of activity history and live presence</li>
                </ul>
                <div class="org-note">
                    <div class="org-toggle__label">What needs the ${escapeHtml(TIER_LABELS.organization)} plan</div>
                    <div class="org-permgrid" role="list" style="margin:8px 0">${paidOnlyLabels()
                        .map(
                            (label) =>
                                `<div class="org-permline" role="listitem">${escapeHtml(label)}</div>`,
                        )
                        .join("")}</div>
                    <div class="org-toggle__hint">None of it is switched on by creating a ${escapeHtml(TIER_LABELS.workroom)}. <a href="/organizations/plans">Compare the two tiers</a>.</div>
                </div>
            </div>`,
    });

    page({
        req,
        res,
        status,
        csrf,
        main: `
            ${orgPageHead({
                eyebrow: `Starts as a free ${TIER_LABELS.workroom}, and stays one until you buy a plan`,
                title: "Create an organization",
            })}
            <div class="org-home-grid">${form}${included}</div>`,
    });
};

/**
 * The one-free-Workroom ceiling, explained rather than thrown.
 *
 * createOrganization enforces it; this is only how it reads. A 402 is the
 * honest status: the request is well-formed and the account is in good
 * standing, what is missing is a paid plan.
 */
const renderWorkroomHeld = (
    req: Request,
    res: Response,
    workroom: { slug: string; name: string } | null,
) => {
    const links = workroom
        ? `<a class="org-action" href="/organizations/${encodeURIComponent(workroom.slug)}">${ORG_ICONS.overview}Open ${escapeHtml(workroom.name)}</a>
           <a class="org-action" href="/organizations/${encodeURIComponent(workroom.slug)}/billing">${ORG_ICONS.billing}Upgrade ${escapeHtml(workroom.name)}</a>
           <a class="org-action" href="/organizations/plans">${ORG_ICONS.listings}Compare the two tiers</a>`
        : `<a class="org-action" href="/organizations">${ORG_ICONS.overview}Your organizations</a>
           <a class="org-action" href="/organizations/plans">${ORG_ICONS.listings}Compare the two tiers</a>`;

    page({
        req,
        res,
        status: 402,
        title: `You already have a ${TIER_LABELS.workroom}`,
        main: `
            ${orgPageHead({
                eyebrow: `One free ${TIER_LABELS.workroom} per person`,
                title: `You already have a ${TIER_LABELS.workroom}`,
            })}
            ${orgSection({
                title: workroom ? workroom.name : `Your ${TIER_LABELS.workroom}`,
                icon: "overview",
                body: `
                    <div class="org-billing__state">
                        <p class="org-billing__renewal">Every account gets one free ${escapeHtml(TIER_LABELS.workroom)}, and you are using yours${
                            workroom ? ` on ${escapeHtml(workroom.name)}` : ""
                        }. Upgrading it to an ${escapeHtml(TIER_LABELS.organization)} frees the slot, so you can start another free one afterwards.</p>
                        <div class="org-actions">${links}</div>
                    </div>`,
            })}`,
    });
};

/** The active free Workroom this person owns, if any. The service decides
 *  whether another may be created; this only names the one already held. */
export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    // Reads live in src/views/organizations/new.ts, including the rule that an
    // account may own exactly one free Workroom.
    const result = await loadNewOrgView(buildViewContext(req));
    if (result.kind === "redirect") {
        return res.redirect(result.status ?? 302, result.location);
    }
    if (result.kind !== "view") {
        return res.status(result.status).send(result.message);
    }
    const { held } = result.envelope.data;
    if (held) return renderWorkroomHeld(req, res, held);
    const session = resolveSessionFromRequest(req);
    if (!session) return res.redirect("/login?redirect=/organizations/new");
    renderForm(req, res, session.id);
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.redirect("/login?redirect=/organizations/new");

    // src/actions/organizations/createOrg.ts owns validation, the tier ceiling
    // and the session switch; /api/orgs/create calls the same action.
    const result = await createOrg(buildActionContext(req, session));
    if (respondToPage(result, req, res)) return;
    if (result.ok || result.kind !== "rerender") return;

    if (result.variant === CREATE_ORG_WORKROOM_HELD) {
        // Not a validation error: the account already owns a free Workroom, so
        // the answer is that org's own page, not the form again.
        return renderWorkroomHeld(
            req,
            res,
            await findOwnedWorkroom(session.user.id),
        );
    }
    return renderForm(
        req,
        res,
        session.id,
        {
            error: result.message,
            values: {
                orgName: String(result.values?.orgName ?? ""),
                kind: String(result.values?.kind ?? "business"),
            },
        },
        result.status,
    );
}
