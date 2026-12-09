import type { Request, Response } from "express";
import {
    buildAbsoluteUrl,
    renderPage,
    renderSkillRoleBadge,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import {
    readPortfolioAccess, readPortfolioLegacyAssets, readPortfolioLegacyIdentity,
    readPortfolioLegacyReputation, readPortfolioLike, readPortfolioSkillBadges,
} from "@/views/portfolios/[slug]";
import { getDecorationConfig, resolvePortfolioAsset } from "@/services/ExperienceService";
import {
    getSkillRoleLabel,
    resolveSkillRoleKey,
    userHasSkillRole,
} from "@/services/SkillRoleService";
import {
    isDiscordIdentityShaped,
    publicSafeAvatarUrl,
} from "@/services/AuthService/marketplaceAccess";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { resolvePremiumState } from "@/services/PremiumService";
import { sanitizeUserText } from "@/utils/textFilter";
import {
    createPortfolioCustomRenderer,
    type PortfolioCustomRenderContext,
} from "@utils/portfolioCustomLayout";
import {
    MOON_PHASES,
    MOON_SCORE_MAX,
    formatMoonScoreOutOfFive,
    moonPhaseForScore,
    normalizeMoonScore,
    type MoonPhase,
} from "@utils/moonRating";

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const renderMarkdown = (value: string | null | undefined, fallback?: string) => {
    const raw = typeof value === "string" ? value : "";
    const content = raw.trim().length ? raw : fallback ?? "";
    if (!content.trim()) return "";

    const escaped = escapeHtml(content);
    const codeBlocks: string[] = [];
    let working = escaped.replace(/```([\s\S]*?)```/g, (_match, code) => {
        const token = `@@CODEBLOCK${codeBlocks.length}@@`;
        codeBlocks.push(code);
        return token;
    });
    const inlineCodes: string[] = [];
    working = working.replace(/`([^`\n]+)`/g, (_match, code) => {
        const token = `@@INLINECODE${inlineCodes.length}@@`;
        inlineCodes.push(code);
        return token;
    });

    const linkify = (text: string) =>
        text.replace(/https?:\/\/[^\s<]+/g, (match) => {
            const trimmed = match.replace(/[),.?!]+$/, "");
            const suffix = match.slice(trimmed.length);
            return `<a href="${trimmed}" target="_blank" rel="noopener">${trimmed}</a>${suffix}`;
        });
    const applyInline = (text: string) =>
        linkify(
            text
                .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
                .replace(/__(.+?)__/g, "<strong>$1</strong>")
                .replace(/\*(.+?)\*/g, "<em>$1</em>")
                .replace(/_(.+?)_/g, "<em>$1</em>")
        );

    const lines = working.split(/\r?\n/);
    const html: string[] = [];
    let listType: "ul" | "ol" | null = null;
    const closeList = () => {
        if (!listType) return;
        html.push(`</${listType}>`);
        listType = null;
    };
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            closeList();
            continue;
        }
        const codeTokenMatch = line.match(/^@@CODEBLOCK(\d+)@@$/);
        if (codeTokenMatch) {
            closeList();
            const idx = Number.parseInt(codeTokenMatch[1] ?? "", 10);
            html.push(`<pre><code>${codeBlocks[idx] ?? ""}</code></pre>`);
            continue;
        }

        const safeLine = applyInline(line);
        // Bio headings render two levels down (#→h3, ##→h4, ###→h5): the page
        // already owns the h1 and each section owns an h2, so creator markdown
        // must never introduce competing top-level headings. Keep this mapping
        // mirrored in the builder preview renderer (create.ts).
        if (line.startsWith("### ")) {
            closeList();
            html.push("<h5>" + applyInline(line.slice(4).trim()) + "</h5>");
        } else if (line.startsWith("## ")) {
            closeList();
            html.push("<h4>" + applyInline(line.slice(3).trim()) + "</h4>");
        } else if (line.startsWith("# ")) {
            closeList();
            html.push("<h3>" + applyInline(line.slice(2).trim()) + "</h3>");
        } else if (line.startsWith("-#")) {
            closeList();
            html.push('<p class="subtext">' + applyInline(line.slice(2).trim()) + "</p>");
        } else if (line.startsWith("> ")) {
            closeList();
            html.push("<blockquote>" + applyInline(line.slice(2).trim()) + "</blockquote>");
        } else if (/^[-*+]\s+/.test(line)) {
            if (listType !== "ul") {
                closeList();
                html.push("<ul>");
                listType = "ul";
            }
            html.push("<li>" + applyInline(line.replace(/^[-*+]\s+/, "")) + "</li>");
        } else if (/^\d+\.\s+/.test(line)) {
            if (listType !== "ol") {
                closeList();
                html.push("<ol>");
                listType = "ol";
            }
            html.push("<li>" + applyInline(line.replace(/^\d+\.\s+/, "")) + "</li>");
        } else {
            closeList();
            html.push("<p>" + safeLine + "</p>");
        }
    }
    closeList();

    let output = html.join("");
    inlineCodes.forEach((code, idx) => {
        const token = `@@INLINECODE${idx}@@`;
        output = output.split(token).join(`<code>${code}</code>`);
    });
    return output;
};

/**
 * Bare toLocaleDateString() renders "7/10/2026", the SERVER's locale, not the
 * reader's, and unreadable either way (is that July or October?). This page is
 * served to buyers worldwide, so the month is spelled.
 */
const formatDate = (value: Date | null | undefined) =>
    value
        ? value.toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
          })
        : "Not published yet";

/**
 * The phase glyph is a graphic, not a word, it needs its own spacing slot,
 * not a space character wedged between two emoji-width columns. `.pp-moon`
 * owns the gap so every place a phase is written is spaced identically.
 */
const moonGlyph = (icon: string) =>
    `<span class="pp-moon__glyph" aria-hidden="true">${icon}</span>`;

const moonPhaseMarkup = (phase: MoonPhase) =>
    `<span class="pp-moon">${moonGlyph(phase.icon)}<span>${escapeHtml(phase.label)}</span></span>`;

const formatMoonAverage = (average: number | null, count: number) => {
    if (typeof average !== "number") {
        return "No moon ratings yet";
    }
    const phase = moonPhaseForScore(Math.round(average));
    const prefix = phase ? `${phase.icon} ${phase.label}` : "Moon rating";
    return `${prefix} • ${formatMoonScoreOutOfFive(average)} (${count} rating${count === 1 ? "" : "s"})`;
};

/** Same summary, as markup, so the glyph gets its spacing slot. */
const moonAverageMarkup = (average: number | null, count: number) => {
    if (typeof average !== "number") return "No moon ratings yet";
    const phase = moonPhaseForScore(Math.round(average));
    const label = phase
        ? moonPhaseMarkup(phase)
        : `<span class="pp-moon"><span>Moon rating</span></span>`;
    return `${label} • ${formatMoonScoreOutOfFive(average)} (${count} rating${count === 1 ? "" : "s"})`;
};

const formatMoonScore = (score: number | null | undefined) => {
    if (typeof score !== "number") return "No moon review yet";
    const phase = moonPhaseForScore(score);
    return phase
        ? `${phase.icon} ${phase.label} (${phase.score}/${MOON_SCORE_MAX})`
        : `${formatMoonScoreOutOfFive(score)}`;
};

const normalizeSnippet = (value: string) =>
    value.replace(/\s+/g, " ").trim();

const clampSnippet = (value: string, max: number) =>
    value.length > max ? `${value.slice(0, max - 3).trim()}...` : value;

const signAssetPreview = (url?: string | null) => {
    if (!url) return null;
    if (url.startsWith("/api/media/assets/previews")) {
        return signMediaPath(url);
    }
    return url;
};

const buildEmbedDescription = (portfolio: { tagline?: string | null; bio?: string | null }) => {
    const safeTagline = portfolio.tagline ? sanitizeUserText(portfolio.tagline) : "";
    const safeBio = portfolio.bio ? sanitizeUserText(portfolio.bio) : "";
    const base =
        safeTagline ||
        safeBio ||
        "Creator portfolio on VinDevs.";
    return clampSnippet(normalizeSnippet(base), 160);
};

const buildPortfolioOgUrl = ({
    slug,
    previewToken,
}: {
    slug: string;
    previewToken?: string | null;
}) => {
    const ogUrl = new URL(buildAbsoluteUrl("/api/og"));
    ogUrl.searchParams.set("layout", "portfolio");
    ogUrl.searchParams.set("slug", slug);
    if (previewToken) {
        ogUrl.searchParams.set("preview", previewToken);
    }
    return ogUrl.toString();
};

const buildStatusMeta = (
    status: string,
    reviewFeedback?: string | null,
    options?: {
        isPublic?: boolean;
        importerPaymentRequired?: boolean;
    }
): { label: string; description: string; feedback?: string } => {
    const feedbackNote =
        reviewFeedback && reviewFeedback.trim().length
            ? reviewFeedback.trim()
            : null;

    switch (status) {
        case "Approved":
            if (options?.isPublic) {
                return {
                    label: "Published",
                    description:
                        "Staff approved this portfolio. Anyone with the link can open it.",
                };
            }
            if (options?.importerPaymentRequired) {
                return {
                    label: "Approved, payment required",
                    description:
                        "Staff approved this imported portfolio. Complete importer checkout to make it public.",
                    feedback: feedbackNote ?? undefined,
                };
            }
            return {
                label: "Approved",
                description:
                    "Staff approved this portfolio. It stays private until you publish it.",
                feedback: feedbackNote ?? undefined,
            };
        case "PendingReview":
            return {
                label: "In review",
                // No timing claim here. The old copy promised a decision
                // "shortly" with no review SLA behind it.
                description: "Staff are reviewing the version you submitted.",
            };
        case "RevisionsRequired":
            return {
                label: "Changes requested",
                description:
                    "Staff asked for changes before this portfolio goes live again. The notes below say what to fix.",
                feedback: feedbackNote ?? undefined,
            };
        case "Rejected":
            return {
                label: "Not approved",
                description:
                    "Staff did not approve this version. Update it and send it for review again.",
                feedback: feedbackNote ?? undefined,
            };
        case "Suspended":
            return {
                label: "Hidden by staff",
                description:
                    "This portfolio is hidden from the public until the issue below is resolved.",
                feedback: feedbackNote ?? undefined,
            };
        case "Draft":
        default:
            return {
                label: "Draft",
                description: "Only you and VinDevs staff can see this.",
            };
    }
};

const encodeSvgDataUri = (svg: string) =>
    `data:image/svg+xml,${encodeURIComponent(svg)}`;

const IMMERSIVE_CONTROL_ICONS = {
    site: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 8.5h17" stroke="currentColor" stroke-width="1.8"/><circle cx="7" cy="6.5" r="1" fill="currentColor"/><circle cx="10.5" cy="6.5" r="1" fill="currentColor"/></svg>`,
    open: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="M14 5h5v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 14 19 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M19 13v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    hire: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="M8 7V6a4 4 0 0 1 8 0v1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M5 9.5h14l-1 8.5a2 2 0 0 1-2 1.8H8a2 2 0 0 1-2-1.8z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    contact: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="M7 17.5c-1.7 0-3-1.2-3-2.8V8.8C4 6.1 6.6 4 10 4h4c3.4 0 6 2.1 6 4.8v5.9c0 2.6-1.3 2.8-3 2.8h-5l-4 3v-3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    rate: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="m12 4.8 2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 10l5-.7z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    report: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="M6 20V5.5A1.5 1.5 0 0 1 7.5 4H17l-2.2 3L17 10H7.5A1.5 1.5 0 0 0 6 11.5V20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    shrink: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="M9 4H4v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 4 10 10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M15 20h5v-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="m20 20-6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    expand: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><path d="M10 4H4v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 4l7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M14 20h6v-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="m20 20-7-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
} as const;

// Same heart glyph as the creator directory cards so like reads as one action
// across both surfaces. Sized inline: an unsized viewBox-only SVG balloons in
// flex rows.
const HEART_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M12 20s-7-4.35-9.33-8.53C1.2 8.8 2.6 5.5 5.87 5.06 7.83 4.8 9.5 5.7 12 8.09c2.5-2.39 4.17-3.29 6.13-3.03 3.27.44 4.67 3.74 3.2 6.41C19 15.65 12 20 12 20Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;

const renderImmersiveIconButton = ({
    label,
    icon,
    href,
    attributes = "",
    targetBlank = false,
    tone = "neutral",
}: {
    label: string;
    icon: string;
    href?: string;
    attributes?: string;
    targetBlank?: boolean;
    tone?: "neutral" | "primary" | "danger" | "muted";
}) => {
    const safeLabel = escapeHtml(label);
    const className = `portfolio-immersive-icon-button${
        tone === "primary"
            ? " is-primary"
            : tone === "danger"
            ? " is-danger"
            : tone === "muted"
            ? " is-muted"
            : ""
    }`;
    const iconMarkup = `
        <span class="portfolio-immersive-icon-glyph" aria-hidden="true">${icon}</span>
        <span class="portfolio-immersive-sr-only">${safeLabel}</span>
    `;

    if (href) {
        return `<button type="button" class="${className}" data-label="${safeLabel}" aria-label="${safeLabel}" data-vd-tip="${safeLabel}" data-immersive-link="${escapeHtml(
            href
        )}"${
            targetBlank ? ' data-immersive-link-target="blank"' : ""
        }${attributes ? ` ${attributes}` : ""}>${iconMarkup}</button>`;
    }

    return `<button type="button" class="${className}" data-label="${safeLabel}" aria-label="${safeLabel}" data-vd-tip="${safeLabel}"${
        attributes ? ` ${attributes}` : ""
    }>${iconMarkup}</button>`;
};

const resolveDecorationTheme = (decorationId?: string | null) => {
    const fallback = {
        bodyFont: "var(--font-sans)",
        displayFont: "var(--font-display)",
        textColor: "rgba(242, 242, 242, 0.9)",
        headingColor: "#f5f6ff",
        motionPreset: "default",
        emblemSvg: encodeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#8be9d2"/><stop offset="100%" stop-color="#7ea6ff"/></linearGradient></defs><circle cx="60" cy="60" r="54" fill="none" stroke="url(#g)" stroke-width="8"/><path d="M35 67l17 17 33-43" fill="none" stroke="url(#g)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        ),
    };
    if (!decorationId) return fallback;

    // Full Design Packs carry their own fonts + palette; honor them and keep
    // the legacy motion/emblem mapping for visual continuity.
    const designPack = getDecorationConfig(decorationId);
    const designOverride = designPack?.design
        ? {
              bodyFont: designPack.design.fonts.body,
              displayFont: designPack.design.fonts.heading,
              textColor: designPack.design.palette.text,
              headingColor: designPack.design.palette.text,
          }
        : null;
    const withDesign = <T extends object>(theme: T) =>
        designOverride ? { ...theme, ...designOverride } : theme;

    if (decorationId.includes("cmd") || decorationId.includes("grid")) {
        return withDesign({
            bodyFont:
                '"JetBrains Mono","Share Tech Mono","SFMono-Regular",ui-monospace,monospace',
            displayFont:
                '"Share Tech Mono","JetBrains Mono","SFMono-Regular",ui-monospace,monospace',
            textColor: "rgba(220, 255, 235, 0.92)",
            headingColor: "#b8ffd3",
            motionPreset: "terminal",
            emblemSvg: encodeSvgDataUri(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#7dffb6"/><stop offset="100%" stop-color="#9affdf"/></linearGradient></defs><rect x="12" y="12" width="96" height="96" rx="16" fill="none" stroke="url(#g)" stroke-width="8"/><path d="M36 44l18 16-18 16M64 78h20" fill="none" stroke="url(#g)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
            ),
        });
    }

    if (decorationId.includes("galaxy") || decorationId.includes("arcade")) {
        return withDesign({
            bodyFont: '"Manrope","Segoe UI",sans-serif',
            displayFont: '"Sora","Manrope","Segoe UI",sans-serif',
            textColor: "rgba(242, 240, 255, 0.94)",
            headingColor: "#f3e8ff",
            motionPreset: "cosmic",
            emblemSvg: encodeSvgDataUri(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><radialGradient id="g" cx="50%" cy="45%" r="60%"><stop offset="0%" stop-color="#e6c8ff"/><stop offset="100%" stop-color="#8aa6ff"/></radialGradient></defs><circle cx="60" cy="60" r="52" fill="none" stroke="url(#g)" stroke-width="8"/><circle cx="60" cy="60" r="14" fill="url(#g)"/><circle cx="30" cy="34" r="4" fill="#f9f2ff"/><circle cx="88" cy="40" r="3" fill="#e1d4ff"/><circle cx="82" cy="86" r="5" fill="#cdb9ff"/></svg>'
            ),
        });
    }

    if (decorationId.includes("blueprint")) {
        return withDesign({
            bodyFont: '"IBM Plex Sans","Manrope","Segoe UI",sans-serif',
            displayFont: '"IBM Plex Sans","Sora","Segoe UI",sans-serif',
            textColor: "rgba(225, 244, 255, 0.93)",
            headingColor: "#d6f2ff",
            motionPreset: "blueprint",
            emblemSvg: encodeSvgDataUri(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#7ecbff"/><stop offset="100%" stop-color="#a9e7ff"/></linearGradient></defs><rect x="16" y="16" width="88" height="88" rx="12" fill="none" stroke="url(#g)" stroke-width="7"/><path d="M33 72l18-24 14 16 21-28" fill="none" stroke="url(#g)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
            ),
        });
    }

    return withDesign(fallback);
};

export async function GET(req: Request, res: Response) {
    const ctx = buildViewContext(req);
    const { session, sessionUser, showStaffNav } = ctx;
    const shell = { title: "Portfolio", navActive: "/portfolios", sessionUser, showStaffNav };
    const access = await readPortfolioAccess(ctx);

    const notFoundBody = `
        <section class="panel" style="text-align:center;">
            <h2>Portfolio not found</h2>
            <p>This portfolio is either private, still under review, or it does not exist.</p>
            <div style="margin-top:18px;">
                <a class="apply-button" href="/portfolios">Browse other portfolios</a>
            </div>
        </section>
    `;

    if (!access) {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: notFoundBody,
            })
        );
    }

    const { portfolio, previewToken, isOwner, isStaff, canPreview } = access;

    const shareUrl = buildAbsoluteUrl(`/portfolios/${portfolio.slug}`);

    const likeRecord = await readPortfolioLike(portfolio.id, session?.user.id);
    const decoration = portfolio.decorationId
        ? getDecorationConfig(portfolio.decorationId)
        : null;
    const ownerProfile = await readPortfolioLegacyIdentity(portfolio);
    const premiumState = resolvePremiumState(ownerProfile);
    const premiumActive = premiumState.active;
    const safeTitle = sanitizeUserText(portfolio.title ?? "Untitled Portfolio");
    const safeTagline = portfolio.tagline ? sanitizeUserText(portfolio.tagline) : "";
    const safeBio = portfolio.bio ? sanitizeUserText(portfolio.bio) : "";
    const embedDescription = buildEmbedDescription(portfolio);
    const embedTitle = clampSnippet(
        normalizeSnippet(safeTitle || "Portfolio"),
        56
    );
    const badgeText = decoration
        ? decoration.requiresPremium || premiumActive
            ? "Premium Portfolio"
            : "Portfolio Style"
        : premiumActive
        ? "Premium Portfolio"
        : "Portfolio";
    const ogImageUrl = buildPortfolioOgUrl({
        slug: portfolio.slug,
        previewToken: canPreview ? previewToken : null,
    });
    const seo = {
        url: shareUrl,
        title: embedTitle,
        description: embedDescription,
        badge: badgeText,
        type: "article",
        image: { url: ogImageUrl },
    };
    const decorationTheme = resolveDecorationTheme(decoration?.id ?? null);
    const decorationStyle = decoration
        ? ` style="--decoration-accent:${escapeHtml(
              decoration.accent
          )};--decoration-bg:${escapeHtml(
              decoration.background
          )};--portfolio-font-body:${escapeHtml(
              decorationTheme.bodyFont
          )};--portfolio-font-display:${escapeHtml(
              decorationTheme.displayFont
          )};--portfolio-text-color:${escapeHtml(
              decorationTheme.textColor
          )};--portfolio-heading-color:${escapeHtml(
              decorationTheme.headingColor
          )};--portfolio-scene-background:${escapeHtml(
              decoration.background
          )};--portfolio-scene-accent:${escapeHtml(
              decoration.accent
          )};--portfolio-motion-preset:${escapeHtml(
              decorationTheme.motionPreset
          )};"`
        : "";
    const decorationMotionClass = ` portfolio-motion-${escapeHtml(
        decorationTheme.motionPreset
    )}`;
    const decorationBadge = decoration
        ? `<div class="decoration-pill">Style overlay - ${escapeHtml(
              decoration.label
          )}</div>`
        : "";
    const decorationEmblem = decoration
        ? `<div class="portfolio-hero-emblem" aria-hidden="true"><span class="portfolio-hero-emblem-core"></span></div>`
        : "";
    const decorationSceneAttributes = decoration?.preview
        ? ` data-decoration-fx data-preview="${escapeHtml(
              decoration.preview
          )}" data-motion="${escapeHtml(decoration.motion ?? "drift")}" data-accent="${escapeHtml(
              decoration.accent
          )}"`
        : "";
    const decorationSceneScript = decoration?.preview
        ? `<script>
            (() => {
                const layer = document.querySelector(".portfolio-scene[data-decoration-fx]");
                const VinFX = window.VinDecoFX;
                if (!layer || !VinFX || typeof VinFX.buildLayers !== "function") return;
                const markup = VinFX.buildLayers({
                    preview: layer.getAttribute("data-preview") || "",
                    motion: layer.getAttribute("data-motion") || "drift",
                    accent: layer.getAttribute("data-accent") || "",
                });
                if (!markup) return;
                layer.innerHTML = markup;
                layer.setAttribute("data-fx-mounted", "true");
                if (typeof VinFX.mountIn === "function") VinFX.mountIn(layer);
            })();
        </script>`
        : "";

    const likes = portfolio._count?.likes ?? 0;
    const reports = portfolio._count?.reports ?? 0;
    const likesLabel = likes === 1 ? "like" : "likes";
    const reportsLabel = reports === 1 ? "report" : "reports";
    const summarizeListing = (value: string | null | undefined) => {
        const clean = sanitizeUserText(value ?? "").replace(/\s+/g, " ").trim();
        if (!clean) return "This verified hire listing is available in the marketplace.";
        if (clean.length <= 180) return clean;
        return `${clean.slice(0, 177).trim()}...`;
    };
    const formatHirePayment = (post: {
        payment_method?: string | null;
        payment_usd?: string | null;
        payment_robux?: string | null;
        payment_percentage?: string | null;
    }) => {
        const parts: string[] = [];
        const methods = String(post.payment_method ?? "")
            .split(",")
            .map((entry) => entry.trim())
            .filter(Boolean);
        if (methods.length) {
            parts.push(methods.join(" / "));
        }
        const usd = String(post.payment_usd ?? "").trim();
        const robux = String(post.payment_robux ?? "").trim();
        const percentage = String(post.payment_percentage ?? "").trim();
        if (usd) parts.push(usd.startsWith("$") ? usd : `$${usd}`);
        if (robux) parts.push(robux.startsWith("R$") ? robux : `R$${robux}`);
        if (percentage) parts.push(percentage.includes("%") ? percentage : `${percentage}%`);
        return parts.join(" - ") || "Payment on request";
    };

    const { developerRatingsRaw, eligibleRateCase, hireablePostsRaw, identitySnapshot, viewerMoonReview, viewerPendingMoonReview } =
        await readPortfolioLegacyReputation(portfolio, session, isOwner);

    const developerRatingCount = developerRatingsRaw.length;
    const developerMoonScoreTotal = developerRatingsRaw.reduce(
        (sum, entry) => sum + normalizeMoonScore(entry.score),
        0
    );
    const developerAverageScore =
        developerRatingCount > 0
            ? Number((developerMoonScoreTotal / developerRatingCount).toFixed(2))
            : null;
    const developerMoonSummary = formatMoonAverage(
        developerAverageScore,
        developerRatingCount
    );
    const pendingMoonScore =
        viewerPendingMoonReview && viewerPendingMoonReview.status === "PENDING"
            ? normalizeMoonScore(viewerPendingMoonReview.score)
            : null;
    const viewerMoonSummary = pendingMoonScore
        ? `${formatMoonScore(pendingMoonScore)} (pending staff review)`
        : formatMoonScore(
              viewerMoonReview ? normalizeMoonScore(viewerMoonReview.score) : null
          );
    const viewerCanRateDeveloper = Boolean(
        session && !isOwner && eligibleRateCase?.id
    );
    const hasPendingMoonReview = Boolean(pendingMoonScore);
    const viewerRateHint = !session
        ? "Sign in to leave a moon rating."
        : isOwner
        ? "You cannot rate your own profile."
        : hasPendingMoonReview
        ? "Your moon review is pending marketplace staff approval. Submit again to replace the pending draft."
        : viewerCanRateDeveloper
        ? "Use moon phases to rate this developer from your completed protected deal."
        : "Moon rating unlocks after you complete a protected deal with this developer.";

    const hireableMarketplacePosts = (
        await Promise.all(
            hireablePostsRaw.map(async (post) => {
                const roleKey = resolveSkillRoleKey(post.post_role ?? "");
                if (!roleKey) return null;
                const verified = await userHasSkillRole(portfolio.discordId, roleKey);
                if (!verified) return null;
                return {
                    id: post.post_id,
                    title: sanitizeUserText(post.post_title ?? "Verified Listing"),
                    summary: summarizeListing(post.post_description),
                    roleKey,
                    roleLabel: getSkillRoleLabel(roleKey),
                    paymentSummary: formatHirePayment(post),
                    messageUrl: post.post_message_url ?? null,
                    createdAt: post.createdAt ?? null,
                };
            })
        )
    ).filter(Boolean) as Array<{
        id: string;
        title: string;
        summary: string;
        roleKey: string;
        roleLabel: string;
        paymentSummary: string;
        messageUrl: string | null;
        createdAt: Date | null;
    }>;
    const hireablePostsCount = hireableMarketplacePosts.length;
    const primaryHirePostId = hireableMarketplacePosts[0]?.id ?? null;

    const previewUrl = `${shareUrl}?preview=${portfolio.shareCode}`;
    const shareDisabled = portfolio.isPublic ? "" : "disabled";
    const importedSourceLink = portfolio.links.find((item) =>
        /imported source site/i.test(item.label)
    );
    const importerPaymentRequired = Boolean(
        importedSourceLink && /^https?:\/\//i.test(importedSourceLink.url)
    );
    const shareButtonText = portfolio.isPublic
        ? "Copy public link"
        : portfolio.status === "Approved" && importerPaymentRequired
        ? "Public link pending payment"
        : "Public link pending approval";

    const statusMeta = buildStatusMeta(portfolio.status, portfolio.reviewFeedback, {
        isPublic: portfolio.isPublic,
        importerPaymentRequired,
    });
    const statusDescription = escapeHtml(statusMeta.description);
    const statusFeedback = statusMeta.feedback
        ? `<p class="status-feedback">${escapeHtml(statusMeta.feedback)}</p>`
        : "";

    const rawFocusAreas = Array.isArray(portfolio.focusAreas)
        ? portfolio.focusAreas
              .filter((value) => value && value.trim().length)
              .map((value) => sanitizeUserText(value))
        : [];
    // Drop keystroke fragments left by a fixed wizard bug ("ro"/"rob"/"robl"
    // beside "roblox") so old portfolios render clean chips.
    const focusAreas = rawFocusAreas.filter((item, index) => {
        const lower = item.toLowerCase();
        return !rawFocusAreas.some(
            (other, otherIndex) =>
                otherIndex !== index &&
                other.length > item.length &&
                other.toLowerCase().startsWith(lower),
        );
    });
    const focusChipsHero = focusAreas
        .slice(0, 4)
        .map((focus) => `<span class="preview-chip">${escapeHtml(focus)}</span>`)
        .join("");
    const focusChipsFull = focusAreas
        .map((focus) => `<span class="preview-chip">${escapeHtml(focus)}</span>`)
        .join("");

    const primaryTools = Array.isArray(portfolio.primaryTools)
        ? portfolio.primaryTools
              .filter((value) => value && value.trim().length)
              .map((value) => sanitizeUserText(value))
        : [];
    const toolChips = primaryTools
        .map((tool) => `<span class="preview-chip muted">${escapeHtml(tool)}</span>`)
        .join("");

    const availability = escapeHtml(
        sanitizeUserText(
            portfolio.availability ?? "Availability on request"
        )
    );
    const rateCard = escapeHtml(
        sanitizeUserText(portfolio.rateCard ?? "Ask for pricing")
    );
    const published = escapeHtml(formatDate(portfolio.publishedAt));
    const about = renderMarkdown(
        safeBio,
        "This creator hasn't written a full overview yet. Reach out directly to learn more about their process."
    );
    const tagline = escapeHtml(
        safeTagline ||
            "Add a tagline that highlights the outcomes you deliver."
    );
    const immersiveImportSource =
        importedSourceLink && /^https?:\/\//i.test(importedSourceLink.url)
            ? importedSourceLink.url
            : null;
    const immersiveSourceHost = immersiveImportSource
        ? (() => {
              try {
                  return new URL(immersiveImportSource).hostname.replace(
                      /^www\./i,
                      ""
                  );
              } catch {
                  return null;
              }
          })()
        : null;
    const immersiveSiteTitle = immersiveSourceHost || "Imported website";
    const isImportedPreviewCaption = (caption?: string | null) =>
        /^site preview\b/i.test((caption ?? "").trim());
    const visibleMediaItems = immersiveImportSource
        ? portfolio.media.filter((item) => !isImportedPreviewCaption(item.caption))
        : portfolio.media;
    const immersivePreviewMedia = immersiveImportSource
        ? portfolio.media.find(
              (item) =>
                  item.mediaType === "IMAGE" &&
                  isImportedPreviewCaption(item.caption)
          )
        : null;

    const getModelExtension = (url: string) => {
        const cleanUrl = url.split("?")[0]?.split("#")[0] ?? url;
        const pieces = cleanUrl.split(".");
        if (pieces.length < 2) return "";
        return pieces.pop()!.toLowerCase();
    };

    const signMediaUrlIfNeeded = (url: string) => {
        if (!url) return url;
        return url.startsWith("/api/media/") ? signMediaPath(url) : url;
    };
    const immersivePreviewImageUrl = immersivePreviewMedia?.url
        ? signMediaUrlIfNeeded(immersivePreviewMedia.url)
        : null;

    const isVideoFileUrl = (url: string) =>
        /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(url);

    const isAudioFileUrl = (url: string) =>
        /\.(mp3|wav|ogg|m4a|aac|flac)(\?|#|$)/i.test(url);

    const isPdfFileUrl = (url: string) => /\.pdf(\?|#|$)/i.test(url);

    const extractYouTubeId = (url: string) => {
        const match = url.match(
            /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/
        );
        return match?.[1] ?? null;
    };

    const extractVimeoId = (url: string) => {
        const match = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
        return match?.[1] ?? null;
    };

    const resolveVideoEmbed = (url: string) => {
        const trimmed = url.trim();
        if (!trimmed) return null;
        const youtubeId = extractYouTubeId(trimmed);
        if (youtubeId) {
            return {
                type: "embed" as const,
                url: `https://www.youtube.com/embed/${youtubeId}`,
            };
        }
        const vimeoId = extractVimeoId(trimmed);
        if (vimeoId) {
            return {
                type: "embed" as const,
                url: `https://player.vimeo.com/video/${vimeoId}`,
            };
        }
        if (
            isVideoFileUrl(trimmed) ||
            trimmed.startsWith("/api/media/") ||
            trimmed.startsWith("/media/")
        ) {
            return { type: "video" as const, url: trimmed };
        }
        return { type: "link" as const, url: trimmed };
    };

    let hasModelMedia = false;
    const mediaGrid = visibleMediaItems
        .map((item, index) => {
            const rawUrl = typeof item.url === "string" ? item.url : "";
            const caption = item.caption
                ? escapeHtml(sanitizeUserText(item.caption))
                : "";
            const resolvedUrl = signMediaUrlIfNeeded(rawUrl);
            const safeUrl = escapeHtml(resolvedUrl);
            const isModel = item.mediaType === "MODEL";
            const isLocalModelAsset =
                isModel && rawUrl.startsWith("/") && !rawUrl.startsWith("//");
            const resolveModelSource = (value: string) =>
                value.startsWith("/api/media/models/")
                    ? signMediaPath(value)
                    : value;
            const modelSource = isModel
                ? isLocalModelAsset
                    ? resolveModelSource(rawUrl)
                    : `/api/models/proxy?src=${encodeURIComponent(rawUrl)}`
                : null;
            const safeModelSource = modelSource ? escapeHtml(modelSource) : null;
            if (item.mediaType === "IMAGE") {
                return `
                    <figure class="media-card media-card-image">
                        <a class="media-card-link" href="${safeUrl}" target="_blank" rel="noopener" aria-label="Open ${caption || "portfolio media"} in a new tab">
                            <img src="${safeUrl}" alt="${caption || "Portfolio media"}" loading="lazy" />
                        </a>
                        ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                    </figure>
                `;
            }
            if (item.mediaType === "MODEL") {
                hasModelMedia = true;
                const viewerId = `portfolio-model-${index}`;
                const extension = getModelExtension(rawUrl);
                const safeExtension = escapeHtml(extension);
                const displayName =
                    caption || "3D model preview";
                return `
                    <figure class="media-card media-card-model">
                        <div
                            class="model-three-frame"
                            id="${viewerId}"
                            data-model-src="${safeModelSource ?? ""}"
                            data-model-ext="${safeExtension}"
                            data-model-name="${displayName}"
                        ></div>
                        ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                        <div class="model-control-row">
                            <button class="ghost-button" data-model-open="${viewerId}" data-model-src="${safeModelSource ?? ""}" data-model-ext="${safeExtension}" data-model-alt="${displayName}">Open Fullscreen</button>
                        </div>
                    </figure>
                `;
            }
            if (item.mediaType === "VIDEO") {
                if (isAudioFileUrl(rawUrl)) {
                    const audioSource = signMediaUrlIfNeeded(rawUrl);
                    return `
                        <figure class="media-card media-card-audio">
                            <div class="media-audio-frame">
                                <audio
                                    src="${escapeHtml(audioSource)}"
                                    controls
                                    preload="metadata"
                                    controlsList="nodownload"
                                ></audio>
                            </div>
                            ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                        </figure>
                    `;
                }
                const embed = resolveVideoEmbed(rawUrl);
                if (embed?.type === "embed") {
                    return `
                        <figure class="media-card media-card-video">
                            <div class="media-video-frame">
                                <iframe
                                    src="${escapeHtml(embed.url)}"
                                    title="${caption || "Portfolio video"}"
                                    loading="lazy"
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                                    allowfullscreen
                                ></iframe>
                            </div>
                            ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                        </figure>
                    `;
                }
                if (embed?.type === "video") {
                    const videoSource = signMediaUrlIfNeeded(embed.url);
                    return `
                        <figure class="media-card media-card-video">
                            <div class="media-video-frame">
                                <video
                                    src="${escapeHtml(videoSource)}"
                                    controls
                                    playsinline
                                    preload="metadata"
                                    controlsList="nodownload"
                                    disablepictureinpicture
                                ></video>
                            </div>
                            ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                        </figure>
                    `;
                }
                const fallbackLabel = caption || "Video link provided";
                return `
                    <figure class="media-card media-card-alt">
                        <div class="media-card-body">
                            <span class="badge">Video</span>
                            <p>${fallbackLabel}</p>
                            <a href="${safeUrl}" target="_blank" rel="noopener">Open video</a>
                        </div>
                    </figure>
                `;
            }
            if (item.mediaType === "AUDIO") {
                const audioSource = signMediaUrlIfNeeded(rawUrl);
                return `
                    <figure class="media-card media-card-audio">
                        <div class="media-audio-frame">
                            <audio
                                src="${escapeHtml(audioSource)}"
                                controls
                                preload="metadata"
                                controlsList="nodownload"
                            ></audio>
                        </div>
                        ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                    </figure>
                `;
            }
            if (item.mediaType === "DOCUMENT") {
                const documentSource = signMediaUrlIfNeeded(rawUrl);
                if (isPdfFileUrl(rawUrl)) {
                    return `
                        <figure class="media-card media-card-document">
                            <div class="media-card-doc-frame">
                                <iframe src="${escapeHtml(
                                    documentSource
                                )}" title="${caption || "Portfolio document"}"></iframe>
                            </div>
                            <figcaption>
                                ${caption || "Document preview"}
                                <a href="${escapeHtml(
                                    documentSource
                                )}" target="_blank" rel="noopener">Open full document</a>
                            </figcaption>
                        </figure>
                    `;
                }
                return `
                    <figure class="media-card media-card-alt">
                        <div class="media-card-body">
                            <span class="badge">Document</span>
                            <p>${caption || "Document showcase"}</p>
                            <a href="${escapeHtml(
                                documentSource
                            )}" target="_blank" rel="noopener">Open file</a>
                        </div>
                    </figure>
                `;
            }
            const labelMap = {
                VIDEO: "Video",
                AUDIO: "Audio",
                DOCUMENT: "Document",
            } as const;
            const label = labelMap[item.mediaType as keyof typeof labelMap] ?? "Media";
            const actionLabel =
                item.mediaType === "VIDEO"
                    ? "Play video"
                    : item.mediaType === "AUDIO"
                    ? "Play audio"
                    : "Open file";
            return `
                <figure class="media-card media-card-alt">
                    <div class="media-card-body">
                        <span class="badge">${label}</span>
                        <p>${caption || `${label} showcase`}</p>
                        <a href="${safeUrl}" target="_blank" rel="noopener">${actionLabel}</a>
                    </div>
                </figure>
            `;
        })
        .join("");

    const linksCards = portfolio.links
        .map((item) => {
            let hostname = "";
            try {
                hostname = new URL(item.url).hostname.replace(/^www\./i, "");
            } catch {
                hostname = "";
            }
            return `
                <a class="pp-link-card" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">
                    <strong>${escapeHtml(item.label)}</strong>
                    <span>${escapeHtml(hostname || "External proof")}</span>
                </a>
            `;
        })
        .join("");

    // Same rule as the contact button below: the address is visible to the
    // creator and staff, and everyone else is pointed at the protected route.
    const contactLabel =
        portfolio.contactEmail && (isOwner || isStaff || canPreview)
            ? `<a href="mailto:${escapeHtml(portfolio.contactEmail)}">${escapeHtml(
                  portfolio.contactEmail
              )}</a>`
            : "Start a protected request through VinDevs to agree scope, fund the work and message this creator.";

    const customDomainBlock = portfolio.customDomainIntent
        ? `<div class="meta-card">
                <span class="subtle">Custom domain intent</span>
                <strong>${escapeHtml(portfolio.customDomainIntent)}</strong>
            </div>`
        : "";
    const importSourceBlock = importedSourceLink
        ? `<div class="meta-card">
                <span class="subtle">Imported source</span>
                <strong><a href="${escapeHtml(
                    importedSourceLink.url
                )}" target="_blank" rel="noopener">${escapeHtml(
                    importedSourceLink.label
                )}</a></strong>
                ${
                    immersiveImportSource
                        ? `<p class="subtle" style="margin:6px 0 0;">${escapeHtml(
                              immersiveSiteTitle
                          )} preview is active.</p>`
                        : ""
                }
            </div>`
        : "";

    const autoAttachBlock = isOwner
        ? portfolio.autoAttach
        ? `<p class="owner-note success">Auto-attach is on, so your skill applications include this portfolio.</p>`
        : `<p class="owner-note">Auto-attach is off. Enable it from the <a href="/portfolios/create">builder</a> when you're ready.</p>`
        : "";

    const ownerBanner = isOwner
        ? `<p class="viewer-banner">This is your live portfolio. Manage updates from the <a href="/portfolios/create">builder</a>.</p>`
        : "";
    const previewBanner =
        canPreview && !portfolio.isPublic
        ? `<p class="viewer-banner warning">This is a private preview link. Anyone you send it to can open the portfolio before it is public.</p>`
            : "";
    const staffBanner =
        isStaff && !portfolio.isPublic && !isOwner && !canPreview
        ? `<p class="viewer-banner info">Staff view. This portfolio is hidden from the public.</p>`
            : "";

    const roleBadges = (await readPortfolioSkillBadges(portfolio.discordId)).map(renderSkillRoleBadge);
    type AssetPreview = {
        id: string;
        title: string;
        description?: string | null;
        shortDescription?: string | null;
        priceUsd?: number | null;
        compareAtUsd?: number | null;
        category?: string | null;
        assetType?: string | null;
        purchaseCount?: number | null;
        thumbnailUrl?: string | null;
        media?: Array<{ url: string }>;
        watermarkText?: string | null;
        watermarkUrl?: string | null;
    };

    type AssetPurchasePreview = {
        listing?: AssetPreview | null;
    };

    const { sellerLicense, assetListingsRaw, soldPurchasesRaw } = await readPortfolioLegacyAssets(portfolio);
    const assetListings = assetListingsRaw as AssetPreview[];
    const soldPurchases = soldPurchasesRaw as AssetPurchasePreview[];


    const canRemoveAssetListing = isOwner || isStaff;
    const renderAssetCard = (
        listing: AssetPreview,
        options?: { sold?: boolean }
    ) => {
        const thumbnail = signAssetPreview(
            listing.thumbnailUrl ?? listing.media?.[0]?.url ?? null
        );
        const priceLabel = listing.priceUsd
            ? `$${listing.priceUsd.toFixed(2)}`
            : "Price on request";
        const compareAtLabel =
            typeof listing.compareAtUsd === "number"
                ? `<span class="asset-price-compare">$${listing.compareAtUsd.toFixed(2)}</span>`
                : "";
        const safeListingTitle = sanitizeUserText(listing.title);
        const safeSummary = sanitizeUserText(
            listing.shortDescription ||
                listing.description ||
                "Production-ready marketplace asset with protected checkout."
        );
        const categoryLabel = sanitizeUserText(listing.category || "Asset");
        const assetTypeLabel = sanitizeUserText(listing.assetType || "Digital file");
        const activityLabel =
            Number(listing.purchaseCount || 0) > 0
                ? `${Number(listing.purchaseCount || 0)} sold`
                : "New arrival";
        const watermark = listing.watermarkUrl
            ? `<div class="asset-card-watermark asset-watermark-image"><img src="${escapeHtml(
                  listing.watermarkUrl
              )}" alt="" /></div>`
            : listing.watermarkText
            ? `<div class="asset-card-watermark">${escapeHtml(listing.watermarkText)}</div>`
            : "";
        const soldTag = options?.sold
            ? `<span class="status-pill" data-status="Approved">Verified sale</span>`
            : "";
        return `
            <article class="asset-card">
                <a class="asset-card-thumb" href="/marketplace/assets/${encodeURIComponent(
                    listing.id
                )}" aria-label="View ${escapeHtml(safeListingTitle)}">
                    ${
                        thumbnail
                            ? `<img src="${escapeHtml(
                                  thumbnail
                              )}" alt="" onerror="this.parentElement.dataset.missing=1;this.remove();" />`
                            : `<div class="asset-thumb-fallback">Preview pending</div>`
                    }
                    ${watermark}
                </a>
                <div class="asset-card-body">
                    <div class="asset-card-meta-row">
                        <span class="asset-card-eyebrow">${escapeHtml(categoryLabel)}</span>
                        ${soldTag || `<span class="asset-rating muted">Marketplace asset</span>`}
                    </div>
                    <h3>${escapeHtml(safeListingTitle)}</h3>
                    <p class="asset-card-summary">${escapeHtml(safeSummary)}</p>
                    <div class="asset-card-commerce">
                        <span>${escapeHtml(assetTypeLabel)}</span>
                        <span>${escapeHtml(activityLabel)}</span>
                        <span>Protected checkout</span>
                    </div>
                    <div class="asset-card-foot">
                        <p class="asset-card-price">${escapeHtml(priceLabel)} ${compareAtLabel}</p>
                    </div>
                    <div class="asset-card-actions">
                        <a class="ghost-button" href="/marketplace/assets/${encodeURIComponent(
                            listing.id
                        )}">View</a>
                        <button class="ghost-button asset-like-button" type="button" data-asset-like data-id="${escapeHtml(
                            listing.id
                        )}" aria-pressed="false">Like</button>
                        <button class="ghost-button" type="button" data-asset-report data-id="${escapeHtml(
                            listing.id
                        )}" data-title="${escapeHtml(safeListingTitle)}">Report</button>
                        ${
                            canRemoveAssetListing
                                ? `<button class="ghost-button danger asset-remove-button" type="button" data-asset-remove data-id="${escapeHtml(
                                      listing.id
                                  )}" data-title="${escapeHtml(
                                      safeListingTitle
                                  )}">Remove</button>`
                                : ""
                        }
                    </div>
                </div>
            </article>
        `;
    };

    const soldListingMap = new Map<string, AssetPreview>(
        soldPurchases
            .map((purchase) => purchase.listing)
            .filter((listing): listing is AssetPreview => Boolean(listing))
            .map((listing) => [listing.id, listing] as [string, AssetPreview])
    );

    const assetsForSaleSection = assetListings.length
        ? `
            <section class="section-block portfolio-assets-section" id="portfolio-assets-sale" data-asset-section="sale">
                <div class="portfolio-assets-header">
                    <h2>Assets for sale</h2>
                    <p>Integrated from this creator's live marketplace listings.</p>
                </div>
                <div class="asset-grid">
                    ${assetListings.map((listing) => renderAssetCard(listing)).join("")}
                </div>
            </section>
        `
        : "";

    const soldAssetsSection = soldListingMap.size
        ? `
            <section class="section-block portfolio-assets-section" id="portfolio-assets-sold" data-asset-section="sold">
                <div class="portfolio-assets-header">
                    <h2>Verified sold assets</h2>
                    <p>Recent completed transactions and delivered work.</p>
                </div>
                <div class="asset-grid">
                    ${Array.from(soldListingMap.values())
                        .map((listing) => renderAssetCard(listing, { sold: true }))
                        .join("")}
                </div>
            </section>
        `
        : "";

    const heroBackdropImage =
        visibleMediaItems.find(
            (item) =>
                item.mediaType === "IMAGE" &&
                typeof item.url === "string" &&
                item.url.trim()
        )?.url ??
        immersivePreviewMedia?.url ??
        null;
    const heroBackdropMarkup = heroBackdropImage
        ? `<div class="pp-hero-backdrop" aria-hidden="true">
                <img src="${escapeHtml(
                    signMediaUrlIfNeeded(heroBackdropImage)
                )}" alt="" loading="eager" />
           </div>`
        : "";

    // `UserIdentitySnapshot.username` is not always a display name: two of the
    // snapshot writers fall back to `message.author.tag`, so legacy rows hold
    // `name#1234`. A Discord tag (or a bare snowflake) is a handle, not a name,
    // and must never render on a public page, the portfolio falls back to its
    // own title instead. Same guard the marketplace redactor applies.
    const rawCreatorName = sanitizeUserText(
        identitySnapshot?.username ?? ""
    ).trim();
    const creatorName = isDiscordIdentityShaped(rawCreatorName)
        ? ""
        : rawCreatorName;
    // A Discord CDN avatar URL embeds the snowflake it belongs to, so serving it
    // raw publishes the creator's Discord id to anonymous readers and crawlers,
    // and this page is exactly where the asset-marketplace redactor routes a
    // public caller ("reaches a seller through their portfolio URL, never through
    // their id"). The owner and staff keep the real avatar; everyone else gets the
    // neutral stand-in, so the page still renders an avatar either way.
    const rawCreatorAvatarUrl = identitySnapshot?.avatarUrl ?? null;
    const safeCreatorAvatarUrl =
        isOwner || isStaff
            ? rawCreatorAvatarUrl
            : publicSafeAvatarUrl(portfolio.discordId, rawCreatorAvatarUrl);
    const creatorAvatarUrl = safeCreatorAvatarUrl
        ? signMediaUrlIfNeeded(safeCreatorAvatarUrl)
        : null;
    const avatarInitial =
        (creatorName || safeTitle || "V").trim().slice(0, 1).toUpperCase() || "V";
    const avatarMarkup = creatorAvatarUrl
        ? `<span class="pp-avatar"><img src="${escapeHtml(
              creatorAvatarUrl
          )}" alt="${escapeHtml(
              creatorName || safeTitle || "Creator"
          )} avatar" loading="eager" /></span>`
        : `<span class="pp-avatar"><span class="pp-avatar-fallback" aria-hidden="true">${escapeHtml(
              avatarInitial
          )}</span></span>`;

    const trustSignalCount =
        portfolio.links.length +
        roleBadges.length +
        (sellerLicense?.status === "APPROVED" ? 1 : 0);
    const proofItems = [
        likes
            ? `<div class="pp-proof-item">
                    <strong>${likes}</strong>
                    <span>Portfolio ${likesLabel}</span>
               </div>`
            : "",
        `<div class="pp-proof-item">
            <strong id="portfolio-moon-average">${moonAverageMarkup(
                developerAverageScore,
                developerRatingCount
            )}</strong>
            <span>Moon reputation from protected deals</span>
        </div>`,
        portfolio.publishedAt
            ? `<div class="pp-proof-item">
                    <strong>${published}</strong>
                    <span>Published</span>
               </div>`
            : "",
        visibleMediaItems.length
            ? `<div class="pp-proof-item">
                    <strong>${visibleMediaItems.length}</strong>
                    <span>Showcase piece${
                        visibleMediaItems.length === 1 ? "" : "s"
                    }</span>
               </div>`
            : "",
        trustSignalCount
            ? `<div class="pp-proof-item">
                    <strong>${trustSignalCount}</strong>
                    <span>Verified link${
                        trustSignalCount === 1 ? "" : "s"
                    } and credential${trustSignalCount === 1 ? "" : "s"}</span>
               </div>`
            : "",
    ]
        .filter(Boolean)
        .join("");
    const proofStrip = `
        <section class="section-block pp-proof" aria-label="Profile proof">
            ${proofItems}
        </section>
    `;

    const serviceCards = [
        `<article class="pp-service-card">
            <span>Rate card</span>
            <strong>${rateCard}</strong>
        </article>`,
        `<article class="pp-service-card">
            <span>Availability</span>
            <strong>${availability}</strong>
        </article>`,
        focusChipsFull
            ? `<article class="pp-service-card">
                    <span>Focus areas</span>
                    <div class="preview-chip-row">${focusChipsFull}</div>
               </article>`
            : "",
        toolChips
            ? `<article class="pp-service-card">
                    <span>Toolchain</span>
                    <div class="preview-chip-row">${toolChips}</div>
               </article>`
            : "",
        roleBadges.length
            ? `<article class="pp-service-card">
                    <span>Verified skill roles</span>
                    <div class="preview-chip-row">${roleBadges.join("")}</div>
               </article>`
            : "",
        sellerLicense?.status === "APPROVED"
            ? `<article class="pp-service-card">
                    <span>Verified seller</span>
                    <strong>${escapeHtml(sellerLicense.tier ?? "BASE")} license</strong>
               </article>`
            : "",
    ]
        .filter(Boolean)
        .join("");
    const servicesBlock = `
        <section class="section-block pp-services" id="portfolio-services">
            <div class="pp-section-head">
                <h2>Rates and availability</h2>
                <p>Pricing signals, focus areas, and the verified skills behind this portfolio.</p>
            </div>
            <div class="pp-services-grid">${serviceCards}</div>
        </section>
    `;

    const moonBreakdownRows = [...MOON_PHASES]
        .reverse()
        .map((phase) => {
            const count = developerRatingsRaw.filter(
                (entry) => normalizeMoonScore(entry.score) === phase.score
            ).length;
            return `<div class="pp-reviews-row">${moonPhaseMarkup(
                phase
            )}<strong>${count}</strong></div>`;
        })
        .join("");
    const reviewsSection = `
        <section class="section-block pp-reviews" id="portfolio-reviews">
            <div class="pp-section-head">
                <h2>Moon reputation</h2>
                <p>Ratings come only from completed protected deals, so every review maps to a real transaction.</p>
            </div>
            <div class="pp-reviews-layout">
                <div class="pp-reviews-average">
                    <span class="pp-reviews-score">${
                        typeof developerAverageScore === "number"
                            ? formatMoonScoreOutOfFive(developerAverageScore)
                            : "No ratings yet"
                    }</span>
                    <span class="pp-reviews-phase">${
                        typeof developerAverageScore === "number"
                            ? (() => {
                                  const phase = moonPhaseForScore(
                                      Math.round(developerAverageScore)
                                  );
                                  return phase
                                      ? moonPhaseMarkup(phase)
                                      : "Moon rating";
                              })()
                            : escapeHtml(
                                  "Complete a protected deal to leave the first one."
                              )
                    }</span>
                    <span class="pp-reviews-count">${developerRatingCount} approved rating${
                        developerRatingCount === 1 ? "" : "s"
                    }</span>
                    <div class="pp-cta-row">
                        <button class="ghost-button" type="button" data-open-rate-modal>Rate developer</button>
                    </div>
                </div>
                <div class="pp-reviews-breakdown u-stack-8" aria-label="Rating breakdown">
                    ${moonBreakdownRows}
                    <p class="pp-reviews-note">${escapeHtml(viewerRateHint)}</p>
                </div>
            </div>
        </section>
    `;

    const gallerySection = mediaGrid
        ? `
            <section class="section-block pp-gallery" id="portfolio-gallery">
                <div class="pp-section-head">
                    <h2>Selected pieces</h2>
                    <p>Open any piece in a new tab. Captions describe the outcome behind each piece.</p>
                </div>
                <div class="pp-media-grid">
                    ${mediaGrid}
                </div>
            </section>
        `
        : "";

    const linksSection = linksCards
        ? `
            <section class="section-block pp-links" id="portfolio-links">
                <div class="pp-section-head">
                    <h2>External links</h2>
                    <p>Boards, social profiles, case studies, and other references attached to this portfolio.</p>
                </div>
                <div class="pp-links-grid">
                    ${linksCards}
                </div>
            </section>
        `
        : "";
    const customLayoutRaw = portfolio.customLayout as
        | {
              mode?: unknown;
              nodes?: unknown;
          }
        | null;
    const customNodes = Array.isArray(customLayoutRaw?.nodes)
        ? customLayoutRaw.nodes
              .map((node: any) => {
                  const type =
                      typeof node?.type === "string" ? node.type : "card";
                  const allowedTypes = [
                      "hero",
                      "text",
                      "image",
                      "model",
                      "card",
                      "stats",
                      "quote",
	                      "gallery",
	                      "button",
	                      "divider",
                          "page",
                          "menu",
                          "color",
                          "slider",
                          "assets",
                          "marketplace",
                          "contact",
                          "tags",
                          "asset",
	                  ];
                  const numberOr = (
                      value: unknown,
                      fallback: number,
                      min: number,
                      max: number
                  ) => {
                      const parsed = Number(value);
                      if (!Number.isFinite(parsed)) return fallback;
                      return Math.max(min, Math.min(max, Math.round(parsed)));
                  };
                  return {
                      id:
                          typeof node?.id === "string"
                              ? node.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80)
                              : "",
                      type: allowedTypes.includes(type) ? type : "card",
                      label: sanitizeUserText(
                          typeof node?.label === "string"
                              ? node.label
                              : "Component"
                      ).slice(0, 80),
                      content: sanitizeUserText(
                          typeof node?.content === "string" ? node.content : ""
                      ).slice(0, 800),
	                      url:
                          typeof node?.url === "string" &&
                          (/^https?:\/\//i.test(node.url) ||
                              node.url.startsWith("/api/media/") ||
                              node.url.startsWith("/media/"))
	                              ? node.url
	                              : "",
                          font:
                              typeof node?.font === "string" &&
                              ["display", "sans", "serif", "mono", "rounded"].includes(node.font)
                                  ? node.font
                                  : "",
                          radius: numberOr(node?.radius, 14, 0, 999),
                          color:
                              typeof node?.color === "string" &&
                              /^#[0-9a-f]{6}$/i.test(node.color)
                                  ? node.color
                                  : "",
                          asset:
                              typeof node?.asset === "string" &&
                              resolvePortfolioAsset(node.asset)
                                  ? node.asset
                                  : "",
                          parentId:
                              typeof node?.parentId === "string"
                                  ? node.parentId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80)
                                  : "",
                          items: Array.isArray(node?.items)
                              ? node.items
                                    .slice(0, 12)
                                    .map((item: any) => ({
                                        id:
                                            typeof item?.id === "string"
                                                ? item.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80)
                                                : "",
                                        label: sanitizeUserText(
                                            typeof item?.label === "string"
                                                ? item.label
                                                : "Page"
                                        ).slice(0, 80),
                                    }))
                                    .filter((item: { id: string; label: string }) => item.id && item.label)
                              : [],
	                      x: numberOr(node?.x, 0, 0, 2800),
	                      y: numberOr(node?.y, 0, 0, 2000),
	                      w: numberOr(node?.w, 280, 120, 1800),
	                      h: numberOr(node?.h, 160, 36, 1200),
                      z: numberOr(node?.z, 1, -1000, 1000),
                  };
              })
              .filter((node) => node.id || node.label || node.content || node.url)
        : [];
    const customLayoutActive =
        customLayoutRaw?.mode === "custom" && customNodes.length > 0;
    const customColorEnabled = Boolean(decoration);
    const customRenderer = createPortfolioCustomRenderer();
    const customRenderContext: PortfolioCustomRenderContext = {
        colorEnabled: customColorEnabled,
        resolveUrl: (node) => (node.url ? signMediaUrlIfNeeded(node.url) : ""),
        resolveAsset: (assetId) => resolvePortfolioAsset(assetId),
        galleryImages: visibleMediaItems
            .filter((item) => item.mediaType === "IMAGE" && item.url)
            .map((item) => ({
                url: signMediaUrlIfNeeded(item.url),
                alt: item.caption ? sanitizeUserText(item.caption) : "Portfolio media",
            })),
        childrenOf: (id) =>
            customNodes.filter((node) => node.parentId === id).sort((a, b) => a.z - b.z),
    };
    const { width: customCanvasWidth, height: customCanvasHeight } =
        customRenderer.canvasSize(customNodes);
    const customLayoutSection = customLayoutActive
        ? `
            <section class="section-block portfolio-custom-published u-stack-18" id="portfolio-custom-layout">
                <div class="portfolio-section-header">
                    <div>
                        <span class="portfolio-section-kicker">Custom Canvas</span>
                        <h2>${escapeHtml(safeTitle || "Portfolio Layout")}</h2>
                    </div>
                    <p class="portfolio-media-hint">
                        This page is rendered from the creator's freeform canvas.
                    </p>
                </div>
                <p class="pp-canvas-mobile-note">
                    This freeform canvas is laid out for a wider screen, scroll the frame below, or open on a larger display for the full layout.
                </p>
                <div class="custom-published-frame">
                    <div
                        class="custom-published-canvas"
                        style="width:${customCanvasWidth}px;height:${customCanvasHeight}px;"
                    >
                        ${customRenderer.renderCanvas(customNodes, customRenderContext)}
                    </div>
                </div>
            </section>
        `
        : "";
    const hireablePostsSection = hireablePostsCount
        ? `
            <section class="section-block portfolio-marketplace-section" id="portfolio-hire">
                <div class="portfolio-marketplace-header u-stack-8">
                    <h2>Verified hireable listings</h2>
                    <p>Only active for-hire marketplace posts with verified skill roles are shown here.</p>
                </div>
                <div class="portfolio-marketplace-grid">
                    ${hireableMarketplacePosts
                        .map(
                            (post) => `
                                <article class="portfolio-marketplace-card">
                                    <div class="portfolio-marketplace-card-head">
                                        <div>
                                            <span class="badge">For Hire</span>
                                            <h3>${escapeHtml(post.title)}</h3>
                                        </div>
                                        ${renderSkillRoleBadge({
                                            key: post.roleKey,
                                            label: post.roleLabel,
                                            size: "sm",
                                        })}
                                    </div>
                                    <p>${escapeHtml(post.summary)}</p>
                                    <div class="portfolio-marketplace-meta">
                                        <span>${escapeHtml(post.paymentSummary)}</span>
                                        <span>${escapeHtml(
                                            post.createdAt
                                                ? `Listed ${post.createdAt.toLocaleDateString()}`
                                                : "Recently listed"
                                        )}</span>
                                        <span>${escapeHtml(developerMoonSummary)}</span>
                                    </div>
                                    <div class="portfolio-marketplace-actions u-row-10-2">
                                        <a class="apply-button" href="/marketplace?post=${escapeHtml(
                                            post.id
                                        )}&apply=1">Link with developer</a>
                                        <a class="ghost-button" href="/marketplace?post=${escapeHtml(
                                            post.id
                                        )}">View Details</a>
                                        ${
                                            post.messageUrl
                                                ? `<a class="ghost-button" href="${escapeHtml(
                                                      post.messageUrl
                                                  )}" target="_blank" rel="noopener">Open Discord</a>`
                                                : ""
                                        }
                                        <button type="button" class="ghost-button" data-open-rate-modal>Rate developer</button>
                                        <button type="button" class="ghost-button" data-open-report-modal>Report</button>
                                    </div>
                                </article>
                            `
                        )
                        .join("")}
                </div>
            </section>
        `
        : "";
    const immersiveSourceLabel = escapeHtml(
        immersiveSourceHost || immersiveSiteTitle || "Imported site"
    );
    // Primary hire action. With a hireable post the buyer lands on that post's
    // apply flow; without one, the creator has nothing open to apply to, so
    // the action is an honest search scoped to what they do rather than a CTA
    // that leads to a dead end.
    const contactPrimaryHref = primaryHirePostId
        ? `/marketplace?post=${escapeHtml(primaryHirePostId)}&apply=1`
        : `/marketplace?search=${encodeURIComponent(portfolio.slug)}`;
    const contactPrimaryLabel = primaryHirePostId
        ? "Send hire request"
        : "Find similar creators";
    const immersiveOpenButton = renderImmersiveIconButton({
        label: "Open website",
        icon: IMMERSIVE_CONTROL_ICONS.open,
        href: immersiveImportSource || undefined,
        targetBlank: true,
        tone: "primary",
    });
    const immersiveHireButton = renderImmersiveIconButton({
        label: "Hire or purchase",
        icon: IMMERSIVE_CONTROL_ICONS.hire,
        href: contactPrimaryHref,
    });
    const immersiveContactButton = renderImmersiveIconButton({
        label: "Contact creator",
        icon: IMMERSIVE_CONTROL_ICONS.contact,
        attributes: 'data-open-contact-modal',
    });
    const immersiveRateButton = renderImmersiveIconButton({
        label: "Rate developer",
        icon: IMMERSIVE_CONTROL_ICONS.rate,
        attributes: 'data-open-rate-modal',
    });
    const immersiveReportButton = renderImmersiveIconButton({
        label: "Report creator",
        icon: IMMERSIVE_CONTROL_ICONS.report,
        attributes: 'data-open-report-modal',
        tone: "danger",
    });
    const immersiveShrinkButton = `
        <button
            type="button"
            class="portfolio-immersive-icon-button is-muted"
            data-immersive-shrink
            data-label="Shrink preview"
            data-label-shrink="Shrink preview"
            data-label-expand="Expand preview"
            aria-pressed="false"
            aria-label="Shrink preview"
            data-vd-tip="Shrink preview"
        >
            <span class="portfolio-immersive-icon-state portfolio-immersive-icon-state--shrink" aria-hidden="true">${IMMERSIVE_CONTROL_ICONS.shrink}</span>
            <span class="portfolio-immersive-icon-state portfolio-immersive-icon-state--expand" aria-hidden="true">${IMMERSIVE_CONTROL_ICONS.expand}</span>
            <span class="portfolio-immersive-sr-only">Shrink preview</span>
        </button>
    `;
    const immersiveSiteSection = immersiveImportSource
        ? `
            <section class="section-block portfolio-immersive-section">
                <div class="portfolio-immersive-shell">
                    <div class="portfolio-immersive-stage">
                        <span class="portfolio-immersive-stage-glow" aria-hidden="true"></span>
                        <span class="portfolio-immersive-stage-grid" aria-hidden="true"></span>
                        <div class="portfolio-immersive-window">
                            <div class="portfolio-immersive-titlebar" role="group" aria-label="Imported website">
                                <span class="portfolio-immersive-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                                <span class="portfolio-immersive-chip">
                                    <span class="portfolio-immersive-chip-icon" aria-hidden="true">${IMMERSIVE_CONTROL_ICONS.site}</span>
                                    <span>${immersiveSourceLabel}</span>
                                </span>
                                <div class="portfolio-immersive-toolbar" role="group" aria-label="Imported website controls">
                                    <div class="portfolio-immersive-toolbar-primary">
                                        ${immersiveOpenButton}
                                        ${immersiveHireButton}
                                    </div>
                                    <span class="portfolio-immersive-toolbar-sep" aria-hidden="true"></span>
                                    <div class="portfolio-immersive-toolbar-utility">
                                        ${immersiveContactButton}
                                        ${immersiveRateButton}
                                        ${immersiveShrinkButton}
                                        ${immersiveReportButton}
                                    </div>
                                </div>
                            </div>
                            <div class="portfolio-immersive-frame-shell">
                                <iframe
                                    class="portfolio-immersive-frame"
                                    src="${escapeHtml(immersiveImportSource)}"
                                    title="Imported website immersive preview"
                                    loading="lazy"
                                    referrerpolicy="strict-origin-when-cross-origin"
                                    sandbox="allow-downloads allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
                                ></iframe>
                            </div>
                        </div>
                        <p class="portfolio-immersive-caption">Live imported website - presented on VinDevs</p>
                    </div>
                </div>
            </section>
        `
        : "";
    // Clean the rendered bio so the page never shows an "About" heading stack:
    // 1) drop repeated headings with identical text (a wizard bug wrote the
    //    same "## About" before every interview answer), and
    // 2) drop a leading "About"-style heading entirely, because the section
    //    already carries its own About header.
    const seenAboutHeadings = new Set<string>();
    let aboutBody = about.replace(
        /<h([3-5])>([\s\S]*?)<\/h\1>/gi,
        (match, _level, inner) => {
            const key = String(inner)
                .replace(/<[^>]+>/g, "")
                .trim()
                .toLowerCase();
            if (!key) return match;
            if (seenAboutHeadings.has(key)) return "";
            seenAboutHeadings.add(key);
            return match;
        }
    );
    aboutBody = aboutBody.replace(
        /^\s*<h[3-5]>\s*about(?:\s+me|\s+us)?\s*<\/h[3-5]>/i,
        ""
    );
    const aboutStartsWithHeading = /^\s*<h[3-5]>/i.test(aboutBody);
    const aboutSection = immersiveImportSource || customLayoutActive
        ? ""
        : `
            <section class="section-block pp-about" id="portfolio-about">
                <div class="pp-section-head">
                    ${
                        aboutStartsWithHeading
                            ? ""
                            : `<h2>About ${escapeHtml(
                                  creatorName || "this creator"
                              )}</h2>`
                    }
                </div>
                <div class="pp-about-body markdown-body">${aboutBody}</div>
            </section>
        `;
    const focusToolsSection =
        immersiveImportSource || customLayoutActive ? "" : servicesBlock;
    const reviewsSectionOutput = reviewsSection;
    const gallerySectionOutput =
        immersiveImportSource || customLayoutActive ? "" : gallerySection;
    const linksSectionOutput =
        immersiveImportSource || customLayoutActive ? "" : linksSection;
    const hireablePostsSectionOutput = hireablePostsSection;
    const assetsForSaleSectionOutput = assetsForSaleSection;
    const soldAssetsSectionOutput = soldAssetsSection;
    const immersiveModeClass = immersiveImportSource ? " portfolio-import-mode" : "";
    const immersiveAssetClass =
        immersiveImportSource && (assetListings.length || soldListingMap.size)
            ? " portfolio-import-has-assets"
            : "";
    const immersiveSourceAttr = immersiveImportSource
        ? ` data-portfolio-import-source="${escapeHtml(immersiveImportSource)}"`
        : "";
    const immersivePreviewAttr = immersivePreviewImageUrl
        ? ` data-portfolio-import-preview="${escapeHtml(immersivePreviewImageUrl)}"`
        : "";
    const immersiveTitleAttr = immersiveImportSource
        ? ` data-portfolio-immersive-title="${escapeHtml(immersiveSiteTitle)}"`
        : "";
    // Direct email is shown only to the creator and staff previewing the page.
    // Publishing a live mailto: on an indexable portfolio is the most direct
    // way for a buyer to leave the platform before any protected request
    // exists, the discovery happens here and the deal happens in an inbox, so
    // no fee is earned and neither side gets scope, evidence or protection.
    // Everyone else is routed through the protected request instead.
    const canSeeDirectContact = isOwner || isStaff || canPreview;
    const contactEmailButton =
        portfolio.contactEmail && canSeeDirectContact
            ? `<a class="ghost-button" href="mailto:${escapeHtml(
                  portfolio.contactEmail
              )}">Email creator</a>`
            : "";
    const marketplaceCtaHref = hireablePostsCount
        ? "#portfolio-hire"
        : assetListings.length
        ? "#portfolio-assets-sale"
        : "";
    const showInternalStatus = isOwner || isStaff || canPreview || !portfolio.isPublic;
    const heroToolbar = `
        <div class="pp-hero-toolbar">
            <span class="status-pill" data-status="${escapeHtml(
                portfolio.status
            )}">${escapeHtml(statusMeta.label)}</span>
            <div class="share-buttons">
                <button
                    type="button"
                    class="ghost-button"
                    id="portfolio-share-button"
                    data-link="${portfolio.isPublic ? escapeHtml(shareUrl) : ""}"
                    ${shareDisabled}
                    data-vd-tip="${
                        portfolio.isPublic
                            ? "Copy public link"
                            : portfolio.status === "Approved" &&
                              importerPaymentRequired
                            ? "Public link unlocks after importer checkout"
                            : "Public link unlocks after approval"
                    }"
                >
                    ${escapeHtml(shareButtonText)}
                </button>
                ${
                    showInternalStatus
                        ? `<button
                                type="button"
                                class="ghost-button"
                                id="portfolio-preview-button"
                                data-link="${escapeHtml(previewUrl)}"
                                data-vd-tip="Copy private preview link"
                            >
                                Copy preview link
                            </button>`
                        : ""
                }
            </div>
        </div>
        ${
            showInternalStatus
                ? `<p class="status-description">${statusDescription}</p>${statusFeedback}`
                : ""
        }
    `;
    const heroSection = `
        <section class="section-block pp-hero">
            ${heroBackdropMarkup}
            ${heroToolbar}
            <div class="pp-hero-main">
                ${avatarMarkup}
                <div class="pp-id">
                    <div class="pp-id-eyebrow">
                        <span class="subtle">Creator portfolio</span>
                        ${decorationBadge}
                        ${
                            creatorName
                                ? `<span class="pp-id-name">by <strong>${escapeHtml(
                                      creatorName
                                  )}</strong></span>`
                                : ""
                        }
                    </div>
                    ${decorationEmblem}
                    <h1>${escapeHtml(safeTitle || "Untitled Portfolio")}</h1>
                    <p class="pp-tagline">${tagline}</p>
                    <div class="pp-meta-row">
                        <span class="pp-availability">${availability}</span>
                        <span class="pp-rate-line">Rates: <strong>${rateCard}</strong></span>
                    </div>
                    ${
                        focusChipsHero
                            ? `<div class="preview-chip-row">${focusChipsHero}</div>`
                            : ""
                    }
                    <div class="pp-cta-row">
                        <a class="apply-button" href="${contactPrimaryHref}">Start a protected deal</a>
                        ${
                            marketplaceCtaHref
                                ? `<a class="ghost-button" href="${marketplaceCtaHref}">View marketplace listings</a>`
                                : `<a class="ghost-button" href="/marketplace">Browse marketplace</a>`
                        }
                        <button class="ghost-button" type="button" id="portfolio-contact-open" data-open-contact-modal>Contact options</button>
                    </div>
                    <div class="pp-quiet-row">
                        <button class="ghost-button${likeRecord ? " is-on" : ""}" id="portfolio-like" data-id="${portfolio.id}" aria-pressed="${likeRecord ? "true" : "false"}">
                            ${HEART_ICON} <span id="portfolio-like-label">${likeRecord ? "Unlike" : "Like"}</span> <span id="portfolio-like-count">(${likes})</span>
                        </button>
                        <button
                            class="ghost-button"
                            id="portfolio-rate"
                            data-target-id="${escapeHtml(
                                // The rate action needs the developer's id, but a
                                // viewer who cannot rate has no use for it, and
                                // emitting it would publish a raw snowflake to
                                // anonymous readers and crawlers.
                                viewerCanRateDeveloper ? portfolio.discordId : ""
                            )}"
                            data-case-id="${escapeHtml(eligibleRateCase?.id ?? "")}"
                            data-vd-tip="${escapeHtml(viewerRateHint)}"
                            ${viewerCanRateDeveloper ? "" : "disabled"}
                        >Rate developer</button>
                        <button class="ghost-button" id="portfolio-report" data-id="${portfolio.id}">Report</button>
                    </div>
                    <p class="subtle portfolio-rate-hint" id="portfolio-rate-hint">${escapeHtml(
                        session
                            ? `${viewerRateHint} Your latest: ${viewerMoonSummary}.`
                            : viewerRateHint
                    )}</p>
                    ${ownerBanner}
                    ${previewBanner}
                    ${staffBanner}
                </div>
            </div>
        </section>
    `;
    const contactBand = `
        <section class="section-block pp-cta-band" id="portfolio-contact">
            <div class="pp-section-head">
                <h2 class="pp-cta-heading">Work with ${escapeHtml(
                    creatorName || safeTitle || "this creator"
                )}</h2>
                <p class="pp-cta-copy">Preferred contact: ${contactLabel}</p>
                <p class="pp-cta-copy">Deals can run through the protected deal flow, so payment and delivery stay covered on both sides.</p>
            </div>
            <div class="pp-cta-row">
                <a class="apply-button" href="${contactPrimaryHref}">${escapeHtml(
                    contactPrimaryLabel
                )}</a>
                ${primaryHirePostId ? "" : `<a class="ghost-button" href="/marketplace">Browse marketplace</a>`}
                ${contactEmailButton}
            </div>
            ${
                customDomainBlock || importSourceBlock
                    ? `<div class="pp-cta-meta">${customDomainBlock}${importSourceBlock}</div>`
                    : ""
            }
            ${autoAttachBlock}
            <p class="pp-engagement-line" id="portfolio-engagement-summary">${likes} ${likesLabel} - ${reports} ${reportsLabel} - ${developerRatingCount} moon rating${developerRatingCount === 1 ? "" : "s"}</p>
        </section>
    `;

    const body = `
        <link rel="stylesheet" href="/ux/portfolio-public.css?v=20260812-type-b" />
        <div class="portfolio-page${decoration ? " portfolio-page-decorated" : ""}${decorationMotionClass}${immersiveModeClass}${immersiveAssetClass}"${decorationStyle}${immersiveSourceAttr}${immersivePreviewAttr}${immersiveTitleAttr}>
        <div class="portfolio-scene" aria-hidden="true"${decorationSceneAttributes}></div>
        ${decorationSceneScript}
        <div class="section-group portfolio-shell${decoration ? " portfolio-shell-decorated" : ""}">
        ${heroSection}
        ${proofStrip}
        ${immersiveSiteSection}
        ${customLayoutSection}
        ${gallerySectionOutput}
        ${aboutSection}
        ${focusToolsSection}
        ${reviewsSectionOutput}
        ${linksSectionOutput}
        ${hireablePostsSectionOutput}
        ${assetsForSaleSectionOutput}
        ${soldAssetsSectionOutput}
        ${contactBand}
        </div>
        </div>
        <div id="portfolio-report-modal" class="modal figma-modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content figma-modal-card">
                <button class="modal-close" type="button">&times;</button>
                <div class="figma-modal-header u-stack-8">
                    <span class="figma-modal-kicker">Safety</span>
                    <h3>Report portfolio</h3>
                    <p>Flag suspicious, copied, or policy-violating content for staff review.</p>
                </div>
                <form id="portfolio-report-form" style="display:flex;flex-direction:column;gap:14px;">
                    <label>
                        <span>Reason</span>
                        <textarea name="reason" rows="4" placeholder="Explain why this portfolio should be reviewed." required></textarea>
                    </label>
                    <label>
                        <span>Evidence URL (optional)</span>
                        <input type="url" name="evidenceUrl" placeholder="https://" />
                    </label>
                    <div class="figma-modal-actions">
                        <button class="apply-button" type="submit">Submit report</button>
                        <button class="ghost-button" type="button" id="portfolio-report-cancel">Cancel</button>
                    </div>
                    <p id="portfolio-report-status" style="display:none;margin:0;"></p>
                </form>
            </div>
        </div>
        <div id="portfolio-contact-modal" class="modal figma-modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content figma-modal-card">
                <button class="modal-close" type="button">&times;</button>
                <div class="figma-modal-header u-stack-8">
                    <span class="figma-modal-kicker">Contact</span>
                    <h3>Contact creator</h3>
                    <p>Send a scoped request with timeline, budget, and expected deliverables.</p>
                </div>
                <div class="meta-card">
                    <span class="subtle">Preferred contact</span>
                    <strong>${contactLabel}</strong>
                </div>
                <div class="meta-card">
                    <span class="subtle">Moon reputation</span>
                    <strong id="portfolio-contact-moon">${escapeHtml(
                        developerMoonSummary
                    )}</strong>
                    <span class="subtle">${escapeHtml(
                        `${developerRatingCount} approved moon rating${
                            developerRatingCount === 1 ? "" : "s"
                        }`
                    )}</span>
                </div>
                <div class="figma-modal-actions">
                    <a class="apply-button" href="${contactPrimaryHref}">${escapeHtml(
                        contactPrimaryLabel
                    )}</a>
                    ${contactEmailButton}
                    <button class="ghost-button" type="button" id="portfolio-contact-cancel">Close</button>
                </div>
            </div>
        </div>
        <div id="portfolio-rate-modal" class="modal figma-modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content figma-modal-card">
                <button class="modal-close" type="button">&times;</button>
                <div class="figma-modal-header u-stack-8">
                    <span class="figma-modal-kicker">Moon Review</span>
                    <h3>Rate developer</h3>
                    <p>Use the same moon phases from protected deals. Reviews are published after marketplace staff approval.</p>
                </div>
                <form id="portfolio-rate-form" style="display:flex;flex-direction:column;gap:14px;">
                    <label>
                        <span>Moon Phase</span>
                        <input type="hidden" name="score" value="" />
                        <div class="case-moon-options" id="portfolio-rate-options">
                            ${MOON_PHASES.map(
                                (phase) => `
                                    <button type="button" class="ghost-button case-moon-option" data-score="${phase.score}">
                                        <span class="case-moon-icon">${phase.icon}</span>
                                        <span class="case-moon-label">${phase.label}</span>
                                    </button>
                                `
                            ).join("")}
                        </div>
                    </label>
                    <label>
                        <span>Evidence URL (optional)</span>
                        <input type="url" name="evidenceUrl" placeholder="https://..." value="${escapeHtml(
                            viewerPendingMoonReview?.evidenceUrl ?? ""
                        )}" />
                    </label>
                    <label>
                        <span>Interactions</span>
                        <textarea name="interactions" rows="3" placeholder="How often did you communicate, and how responsive was delivery?">${escapeHtml(
                            viewerPendingMoonReview?.interactions ?? ""
                        )}</textarea>
                    </label>
                    <label>
                        <span>Reasons</span>
                        <textarea name="reasons" rows="4" placeholder="Describe communication quality, delivery clarity, and outcome." required>${escapeHtml(
                            viewerPendingMoonReview?.reasons ??
                                viewerPendingMoonReview?.feedback ??
                                viewerMoonReview?.feedback ??
                                ""
                        )}</textarea>
                    </label>
                    <div class="figma-modal-actions">
                        <button class="apply-button" type="submit">Submit for review</button>
                        <button class="ghost-button" type="button" id="portfolio-rate-cancel">Cancel</button>
                    </div>
                    <p id="portfolio-rate-status" style="display:none;margin:0;"></p>
                </form>
            </div>
        </div>
        ${
            hasModelMedia
                ? `
        <div id="portfolio-model-modal" class="modal model-viewer-overlay" data-model-modal>
            <div class="modal-backdrop"></div>
            <div class="modal-content model-viewer-modal">
                <button class="modal-close" type="button" aria-label="Close">&times;</button>
                <div
                    id="portfolio-model-modal-viewer"
                    class="model-three-frame modal-model-frame"
                    data-model-src=""
                    data-model-ext=""
                    data-model-name="3D model preview"
                ></div>
                <p class="model-modal-caption" id="portfolio-model-modal-caption"></p>
            </div>
        </div>
        `
                : ""
        }
        <script type="module">
            const notify = (title, body, tone = "info") => {
                try {
                    window.dispatchEvent(
                        new CustomEvent("vindevs:toast", {
                            detail: { title, body, tone },
                        })
                    );
                } catch {
                    /* noop */
                }
            };
            const hasWebGL = () => {
                try {
                    const canvas = document.createElement("canvas");
                    return (
                        !!window.WebGLRenderingContext &&
                        (canvas.getContext("webgl") || canvas.getContext("experimental-webgl"))
                    );
                } catch {
                    return false;
                }
            };
            const immersivePageRoot = document.querySelector(
                ".portfolio-page.portfolio-import-mode"
            );
            const clampChannel = (value) =>
                Math.max(0, Math.min(255, Math.round(value)));
            const normalizeRgb = (value, fallback) => {
                if (!Array.isArray(value) || value.length < 3) return [...fallback];
                return [
                    clampChannel(value[0]),
                    clampChannel(value[1]),
                    clampChannel(value[2]),
                ];
            };
            const colorToCss = (rgb) =>
                rgb.map((channel) => clampChannel(channel)).join(", ");
            const luminance = (rgb) =>
                (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
            const blendColors = (a, b, ratio) =>
                a.map((channel, index) =>
                    clampChannel(channel * (1 - ratio) + b[index] * ratio)
                );
            const colorDistance = (a, b) =>
                Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            const parseCssRgb = (value) => {
                if (typeof value !== "string") return null;
                const match = value.match(/rgba?\(([^)]+)\)/i);
                if (!match) return null;
                const parts = match[1]
                    .split(",")
                    .slice(0, 3)
                    .map((entry) => Number.parseFloat(entry.trim()));
                if (parts.some((entry) => !Number.isFinite(entry))) return null;
                return [
                    clampChannel(parts[0]),
                    clampChannel(parts[1]),
                    clampChannel(parts[2]),
                ];
            };
            const ensureReadableInk = (ink, surface) => {
                if (colorDistance(ink, surface) >= 106) return ink;
                return luminance(surface) > 0.54 ? [16, 20, 28] : [247, 244, 239];
            };

            const applyImmersivePalette = (palette) => {
                if (!document.body) return;
                const defaultPrimary = [95, 227, 197];
                const defaultSecondary = [126, 166, 255];
                const defaultShadow = [8, 10, 16];
                const primary = normalizeRgb(palette?.primary, defaultPrimary);
                const secondary = normalizeRgb(palette?.secondary, defaultSecondary);
                const shadow = normalizeRgb(palette?.shadow, defaultShadow);
                const surface = normalizeRgb(
                    palette?.surface,
                    blendColors(shadow, primary, 0.22)
                );
                const canvas = normalizeRgb(
                    palette?.canvas,
                    blendColors(shadow, [0, 0, 0], 0.22)
                );
                const border = normalizeRgb(
                    palette?.border,
                    blendColors(primary, secondary, 0.46)
                );
                const ink = ensureReadableInk(
                    normalizeRgb(palette?.ink, [247, 244, 239]),
                    surface
                );
                document.body.setAttribute("data-immersive-portfolio", "true");
                document.body.setAttribute("data-immersive-nav", "true");
                const root = document.documentElement;
                root.style.setProperty(
                    "--immersive-nav-primary-rgb",
                    colorToCss(primary)
                );
                root.style.setProperty(
                    "--immersive-nav-secondary-rgb",
                    colorToCss(secondary)
                );
                root.style.setProperty("--immersive-nav-ink-rgb", colorToCss(ink));
                root.style.setProperty(
                    "--immersive-nav-shadow-rgb",
                    colorToCss(shadow)
                );
                root.style.setProperty(
                    "--immersive-nav-surface-rgb",
                    colorToCss(surface)
                );
                root.style.setProperty(
                    "--immersive-nav-canvas-rgb",
                    colorToCss(canvas)
                );
                root.style.setProperty(
                    "--immersive-nav-border-rgb",
                    colorToCss(border)
                );
            };

            const resolvePaletteFromImage = (imageUrl) =>
                new Promise((resolve, reject) => {
                    const image = new Image();
                    image.crossOrigin = "anonymous";
                    image.referrerPolicy = "no-referrer";
                    image.onload = () => {
                        try {
                            const size = 68;
                            const canvas = document.createElement("canvas");
                            canvas.width = size;
                            canvas.height = size;
                            const context = canvas.getContext("2d", {
                                willReadFrequently: true,
                            });
                            if (!context) {
                                reject(new Error("canvas_context_unavailable"));
                                return;
                            }
                            context.drawImage(image, 0, 0, size, size);
                            const pixels = context.getImageData(
                                0,
                                0,
                                size,
                                size
                            ).data;
                            const sum = [0, 0, 0];
                            let weightSum = 0;
                            const candidates = [];
                            const weightedBuckets = new Map();
                            for (let index = 0; index < pixels.length; index += 16) {
                                const alpha = pixels[index + 3] / 255;
                                if (alpha < 0.45) continue;
                                const r = pixels[index];
                                const g = pixels[index + 1];
                                const b = pixels[index + 2];
                                const max = Math.max(r, g, b);
                                const min = Math.min(r, g, b);
                                const spread = max - min;
                                const saturation = max === 0 ? 0 : spread / max;
                                const tone = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
                                if (tone < 0.04 || tone > 0.97) continue;
                                const weight = 0.35 + saturation * 1.65;
                                sum[0] += r * weight;
                                sum[1] += g * weight;
                                sum[2] += b * weight;
                                weightSum += weight;
                                const bucketKey = [
                                    Math.round(r / 26),
                                    Math.round(g / 26),
                                    Math.round(b / 26),
                                ].join("-");
                                const bucket = weightedBuckets.get(bucketKey) ?? {
                                    weight: 0,
                                    rgb: [0, 0, 0],
                                };
                                bucket.weight += weight;
                                bucket.rgb[0] += r * weight;
                                bucket.rgb[1] += g * weight;
                                bucket.rgb[2] += b * weight;
                                weightedBuckets.set(bucketKey, bucket);
                                if (
                                    saturation > 0.16 &&
                                    tone > 0.14 &&
                                    tone < 0.9
                                ) {
                                    candidates.push({
                                        rgb: [r, g, b],
                                        score:
                                            saturation * 1.35 +
                                            (1 - Math.abs(tone - 0.5)) * 0.45,
                                    });
                                }
                            }
                            if (weightSum < 1) {
                                reject(new Error("palette_sample_empty"));
                                return;
                            }
                            const average = [
                                clampChannel(sum[0] / weightSum),
                                clampChannel(sum[1] / weightSum),
                                clampChannel(sum[2] / weightSum),
                            ];
                            let dominant = average;
                            let dominantWeight = 0;
                            weightedBuckets.forEach((bucket) => {
                                if (bucket.weight <= dominantWeight) return;
                                dominantWeight = bucket.weight;
                                dominant = [
                                    clampChannel(bucket.rgb[0] / bucket.weight),
                                    clampChannel(bucket.rgb[1] / bucket.weight),
                                    clampChannel(bucket.rgb[2] / bucket.weight),
                                ];
                            });
                            candidates.sort((a, b) => b.score - a.score);
                            const primary = candidates[0]?.rgb ?? dominant;
                            const secondaryCandidate = candidates.find(
                                (item) =>
                                    colorDistance(item.rgb, primary) > 72
                            );
                            const secondary = secondaryCandidate
                                ? secondaryCandidate.rgb
                                : blendColors(average, [255, 255, 255], 0.18);
                            const ink =
                                luminance(average) > 0.54
                                    ? [20, 22, 28]
                                    : [247, 244, 239];
                            const shadow = blendColors(
                                average,
                                [8, 10, 16],
                                0.78
                            );
                            const surface = blendColors(shadow, primary, 0.26);
                            const border = blendColors(primary, secondary, 0.42);
                            resolve({
                                primary,
                                secondary,
                                ink,
                                shadow,
                                surface,
                                border,
                            });
                        } catch (error) {
                            reject(error);
                        }
                    };
                    image.onerror = () =>
                        reject(new Error("palette_image_load_failed"));
                    image.src = imageUrl;
                });
            const resolvePaletteFromFrame = (frame) =>
                new Promise((resolve, reject) => {
                    if (!(frame instanceof HTMLIFrameElement)) {
                        reject(new Error("palette_frame_missing"));
                        return;
                    }
                    try {
                        const frameWindow = frame.contentWindow;
                        const frameDoc = frame.contentDocument;
                        if (!frameWindow || !frameDoc) {
                            reject(new Error("palette_frame_unavailable"));
                            return;
                        }
                        const rootElement = frameDoc.documentElement;
                        const bodyElement = frameDoc.body ?? rootElement;
                        const rootStyle = frameWindow.getComputedStyle(rootElement);
                        const bodyStyle = frameWindow.getComputedStyle(bodyElement);
                        const baseSurface =
                            parseCssRgb(bodyStyle.backgroundColor) ??
                            parseCssRgb(rootStyle.backgroundColor);
                        if (!baseSurface) {
                            reject(new Error("palette_frame_surface_missing"));
                            return;
                        }
                        const textInk =
                            parseCssRgb(bodyStyle.color) ??
                            parseCssRgb(rootStyle.color) ??
                            [247, 244, 239];
                        const accentElement = frameDoc.querySelector(
                            "a, button, h1, h2, h3, [style*='color']"
                        );
                        const accentColor = accentElement
                            ? parseCssRgb(
                                  frameWindow.getComputedStyle(accentElement).color
                              )
                            : null;
                        const primary =
                            accentColor ??
                            blendColors(baseSurface, [255, 255, 255], 0.2);
                        const secondary = blendColors(primary, [255, 255, 255], 0.18);
                        const shadow = blendColors(baseSurface, [8, 10, 16], 0.62);
                        resolve({
                            primary,
                            secondary,
                            ink: textInk,
                            shadow,
                            surface: blendColors(baseSurface, shadow, 0.4),
                            canvas: blendColors(shadow, [6, 8, 12], 0.34),
                            border: blendColors(primary, textInk, 0.35),
                        });
                    } catch (error) {
                        reject(error);
                    }
                });

            if (immersivePageRoot) {
                const fallbackPalette = {
                    primary: [95, 227, 197],
                    secondary: [126, 166, 255],
                    ink: [247, 244, 239],
                    shadow: [8, 10, 16],
                };
                applyImmersivePalette(fallbackPalette);
                const immersiveFrame = immersivePageRoot.querySelector(
                    ".portfolio-immersive-frame"
                );
                const tryFramePalette = () =>
                    resolvePaletteFromFrame(immersiveFrame).then((palette) =>
                        applyImmersivePalette(palette)
                    );
                if (immersiveFrame instanceof HTMLIFrameElement) {
                    immersiveFrame.addEventListener("load", () => {
                        tryFramePalette().catch(() => null);
                    });
                }
                const previewSource = immersivePageRoot.getAttribute(
                    "data-portfolio-import-preview"
                );
                if (previewSource) {
                    resolvePaletteFromImage(previewSource)
                        .then((palette) => applyImmersivePalette(palette))
                        .catch(() => tryFramePalette().catch(() => null));
                } else {
                    tryFramePalette().catch(() => null);
                }
            }

            const loadThreeCore = (() => {
                let promise;
                return () => {
                    if (!promise) {
                        promise = (async () => {
                            const THREE = await import("https://esm.sh/three@0.165.0");
                            const { OrbitControls } = await import("https://esm.sh/three@0.165.0/examples/jsm/controls/OrbitControls");
                            return { THREE, OrbitControls };
                        })();
                    }
                    return promise;
                };
            })();

            const loaderFactories = {
                glb: async () => {
                    const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
                        import("https://esm.sh/three@0.165.0/examples/jsm/loaders/GLTFLoader"),
                        import("https://esm.sh/three@0.165.0/examples/jsm/loaders/DRACOLoader"),
                    ]);
                    const loader = new GLTFLoader();
                    const draco = new DRACOLoader();
                    draco.setDecoderPath("https://cdn.jsdelivr.net/npm/three@0.165.0/examples/jsm/libs/draco/");
                    loader.setDRACOLoader(draco);
                    return loader;
                },
                gltf: async () => loaderFactories.glb(),
                fbx: async () => {
                    const { FBXLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/FBXLoader");
                    return new FBXLoader();
                },
                obj: async () => {
                    const { OBJLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/OBJLoader");
                    return new OBJLoader();
                },
                stl: async () => {
                    const { STLLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/STLLoader");
                    return new STLLoader();
                },
                ply: async () => {
                    const { PLYLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/PLYLoader");
                    return new PLYLoader();
                },
            };

            const supportedExtensions = ["glb", "gltf", "fbx", "obj", "stl", "ply"];

            const inferExtension = (source) => {
                if (!source) return "";
                const cleaned = source.split("?")[0]?.split("#")[0] ?? source;
                const segments = cleaned.split(".");
                if (segments.length < 2) return "";
                return segments.pop().toLowerCase();
            };

            const activeViewers = new WeakMap();

            const createViewer = async (frame) => {
                const fallback = document.createElement("div");
                fallback.className = "model-three-fallback";
                fallback.innerHTML =
                    '<div class="model-three-fallback-media" aria-hidden="true"></div>' +
                    '<div class="model-three-fallback-body">' +
                    "<strong>2D preview</strong>" +
                    '<p data-model-fallback-message>3D preview unavailable.</p>' +
                    "</div>";
                fallback.style.display = "none";
                frame.appendChild(fallback);

                const fallbackMessage = fallback.querySelector("[data-model-fallback-message]");
                const fallbackMedia = fallback.querySelector(".model-three-fallback-media");

                const showFallback = (message) => {
                    frame.classList.add("has-fallback");
                    if (fallbackMessage) {
                        fallbackMessage.textContent = message || "3D preview unavailable.";
                    }
                    fallback.style.display = "flex";
                };
                const hideFallback = () => {
                    frame.classList.remove("has-fallback");
                    fallback.style.display = "none";
                };

                if (!hasWebGL()) {
                    showFallback("3D preview is unavailable in this browser.");
                    return null;
                }
                const { THREE, OrbitControls } = await loadThreeCore();
                const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
                renderer.setPixelRatio(window.devicePixelRatio || 1);
                renderer.outputEncoding = THREE.sRGBEncoding;
                renderer.shadowMap.enabled = true;
                renderer.shadowMap.type = THREE.PCFSoftShadowMap;
                renderer.setClearColor(0x0d0f17, 1);
                renderer.domElement.tabIndex = 0;
                renderer.domElement.setAttribute("role", "application");
                renderer.domElement.style.outline = "none";
                frame.appendChild(renderer.domElement);

                const scene = new THREE.Scene();
                scene.background = new THREE.Color(0x0d0f17);

                const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
                camera.position.set(0, 14, 4);

                const controls = new OrbitControls(camera, renderer.domElement);
                controls.enableDamping = true;
                controls.dampingFactor = 0.08;
                controls.enablePan = true;
                controls.minDistance = 0.45;
                controls.maxDistance = 18;
                controls.minPolarAngle = 0.01;
                controls.maxPolarAngle = Math.PI - 0.01;
                controls.target.set(0, 0, 0);
                controls.autoRotate = true;
                controls.autoRotateSpeed = 0.65;
                controls.enableZoom = true;
                controls.zoomSpeed = 1.1;
                controls.panSpeed = 0.85;
                controls.screenSpacePanning = true;

                const movementState = {
                    forward: false,
                    backward: false,
                    left: false,
                    right: false,
                    boost: false,
                };
                const moveVelocity = new THREE.Vector3();
                const movementSpeed = { normal: 1.8, boost: 4.2 };
                let viewportHasFocus = false;
                const resetMovementState = () => {
                    movementState.forward = false;
                    movementState.backward = false;
                    movementState.left = false;
                    movementState.right = false;
                    movementState.boost = false;
                };
                const handleViewportFocus = () => {
                    viewportHasFocus = true;
                };
                const handleViewportBlur = () => {
                    viewportHasFocus = false;
                    resetMovementState();
                };
                const handlePointerEnter = () => {
                    viewportHasFocus = true;
                };
                const handlePointerLeave = () => {
                    viewportHasFocus = false;
                    resetMovementState();
                };
                const isTypingTarget = (target) => {
                    if (!target) return false;
                    const tag = target.tagName;
                    return (
                        tag === "INPUT" ||
                        tag === "TEXTAREA" ||
                        tag === "SELECT" ||
                        target.isContentEditable === true
                    );
                };

                const raycaster = new THREE.Raycaster();
                const pointer = new THREE.Vector2();
                let autoRotateEnabled = true;
                let autoRotateUserPaused = false;
                let autoRotateResumeTimeout = 0;
                let isDarkBackground = true;

                const hemi = new THREE.HemisphereLight(0xffffff, 0x13141b, 1.05);
                scene.add(hemi);

                const key = new THREE.DirectionalLight(0xffffff, 1.1);
                key.position.set(6, 10, 6);
                key.castShadow = true;
                key.shadow.bias = -0.0004;
                key.shadow.mapSize.set(1024, 1024);
                scene.add(key);

                const fill = new THREE.DirectionalLight(0x7fb8ff, 0.6);
                fill.position.set(-5, 5, -6);
                scene.add(fill);

                const rim = new THREE.DirectionalLight(0xff7fe0, 0.4);
                rim.position.set(-2, 3, 6);
                scene.add(rim);

                const groundMaterial = new THREE.MeshStandardMaterial({
                    color: 0x11131c,
                    roughness: 0.95,
                    metalness: 0.05,
                });
                const ground = new THREE.Mesh(
                    new THREE.CircleGeometry(12, 64),
                    groundMaterial
                );
                ground.rotation.x = -Math.PI / 2;
                ground.position.y = -0.02;
                ground.receiveShadow = true;
                scene.add(ground);

                const status = document.createElement("div");
                status.className = "model-three-status";
                frame.appendChild(status);

                const toolbar = document.createElement("div");
                toolbar.className = "model-three-toolbar";
                toolbar.innerHTML = \`
                    <div class="model-three-buttons">
                        <button type="button" class="model-three-button" data-model-action="reset-view">Reset View</button>
                        <button type="button" class="model-three-button" data-model-action="zoom-in">Zoom In</button>
                        <button type="button" class="model-three-button" data-model-action="zoom-out">Zoom Out</button>
                        <button type="button" class="model-three-button" data-model-action="auto-rotate" aria-pressed="true">Pause Spin</button>
                        <button type="button" class="model-three-button" data-model-action="toggle-backdrop">Light backdrop</button>
                    </div>
                    <span class="model-three-hint">Drag to orbit &middot; Scroll or pinch to zoom &middot; Shift + drag to pan &middot; Double-click to focus</span>
                \`;
                frame.appendChild(toolbar);

                const resetButton = toolbar.querySelector("[data-model-action='reset-view']");
                const zoomInButton = toolbar.querySelector("[data-model-action='zoom-in']");
                const zoomOutButton = toolbar.querySelector("[data-model-action='zoom-out']");
                const autoRotateButton = toolbar.querySelector("[data-model-action='auto-rotate']");
                const backdropButton = toolbar.querySelector("[data-model-action='toggle-backdrop']");

                const clock = new THREE.Clock();
                let animationId = 0;
                let mixers = [];
                let currentRoot = null;
                let lastFitRadius = 1;
                const lastFitCenter = new THREE.Vector3();

                const resize = () => {
                    const rect = frame.getBoundingClientRect();
                    const width = Math.max(320, rect.width || frame.clientWidth || 640);
                    const height = rect.height || width * 0.65;
                    renderer.setSize(width, height, false);
                    camera.aspect = width / height;
                    camera.updateProjectionMatrix();
                };

                const resizeObserver = new ResizeObserver(resize);
                resizeObserver.observe(frame);
                resize();

                const direction = new THREE.Vector3();
                const strafeVector = new THREE.Vector3();
                const movementDelta = new THREE.Vector3();
                const applyKeyboardNavigation = (delta) => {
                    if (
                        !viewportHasFocus ||
                        (!movementState.forward &&
                            !movementState.backward &&
                            !movementState.left &&
                            !movementState.right)
                    ) {
                        return false;
                    }
                    camera.getWorldDirection(direction);
                    direction.y = 0;
                    if (direction.lengthSq() === 0) {
                        direction.set(0, 0, -1);
                    } else {
                        direction.normalize();
                    }
                    strafeVector.crossVectors(direction, camera.up).normalize();
                    movementDelta.set(0, 0, 0);
                    if (movementState.forward) movementDelta.add(direction);
                    if (movementState.backward) movementDelta.addScaledVector(direction, -1);
                    if (movementState.left) movementDelta.addScaledVector(strafeVector, -1);
                    if (movementState.right) movementDelta.add(strafeVector);
                    if (movementDelta.lengthSq() === 0) return false;
                    movementDelta.normalize();
                    const speed =
                        (movementState.boost ? movementSpeed.boost : movementSpeed.normal) *
                        Math.max(delta, 0.016);
                    moveVelocity.copy(movementDelta).multiplyScalar(speed);
                    camera.position.add(moveVelocity);
                    controls.target.add(moveVelocity);
                    return true;
                };

                const handleKeyDown = (event) => {
                    if (!viewportHasFocus || isTypingTarget(event.target)) return;
                    let handled = false;
                    switch (event.code) {
                        case "KeyW":
                            movementState.forward = true;
                            handled = true;
                            break;
                        case "KeyS":
                            movementState.backward = true;
                            handled = true;
                            break;
                        case "KeyA":
                            movementState.left = true;
                            handled = true;
                            break;
                        case "KeyD":
                            movementState.right = true;
                            handled = true;
                            break;
                        case "ShiftLeft":
                        case "ShiftRight":
                            movementState.boost = true;
                            handled = true;
                            break;
                        default:
                            break;
                    }
                    if (handled) {
                        event.preventDefault();
                        setAutoRotate(false);
                    }
                };

                const handleKeyUp = (event) => {
                    if (!viewportHasFocus) return;
                    let handled = false;
                    switch (event.code) {
                        case "KeyW":
                            movementState.forward = false;
                            handled = true;
                            break;
                        case "KeyS":
                            movementState.backward = false;
                            handled = true;
                            break;
                        case "KeyA":
                            movementState.left = false;
                            handled = true;
                            break;
                        case "KeyD":
                            movementState.right = false;
                            handled = true;
                            break;
                        case "ShiftLeft":
                        case "ShiftRight":
                            movementState.boost = false;
                            handled = true;
                            break;
                        default:
                            break;
                    }
                    if (handled) {
                        event.preventDefault();
                        if (
                            !movementState.forward &&
                            !movementState.backward &&
                            !movementState.left &&
                            !movementState.right
                        ) {
                            scheduleAutoRotateResume();
                        }
                    }
                };

                const animate = () => {
                    const delta = clock.getDelta();
                    mixers.forEach((mixer) => mixer.update(delta));
                    const moved = applyKeyboardNavigation(delta);
                    if (moved) {
                        setAutoRotate(false);
                        scheduleAutoRotateResume();
                    }
                    controls.update();
                    renderer.render(scene, camera);
                    animationId = requestAnimationFrame(animate);
                };

                const start = () => {
                    if (!animationId) {
                        clock.getDelta();
                        animationId = requestAnimationFrame(animate);
                    }
                };

                const stop = () => {
                    if (animationId) {
                        cancelAnimationFrame(animationId);
                        animationId = 0;
                    }
                };

                const disposeObject = (object) => {
                    object.traverse?.((child) => {
                        if (child.isMesh || child.isPoints || child.isLine) {
                            child.geometry?.dispose?.();
                            const material = child.material;
                            if (Array.isArray(material)) {
                                material.forEach((mat) => mat?.dispose?.());
                            } else {
                                material?.dispose?.();
                            }
                        }
                    });
                };

                const clearScene = () => {
                    if (currentRoot) {
                        scene.remove(currentRoot);
                        disposeObject(currentRoot);
                        currentRoot = null;
                    }
                    mixers = [];
                };

                const setStatus = (message, tone = "info") => {
                    status.textContent = message ?? "";
                    status.setAttribute("data-tone", tone);
                    status.style.display = message ? "flex" : "none";
                };
                const setAutoRotate = (enabled, options = {}) => {
                    const { userToggle = false } = options;
                    if (enabled && autoRotateUserPaused && !userToggle) {
                        return;
                    }
                    autoRotateEnabled = enabled;
                    controls.autoRotate = enabled;
                    controls.update();
                    if (autoRotateButton) {
                        autoRotateButton.textContent = enabled ? "Pause Spin" : "Resume Spin";
                        autoRotateButton.setAttribute("aria-pressed", enabled ? "true" : "false");
                    }
                    if (userToggle) {
                        autoRotateUserPaused = !enabled;
                    }
                };

                const scheduleAutoRotateResume = () => {
                    clearTimeout(autoRotateResumeTimeout);
                    if (autoRotateUserPaused) return;
                    autoRotateResumeTimeout = window.setTimeout(() => {
                        if (!autoRotateUserPaused) {
                            setAutoRotate(true);
                        }
                    }, 3600);
                };

                const setBackdrop = (useDark) => {
                    isDarkBackground = useDark;
                    const backgroundColor = useDark ? 0x0d0f17 : 0xf5f7fb;
                    scene.background = new THREE.Color(backgroundColor);
                    renderer.setClearColor(backgroundColor, 1);
                    groundMaterial.color.setHex(useDark ? 0x11131c : 0xdde0ea);
                    frame.classList.toggle("is-light", !useDark);
                    if (backdropButton) {
                        backdropButton.textContent = useDark ? "Light backdrop" : "Dark backdrop";
                    }
                };

                const zoomBy = (direction) => {
                    const scale = 1.15;
                    if (direction === "in") {
                        if (typeof controls.dollyIn === "function") {
                            controls.dollyIn(scale);
                        } else {
                            const toTarget = camera.position.clone().sub(controls.target);
                            camera.position.copy(controls.target.clone().add(toTarget.multiplyScalar(1 / scale)));
                        }
                    } else {
                        if (typeof controls.dollyOut === "function") {
                            controls.dollyOut(scale);
                        } else {
                            const toTarget = camera.position.clone().sub(controls.target);
                            camera.position.copy(controls.target.clone().add(toTarget.multiplyScalar(scale)));
                        }
                    }
                    controls.update();
                    setAutoRotate(false);
                    scheduleAutoRotateResume();
                };

                const focusCameraOnPoint = (point) => {
                    if (!point) return;
                    const offset = camera.position.clone().sub(controls.target);
                    const distance = offset.length();
                    const clampedDistance = Math.min(
                        Math.max(distance, controls.minDistance * 1.6),
                        controls.maxDistance * 0.75
                    );
                    const direction = offset.normalize().multiplyScalar(clampedDistance);
                    camera.position.copy(point.clone().add(direction));
                    controls.target.copy(point);
                    controls.update();
                };

                setBackdrop(true);
                setAutoRotate(true);

                const handleControlStart = () => {
                    if (!autoRotateEnabled) return;
                    setAutoRotate(false);
                };

                const handleControlEnd = () => {
                    scheduleAutoRotateResume();
                };

                controls.addEventListener("start", handleControlStart);
                controls.addEventListener("end", handleControlEnd);

                renderer.domElement.addEventListener("focus", handleViewportFocus);
                renderer.domElement.addEventListener("blur", handleViewportBlur);
                renderer.domElement.addEventListener("pointerenter", handlePointerEnter);
                renderer.domElement.addEventListener("pointerleave", handlePointerLeave);

                const handlePointerDown = () => {
                    handleViewportFocus();
                    renderer.domElement.focus?.({ preventScroll: true });
                    clearTimeout(autoRotateResumeTimeout);
                };
                renderer.domElement.addEventListener("pointerdown", handlePointerDown);
                window.addEventListener("keydown", handleKeyDown);
                window.addEventListener("keyup", handleKeyUp);

                const handleDoubleClick = (event) => {
                    if (!currentRoot) return;
                    const rect = renderer.domElement.getBoundingClientRect();
                    const width = rect.width || renderer.domElement.clientWidth || 1;
                    const height = rect.height || renderer.domElement.clientHeight || 1;
                    pointer.x = ((event.clientX - rect.left) / width) * 2 - 1;
                    pointer.y = -((event.clientY - rect.top) / height) * 2 + 1;
                    raycaster.setFromCamera(pointer, camera);
                    const intersections = raycaster.intersectObject(currentRoot, true);
                    if (intersections.length) {
                        focusCameraOnPoint(intersections[0].point);
                        setAutoRotate(false);
                        scheduleAutoRotateResume();
                    }
                };
                renderer.domElement.addEventListener("dblclick", handleDoubleClick);

                if (resetButton) {
                    resetButton.addEventListener("click", () => {
                        controls.reset();
                        controls.update();
                        autoRotateUserPaused = false;
                        setAutoRotate(true, { userToggle: true });
                    });
                }

                if (zoomInButton) {
                    zoomInButton.addEventListener("click", () => zoomBy("in"));
                }

                if (zoomOutButton) {
                    zoomOutButton.addEventListener("click", () => zoomBy("out"));
                }

                if (autoRotateButton) {
                    autoRotateButton.addEventListener("click", () => {
                        const next = !autoRotateEnabled;
                        setAutoRotate(next, { userToggle: true });
                        if (!next) {
                            clearTimeout(autoRotateResumeTimeout);
                        }
                    });
                }

                if (backdropButton) {
                    backdropButton.addEventListener("click", () => {
                        setBackdrop(!isDarkBackground);
                    });
                }

                const fitCameraToObject = (object) => {
                    const box = new THREE.Box3().setFromObject(object);
                    const size = box.getSize(new THREE.Vector3());
                    const center = box.getCenter(new THREE.Vector3());
                    const maxDim = Math.max(size.x, size.y, size.z);
                    if (!isFinite(maxDim) || maxDim === 0) {
                        return;
                    }
                    const sphere = box.getBoundingSphere(new THREE.Sphere());
                    const radius = Math.max(sphere.radius, maxDim * 0.5);
                    lastFitRadius = radius;
                    lastFitCenter.copy(center);

                    const fov = (camera.fov * Math.PI) / 180;
                    const fitHeightDistance = maxDim / (2 * Math.tan(fov / 2));
                    const fitWidthDistance = fitHeightDistance / camera.aspect;
                    const distance = Math.max(fitHeightDistance, fitWidthDistance, radius * 1.35);
                    const viewDirection = new THREE.Vector3(0.35, 0.6, 1).normalize();
                    const safeDistance = Math.max(distance * 1.35, radius * 2.2, controls.minDistance * 3);
                    const nextPos = center.clone().addScaledVector(viewDirection, safeDistance);
                    camera.position.copy(nextPos);
                    camera.near = Math.max(0.05, radius / 100);
                    camera.far = Math.max(200, radius * 12);
                    camera.updateProjectionMatrix();
                    controls.target.copy(center);
                    controls.minDistance = Math.max(0.35, radius * 0.25);
                    controls.maxDistance = Math.max(safeDistance * 3, radius * 6);
                    controls.update();
                    controls.saveState?.();
                };

                const captureSnapshot = () => {
                    if (!fallbackMedia) return;
                    try {
                        const dataUrl = renderer.domElement.toDataURL("image/png");
                        if (dataUrl && dataUrl.startsWith("data:image")) {
                            fallbackMedia.style.backgroundImage = 'url("' + dataUrl + '")';
                            fallbackMedia.setAttribute("data-has-snapshot", "true");
                        }
                    } catch (error) {
                        // ignore tainted canvas errors
                    }
                };

                const enhanceMaterials = (root) => {
                    root.traverse?.((child) => {
                        if (child.isMesh) {
                            child.castShadow = true;
                            child.receiveShadow = true;
                            if (child.material) {
                                const material = child.material;
                                if (Array.isArray(material)) {
                                    material.forEach((mat) => {
                                        if (mat && "side" in mat) {
                                            mat.side = THREE.FrontSide;
                                            mat.needsUpdate = true;
                                        }
                                    });
                                } else if ("side" in material) {
                                    material.side = THREE.FrontSide;
                                    material.needsUpdate = true;
                                }
                            }
                        }
                    });
                };

                let loadToken = 0;

                const load = async (source, extHint, label) => {
                    loadToken += 1;
                    const token = loadToken;
                    clearScene();
                    const src = source;
                    const extension = (extHint || inferExtension(src)).toLowerCase();
                    if (!src) {
                        setStatus("Missing model source.", "error");
                        showFallback("Missing model source.");
                        return;
                    }
                    if (!supportedExtensions.includes(extension)) {
                        setStatus("Unsupported model type. Please upload GLB/GLTF, FBX, OBJ, STL, or PLY.", "error");
                        showFallback("Unsupported model type.");
                        return;
                    }
                    setStatus("Loading " + (label || "model") + "...", "info");
                    hideFallback();
                    try {
                        const loaderFactory = loaderFactories[extension];
                        const loader = await loaderFactory();
                        if (loader && typeof loader.setCrossOrigin === "function") {
                            loader.setCrossOrigin("anonymous");
                        } else if ("crossOrigin" in loader) {
                            loader.crossOrigin = "anonymous";
                        }
                        loader.load(
                            src,
                            (asset) => {
                                if (token !== loadToken) return;
                                let root = null;
                                let animations = [];

                                if (asset?.scene) {
                                    root = asset.scene;
                                    animations = asset.animations ?? [];
                                } else if (asset?.isBufferGeometry) {
                                    const geometry = asset;
                                    geometry.computeVertexNormals?.();
                                    geometry.center?.();
                                    const hasColorAttribute = geometry.getAttribute && Boolean(geometry.getAttribute("color"));
                                    const material = new THREE.MeshStandardMaterial({
                                        color: hasColorAttribute ? undefined : 0xafb9ff,
                                        roughness: 0.42,
                                        metalness: 0.18,
                                        vertexColors: hasColorAttribute,
                                    });
                                    root = new THREE.Mesh(geometry, material);
                                } else if (asset?.isObject3D) {
                                    root = asset;
                                    animations = asset?.animations ?? [];
                                }

                                if (!root) {
                                    setStatus("No renderable content found.", "error");
                                    showFallback("No renderable content found.");
                                    return;
                                }

                                if (root.isMesh && root.geometry?.center) {
                                    root.geometry.center();
                                }

                                enhanceMaterials(root);
                                scene.add(root);
                                currentRoot = root;
                                mixers = animations.length
                                    ? animations.map((clip) => {
                                          const mixer = new THREE.AnimationMixer(root);
                                          const action = mixer.clipAction(clip);
                                          action.play();
                                          return mixer;
                                      })
                                    : [];
                                fitCameraToObject(root);
                                if (!autoRotateUserPaused) {
                                    setAutoRotate(true);
                                }
                                scheduleAutoRotateResume();
                                setStatus("", "info");
                                hideFallback();
                                requestAnimationFrame(() => captureSnapshot());
                            },
                            (progress) => {
                                if (token !== loadToken) return;
                                if (progress?.total) {
                                    const percent = Math.min(100, (progress.loaded / progress.total) * 100);
                                    setStatus("Loading " + (label || "model") + "…" + percent.toFixed(0) + "%", "info");
                                }
                            },
                            (error) => {
                                if (token !== loadToken) return;
                                console.error("Model load failed:", error);
                                setStatus("Unable to render this asset.", "error");
                                showFallback("Unable to render this asset.");
                            }
                        );
                    } catch (error) {
                        console.error("Model loader error:", error);
                        setStatus("Unable to render this asset.", "error");
                        showFallback("Unable to render this asset.");
                    }
                };

                const viewer = {
                    frame,
                    load,
                    setActive: (active) => {
                        if (active) start();
                        else stop();
                    },
                    setStatus,
                    dispose: () => {
                        stop();
                        resizeObserver.disconnect();
                        clearScene();
                        controls.removeEventListener("start", handleControlStart);
                        controls.removeEventListener("end", handleControlEnd);
                        renderer.domElement.removeEventListener("focus", handleViewportFocus);
                        renderer.domElement.removeEventListener("blur", handleViewportBlur);
                        renderer.domElement.removeEventListener("pointerenter", handlePointerEnter);
                        renderer.domElement.removeEventListener("pointerleave", handlePointerLeave);
                        renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
                        renderer.domElement.removeEventListener("dblclick", handleDoubleClick);
                        window.removeEventListener("keydown", handleKeyDown);
                        window.removeEventListener("keyup", handleKeyUp);
                        clearTimeout(autoRotateResumeTimeout);
                        controls.dispose();
                        renderer.dispose();
                        frame.removeChild(renderer.domElement);
                        frame.removeChild(status);
                        if (toolbar.parentElement === frame) {
                            frame.removeChild(toolbar);
                        }
                        if (fallback.parentElement === frame) {
                            frame.removeChild(fallback);
                        }
                        frame.classList.remove("has-fallback");
                    },
                    updateSize: resize,
                };

                activeViewers.set(frame, viewer);
                start();
                return viewer;
            };

            const ensureViewer = async (frame) => {
                if (!frame) return null;
                if (activeViewers.has(frame)) {
                    return activeViewers.get(frame);
                }
                return await createViewer(frame);
            };

            const frameElements = Array.from(document.querySelectorAll(".model-three-frame[data-model-src]"));
            frameElements.forEach(async (frame) => {
                const viewer = await ensureViewer(frame);
                if (viewer) {
                    viewer.load(
                        frame.getAttribute("data-model-src"),
                        frame.getAttribute("data-model-ext"),
                        frame.getAttribute("data-model-name")
                    );
                }
            });

            const modalElement = document.getElementById("portfolio-model-modal");
            const modalFrame = document.getElementById("portfolio-model-modal-viewer");
            const modalCaption = document.getElementById("portfolio-model-modal-caption");
            const syncModalBodyState = () => {
                const hasModalOpen = Boolean(document.querySelector(".modal.active"));
                document.body.classList.toggle("modal-open", hasModalOpen);
            };

            const openModelModal = async (src, ext, label) => {
                if (!modalElement || !modalFrame) return;
                modalElement.classList.add("active");
                syncModalBodyState();
                modalCaption.textContent = label || "3D model preview";
                const viewer = await ensureViewer(modalFrame);
                if (viewer) {
                    viewer.load(src, ext, label);
                    viewer.setActive(true);
                }
            };

            const closeModelModal = () => {
                if (!modalElement || !modalFrame) return;
                modalElement.classList.remove("active");
                syncModalBodyState();
                const viewer = activeViewers.get(modalFrame);
                viewer?.setActive(false);
            };

            if (modalElement) {
                modalElement.querySelector(".modal-backdrop")?.addEventListener("click", closeModelModal);
                modalElement.querySelector(".modal-close")?.addEventListener("click", closeModelModal);
                document.addEventListener("keydown", (event) => {
                    if (event.key === "Escape" && modalElement.classList.contains("active")) {
                        closeModelModal();
                    }
                });
            }

            document.querySelectorAll("[data-model-open]").forEach((button) => {
                button.addEventListener("click", () => {
                    const src = button.getAttribute("data-model-src");
                    const ext = button.getAttribute("data-model-ext");
                    const label = button.getAttribute("data-model-alt");
                    if (!src) return;
                    openModelModal(src, ext, label);
                });
            });

            document.addEventListener("contextmenu", (event) => {
                const target = event.target;
                if (target instanceof HTMLCanvasElement && target.parentElement?.classList.contains("model-three-frame")) {
                    event.preventDefault();
                }
            });

            const likeButton = document.getElementById("portfolio-like");
            const rateButton = document.getElementById("portfolio-rate");
            const reportButton = document.getElementById("portfolio-report");
            const shareButton = document.getElementById("portfolio-share-button");
            const previewButton = document.getElementById("portfolio-preview-button");
            const moonAverageEl = document.getElementById("portfolio-moon-average");
            const engagementSummaryEl = document.getElementById("portfolio-engagement-summary");
            const rateHintEl = document.getElementById("portfolio-rate-hint");
            const contactModal = document.getElementById("portfolio-contact-modal");
            const contactCancelBtn = document.getElementById("portfolio-contact-cancel");
            const reportModal = document.getElementById("portfolio-report-modal");
            const reportForm = document.getElementById("portfolio-report-form");
            const reportStatusEl = document.getElementById("portfolio-report-status");
            const reportCancelBtn = document.getElementById("portfolio-report-cancel");
            const rateModal = document.getElementById("portfolio-rate-modal");
            const rateForm = document.getElementById("portfolio-rate-form");
            const rateStatusEl = document.getElementById("portfolio-rate-status");
            const rateCancelBtn = document.getElementById("portfolio-rate-cancel");
            const rateOptions = document.getElementById("portfolio-rate-options");
            const openContactTriggers = Array.from(
                document.querySelectorAll("[data-open-contact-modal]")
            );
            const openRateTriggers = Array.from(
                document.querySelectorAll("[data-open-rate-modal]")
            );
            const openReportTriggers = Array.from(
                document.querySelectorAll("[data-open-report-modal]")
            );
            const immersiveLinkTriggers = Array.from(
                document.querySelectorAll("[data-immersive-link]")
            );
            const immersiveShrinkTriggers = Array.from(
                document.querySelectorAll("[data-immersive-shrink]")
            );
            const immersiveSection = document.querySelector(".portfolio-immersive-section");
            const portfolioSlug = ${JSON.stringify(portfolio.slug)};
            const reportPortfolioId = ${JSON.stringify(portfolio.id)};
            const initialRateCaseId = ${JSON.stringify(eligibleRateCase?.id ?? null)};
            const initialCanRateDeveloper = ${JSON.stringify(viewerCanRateDeveloper)};
            const initialViewerRateHint = ${JSON.stringify(viewerRateHint)};
            const initialViewerMoonScore = ${JSON.stringify(
                viewerPendingMoonReview
                    ? normalizeMoonScore(viewerPendingMoonReview.score)
                    : viewerMoonReview
                    ? normalizeMoonScore(viewerMoonReview.score)
                    : null
            )};
            let currentLikes = ${JSON.stringify(likes)};
            const likesLabel = ${JSON.stringify(likesLabel)};
            const reportsCount = ${JSON.stringify(reports)};
            const reportsLabel = ${JSON.stringify(reportsLabel)};
            let currentMoonAverage = ${JSON.stringify(developerAverageScore)};
            let currentMoonCount = ${JSON.stringify(developerRatingCount)};
            let selectedMoonScore = initialViewerMoonScore;

            // Injected from @utils/moonRating so the client cannot drift from
            // the server's phase table or its number formatting.
            const moonPhases = ${JSON.stringify(MOON_PHASES).replace(/</g, "\\u003c")};
            const MOON_MAX = ${MOON_SCORE_MAX};
            // Mirrors formatMoonScore: whole numbers stay whole ("5", not
            // "5.00"), decimals appear only when the average really has one.
            const formatMoonValue = (value) => {
                const rounded = Math.round(value * 100) / 100;
                return Number.isInteger(rounded)
                    ? String(rounded)
                    : String(rounded).replace(/0+$/, "").replace(/\\.$/, "");
            };
            const resolveMoonLabel = (score) => {
                const value = Number(score);
                const match = moonPhases.find((entry) => entry.score === value);
                return match ? match.icon + " " + match.label + " (" + match.score + "/" + MOON_MAX + ")" : "No moon review yet";
            };
            // Returns nodes, not a string: the glyph needs its own element to
            // get the .pp-moon gap instead of a space character.
            const renderMoonAverageInto = (target, average, count) => {
                if (!target) return;
                target.textContent = "";
                if (typeof average !== "number" || !Number.isFinite(average)) {
                    target.textContent = "No moon ratings yet";
                    return;
                }
                const rounded = Math.max(1, Math.min(MOON_MAX, Math.round(average)));
                const phase = moonPhases.find((entry) => entry.score === rounded);
                const ratingCount = Number(count) || 0;
                const wrap = document.createElement("span");
                wrap.className = "pp-moon";
                if (phase) {
                    const glyph = document.createElement("span");
                    glyph.className = "pp-moon__glyph";
                    glyph.setAttribute("aria-hidden", "true");
                    glyph.textContent = phase.icon;
                    wrap.appendChild(glyph);
                }
                const label = document.createElement("span");
                label.textContent = phase ? phase.label : "Moon rating";
                wrap.appendChild(label);
                target.appendChild(wrap);
                target.appendChild(
                    document.createTextNode(
                        " • " +
                            formatMoonValue(average) +
                            "/" + MOON_MAX + " (" +
                            ratingCount +
                            " rating" +
                            (ratingCount === 1 ? "" : "s") +
                            ")"
                    )
                );
            };
            const syncEngagementSummary = () => {
                if (!engagementSummaryEl) return;
                engagementSummaryEl.textContent =
                    currentLikes +
                    " " +
                    likesLabel +
                    " - " +
                    reportsCount +
                    " " +
                    reportsLabel +
                    " - " +
                    currentMoonCount +
                    " moon rating" +
                    (currentMoonCount === 1 ? "" : "s");
            };
            const syncMoonAverage = () => {
                renderMoonAverageInto(
                    moonAverageEl,
                    typeof currentMoonAverage === "number" ? currentMoonAverage : null,
                    currentMoonCount
                );
                syncEngagementSummary();
            };
            const setRateStatus = (message, tone = "info") => {
                if (!rateStatusEl) return;
                rateStatusEl.textContent = message || "";
                rateStatusEl.style.display = message ? "block" : "none";
                if (!message) return;
                rateStatusEl.style.color =
                    tone === "error"
                        ? "#ff5c5c"
                        : tone === "success"
                        ? "#16f59b"
                        : "#c5c7ce";
            };
            const setMoonSelection = (score) => {
                selectedMoonScore = Number(score);
                const scoreInput = rateForm?.querySelector("input[name='score']");
                if (scoreInput) {
                    scoreInput.value = Number.isFinite(selectedMoonScore)
                        ? String(selectedMoonScore)
                        : "";
                }
                rateOptions
                    ?.querySelectorAll("[data-score]")
                    .forEach((option) => {
                        if (!(option instanceof HTMLElement)) return;
                        const isSelected =
                            Number(option.getAttribute("data-score")) ===
                            selectedMoonScore;
                        option.classList.toggle("is-selected", isSelected);
                    });
            };
            const setRateFormEnabled = (enabled) => {
                if (!rateForm) return;
                rateOptions?.querySelectorAll("[data-score]").forEach((option) => {
                    if (option instanceof HTMLButtonElement) {
                        option.disabled = !enabled;
                    }
                });
                rateForm
                    .querySelectorAll(
                        "input[name='evidenceUrl'], textarea[name='interactions'], textarea[name='reasons']"
                    )
                    .forEach((field) => {
                        if (
                            field instanceof HTMLInputElement ||
                            field instanceof HTMLTextAreaElement
                        ) {
                            field.disabled = !enabled;
                        }
                    });
                const submitButton = rateForm.querySelector("button[type='submit']");
                if (submitButton instanceof HTMLButtonElement) {
                    submitButton.disabled = !enabled;
                    submitButton.textContent = enabled
                        ? "Submit for review"
                        : "Rating locked";
                    if (enabled) {
                        submitButton.removeAttribute("data-vd-tip");
                    } else {
                        submitButton.setAttribute("data-vd-tip", initialViewerRateHint);
                    }
                }
            };
            const immersiveTitle =
                immersivePageRoot?.getAttribute("data-portfolio-immersive-title") || "";
            if (immersiveTitle) {
                const navTagline = document.querySelector(".nav-tagline");
                if (navTagline) {
                    navTagline.textContent = immersiveTitle;
                }
            }

            const openContactModal = () => {
                if (!contactModal) return;
                contactModal.classList.add("active");
                syncModalBodyState();
            };
            const closeContactModal = () => {
                if (!contactModal) return;
                contactModal.classList.remove("active");
                syncModalBodyState();
            };
            const openRateModal = () => {
                if (!rateModal) return;
                rateModal.classList.add("active");
                syncModalBodyState();
                setRateFormEnabled(initialCanRateDeveloper);
                if (!initialCanRateDeveloper) {
                    if (rateHintEl) {
                        rateHintEl.textContent = initialViewerRateHint;
                    }
                    setRateStatus(initialViewerRateHint, "error");
                    return;
                }
                setRateStatus("", "info");
                setMoonSelection(Number.isFinite(selectedMoonScore) ? selectedMoonScore : 5);
            };
            const closeRateModal = () => {
                if (!rateModal) return;
                rateModal.classList.remove("active");
                syncModalBodyState();
                setRateStatus("", "info");
            };
            const openReportModal = () => {
                if (!reportModal) return;
                reportModal.classList.add("active");
                syncModalBodyState();
                if (reportStatusEl) {
                    reportStatusEl.style.display = "none";
                }
            };
            const closeReportModal = () => {
                if (!reportModal) return;
                reportModal.classList.remove("active");
                syncModalBodyState();
                reportForm?.reset();
                if (reportStatusEl) {
                    reportStatusEl.style.display = "none";
                }
            };
            const setImmersiveCompact = (compact) => {
                if (!immersiveSection) return;
                immersiveSection.classList.toggle("is-compact", compact);
                immersiveShrinkTriggers.forEach((trigger) => {
                    if (!(trigger instanceof HTMLElement)) return;
                    trigger.setAttribute("aria-pressed", compact ? "true" : "false");
                    const nextLabel = compact
                        ? trigger.getAttribute("data-label-expand") || "Expand preview"
                        : trigger.getAttribute("data-label-shrink") || "Shrink preview";
                    trigger.setAttribute("data-label", nextLabel);
                    trigger.setAttribute("aria-label", nextLabel);
                    trigger.setAttribute("data-vd-tip", nextLabel);
                });
            };
            syncMoonAverage();

            const copyLink = async (button) => {
                if (!button || button.disabled) return;
                const link = button.getAttribute("data-link") || "";
                if (!link) return;
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(link);
                    } else {
                        const temp = document.createElement("textarea");
                        temp.value = link;
                        temp.setAttribute("readonly", "");
                        temp.style.position = "absolute";
                        temp.style.left = "-9999px";
                        document.body.appendChild(temp);
                        temp.select();
                        document.execCommand("copy");
                        document.body.removeChild(temp);
                    }
                    button.classList.add("copied");
                    setTimeout(() => button.classList.remove("copied"), 1200);
                } catch (error) {
                    notify("Copy failed", "Unable to copy the link. Copy it manually instead.", "error");
                }
            };

            if (shareButton) {
                shareButton.addEventListener("click", () => copyLink(shareButton));
            }

            if (previewButton) {
                previewButton.addEventListener("click", () => copyLink(previewButton));
            }

            if (likeButton) {
                likeButton.addEventListener("click", async () => {
                    const portfolioId = likeButton.getAttribute("data-id");
                    if (!portfolioId) return;
                    likeButton.disabled = true;
                    try {
                        const res = await fetch("/api/portfolios/" + portfolioId + "/like", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                        });
                        const data = await res.json().catch(() => null);
                        if (!res.ok) throw new Error(data?.error ?? "Failed to update like.");
                        likeButton.classList.toggle("is-on", Boolean(data.liked));
                        likeButton.setAttribute("aria-pressed", data.liked ? "true" : "false");
                        const likeLabel = document.getElementById("portfolio-like-label");
                        if (likeLabel) likeLabel.textContent = data.liked ? "Unlike" : "Like";
                        const likeCount = document.getElementById("portfolio-like-count");
                        if (likeCount && typeof data.likes === "number") {
                            likeCount.textContent = "(" + data.likes + ")";
                        }
                        if (typeof data.likes === "number") {
                            currentLikes = data.likes;
                            syncEngagementSummary();
                        }
                    } catch (error) {
                        notify("Like failed", error.message || "Failed to update like.", "error");
                    } finally {
                        likeButton.disabled = false;
                    }
                });
            }

            if (rateButton && !initialCanRateDeveloper) {
                rateButton.setAttribute("data-vd-tip", initialViewerRateHint);
                if (rateHintEl) {
                    rateHintEl.textContent = initialViewerRateHint;
                }
            }

            if (contactModal) {
                contactModal
                    .querySelector(".modal-close")
                    ?.addEventListener("click", closeContactModal);
                contactModal
                    .querySelector(".modal-backdrop")
                    ?.addEventListener("click", closeContactModal);
                contactCancelBtn?.addEventListener("click", closeContactModal);
            }

            if (rateModal && rateForm && rateStatusEl) {
                rateModal
                    .querySelector(".modal-close")
                    ?.addEventListener("click", closeRateModal);
                rateCancelBtn?.addEventListener("click", closeRateModal);
                rateModal
                    .querySelector(".modal-backdrop")
                    ?.addEventListener("click", closeRateModal);

                rateOptions?.addEventListener("click", (event) => {
                    const target = event.target?.closest?.("[data-score]");
                    if (!(target instanceof HTMLElement)) return;
                    const score = Number(target.getAttribute("data-score"));
                    if (!Number.isFinite(score) || score < 1 || score > 5) return;
                    setMoonSelection(score);
                });

                rateForm.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (!initialCanRateDeveloper || !initialRateCaseId) {
                        setRateStatus(initialViewerRateHint, "error");
                        return;
                    }
                    const scoreInput = rateForm.querySelector("input[name='score']");
                    const reasonsInput = rateForm.querySelector(
                        "textarea[name='reasons']"
                    );
                    const interactionsInput = rateForm.querySelector(
                        "textarea[name='interactions']"
                    );
                    const evidenceInput = rateForm.querySelector(
                        "input[name='evidenceUrl']"
                    );
                    const scoreValue = Number(scoreInput?.value ?? "");
                    const reasonsValue = String(reasonsInput?.value ?? "").trim();
                    const interactionsValue = String(
                        interactionsInput?.value ?? ""
                    ).trim();
                    const evidenceValue = String(evidenceInput?.value ?? "").trim();
                    if (!Number.isFinite(scoreValue) || scoreValue < 1 || scoreValue > 5) {
                        setRateStatus("Choose a moon phase between 1 and 5.", "error");
                        return;
                    }
                    if (reasonsValue.length < 6) {
                        setRateStatus("Reasons must be at least 6 characters.", "error");
                        return;
                    }

                    const submitButton = rateForm.querySelector("button[type='submit']");
                    const originalLabel = submitButton?.textContent;
                    if (submitButton) {
                        submitButton.disabled = true;
                        submitButton.textContent = "Submitting...";
                    }
                    setRateStatus("", "info");
                    try {
                        const response = await fetch(
                            "/api/portfolios/" +
                                encodeURIComponent(portfolioSlug) +
                                "/moon-rating",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    caseId: initialRateCaseId,
                                    score: scoreValue,
                                    feedback: reasonsValue,
                                    reasons: reasonsValue,
                                    interactions: interactionsValue || null,
                                    evidenceUrl: evidenceValue || null,
                                }),
                            }
                        );
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(
                                data?.error ?? "Failed to submit moon review."
                            );
                        }
                        if (rateHintEl) {
                            rateHintEl.textContent =
                                "Moon review pending staff approval. Your draft: " +
                                resolveMoonLabel(scoreValue) +
                                ".";
                        }
                        setRateStatus(
                            data?.message ??
                                "Moon review submitted for staff approval.",
                            "success"
                        );
                        setTimeout(closeRateModal, 900);
                    } catch (error) {
                        setRateStatus(
                            error?.message ?? "Failed to submit moon review.",
                            "error"
                        );
                    } finally {
                        if (submitButton) {
                            submitButton.disabled = false;
                            submitButton.textContent =
                                originalLabel || "Submit for Review";
                        }
                    }
                });
            }

            if (reportModal && reportForm && reportStatusEl) {
                reportModal
                    .querySelector(".modal-close")
                    ?.addEventListener("click", closeReportModal);
                reportCancelBtn?.addEventListener("click", closeReportModal);
                reportModal
                    .querySelector(".modal-backdrop")
                    ?.addEventListener("click", closeReportModal);

                reportForm.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (!reportPortfolioId) return;

                    const formData = new FormData(reportForm);
                    const payload = {
                        reason: formData.get("reason"),
                        evidenceUrl: formData.get("evidenceUrl"),
                    };

                    const submitButton = reportForm.querySelector("button[type='submit']");
                    if (submitButton) {
                        submitButton.disabled = true;
                        submitButton.textContent = "Submitting...";
                    }

                    try {
                        const res = await fetch(
                            "/api/portfolios/" + reportPortfolioId + "/report",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify(payload),
                            }
                        );
                        const data = await res.json().catch(() => null);
                        if (!res.ok) {
                            throw new Error(
                                data?.error ?? "Failed to submit report."
                            );
                        }
                        reportStatusEl.textContent =
                            "Report submitted. VinDevs staff will review it.";
                        reportStatusEl.style.color = "#16f59b";
                        reportStatusEl.style.display = "block";
                        setTimeout(closeReportModal, 1200);
                    } catch (error) {
                        reportStatusEl.textContent = error.message;
                        reportStatusEl.style.color = "#ff5c5c";
                        reportStatusEl.style.display = "block";
                    } finally {
                        if (submitButton) {
                            submitButton.disabled = false;
                            submitButton.textContent = "Submit Report";
                        }
                    }
                });
            }

            openContactTriggers.forEach((trigger) => {
                trigger.addEventListener("click", (event) => {
                    event.preventDefault();
                    openContactModal();
                });
            });

            openRateTriggers.forEach((trigger) => {
                trigger.addEventListener("click", (event) => {
                    event.preventDefault();
                    openRateModal();
                });
            });

            openReportTriggers.forEach((trigger) => {
                trigger.addEventListener("click", (event) => {
                    event.preventDefault();
                    openReportModal();
                });
            });

            immersiveLinkTriggers.forEach((trigger) => {
                trigger.addEventListener("click", (event) => {
                    event.preventDefault();
                    const href = trigger.getAttribute("data-immersive-link");
                    if (!href) return;
                    const target = trigger.getAttribute("data-immersive-link-target");
                    if (target === "blank") {
                        window.open(href, "_blank", "noopener");
                        return;
                    }
                    window.location.href = href;
                });
            });

            if (immersiveSection && immersiveShrinkTriggers.length) {
                setImmersiveCompact(false);
                immersiveShrinkTriggers.forEach((trigger) => {
                    trigger.addEventListener("click", (event) => {
                        event.preventDefault();
                        const nextCompact = !immersiveSection.classList.contains(
                            "is-compact"
                        );
                        setImmersiveCompact(nextCompact);
                    });
                });
            }

            document.addEventListener("keydown", (event) => {
                if (event.key !== "Escape") return;
                if (rateModal?.classList.contains("active")) {
                    closeRateModal();
                    return;
                }
                if (reportModal?.classList.contains("active")) {
                    closeReportModal();
                    return;
                }
                if (contactModal?.classList.contains("active")) {
                    closeContactModal();
                }
            });

            const assetLikeStorageKey = "vindevs:portfolio:asset-likes:v1";
            const readAssetLikes = () => {
                try {
                    const raw = localStorage.getItem(assetLikeStorageKey);
                    if (!raw) return new Set();
                    const parsed = JSON.parse(raw);
                    if (!Array.isArray(parsed)) return new Set();
                    return new Set(parsed.filter((entry) => typeof entry === "string"));
                } catch {
                    return new Set();
                }
            };
            const writeAssetLikes = (likesSet) => {
                try {
                    localStorage.setItem(
                        assetLikeStorageKey,
                        JSON.stringify(Array.from(likesSet))
                    );
                } catch {
                    return;
                }
            };
            const setAssetLikeButtonState = (button, liked) => {
                button.classList.toggle("is-liked", liked);
                button.setAttribute("aria-pressed", liked ? "true" : "false");
                button.textContent = liked ? "Liked" : "Like";
            };
            const likedAssets = readAssetLikes();
            const syncAssetLikeButtons = (assetId, liked) => {
                document
                    .querySelectorAll("[data-asset-like][data-id='" + assetId + "']")
                    .forEach((element) => {
                        if (element instanceof HTMLButtonElement) {
                            setAssetLikeButtonState(element, liked);
                        }
                    });
            };
            document.querySelectorAll("[data-asset-like]").forEach((element) => {
                if (!(element instanceof HTMLButtonElement)) return;
                const assetId = element.getAttribute("data-id");
                if (!assetId) return;
                setAssetLikeButtonState(element, likedAssets.has(assetId));
                element.addEventListener("click", () => {
                    const currentlyLiked = likedAssets.has(assetId);
                    if (currentlyLiked) {
                        likedAssets.delete(assetId);
                    } else {
                        likedAssets.add(assetId);
                    }
                    writeAssetLikes(likedAssets);
                    syncAssetLikeButtons(assetId, !currentlyLiked);
                });
            });

            document.querySelectorAll("[data-asset-report]").forEach((element) => {
                if (!(element instanceof HTMLButtonElement)) return;
                element.addEventListener("click", async () => {
                    const listingId = element.getAttribute("data-id");
                    if (!listingId) return;
                    const listingTitle = element.getAttribute("data-title") || "asset";
                    const reason = await window.VinDialog.prompt({
                        title: "Report asset",
                        body: "Why are you reporting " + listingTitle + "?",
                        label: "Reason",
                        multiline: true,
                    });
                    if (!reason || !reason.trim()) return;
                    const evidenceUrlInput = await window.VinDialog.prompt({
                        title: "Evidence URL",
                        label: "Optional evidence URL (leave empty to skip)",
                        required: false,
                    });
                    const payload = {
                        listingId,
                        reason: reason.trim(),
                        evidenceUrl:
                            evidenceUrlInput && evidenceUrlInput.trim().length
                                ? evidenceUrlInput.trim()
                                : null,
                    };
                    const originalText = element.textContent;
                    element.disabled = true;
                    element.textContent = "Reporting...";
                    try {
                        const response = await fetch(
                            "/api/marketplace/assets/report",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify(payload),
                            }
                        );
                        const data = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(
                                data?.error ?? "Failed to submit asset report."
                            );
                        }
                        notify("Report submitted", "VinDevs staff will review it.", "info");
                    } catch (error) {
                        notify("Report failed", error.message ?? "Failed to submit asset report.", "error");
                    } finally {
                        element.disabled = false;
                        element.textContent = originalText || "Report";
                    }
                });
            });

            document.querySelectorAll("[data-asset-remove]").forEach((element) => {
                if (!(element instanceof HTMLButtonElement)) return;
                element.addEventListener("click", async () => {
                    const listingId = element.getAttribute("data-id");
                    if (!listingId) return;
                    const listingTitle = element.getAttribute("data-title") || "this asset";
                    const confirmed = await window.VinDialog.confirm({
                        title: "Remove listing",
                        body: "Remove " + listingTitle + " from active listings?",
                        confirmLabel: "Remove",
                        danger: true,
                    });
                    if (!confirmed) return;
                    const reasonInput = await window.VinDialog.prompt({
                        title: "Removal reason",
                        label: "Optional removal reason",
                        initial: "Removed from portfolio view",
                        required: false,
                    });
                    if (reasonInput === null) return;
                    const originalText = element.textContent;
                    element.disabled = true;
                    element.textContent = "Removing...";
                    try {
                        const response = await fetch(
                            "/api/marketplace/assets/" +
                                encodeURIComponent(listingId),
                            {
                                method: "DELETE",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    reason: reasonInput.trim(),
                                }),
                            }
                        );
                        const data = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(
                                data?.error ?? "Failed to remove asset listing."
                            );
                        }
                        const card = element.closest(".asset-card");
                        const section = element.closest(".portfolio-assets-section");
                        card?.remove();
                        if (
                            section &&
                            !section.querySelector(".asset-card")
                        ) {
                            section.remove();
                        }
                    } catch (error) {
                        notify("Removal failed", error.message ?? "Failed to remove asset listing.", "error");
                    } finally {
                        element.disabled = false;
                        element.textContent = originalText || "Remove";
                    }
                });
            });
        </script>
    `;

    return res.send(
        renderPage({
            title: portfolio.title ?? "Portfolio",
            description: embedDescription,
            body,
            navActive: "/portfolios",
            bodyClassName: immersiveImportSource ? "portfolio-import-nav-compact" : undefined,
            sessionUser,
            showStaffNav,
            // Anonymous buyers keep the light public commercial surface here,
            // matching the homepage → /portfolios → profile funnel.
            seo,
        })
    );
}
