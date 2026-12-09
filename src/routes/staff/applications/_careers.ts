import { escapeHtml } from "@utils/render";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";
import { VINDEVS_BRAND_MARK } from "@/utils/staffDepartmentIcons";

export type CareersDepartmentTheme = {
    /* Bright tier: readable as text/icons on the charcoal canvas. */
    accent: string;
    /* Deep tier: filled buttons and gradients, takes white ink. */
    deep: string;
    /* Background tint of the accent, for selected/soft fills. */
    soft: string;
    gradient: string;
    monogram: string;
};

// One hue per department, spread around the wheel, tuned so every accent
// sits at roughly the same perceived lightness (OKLCH ~76% / 0.13) and every
// deep at ~50%. Administration stays themed (historic pipeline data renders
// it) but is closed to applications, see CLOSED_STAFF_DEPARTMENT_KEYS.
export const CAREERS_DEPARTMENT_THEMES: Record<
    StaffDepartmentKey,
    CareersDepartmentTheme
> = {
    moderation: {
        accent: "#f2a63d",
        deep: "#a5680f",
        soft: "rgba(242, 166, 61, 0.13)",
        gradient: "linear-gradient(135deg, #f2a63d, #cf7d1d)",
        monogram: "MO",
    },
    administration: {
        accent: "#9aa6c4",
        deep: "#45507a",
        soft: "rgba(154, 166, 196, 0.12)",
        gradient: "linear-gradient(135deg, #6c7aa8, #3c4568)",
        monogram: "AD",
    },
    scam_investigation: {
        accent: "#f0806f",
        deep: "#ab3d2c",
        soft: "rgba(240, 128, 111, 0.13)",
        gradient: "linear-gradient(135deg, #f0806f, #c94f38)",
        monogram: "SI",
    },
    marketplace: {
        accent: "#52ce96",
        deep: "#177a4c",
        soft: "rgba(82, 206, 150, 0.13)",
        gradient: "linear-gradient(135deg, #52ce96, #27a066)",
        monogram: "MP",
    },
    community_representatives: {
        accent: "#4fc4ea",
        deep: "#176f96",
        soft: "rgba(79, 196, 234, 0.13)",
        gradient: "linear-gradient(135deg, #4fc4ea, #2b93cf)",
        monogram: "CR",
    },
    admissions_evaluators: {
        accent: "#b49af5",
        deep: "#5f43b8",
        soft: "rgba(180, 154, 245, 0.14)",
        gradient: "linear-gradient(135deg, #b49af5, #8263e0)",
        monogram: "AE",
    },
    class_hosting: {
        accent: "#ef8fc3",
        deep: "#a43e79",
        soft: "rgba(239, 143, 195, 0.13)",
        gradient: "linear-gradient(135deg, #ef8fc3, #cf5f9d)",
        monogram: "CH",
    },
};

export const getCareersTheme = (department: string): CareersDepartmentTheme =>
    CAREERS_DEPARTMENT_THEMES[department as StaffDepartmentKey] ??
    CAREERS_DEPARTMENT_THEMES.administration;

export type CareersMastheadLink = {
    label: string;
    href: string;
    tone?: "primary" | "ghost";
};

export const careersMastheadStyles = `
    .careers-masthead {
        position: sticky;
        top: 0;
        z-index: 60;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px clamp(16px, 4vw, 40px);
        border-bottom: 1px solid oklch(80% 0.015 252 / 0.14);
        background: oklch(15% 0.014 252 / 0.88);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
    }
    .careers-masthead__brand {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        color: oklch(96% 0.005 252);
        text-decoration: none;
    }
    .careers-masthead__mark {
        width: 30px;
        height: 30px;
        display: grid;
        place-items: center;
        border-radius: 10px;
        background: linear-gradient(135deg, oklch(70% 0.15 260), oklch(55% 0.19 262));
    }
    .careers-masthead__mark img {
        width: 17px;
        height: auto;
        display: block;
    }
    .careers-masthead__word {
        font-size: 0.98rem;
        font-weight: 800;
        letter-spacing: -0.02em;
    }
    .careers-masthead__word em {
        margin-left: 6px;
        color: oklch(70% 0.012 252);
        font-style: normal;
        font-weight: 600;
    }
    .careers-masthead__context {
        flex: 1 1 auto;
        min-width: 0;
        color: oklch(70% 0.012 252);
        font-size: 0.78rem;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .careers-masthead__links {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 8px;
    }
    .careers-masthead__link {
        display: inline-flex;
        align-items: center;
        min-height: 34px;
        padding: 6px 13px;
        border: 1px solid oklch(85% 0.018 252 / 0.24);
        border-radius: var(--ds-radius-sm, 3px);
        color: oklch(88% 0.008 252);
        font-size: 0.78rem;
        font-weight: 600;
        text-decoration: none;
        transition: border-color 160ms ease, background 160ms ease, color 160ms ease;
    }
    .careers-masthead__link:hover {
        border-color: oklch(72% 0.16 260 / 0.6);
        color: oklch(97% 0.004 252);
    }
    .careers-masthead__link--primary {
        border-color: oklch(72% 0.16 260 / 0.55);
        background: oklch(63% 0.19 260 / 0.16);
        color: oklch(94% 0.02 260);
    }
    @media (max-width: 640px) {
        .careers-masthead__context {
            display: none;
        }
    }
    @media (pointer: coarse) {
        .careers-masthead__link {
            min-height: 44px;
        }
    }
`;

export const renderCareersMasthead = (options: {
    context?: string;
    links?: CareersMastheadLink[];
}) => {
    const links = (options.links ?? [])
        .map(
            (link) =>
                `<a class="careers-masthead__link${
                    link.tone === "primary"
                        ? " careers-masthead__link--primary"
                        : ""
                }" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`,
        )
        .join("");
    return `
        <header class="careers-masthead">
            <a class="careers-masthead__brand" href="/staff/apps">
                <span class="careers-masthead__mark" aria-hidden="true"><img src="${VINDEVS_BRAND_MARK}" alt="" /></span>
                <span class="careers-masthead__word">Careers<em>- VinDevs</em></span>
            </a>
            ${
                options.context
                    ? `<span class="careers-masthead__context">${escapeHtml(
                          options.context,
                      )}</span>`
                    : ""
            }
            <nav class="careers-masthead__links" aria-label="Careers navigation">
                ${links}
            </nav>
        </header>
    `;
};
