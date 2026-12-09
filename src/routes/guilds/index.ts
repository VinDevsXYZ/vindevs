import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadGuildDirectory } from "@/views/guilds";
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
    // Reads live in src/views/guilds/index.ts, including the member-count
    // fallback chain.
    const view = await loadGuildDirectory(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Guild directory unavailable.");
    }
    const { shell } = view.envelope;

    const guildCards = view.envelope.data.guilds.map((guild) => {
            const iconUrl = guild.iconUrl;
            const bannerUrl = guild.bannerUrl;
            const memberCount = guild.memberCount;
            const guildInitials = guild.initials;
            const iconMarkup = iconUrl
                ? `<img src="${escapeHtml(iconUrl)}" alt="${escapeHtml(
                      guild.name,
                  )} icon" loading="lazy" decoding="async" />`
                : `<span>${escapeHtml(guildInitials)}</span>`;
            const coverMarkup = bannerUrl
                ? `<img src="${escapeHtml(bannerUrl)}" alt="" loading="lazy" decoding="async" />`
                : `
                    <div class="guild-discovery-cover-fallback" aria-hidden="true">
                        ${
                            iconUrl
                                ? `<img src="${escapeHtml(iconUrl)}" alt="" loading="lazy" decoding="async" />`
                                : `<span>${escapeHtml(guildInitials)}</span>`
                        }
                    </div>
                `;
            const guildBlurb = guild.blurb;
            const blurbMarkup = guildBlurb
                ? `<p>${escapeHtml(guildBlurb)}</p>`
                : "";
            const memberCountMarkup =
                memberCount === null
                    ? ""
                    : `
                        <div
                            class="guild-member-count"
                            data-vd-tip="${escapeHtml(
                                formatExactGuildMemberCount(memberCount),
                            )}"
                            aria-label="${escapeHtml(
                                formatExactGuildMemberCount(memberCount),
                            )}"
                        >
                            ${UI_ICONS.users}
                            <strong>${escapeHtml(
                                formatGuildMemberCount(memberCount),
                            )}</strong>
                            <span>members</span>
                        </div>
                    `;

            return `
                <article
                    class="guild-discovery-card motion-element"
                    data-guild-card="true"
                    data-guild-search="${escapeHtml(`${guild.name} ${guild.id}`)}"
                >
                    <div class="guild-discovery-cover">${coverMarkup}</div>
                    <div class="guild-discovery-body">
                        <div class="guild-discovery-identity">
                            <div class="guild-discovery-avatar">
                                ${iconMarkup}
                            </div>
                        </div>
                        <div class="guild-discovery-copy">
                            <h3>${escapeHtml(guild.name)}</h3>
                            ${blurbMarkup}
                        </div>
                        <div class="guild-discovery-footer">
                            ${memberCountMarkup}
                            ${renderButton({
                                label: "Open guild",
                                href: `/guilds/${escapeHtml(guild.id)}`,
                                size: "sm",
                                tone: "secondary",
                            })}
                        </div>
                    </div>
                </article>
            `;
    });

    const searchBar = `
        <form class="search-bar guild-search" data-guild-search>
            <label class="guild-search-label" for="guild-directory-search">Search guilds</label>
            <input id="guild-directory-search" type="search" placeholder="Search by name or ID" autocomplete="off" />
            <span class="subtle" data-guild-count></span>
        </form>
    `;

    const body = renderSection({
        title: "Guild directory",
        subtitle:
            "Browse registered Discord communities and open a guild for more details.",
        body: `
            ${searchBar}
            <div class="guild-directory-grid">${guildCards.join("")}</div>
            <p class="guild-directory-empty" data-guild-empty hidden>No guilds match that search.</p>
        `,
        tone: "surface",
    });

    const script = `
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                const form = document.querySelector("[data-guild-search]");
                const input = form ? form.querySelector("input") : null;
                const count = document.querySelector("[data-guild-count]");
                const empty = document.querySelector("[data-guild-empty]");
                const cards = Array.from(document.querySelectorAll("[data-guild-card]"));
                const update = () => {
                    const query = input ? input.value.trim().toLowerCase() : "";
                    let visible = 0;
                    cards.forEach((card) => {
                        const haystack = (card.getAttribute("data-guild-search") || "").toLowerCase();
                        const show = !query || haystack.includes(query);
                        card.style.display = show ? "" : "none";
                        if (show) visible += 1;
                    });
                    if (count) {
                        count.textContent = visible + " guild" + (visible === 1 ? "" : "s");
                    }
                    if (empty) {
                        empty.hidden = visible !== 0;
                    }
                };
                if (form) {
                    form.addEventListener("submit", (event) => event.preventDefault());
                }
                if (input) {
                    input.addEventListener("input", update);
                }
                update();
            });
        </script>
    `;

    return res.send(
        renderPage({ ...shell, body: body + script }),
    );
}
