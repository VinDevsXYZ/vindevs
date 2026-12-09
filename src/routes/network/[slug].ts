// /network/:slug, the public profile of one community in the network.
//
// This is the ONLY dynamic file under src/routes/network. compareRoutePriority
// sorts by static segment count before dynamic segment count, so every static
// sibling (/network/apply, /network/directory, /network/dashboard) is matched
// ahead of this file. A SECOND dynamic file in this directory would shadow both
// this one and them, so there must never be one. Slugs that would collide with
// a real route are rejected by RESERVED_SLUGS in GuildNetworkService/members.ts.
//
// Public read. An anonymous visitor sees the entire listing; there is no write
// on this page, so there is nothing to sign in for.
//
// The page is careful with three words that are not synonyms, and no block here
// may let one of them imply another:
//
//   Guild     this community participates in the network
//   Verified  VinDevs checked the organization and the people leading it
//   Partner   it qualified on review, and subscribes to Partner infrastructure
//
// A free Guild gets a real listing: name, status, tagline, about, rules and the
// join button. Partner adds highlights and links, and only while the plan
// actually covers it, the gate is entitlements.features, never `tier`.

import type { Request, Response } from "express";

import { buildViewContext } from "@/views/_context";
import { load } from "@/views/network/[slug]";
import {
    escapeHtml,
    renderButton,
    renderPage,
} from "@/utils/render";

import {
    banner,
    empty,
    escapeAttr,
    formatDate,
    formatMembers,
    memberChips,
    networkStylesheet,
    section,
} from "./_shell";

const fact = (label: string, value: string) =>
    `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;
    if (data.state === "not_found") {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: `${networkStylesheet}<div class="vn-page">${empty({
                    title: "No community is listed here",
                    body: "This listing does not exist, or the community is no longer active in the network. The directory lists every community currently participating.",
                })}<p class="vn-form__note"><a href="/network/directory">Browse the network directory</a></p></div>`,
            }),
        );
    }

    const { member } = data;
    const { tierLabel, links, highlights } = member;
    const memberCount = formatMembers(member.inviteMemberCount);

    // The invite is the one link this page publishes on the community's behalf.
    // `inviteValid` is the result of the last check against Discord; a listing
    // that renders "Join" without reading it publishes dead links, which is the
    // single most common way a directory stops being trustworthy.
    const joinBlock =
        member.joinUrl
            ? `<div class="vn-hero__actions">${renderButton({
                  label: "Join the Discord server",
                  href: member.joinUrl,
                  tone: "primary",
                  newTab: true,
                  attributes: { rel: "noopener nofollow" },
              })}</div>`
            : banner({
                  tone: "warning",
                  title: "The invite link is not currently resolving",
                  body: "Discord did not accept this community's invitation at the last check, so there is no link to publish. The community has been asked to refresh it.",
              });

    const focusAreas = member.focusAreas.length
        ? `<ul class="vn-hero__facts">${member.focusAreas
              .map((area) => `<li>${escapeHtml(area)}</li>`)
              .join("")}</ul>`
        : "";

    const facts = `
        <dl class="vn-facts">
            ${memberCount ? fact("Discord server", escapeHtml(memberCount)) : ""}
            ${fact("In the network since", escapeHtml(formatDate(member.createdAt)))}
            ${fact("Status in the network", escapeHtml(tierLabel))}
            ${fact(
                "Verification",
                member.verified
                    ? `Verified by VinDevs, ${escapeHtml(formatDate(member.verifiedAt))}`
                    : "Not verified",
            )}
        </dl>
    `;

    const shapeNote = memberCount
        ? "Member count is Discord's own figure from the last time the invite was checked. VinDevs does not audit it."
        : "These are the facts VinDevs holds about the listing. Nothing else on this page is measured by VinDevs.";

    const hero = `
        <header class="vn-hero">
            <div>
                <p class="vn-eyebrow">
                    <a href="/network/directory">Network directory</a>
                </p>
                <h1 class="vn-hero__title">${escapeHtml(member.name)}</h1>
                <div class="vn-entry__chips">${memberChips(member)}</div>
                ${
                    member.tagline
                        ? `<p class="vn-hero__body">${escapeHtml(member.tagline)}</p>`
                        : ""
                }
                ${joinBlock}
                ${focusAreas}
            </div>
            <aside class="vn-shape">
                <h2 class="vn-shape__title">This listing</h2>
                ${facts}
                <p class="vn-shape__note">${escapeHtml(shapeNote)}</p>
            </aside>
        </header>
    `;

    // The claim the rest of the page rests on, stated before anything the
    // community wrote about itself. Participation is not endorsement, and
    // Partner is a subscription rather than a rating.
    const meaning = `
        ${banner({
            title: "What this listing means",
            body: `${member.name} participates in the VinDevs Guild & Partner Network. VinDevs does not own, operate or moderate this community, and does not endorse or guarantee the work done in it. Anything you arrange inside their server is between you and them.${
                member.tier === "PARTNER"
                    ? " Partner status is a subscription to VinDevs infrastructure. It is not a rating of the community or its work."
                    : ""
            }`,
        })}
        ${
            member.verified
                ? banner({
                      title: "What verification checked",
                      body: "VinDevs checked this organization and the people who lead it. Verification does not review the community's work, its moderation decisions, or anything bought or sold in its server. It is set by VinDevs and is never sold.",
                  })
                : ""
        }
    `;

    const about = section({
        title: "About this community",
        lede: "In the community's own words.",
        body: member.about
            ? `<div class="vn-answer">
                    <p class="vn-answer__q">About</p>
                    <p class="vn-answer__a">${escapeHtml(member.about)}</p>
               </div>`
            : empty({
                  title: "No description published",
                  body: "This community has not written one yet. The listing shows only what it has given us.",
              }),
    });

    const highlightsBlock =
        highlights.length > 0
            ? section({
                  title: "Highlights",
                  lede: "Written by the community. VinDevs does not check them.",
                  body: `<ul class="vn-tier__list">${highlights
                      .map((entry) => `<li>${escapeHtml(entry)}</li>`)
                      .join("")}</ul>`,
              })
            : "";

    const linksBlock = links.length
        ? section({
              title: "Elsewhere",
              lede: "Published by the community. These leave VinDevs.",
              body: `<ul class="vn-tier__list">${links
                  .map(
                      (link) =>
                          `<li><a href="${escapeAttr(link.url)}" rel="noopener nofollow" target="_blank">${escapeHtml(
                              link.label,
                          )}</a></li>`,
                  )
                  .join("")}</ul>`,
          })
        : "";

    const rules = section({
        title: "Rules and moderation",
        lede: "The network requires a community to have rules and to enforce them. It does not write them.",
        body: `
            ${
                member.rulesSummary
                    ? `<div class="vn-answer">
                            <p class="vn-answer__q">How this community is moderated</p>
                            <p class="vn-answer__a">${escapeHtml(member.rulesSummary)}</p>
                       </div>`
                    : empty({
                          title: "No moderation summary published",
                          body: "This listing does not carry one. Ask the community directly before you rely on it.",
                      })
            }
            ${
                member.rulesUrl
                    ? `<p class="vn-form__note">
                        <a href="${escapeAttr(member.rulesUrl)}" rel="noopener nofollow" target="_blank">Read their published rules</a>
                       </p>`
                    : ""
            }
        `,
    });

    const body = `
        ${networkStylesheet}
        <div class="vn-page">
            ${hero}
            ${meaning}
            ${about}
            ${highlightsBlock}
            ${linksBlock}
            ${rules}
        </div>
    `;

    return res.send(
        renderPage({ ...shell, body }),
    );
}
