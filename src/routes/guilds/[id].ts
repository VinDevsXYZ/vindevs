import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadGuildProfileView } from "@/views/guilds/[id]";
import { renderButton, renderPage, renderSection } from "@utils/render";
import { UI_ICONS } from "@/utils/streamlineIcons";
import {
    formatExactGuildMemberCount,
    formatGuildMemberCount,
} from "@/utils/guildPresentation";

const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/guilds/[id].ts, including the join-link chain.
    const view = await loadGuildProfileView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Guild unavailable.");
    }
    const { shell } = view.envelope;
    const {
        notFound,
        guild,
        profile: guildProfile,
        title: profileTitle,
        blurb: profileBlurb,
        initials: guildInitials,
        memberCount,
        iconUrl: guildIconUrl,
        bannerUrl: guildBannerUrl,
        joinUrl,
        ownerTag,
    } = view.envelope.data;
    const sessionUser = shell.sessionUser;
    const showStaffNav = Boolean(shell.showStaffNav);

    if (notFound || !guild || !guildProfile) {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: renderSection({
                    title: "Guild not found",
                    body: `<p class="subtle">We couldn't find that guild.</p>`,
                    tone: "surface",
                }),
            }),
        );
    }

    const guildLogoMarkup = guildIconUrl
        ? `<img src="${escapeHtml(guildIconUrl)}" alt="${escapeHtml(
              guild.name,
          )} icon" loading="lazy" decoding="async" />`
        : `<span>${escapeHtml(guildInitials)}</span>`;
    const guildCoverMarkup = guildBannerUrl
        ? `<img src="${escapeHtml(guildBannerUrl)}" alt="" decoding="async" />`
        : `
            <div class="guild-profile-cover-fallback" aria-hidden="true">
                ${
                    guildIconUrl
                        ? `<img src="${escapeHtml(guildIconUrl)}" alt="" decoding="async" />`
                        : `<span>${escapeHtml(guildInitials)}</span>`
                }
            </div>
        `;
    const membersFactMarkup =
        memberCount === null
            ? ""
            : `
                <div class="guild-profile-fact">
                    <span>Members</span>
                    <strong
                        data-vd-tip="${escapeHtml(
                            formatExactGuildMemberCount(memberCount),
                        )}"
                        aria-label="${escapeHtml(
                            formatExactGuildMemberCount(memberCount),
                        )}"
                    >${escapeHtml(formatGuildMemberCount(memberCount))}</strong>
                </div>
            `;

    const joinButton = joinUrl
        ? renderButton({
              label: "Join guild",
              href: joinUrl,
              tone: "primary",
              size: "sm",
              newTab: true,
          })
        : renderButton({
              label: "Join unavailable",
              tone: "ghost",
              size: "sm",
              attributes: { disabled: true },
          });

    const body = `
        <a class="guild-profile-back" href="/guilds">
            ${UI_ICONS.chevronLeft}
            <span>Guilds</span>
        </a>
        <section class="guild-profile-hero motion-element">
            <div class="guild-profile-cover">${guildCoverMarkup}</div>
            <div class="guild-profile-body">
                <div class="guild-profile-identity">
                    <div class="guild-profile-avatar">
                        ${guildLogoMarkup}
                    </div>
                    <div class="guild-profile-copy">
                        <span class="guild-profile-kicker">Guild profile</span>
                        <h1>${escapeHtml(profileTitle)}</h1>
                        <p>${escapeHtml(profileBlurb)}</p>
                    </div>
                    <div class="guild-profile-actions">
                        ${joinButton}
                    </div>
                </div>
                <div class="guild-profile-facts" aria-label="Guild information">
                    ${membersFactMarkup}
                    <div class="guild-profile-fact">
                        <span>Owner</span>
                        <strong>${escapeHtml(ownerTag)}</strong>
                    </div>
                    <div class="guild-profile-fact guild-profile-fact-id">
                        <span>Guild ID</span>
                        <code>${escapeHtml(guild.id)}</code>
                    </div>
                </div>
            </div>
        </section>
    `;

    return res.send(
        renderPage({ ...shell, body }),
    );
}
