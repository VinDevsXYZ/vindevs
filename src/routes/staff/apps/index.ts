import type { Request, Response } from "express";
import {
    renderPage,
    escapeHtml,
    renderHero,
} from "@utils/render";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";
import { buildViewContext } from "@/views/_context";
import { load as loadCareers } from "@/views/staff/apps";
import { getStaffDepartmentIcon } from "@/utils/staffDepartmentIcons";
import {
    careersMastheadStyles,
    getCareersTheme,
    renderCareersMasthead,
    type CareersMastheadLink,
} from "../applications/_careers";


// Blurbs cover every department key (the type demands it), but only the
// hiring departments ever render: closed teams (administration, …) are not
// part of the careers surface at all.
const DEPARTMENT_BLURBS: Record<StaffDepartmentKey, string> = {
    moderation:
        "Keep every VinDevs server safe: handle reports, de-escalate conflict, and keep enforcement consistent.",
    administration:
        "Coordinate operations across teams, improve process, and handle the sensitive work that keeps VinDevs running.",
    scam_investigation:
        "Investigate scam reports, verify evidence, and document cases so justice is consistent across our communities.",
    marketplace:
        "Support creators, review listings, and keep the marketplace fair for every transaction.",
    community_representatives:
        "Handle suggestions and feedback, host events and giveaways, and keep the community heard.",
    admissions_evaluators:
        "Review skill role admissions with consistent standards and explain decisions with care.",
    class_hosting:
        "Plan and run live classes and workshops: schedule sessions, host study halls, and teach the community.",
};

const careersLandingStyles = `
    <style>
        ${careersMastheadStyles}
        .careers-app {
            min-height: 100vh;
            min-height: 100dvh;
            display: flex;
            flex-direction: column;
        }
        .careers-landing {
            width: min(1180px, 100%);
            margin: 0 auto;
            padding: clamp(28px, 5vw, 56px) clamp(16px, 4vw, 40px) 64px;
            display: grid;
            gap: clamp(30px, 5vw, 52px);
        }

        /* ---- Hero ---- */
        .careers-hero {
            display: grid;
            gap: 16px;
        }
        .careers-hero__eyebrow {
            display: inline-flex;
            align-items: center;
            gap: 9px;
            color: oklch(78% 0.1 260);
            font: 800 0.7rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.16em;
            text-transform: uppercase;
        }
        .careers-hero__eyebrow::before {
            content: "";
            width: 26px;
            height: 2px;
            background: oklch(70% 0.15 260 / 0.8);
        }
        .careers-hero h1 {
            margin: 0;
            max-width: 17ch;
            color: oklch(97% 0.004 252);
            font-size: clamp(2.3rem, 6vw, 4rem);
            line-height: 1;
            letter-spacing: -0.05em;
            text-wrap: balance;
        }
        .careers-hero p {
            margin: 0;
            max-width: 58ch;
            color: oklch(82% 0.01 252);
            font-size: 0.96rem;
            line-height: 1.65;
        }
        .careers-hero__meta {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 14px;
            margin-top: 4px;
            color: oklch(82% 0.01 252);
            font-size: 0.86rem;
        }
        .careers-hero__stat {
            display: inline-flex;
            align-items: baseline;
            gap: 7px;
            padding: 8px 15px;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            border-radius: var(--ds-radius-sm, 3px);
            background: oklch(17% 0.014 252 / 0.85);
        }
        .careers-hero__stat strong {
            color: oklch(80% 0.11 260);
            font-size: 1.05rem;
        }

        /* ---- Guild switcher ---- */
        .guild-switch {
            position: relative;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 7px 13px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid oklch(85% 0.018 252 / 0.26);
            background: oklch(16% 0.014 252 / 0.92);
            color: oklch(93% 0.006 252);
            cursor: pointer;
        }
        .guild-switch__label {
            font-weight: 600;
        }
        .guild-switch__chevron {
            font-size: 0.75rem;
            opacity: 0.7;
        }
        .guild-switch__menu {
            position: absolute;
            top: calc(100% + 8px);
            left: 0;
            min-width: 230px;
            padding: 8px;
            border-radius: 12px;
            border: 1px solid oklch(85% 0.018 252 / 0.22);
            background: oklch(13% 0.013 252 / 0.98);
            box-shadow: 0 18px 40px oklch(6% 0.015 252 / 0.6);
            display: none;
            z-index: 5;
        }
        .guild-switch:hover .guild-switch__menu,
        .guild-switch:focus-within .guild-switch__menu {
            display: grid;
            gap: 6px;
        }
        .guild-switch__option {
            display: flex;
            justify-content: space-between;
            gap: 10px;
            align-items: center;
            padding: 9px 11px;
            border-radius: 10px;
            border: 1px solid transparent;
            color: oklch(88% 0.008 252);
            text-decoration: none;
            background: oklch(17% 0.015 252 / 0.6);
        }
        .guild-switch__option:hover {
            border-color: oklch(72% 0.16 260 / 0.45);
            color: oklch(97% 0.004 252);
        }
        .guild-switch__option.is-active {
            border-color: oklch(72% 0.16 260 / 0.6);
            background: oklch(63% 0.19 260 / 0.16);
            color: oklch(97% 0.004 252);
        }
        .guild-switch__tag {
            font-size: 0.7rem;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            opacity: 0.6;
        }

        /* ---- Section labels ---- */
        .careers-section__label {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 18px;
        }
        .careers-section__label h2 {
            margin: 0;
            color: oklch(96% 0.005 252);
            font-size: 1.2rem;
            letter-spacing: -0.02em;
        }
        .careers-section__label span {
            color: oklch(70% 0.012 252);
            font-size: 0.8rem;
        }

        /* ---- Open roles: one full row per team ---- */
        .careers-open-list {
            display: grid;
            gap: 14px;
        }
        .careers-role {
            display: grid;
            grid-template-columns: minmax(200px, 0.62fr) minmax(0, 1.5fr) auto;
            gap: clamp(18px, 3vw, 34px);
            align-items: center;
            padding: clamp(20px, 3vw, 28px);
            border: 1px solid color-mix(in srgb, var(--dept-accent) 26%, oklch(80% 0.015 252 / 0.12));
            border-radius: 16px;
            background:
                radial-gradient(90% 130% at 0% 0%, var(--dept-soft), transparent 55%),
                oklch(17.5% 0.015 252);
            transition: border-color 200ms ease, transform 200ms ease;
        }
        .careers-role:hover {
            transform: translateY(-2px);
            border-color: color-mix(in srgb, var(--dept-accent) 55%, transparent);
        }
        .careers-role__identity {
            display: grid;
            grid-template-columns: 46px minmax(0, 1fr);
            gap: 13px;
            align-items: center;
        }
        .careers-team-logo {
            width: 46px;
            height: 46px;
            display: grid;
            place-items: center;
            border-radius: 12px;
            background: var(--dept-gradient);
            color: oklch(99% 0 0);
            font: 900 0.8rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            box-shadow: inset 0 1px 0 oklch(100% 0 0 / 0.22);
        }
        /* Department artwork is colored line-art; on gradient tiles it flips
           to white for contrast. */
        .careers-team-logo img {
            width: 28px;
            height: 28px;
            object-fit: contain;
            filter: brightness(0) invert(1);
        }
        .careers-role__identity strong {
            display: block;
            color: oklch(96% 0.005 252);
            font-size: 1rem;
            letter-spacing: -0.015em;
        }
        .careers-role__status {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            margin-top: 3px;
            color: var(--dept-accent);
            font-size: 0.74rem;
            font-weight: 600;
        }
        .careers-role__status::before {
            content: "";
            width: 7px;
            height: 7px;
            border-radius: var(--ds-radius-sm, 3px);
            background: var(--dept-accent);
            box-shadow: 0 0 8px color-mix(in srgb, var(--dept-accent) 70%, transparent);
        }
        .careers-role__pitch {
            display: grid;
            gap: 6px;
            min-width: 0;
        }
        .careers-role__pitch h3 {
            margin: 0;
            color: oklch(95% 0.005 252);
            font-size: 1.02rem;
            letter-spacing: -0.015em;
        }
        .careers-role__pitch p {
            margin: 0;
            max-width: 64ch;
            color: oklch(80% 0.01 252);
            font-size: 0.86rem;
            line-height: 1.55;
        }
        .careers-role__action {
            display: grid;
            gap: 8px;
            justify-items: end;
        }
        .careers-role__action .apply-button {
            min-height: 42px;
            border-radius: 12px;
            padding: 10px 20px;
            white-space: nowrap;
        }
        .careers-app .careers-role .apply-button {
            background: linear-gradient(180deg,
                color-mix(in srgb, var(--dept-accent) 32%, var(--dept-deep)),
                var(--dept-deep));
            border: 1px solid color-mix(in srgb, var(--dept-accent) 55%, transparent);
            color: oklch(99% 0 0);
            box-shadow: 0 10px 24px color-mix(in srgb, var(--dept-deep) 40%, transparent);
        }
        .careers-role__action small {
            color: oklch(68% 0.012 252);
            font-size: 0.72rem;
            white-space: nowrap;
        }
        .careers-open-empty {
            display: grid;
            gap: 8px;
            padding: clamp(24px, 4vw, 36px);
            border: 1px dashed oklch(80% 0.015 252 / 0.25);
            border-radius: 16px;
            background: oklch(17% 0.014 252 / 0.6);
        }
        .careers-open-empty strong {
            color: oklch(94% 0.006 252);
        }
        .careers-open-empty span {
            color: oklch(75% 0.012 252);
            font-size: 0.86rem;
        }

        /* ---- Teams not hiring: quiet compact rows ---- */
        .careers-closed-list {
            display: grid;
            gap: 8px;
        }
        .careers-closed-row {
            display: grid;
            grid-template-columns: 34px minmax(150px, 0.55fr) minmax(0, 1.6fr) auto;
            gap: 14px;
            align-items: center;
            padding: 12px 16px;
            border: 1px solid oklch(80% 0.015 252 / 0.1);
            border-radius: 12px;
            background: oklch(16.5% 0.014 252 / 0.55);
        }
        .careers-closed-row .careers-team-logo {
            width: 34px;
            height: 34px;
            border-radius: 10px;
            background: oklch(24% 0.02 252);
            color: var(--dept-accent);
            box-shadow: none;
            font-size: 0.68rem;
        }
        .careers-closed-row .careers-team-logo img {
            width: 20px;
            height: 20px;
            opacity: 0.75;
        }
        .careers-closed-row strong {
            color: oklch(88% 0.008 252);
            font-size: 0.9rem;
        }
        .careers-closed-row p {
            margin: 0;
            color: oklch(70% 0.012 252);
            font-size: 0.8rem;
            line-height: 1.5;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .careers-closed-row__tag {
            padding: 4px 10px;
            border: 1px solid oklch(80% 0.015 252 / 0.18);
            border-radius: var(--ds-radius-sm, 3px);
            color: oklch(70% 0.012 252);
            font-size: 0.7rem;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            white-space: nowrap;
        }
        .careers-footer-note {
            color: oklch(72% 0.012 252);
            font-size: 0.84rem;
        }
        .careers-footer-note a {
            color: oklch(80% 0.11 260);
        }

        @media (max-width: 900px) {
            .careers-role {
                grid-template-columns: 1fr;
                gap: 14px;
            }
            .careers-role__action {
                justify-items: start;
            }
            .careers-closed-row {
                grid-template-columns: 34px minmax(0, 1fr) auto;
            }
            .careers-closed-row p {
                display: none;
            }
        }
        @media (pointer: coarse) {
            .careers-role__action .apply-button {
                min-height: 44px;
            }
        }
    
            /* The team logo tile prints cyan #4fc4ea on the canvas: 1.78:1. */
            html[data-color-mode="light"] body .careers-team-logo {
                background: var(--ds-surface-selected);
                color: var(--ds-accent);
            }
</style>
`;

const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

export async function GET(req: Request, res: Response) {
    const result = await loadCareers(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;

    if (data.state === "no_servers") {
        return res.send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Careers",
                    title: "No servers configured",
                    description:
                        "Staff application destinations are not configured yet.",
                }),
            }),
        );
    }

    const { guilds, defaultGuild, memberGuilds, canManage, openDepartments, closedDepartments } = data;
    const openCount = openDepartments.length;
    const signedIn = Boolean(shell.sessionUser);

    const guildOptions = guilds
        .map((guild) => {
            const active = guild.id === defaultGuild.id;
            const isMember = guild.isMember;
            const tag = isMember ? "Member" : "Guest";
            return `
                <a class="guild-switch__option${active ? " is-active" : ""}" href="/staff/apps?guild=${encodeURIComponent(
                    guild.id,
                )}">
                    <span>${escapeHtml(guild.name)}</span>
                    <span class="guild-switch__tag">${tag}</span>
                </a>
            `;
        })
        .join("");

    const themeVars = (dept: { key: StaffDepartmentKey }) => {
        const theme = getCareersTheme(dept.key);
        return `--dept-accent:${theme.accent};--dept-deep:${theme.deep};--dept-soft:${theme.soft};--dept-gradient:${theme.gradient};`;
    };

    const teamLogoMarkup = (dept: { key: StaffDepartmentKey }) => {
        const icon = getStaffDepartmentIcon(dept.key);
        const theme = getCareersTheme(dept.key);
        return `<span class="careers-team-logo" aria-hidden="true">${
            icon
                ? `<img src="${icon}" alt="" loading="lazy" />`
                : escapeHtml(theme.monogram)
        }</span>`;
    };

    const openRows = openDepartments
        .map((dept) => {
            const blurb = DEPARTMENT_BLURBS[dept.key];
            const title = dept.title || `Join the ${dept.label} team`;
            const description = dept.description || blurb;
            return `
            <article class="careers-role" style="${themeVars(dept)}">
                <div class="careers-role__identity">
                    ${teamLogoMarkup(dept)}
                    <div>
                        <strong>${escapeHtml(dept.label)}</strong>
                        <span class="careers-role__status">Accepting applications</span>
                    </div>
                </div>
                <div class="careers-role__pitch">
                    <h3>${escapeHtml(title)}</h3>
                    <p>${escapeHtml(description)}</p>
                </div>
                <div class="careers-role__action">
                    <a class="apply-button" data-apply-link data-guild-id="${escapeHtml(
                        defaultGuild.id,
                    )}" href="/staff/applications/apply?guild=${encodeURIComponent(
                        defaultGuild.id,
                    )}&department=${encodeURIComponent(dept.key)}">Apply now</a>
                    <small>Reviewed by department leaders</small>
                </div>
            </article>
        `;
        })
        .join("");

    const closedRows = closedDepartments
        .map((dept) => {
            const theme = getCareersTheme(dept.key);
            return `
            <div class="careers-closed-row" style="--dept-accent:${theme.accent};">
                ${teamLogoMarkup(dept)}
                <strong>${escapeHtml(dept.label)}</strong>
                <p>${escapeHtml(DEPARTMENT_BLURBS[dept.key])}</p>
                <span class="careers-closed-row__tag">Closed</span>
            </div>
        `;
        })
        .join("");

    const openSection = openRows
        ? `<div class="careers-open-list">${openRows}</div>`
        : `<div class="careers-open-empty">
                <strong>No teams are hiring right now</strong>
                <span>Openings appear here the moment a department leader publishes a form. Check back soon, or switch servers above.</span>
            </div>`;

    const mastheadLinks: CareersMastheadLink[] = [
        ...(canManage
            ? [
                  {
                      label: "Review pipeline",
                      href: `/staff/applications?guild=${encodeURIComponent(
                          defaultGuild.id,
                      )}`,
                      tone: "primary" as const,
                  },
              ]
            : []),
        ...(signedIn
            ? [{ label: "My applications", href: "/profile/applications" }]
            : [{ label: "Sign in to apply", href: "/login/start?next=/staff/apps" }]),
        { label: "Return to main site", href: "/" },
    ];

    const body = `
        ${careersLandingStyles}
        <div class="careers-app">
            ${renderCareersMasthead({
                context: `Open roles - ${defaultGuild.name}`,
                links: mastheadLinks,
            })}
            <main class="careers-landing">
                <section class="careers-hero">
                    <span class="careers-hero__eyebrow">Work with VinDevs</span>
                    <h1>Do the work that keeps VinDevs running.</h1>
                    <p>
                        Our teams keep the community safe, fair, and busy,
                        from moderation to the marketplace. Pick the work that
                        matches you and apply with the account you signed in with.
                    </p>
                    <div class="careers-hero__meta">
                        <span class="careers-hero__stat"><strong>${openCount}</strong> open ${
                            openCount === 1 ? "role" : "roles"
                        }</span>
                        <span>Hiring for
                            <span class="guild-switch" tabindex="0">
                                <span class="guild-switch__label">${escapeHtml(
                                    defaultGuild.name,
                                )}</span>
                                <span class="guild-switch__chevron">▾</span>
                                <span class="guild-switch__menu" role="menu">
                                    ${guildOptions}
                                </span>
                            </span>
                        </span>
                    </div>
                </section>
                <section class="careers-open" aria-label="Open roles">
                    <div class="careers-section__label">
                        <h2>Open roles</h2>
                        <span>Openings update as department leaders publish forms.</span>
                    </div>
                    ${openSection}
                </section>
                ${
                    closedRows
                        ? `<section class="careers-closed" aria-label="Teams not hiring right now">
                    <div class="careers-section__label">
                        <h2>Not hiring right now</h2>
                        <span>These teams open applications in waves.</span>
                    </div>
                    <div class="careers-closed-list">${closedRows}</div>
                </section>`
                        : ""
                }
                <p class="careers-footer-note">
                    Applications are reviewed by department leaders inside the
                    Careers pipeline. Already applied?
                    <a href="/profile/applications">Track your applications</a>.
                </p>
            </main>
        </div>
        <script type="application/json" id="staff-apps-seed">${serializeJsonForScript(
            {
                currentGuild: { id: defaultGuild.id, name: defaultGuild.name },
                memberGuilds: memberGuilds.map((guild) => ({
                    id: guild.id,
                    name: guild.name,
                })),
            },
        )}</script>
        <script>
            document.addEventListener("DOMContentLoaded", function () {
                const seedNode = document.getElementById("staff-apps-seed");
                let seed = { currentGuild: null, memberGuilds: [] };
                try {
                    seed = seedNode ? JSON.parse(seedNode.textContent || "{}") : seed;
                } catch {}
                const currentGuild = seed.currentGuild;
                const memberGuilds = Array.isArray(seed.memberGuilds) ? seed.memberGuilds : [];
                const memberGuildIds = new Set(memberGuilds.map((guild) => guild.id));
                document.querySelectorAll("[data-apply-link]").forEach((link) => {
                    link.addEventListener("click", async (event) => {
                        if (!currentGuild || !currentGuild.id) return;
                        if (memberGuildIds.has(currentGuild.id)) return;
                        if (!memberGuilds.length) return;
                        event.preventDefault();
                        const fallback = memberGuilds[0];
                        const message =
                            "You are not in " +
                            currentGuild.name +
                            ". Would you like to apply in " +
                            fallback.name +
                            "?";
                        if (await window.VinDialog.confirm({ title: "Apply in another server", body: message, confirmLabel: "Apply" })) {
                            const url = new URL(window.location.href);
                            url.searchParams.set("guild", fallback.id);
                            window.location.href = url.toString();
                        }
                    });
                });
            });
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
