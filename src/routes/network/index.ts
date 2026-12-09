// /network, the public landing page for the Guild & Partner Network.
//
// Read is public. Nothing on this page asks for a session; the only thing that
// needs an account is the application itself, and that gate lives on
// /network/apply's POST. An anonymous visitor sees the whole program: the
// rules, the standards, the price posture and the live directory counts.
//
// Everything factual here comes from the service. The rules, the commitments
// and the Partner standards are rendered from definitions.ts rather than
// retyped, so the landing page can never describe a program that differs from
// the one the application form binds a community to. The counts come from
// countDirectory(); if the network is empty, this page says so instead of
// printing zeros dressed up as traction.
//
// There is no plans.ts in GuildNetworkService, no price constant exists, so
// the Partner tier states that it is priced after review. Inventing a number
// here would be inventing a commercial term.

import type { Request, Response } from "express";

import {
    NETWORK_COMMITMENTS,
    NETWORK_RULES,
    PARTNER_EVENT_SUPPORT_USD_PER_MONTH,
    PARTNER_GRACE_DAYS,
    PARTNER_STANDARDS,
} from "@/services/GuildNetworkService";
import { escapeHtml, renderButton, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import {
    load as loadNetworkView,
    type NetworkDirectoryCounts,
} from "@/views/network/index";

import { banner, empty, page, section } from "./_shell";

/** The pieces of VinDevs a participating community plugs into. */
const NETWORK_NODES = [
    "Marketplace",
    "Protected deals",
    "Events",
    "Staff network",
    "Creator programs",
    "Directory",
];

/**
 * The central rule of the program, as two lists.
 *
 * The right-hand column is the load-bearing one: every item in it is enforced
 * somewhere in the service (verification is superuser-only, qualification is
 * checked before a term can be applied, entitlements resolve no staff access),
 * so this is documentation of behaviour rather than a promise.
 */
const MONEY_BUYS = [
    "Better tooling for running a community",
    "Access to VinDevs infrastructure",
    "Event programs and support",
    "Management features for your leadership team",
    "Analytics on your own community",
    "Staff resources and a named VinDevs contact",
    "Marketplace capabilities",
    "Operational support",
];

const MONEY_CANNOT_BUY = [
    "Verification, which only a VinDevs Administrator sets",
    "Reputation, which a community earns",
    "Safety claims about your members",
    "Guaranteed recommendations or placement",
    "Immunity from moderation",
    "Qualification, which review decides first",
];

const GUILD_INCLUDES = [
    "A public listing in the network directory",
    "Discovery across VinDevs surfaces",
    "Marketplace participation",
    "Eligibility for verification, which is never sold",
    "No cost and no term",
];

const PARTNER_INCLUDES = [
    "Everything a Guild has",
    "The Partner dashboard",
    "Enhanced directory presence: ordering and a richer listing, never exclusivity",
    "Eligibility for featured placement in discovery, which is never guaranteed",
    "Contribution and marketplace analytics for your community",
    "A named VinDevs contact and the escalation form that reaches them",
    "The staff-network request form, which is a request form and not staff access",
    `Event support, with a monthly allowance of up to $${PARTNER_EVENT_SUPPORT_USD_PER_MONTH} against approved event costs`,
    "Top Creator eligibility and contribution reward participation for your members",
    `A lapsed term keeps features on for ${PARTNER_GRACE_DAYS} days before anything switches off`,
];

/** Apply → Review → Qualify → Subscribe → Activate, in that order and no other. */
const JOIN_SEQUENCE: Array<{ step: string; detail: string }> = [
    {
        step: "Apply",
        detail: "Send the form with a working Discord invitation, a link to your rules, and how the community is moderated.",
    },
    {
        step: "Review",
        detail: "A VinDevs superuser reads the application. Not a department, not a rank, and not other communities in the network.",
    },
    {
        step: "Qualify",
        detail: "Guild is assessed on legitimacy and safety. Partner is assessed against the published standards. A community that is not there yet is offered Guild membership rather than turned away.",
    },
    {
        step: "Subscribe",
        detail: "Only after a Partner application is approved. A term cannot be applied to a community that review has not already moved to the Partner tier.",
    },
    {
        step: "Activate",
        detail: "The listing goes live in the directory and Partner infrastructure switches on for the term.",
    },
];

const listItems = (entries: string[]) =>
    entries.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("");

const renderShape = () => `
    <aside class="vn-shape">
        <h2 class="vn-shape__title">What the network connects</h2>
        <ul class="vn-shape__grid">
            ${NETWORK_NODES.map(
                (node) =>
                    `<li class="vn-shape__node">${escapeHtml(node)}</li>`,
            ).join("")}
            <li class="vn-shape__node vn-shape__node--hub">VinDevs infrastructure</li>
        </ul>
        <p class="vn-shape__note">
            Each community keeps its own server, branding, leadership and internal
            rules. VinDevs operates what sits between them and does not own or run a
            participating community.
        </p>
    </aside>
`;

const renderGuardrail = () => `
    <div class="vn-guardrail">
        <div class="vn-guardrail__col">
            <h3>Money can buy</h3>
            <ul>${listItems(MONEY_BUYS)}</ul>
        </div>
        <div class="vn-guardrail__col">
            <h3>Money cannot buy</h3>
            <ul>${listItems(MONEY_CANNOT_BUY)}</ul>
        </div>
    </div>
`;

const renderTiers = () => `
    <div class="vn-tiers">
        <article class="vn-tier vn-tier--free">
            <h3 class="vn-tier__name">Guild</h3>
            <p class="vn-tier__price">Free</p>
            <p class="vn-tier__claim">
                A recognised community participating in the network. It is a statement
                about participation, not about quality.
            </p>
            <ul class="vn-tier__list">${listItems(GUILD_INCLUDES)}</ul>
            <div class="vn-tier__foot">
                ${renderButton({
                    label: "Apply as a Guild",
                    href: "/network/apply",
                    tone: "secondary",
                })}
            </div>
        </article>

        <article class="vn-tier vn-tier--paid">
            <h3 class="vn-tier__name">Partner</h3>
            <p class="vn-tier__price">Priced per community after review</p>
            <p class="vn-tier__claim">
                A community that qualified on review and subscribes to Partner
                infrastructure. Qualification comes first, and the assessment costs
                nothing.
            </p>
            <ul class="vn-tier__list">${listItems(PARTNER_INCLUDES)}</ul>
            <div class="vn-tier__foot">
                ${renderButton({
                    label: "Apply for Partner qualification",
                    href: "/network/apply?kind=partner",
                })}
            </div>
        </article>
    </div>
`;

const renderStandards = () => `
    <div class="vn-grid">
        ${PARTNER_STANDARDS.map(
            (standard) => `
            <article class="vn-card">
                <h3 class="vn-card__title">${escapeHtml(standard.title)}</h3>
                <p class="vn-card__detail">${escapeHtml(standard.detail)}</p>
            </article>
        `,
        ).join("")}
    </div>
`;

const renderRules = () => `
    <ol class="vn-rules">
        ${NETWORK_RULES.map(
            (rule) => `
            <li class="vn-rule">
                <span class="vn-rule__index" aria-hidden="true"></span>
                <div>
                    <h3 class="vn-rule__title">${escapeHtml(rule.title)}</h3>
                    <p class="vn-rule__detail">${escapeHtml(rule.detail)}</p>
                </div>
            </li>
        `,
        ).join("")}
    </ol>
`;

const renderCommitments = () => `
    <div class="vn-grid vn-grid--wide">
        ${NETWORK_COMMITMENTS.map(
            (entry) => `
            <article class="vn-card">
                <h3 class="vn-card__title">${escapeHtml(entry.title)}</h3>
                <p class="vn-card__detail">${escapeHtml(entry.detail)}</p>
            </article>
        `,
        ).join("")}
    </div>
`;

const renderSequence = () => `
    <dl class="vn-facts">
        ${JOIN_SEQUENCE.map(
            (entry) =>
                `<dt>${escapeHtml(entry.step)}</dt><dd>${escapeHtml(entry.detail)}</dd>`,
        ).join("")}
    </dl>
    ${banner({
        title: "A community is never charged to be assessed",
        body: "Review is free at both tiers and is carried out by a VinDevs superuser. Payment is a separate step a qualified community takes afterwards, and it buys infrastructure only.",
    })}
`;

/**
 * Live directory counts.
 *
 * `countDirectory` groups ACTIVE listings by tier. An empty network renders an
 * empty state rather than three zeros, and a failed count renders an honest
 * "not available", a statistic this page cannot stand behind is not printed.
 */
const renderCounts = (directory: NetworkDirectoryCounts) => {
    if (!directory.available) {
        return empty({
            title: "Directory counts are not available right now",
            body: "The directory itself is still open, and it lists every community currently active in the network.",
        });
    }

    const { guilds, partners, total } = directory;

    if (directory.empty) {
        return empty({
            title: "The network is opening",
            body: "No community is listed yet. Applications are open, and this page will show the real count as soon as there is one.",
        });
    }

    const metric = (value: number, label: string) => `
        <div class="vn-metric">
            <p class="vn-metric__value">${escapeHtml(value.toLocaleString("en-GB"))}</p>
            <p class="vn-metric__label">${escapeHtml(label)}</p>
        </div>
    `;

    return `
        <div class="vn-metrics">
            ${metric(total, "Communities in the network")}
            ${metric(guilds, "Guilds")}
            ${metric(partners, "Partners")}
        </div>
    `;
};

export async function GET(req: Request, res: Response) {
    // Every read on this page is in the view model now; see
    // src/views/network/index.ts. This handler is presentation only.
    const result = await loadNetworkView(buildViewContext(req));
    if (result.kind !== "view") {
        // /network's loader has no gate and no redirect, so this is
        // unreachable today. It stays because the next loader to gain one
        // should not have to remember to add it.
        if (result.kind === "redirect") {
            return res.redirect(result.status ?? 302, result.location);
        }
        return res.status(result.status).send(result.message);
    }
    const { shell, data } = result.envelope;

    const body = `${page(`
        <header class="vn-hero">
            <div>
                <p class="vn-eyebrow">Guild &amp; Partner Network</p>
                <h1 class="vn-hero__title">A network of independent Roblox communities</h1>
                <p class="vn-hero__body">
                    Independent Roblox development communities join one network and share
                    the infrastructure VinDevs runs between them: a directory, a
                    marketplace, protected deals, events and creator programs. Joining
                    does not merge anything. Your server, your leadership and your rules
                    stay yours.
                </p>
                <div class="vn-hero__actions">
                    ${renderButton({
                        label: "Apply to join",
                        href: "/network/apply",
                    })}
                    ${renderButton({
                        label: "Browse the directory",
                        href: "/network/directory",
                        tone: "ghost",
                    })}
                </div>
                <ul class="vn-hero__facts">
                    <li>Guild membership is free.</li>
                    <li>Partner status is reviewed before it is sold.</li>
                    <li>Verification is never bought.</li>
                </ul>
            </div>
            ${renderShape()}
        </header>

        ${section({
            id: "money",
            title: "What money buys here",
            lede: "Partner is a subscription to infrastructure. It is not a status upgrade, and nothing moves from the right column to the left.",
            body: renderGuardrail(),
        })}

        ${section({
            title: "Two ways to participate",
            lede: "Guild is the way in. Partner sits on top of it and is only available to a community that review has already qualified.",
            body: renderTiers(),
        })}

        ${section({
            title: "The network today",
            lede: "Active listings, counted live. Nothing here is projected or rounded up.",
            actions: `<a href="/network/directory">Open the directory</a>`,
            body: renderCounts(data.directory),
        })}

        ${section({
            title: "What Partner review assesses",
            lede: "Published so a community can read the bar before paying anything.",
            body: renderStandards(),
        })}

        ${section({
            title: "The network rules",
            // section() escapes the lede, so the version goes in raw.
            lede: `The conditions of association: how a participating community behaves toward the network and its members. Version ${data.rulesVersion}.`,
            body: renderRules(),
        })}

        ${section({
            title: "What VinDevs commits to",
            lede: "A rules section that only binds one side is a terms-of-service page, not a network agreement.",
            body: renderCommitments(),
        })}

        ${section({
            id: "how-to-join",
            title: "How a community joins",
            lede: "Five steps, in this order. The paid step is fourth for a reason.",
            actions: renderButton({
                label: "Start an application",
                href: "/network/apply",
                size: "sm",
            }),
            body: renderSequence(),
        })}
    `)}`;

    return res.send(renderPage({ ...shell, body }));
}
