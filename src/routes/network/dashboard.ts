// /network/dashboard, the operator's view of the communities they act for.
//
// Static segment, so it outranks the dynamic /network/:slug sibling.
//
// This page reads state; it does not edit it. Both gates are shown honestly
// and separately, because they answer different questions and a surface that
// blurs them is how "I have the role so why can't I do it" starts:
//
//   role         may this PERSON act for this community  (permissions.ts)
//   entitlements does this COMMUNITY's plan cover it     (entitlements.ts)
//
// noindex, nofollow: it is one operator's own state, and robots.txt disallows
// /network/dashboard so the two directives agree.

import type { Request, Response } from "express";

import { buildViewContext } from "@/views/_context";
import { load as loadNetworkDashboardView } from "@/views/network/dashboard";
import {
    NETWORK_ROLE_LABELS,
    NETWORK_RULES_VERSION,
    PARTNER_EVENT_SUPPORT_USD_PER_MONTH,
    TIER_LABELS,
    type NetworkFeature,
    type NetworkRole,
} from "@/services/GuildNetworkService";
import { escapeHtml, renderButton, renderPage } from "@/utils/render";

import {
    banner,
    empty,
    escapeAttr,
    formatDate,
    formatDateTime,
    formatMembers,
    memberChips,
    memberHref,
    networkStylesheet,
    section,
} from "./_shell";

/** What each Partner feature is, in the operator's words rather than the key. */
const FEATURE_LABELS: Record<NetworkFeature, string> = {
    "partner.dashboard": "Partner dashboard",
    "partner.enhancedProfile": "Enhanced directory listing",
    "partner.discoveryBoost": "Eligible for featured placement",
    "partner.analytics": "Contribution and marketplace reporting",
    "partner.agent": "A named VinDevs contact",
    "partner.staffRequests": "Staff network requests",
    "partner.eventSupport": "Event support and cross-Guild programs",
    "partner.topCreator": "Top Creator program eligibility",
    "partner.contributionRewards": "Contribution reward pool",
};

const ALL_FEATURES = Object.keys(FEATURE_LABELS) as NetworkFeature[];

const fact = (label: string, value: string) =>
    `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`;

export async function GET(req: Request, res: Response) {
    // Reads and both gates live in src/views/network/dashboard.ts.
    const view = await loadNetworkDashboardView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Network dashboard unavailable.");
    }
    const pageShell = view.envelope.shell;
    const { memberships, active, entitlements, permissions } =
        view.envelope.data;

    const shell = (body: string, title?: string) =>
        renderPage({
            ...pageShell,
            title: title ? `${title} - VinDevs` : pageShell.title,
            body: `${networkStylesheet}<div class="vn-page">${body}</div>`,
        });

    if (!memberships.length || !active || !entitlements) {
        return res.send(
            shell(`
                <header class="vn-hero">
                    <div>
                        <p class="vn-eyebrow">Guild &amp; Partner Network</p>
                        <h1 class="vn-hero__title">Network dashboard</h1>
                        <p class="vn-hero__body">
                            This is where a community's owner and admins manage its place in
                            the network.
                        </p>
                    </div>
                </header>
                ${section({
                    title: "You do not act for a community yet",
                    body: `
                        ${empty({
                            title: "Nothing to manage",
                            body: "Once a community you own or help run is accepted into the network, it appears here. If someone else applied on behalf of your community, ask them to add you as an admin.",
                        })}
                        <div class="vn-form__actions">
                            ${renderButton({
                                label: "Apply to join the network",
                                href: "/network/apply",
                                size: "sm",
                            })}
                            <a href="/network">Read how the network works</a>
                        </div>
                    `,
                })}
            `),
        );
    }

    const { member } = active;
    const role = active.role as NetworkRole;

    const switcher = memberships
        .map(
            (entry) => `
            <li>
                <a href="/network/dashboard?member=${encodeURIComponent(entry.member.id)}"${
                    entry.member.id === member.id ? ' aria-current="page"' : ""
                }>${escapeHtml(entry.member.name)}</a>
            </li>
        `,
        )
        .join("");

    // ---- Invite health -----------------------------------------------------
    const inviteBlock = `
        <dl class="vn-facts">
            ${fact(
                "Invite",
                `<a href="${escapeAttr(member.inviteUrl)}" rel="noopener nofollow" target="_blank">${escapeHtml(
                    member.inviteUrl,
                )}</a>`,
            )}
            ${fact("Last checked", formatDateTime(member.inviteCheckedAt))}
            ${fact(
                "Members when checked",
                formatMembers(member.inviteMemberCount) ?? "not reported",
            )}
        </dl>
        ${
            member.inviteValid
                ? ""
                : banner({
                      tone: "warning",
                      title: "Your join button is hidden",
                      body: "This invite did not resolve the last time we checked it, so the public listing does not show a Join button rather than publishing a dead link. Replace it with an invite that never expires and has no use limit.",
                  })
        }
    `;

    // ---- Plan state --------------------------------------------------------
    const planBlock =
        member.tier === "PARTNER"
            ? `
        <dl class="vn-facts">
            ${fact("Status", escapeHtml(entitlements.status))}
            ${fact(
                "Term ends",
                entitlements.expiresAt
                    ? formatDate(entitlements.expiresAt)
                    : "no term on file",
            )}
            ${fact(
                "In grace period",
                entitlements.inGrace
                    ? `Yes, until ${formatDate(entitlements.graceEndsAt)}`
                    : "No",
            )}
            ${fact(
                "Event support",
                entitlements.eventSupportUsd > 0
                    ? `Up to $${PARTNER_EVENT_SUPPORT_USD_PER_MONTH} a month`
                    : "Not active",
            )}
        </dl>
        <p class="vn-form__note">
            Event support is an allowance against approved event costs, prizes, creator
            rewards, promotional material. It is not a cash rebate, it does not roll over,
            and it is not paid out. Each use is approved before it is spent.
        </p>
    `
            : `
        <article class="vn-card">
            <h3 class="vn-card__title">Partner status is applied for, not bought</h3>
            <p class="vn-card__detail">
                A community is assessed first and invited to subscribe only if it qualifies.
                You are never charged to be reviewed, and paying does not change the outcome
                of a review.
            </p>
            <div class="vn-form__actions">
                ${renderButton({
                    label: "Apply for Partner qualification",
                    href: "/network/apply?kind=partner",
                    tone: "secondary",
                    size: "sm",
                })}
            </div>
        </article>
    `;

    // ---- What the plan covers ---------------------------------------------
    const featureBlock =
        member.tier === "PARTNER"
            ? `
        <ul class="vn-tier__list">
            ${ALL_FEATURES.map(
                (feature) =>
                    `<li>${escapeHtml(FEATURE_LABELS[feature])}, ${
                        entitlements.features.has(feature) ? "on" : "off"
                    }</li>`,
            ).join("")}
        </ul>
    `
            : `
        <p class="vn-section__lede">
            Guild membership covers your listing, discovery and marketplace participation.
            Partner infrastructure is a separate subscription.
        </p>
        <div class="vn-form__actions">
            <a href="/network">See what Partner status includes</a>
        </div>
    `;

    const rulesOutOfDate =
        (member.networkRulesVersion ?? "") !== NETWORK_RULES_VERSION;

    const body = `
        <header class="vn-hero">
            <div>
                <p class="vn-eyebrow">Guild &amp; Partner Network</p>
                <h1 class="vn-hero__title">${escapeHtml(member.name)}</h1>
                <div class="vn-entry__chips">${memberChips(member)}</div>
                <p class="vn-hero__body">
                    You act for this community as
                    ${escapeHtml(NETWORK_ROLE_LABELS[role] ?? "Member")}.
                </p>
                <div class="vn-hero__actions">
                    ${renderButton({
                        label: "View public listing",
                        href: memberHref(member),
                        tone: "secondary",
                        size: "sm",
                    })}
                </div>
            </div>
            <aside class="vn-shape">
                <h2 class="vn-shape__title">What your role allows</h2>
                <ul class="vn-tier__list">
                    ${
                        permissions.length
                            ? permissions
                                  .map(
                                      (permission) =>
                                          `<li>${escapeHtml(permission)}</li>`,
                                  )
                                  .join("")
                            : "<li>Read-only.</li>"
                    }
                </ul>
                <p class="vn-shape__note">
                    Your role decides what you may do. Your community's tier decides what is
                    available to do it with. Both have to allow an action.
                </p>
            </aside>
        </header>

        ${
            member.status === "SUSPENDED"
                ? banner({
                      tone: "error",
                      title: "This community is suspended",
                      body:
                          member.suspendedReason ??
                          "It is hidden from the directory and holds no Partner features while a moderation decision stands.",
                  })
                : ""
        }

        ${
            rulesOutOfDate
                ? banner({
                      tone: "warning",
                      title: "The network rules have changed",
                      body: `This community accepted version ${
                          member.networkRulesVersion ?? "an earlier version"
                      }; the current version is ${NETWORK_RULES_VERSION}. You will be asked to read and accept the change, an old acceptance is not treated as agreement to new text.`,
                  })
                : ""
        }

        <div class="vn-dash">
            <aside class="vn-dash__aside">
                <h2 class="vn-card__title">Your communities</h2>
                <ul class="vn-switcher">${switcher}</ul>
            </aside>

            <div class="vn-dash__main">
                ${section({
                    title: "Discord invite",
                    lede: "The directory links to this. It is re-checked periodically, because invites expire and get revoked.",
                    body: inviteBlock,
                })}

                ${section({
                    title:
                        member.tier === "PARTNER"
                            ? "Partner subscription"
                            : `${TIER_LABELS[member.tier]} membership`,
                    body: planBlock,
                })}

                ${section({
                    title: "What your tier covers",
                    body: featureBlock,
                })}

                ${section({
                    title: "Listing",
                    lede: "Editing your public listing from here is next. For now, changes go through your application contact.",
                    body: `
                        <dl class="vn-facts">
                            ${fact("Public URL", `<a href="${escapeAttr(memberHref(member))}">${escapeHtml(memberHref(member))}</a>`)}
                            ${fact("Tagline", escapeHtml(member.tagline ?? "not set"))}
                            ${fact(
                                "Focus areas",
                                member.focusAreas.length
                                    ? escapeHtml(member.focusAreas.join(", "))
                                    : "not set",
                            )}
                            ${fact("In the network since", formatDate(member.createdAt))}
                        </dl>
                    `,
                })}
            </div>
        </div>
    `;

    return res.send(shell(body));
}
