// /network/directory, the public list of communities in the network.
//
// STATIC segment, so the lazy file router registers it ahead of the dynamic
// /network/:slug sibling (compareRoutePriority sorts by static segment count
// first). That is the whole reason this is its own file rather than a branch
// inside the slug route. "directory" is also in members.ts's RESERVED_SLUGS,
// so no listing can ever be allocated a slug that would shadow this page.
//
// Read is public. An anonymous visitor sees the entire directory; there is no
// write on this page, so there is nothing here to ask anyone to sign in for.
//
// Filtering happens on the server against the query string and the form is a
// plain method="get", so it works with JavaScript switched off. network.js is
// deliberately not loaded, it carries the apply form's invite check and the
// review console's actions, and has nothing to add here.
//
// What this page must never do is imply a ranking of quality. listDirectory
// orders Partners first because enhanced presence is part of what a Partner
// subscription pays for; presence itself is not for sale, and the aside says
// so in as many words.

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load, type NetworkDirectoryData } from "@/views/network/directory";
import {
    escapeHtml,
    renderButton,
    renderPage,
} from "@/utils/render";

import {
    empty,
    escapeAttr,
    formatDate,
    formatMembers,
    initials,
    memberChips,
    memberHref,
    page,
    section,
} from "./_shell";

const entry = (member: NetworkDirectoryData["members"][number]) => {
    // Every line here is a fact the record actually holds. A community with no
    // reported member count, no focus areas and no tagline renders as a name,
    // its chips and the date it joined, which is honest, and is the whole
    // point. Nothing is padded out.
    const facts = [
        formatMembers(member.inviteMemberCount),
        ...member.focusAreas,
        `Joined ${formatDate(member.createdAt)}`,
    ].filter((value): value is string => Boolean(value));

    const mark = member.logoUrl
        ? `<span class="vn-entry__mark"><img src="${escapeAttr(
              member.logoUrl,
          )}" alt="" loading="lazy" /></span>`
        : `<span class="vn-entry__mark">${escapeHtml(initials(member.name))}</span>`;

    return `
        <article class="vn-entry">
            <div class="vn-entry__head">
                ${mark}
                <div>
                    <h3 class="vn-entry__name">
                        <a href="${escapeAttr(memberHref(member))}">${escapeHtml(
                            member.name,
                        )}</a>
                    </h3>
                    <div class="vn-entry__chips">${memberChips(member)}</div>
                </div>
            </div>
            ${
                member.tagline
                    ? `<p class="vn-entry__tagline">${escapeHtml(member.tagline)}</p>`
                    : ""
            }
            <ul class="vn-entry__meta">
                ${facts.map((value) => `<li>${escapeHtml(value)}</li>`).join("")}
            </ul>
        </article>
    `;
};

const filterForm = (input: Pick<NetworkDirectoryData, "query" | "tierKey" | "filtered" | "filters" | "queryLimit">) => `
    <form class="vn-form__actions" method="get" action="/network/directory" role="search">
        <div class="vn-field">
            <label class="vn-field__label" for="dir-q">Search</label>
            <input
                id="dir-q"
                name="q"
                type="text"
                value="${escapeAttr(input.query)}"
                maxlength="${input.queryLimit}"
                placeholder="Name or focus"
            />
        </div>
        <div class="vn-field">
            <label class="vn-field__label" for="dir-tier">Show</label>
            <select id="dir-tier" name="tier">
                ${input.filters.map(
                    (option) =>
                        `<option value="${escapeAttr(option.key)}"${
                            option.key === input.tierKey ? " selected" : ""
                        }>${escapeHtml(option.label)}</option>`,
                ).join("")}
            </select>
        </div>
        ${renderButton({ label: "Search", type: "submit", tone: "secondary", size: "sm" })}
        ${
            input.filtered
                ? renderButton({
                      label: "Clear filters",
                      href: "/network/directory",
                      tone: "ghost",
                      size: "sm",
                  })
                : ""
        }
    </form>
`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;
    const { members, filtered, tierLabels } = data;

    const noun = members.length === 1 ? "community" : "communities";
    const countLine = filtered
        ? `Showing ${members.length} ${noun} matching this filter.`
        : `Showing ${members.length} ${noun}.`;

    const list = members.length
        ? `
            <p class="vn-form__note">${escapeHtml(countLine)}</p>
            <div class="vn-directory">${members.map(entry).join("")}</div>
          `
        : filtered
          ? empty({
                title: "Nothing matches that filter",
                body: "No listed community matches this search. Clear the filters to see every community in the network.",
            })
          : empty({
                title: "The directory is empty",
                body: "No community has joined the network yet. Applications are read by a VinDevs superuser, and an approved community is listed here.",
            });

    const body = page(`
        <header class="vn-hero">
            <div>
                <p class="vn-eyebrow">Guild &amp; Partner Network</p>
                <h1 class="vn-hero__title">Community directory</h1>
                <p class="vn-hero__body">
                    The communities participating in the network. Each one is independent:
                    it keeps its own owners, staff, branding and internal rules.
                </p>
                <div class="vn-hero__actions">
                    ${renderButton({
                        label: "Apply to join the network",
                        href: "/network/apply",
                        tone: "secondary",
                    })}
                </div>
            </div>
            <aside class="vn-shape">
                <h2 class="vn-shape__title">What the marks mean</h2>
                <ul class="vn-tier__list">
                    <li>
                        <strong>${escapeHtml(tierLabels.GUILD)}.</strong> Participates in
                        the network. Free, and not a statement about quality.
                    </li>
                    <li>
                        <strong>Verified.</strong> VinDevs has checked the organization and
                        the people leading it. It is set by a superuser and is never sold.
                    </li>
                    <li>
                        <strong>${escapeHtml(tierLabels.PARTNER)}.</strong> Qualified on
                        review, and subscribes to Partner infrastructure.
                    </li>
                </ul>
                <p class="vn-shape__note">
                    Partners are ordered first in this list. Ordering is the only thing a
                    subscription changes here, being listed at all is not for sale.
                </p>
            </aside>
        </header>

        ${section({
            title: "Communities in the network",
            lede: "A listing means the community participates in the network. It is not a VinDevs endorsement of that community, its members, or the work they produce.",
            body: `
                ${filterForm(data)}
                ${list}
            `,
        })}
    `);

    return res.send(
        renderPage({ ...shell, body }),
    );
}
