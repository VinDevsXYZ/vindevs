"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { PortfolioViewData } from "@contracts/portfolios";

type ExportPortfolio = Pick<
    PortfolioViewData,
    | "slug"
    | "title"
    | "tagline"
    | "about"
    | "availability"
    | "rateCard"
    | "focusAreas"
    | "primaryTools"
    | "links"
    | "media"
    | "listings"
>;

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function buildMarkdownCv(portfolio: ExportPortfolio): string {
    const lines: string[] = [];
    lines.push(`# ${portfolio.title}`);
    if (portfolio.tagline) lines.push(`> ${portfolio.tagline}`);
    lines.push("");

    const quickFacts: string[] = [];
    if (portfolio.availability)
        quickFacts.push(`- **Availability:** ${portfolio.availability}`);
    if (portfolio.rateCard) quickFacts.push(`- **Rates:** ${portfolio.rateCard}`);
    if (quickFacts.length) {
        lines.push("## Overview", ...quickFacts, "");
    }

    if (portfolio.about) {
        lines.push("## Experience & About", portfolio.about, "");
    }

    if (portfolio.focusAreas.length) {
        lines.push("## Skills", portfolio.focusAreas.join(", "), "");
    }

    if (portfolio.primaryTools.length) {
        lines.push("## Tools", portfolio.primaryTools.join(", "), "");
    }

    if (portfolio.media.length) {
        lines.push("## Selected Work & 3D Samples");
        for (const item of portfolio.media) {
            const label = item.caption || `${item.kind} sample`;
            lines.push(`- **${label}** (${item.kind}): ${item.url}`);
        }
        lines.push("");
    }

    if (portfolio.links.length) {
        lines.push("## Links");
        for (const link of portfolio.links) {
            lines.push(`- [${link.label}](${link.url})`);
        }
        lines.push("");
    }

    if (portfolio.listings.length) {
        lines.push("## Services");
        for (const listing of portfolio.listings) {
            lines.push(`- ${listing.title}`);
        }
        lines.push("");
    }

    lines.push("---", "_Exported from VinDevs_");
    return lines.join("\n");
}

function buildPrintableHtml(portfolio: ExportPortfolio): string {
    const metaParts: string[] = [];
    if (portfolio.availability)
        metaParts.push(`<span><strong>Availability:</strong> ${escapeHtml(portfolio.availability)}</span>`);
    if (portfolio.rateCard)
        metaParts.push(`<span><strong>Rates:</strong> ${escapeHtml(portfolio.rateCard)}</span>`);

    const skillsHtml = portfolio.focusAreas.length
        ? `<section><h2>Skills</h2><div class="chips">${portfolio.focusAreas.map((s) => `<span class="chip">${escapeHtml(s)}</span>`).join("")}</div></section>`
        : "";

    const toolsHtml = portfolio.primaryTools.length
        ? `<section><h2>Tools</h2><div class="chips">${portfolio.primaryTools.map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join("")}</div></section>`
        : "";

    const aboutHtml = portfolio.about
        ? `<section><h2>About & Experience</h2><p class="about">${escapeHtml(portfolio.about)}</p></section>`
        : "";

    const workHtml = portfolio.media.length
        ? `<section><h2>Selected Work &amp; 3D Samples</h2><ul>${portfolio.media
              .map(
                  (item) =>
                      `<li><strong>${escapeHtml(item.caption || `${item.kind} sample`)}</strong> <span class="muted">(${escapeHtml(item.kind)})</span></li>`,
              )
              .join("")}</ul></section>`
        : "";

    const linksHtml = portfolio.links.length
        ? `<section><h2>Links</h2><ul>${portfolio.links
              .map(
                  (link) =>
                      `<li><strong>${escapeHtml(link.label)}:</strong> ${escapeHtml(link.url)}</li>`,
              )
              .join("")}</ul></section>`
        : "";

    const listingsHtml = portfolio.listings.length
        ? `<section><h2>Marketplace Services</h2><ul>${portfolio.listings
              .map((l) => `<li>${escapeHtml(l.title)}</li>`)
              .join("")}</ul></section>`
        : "";

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(portfolio.title)} — CV</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 40px 48px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
    color: #111827;
    background: #ffffff;
    line-height: 1.55;
    max-width: 820px;
    margin-inline: auto;
  }
  header {
    border-bottom: 1.5px solid #e5e7eb;
    padding-bottom: 16px;
    margin-bottom: 20px;
  }
  h1 {
    margin: 0 0 6px;
    font-size: 26px;
    letter-spacing: -0.02em;
  }
  .tagline {
    margin: 0;
    color: #4b5563;
    font-size: 15px;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 18px;
    margin-top: 12px;
    font-size: 13px;
    color: #374151;
  }
  section {
    margin-bottom: 18px;
  }
  h2 {
    margin: 0 0 8px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #6b7280;
  }
  .about {
    margin: 0;
    white-space: pre-wrap;
    font-size: 14px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-block;
    padding: 3px 10px;
    border: 1px solid #d1d5db;
    border-radius: 999px;
    font-size: 12px;
    background: #f9fafb;
  }
  ul {
    margin: 0;
    padding-left: 18px;
    font-size: 14px;
  }
  li { margin-bottom: 4px; }
  .muted { color: #6b7280; font-size: 12px; }
  footer {
    margin-top: 28px;
    padding-top: 12px;
    border-top: 1px solid #e5e7eb;
    font-size: 11px;
    color: #9ca3af;
  }
  @media print {
    body { padding: 0; }
  }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(portfolio.title)}</h1>
    ${portfolio.tagline ? `<p class="tagline">${escapeHtml(portfolio.tagline)}</p>` : ""}
    ${metaParts.length ? `<div class="meta">${metaParts.join("")}</div>` : ""}
  </header>
  ${aboutHtml}
  ${skillsHtml}
  ${toolsHtml}
  ${workHtml}
  ${linksHtml}
  ${listingsHtml}
  <footer>VinDevs Creator CV · /portfolios/${escapeHtml(portfolio.slug)}</footer>
</body>
</html>`;
}

export function ExportCvButton({
    portfolio,
    ownerOnly = false,
}: {
    portfolio: ExportPortfolio;
    ownerOnly?: boolean;
}) {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpen(false);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);

    const markdownCv = useMemo(() => buildMarkdownCv(portfolio), [portfolio]);

    function handlePrintPdf() {
        const html = buildPrintableHtml(portfolio);
        const win = window.open("", "_blank", "noopener,noreferrer,width=900,height=980");
        if (!win) {
            const blob = new Blob([html], { type: "text/html;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            window.open(url, "_blank", "noopener,noreferrer");
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            return;
        }
        win.document.open();
        win.document.write(html);
        win.document.close();
        win.focus();
        setTimeout(() => {
            win.print();
        }, 150);
    }

    function handleDownloadMarkdown() {
        const blob = new Blob([markdownCv], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${portfolio.slug || "portfolio"}-cv.md`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line-subtle bg-canvas-subtle px-4 text-sm font-medium text-ink transition-colors hover:bg-surface-hover"
            >
                <svg
                    viewBox="0 0 24 24"
                    width={16}
                    height={16}
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.75}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="shrink-0"
                >
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <path d="M12 18v-6" />
                    <path d="m9 15 3 3 3-3" />
                </svg>
                <span>Export CV</span>
                {ownerOnly && (
                    <span className="rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-normal text-ink-muted">
                        Owner only
                    </span>
                )}
            </button>

            {open &&
                typeof document !== "undefined" &&
                createPortal(
                    <div
                        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="cv-export-title"
                        onClick={() => setOpen(false)}
                    >
                        <div
                            className="grid max-h-[88vh] w-full max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <header className="flex items-center justify-between gap-3 border-b border-line-subtle px-5 py-4">
                                <div className="min-w-0">
                                    <h2
                                        id="cv-export-title"
                                        className="truncate !text-base font-semibold text-ink"
                                    >
                                        Curriculum Vitae Preview
                                    </h2>
                                    <p className="text-xs text-ink-muted">
                                        {ownerOnly
                                            ? "Visible only to you — visitors cannot export this CV."
                                            : "Formatted resume ready to print as PDF or download as Markdown."}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    aria-label="Close CV preview"
                                    onClick={() => setOpen(false)}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                                >
                                    <svg
                                        viewBox="0 0 24 24"
                                        width={15}
                                        height={15}
                                        aria-hidden="true"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth={2}
                                        strokeLinecap="round"
                                    >
                                        <path d="M18 6 6 18" />
                                        <path d="m6 6 12 12" />
                                    </svg>
                                </button>
                            </header>

                            <div className="overflow-y-auto px-5 py-5">
                                <div className="grid gap-5 rounded-xl border border-line-subtle bg-canvas-subtle p-5">
                                    <div className="grid gap-1 border-b border-line-subtle pb-4">
                                        <h3 className="!text-xl font-semibold text-ink">
                                            {portfolio.title}
                                        </h3>
                                        {portfolio.tagline && (
                                            <p className="text-sm text-ink-muted">
                                                {portfolio.tagline}
                                            </p>
                                        )}
                                        {(portfolio.availability || portfolio.rateCard) && (
                                            <div className="mt-2 flex flex-wrap gap-4 text-xs text-ink-muted">
                                                {portfolio.availability && (
                                                    <span>
                                                        <strong className="text-ink">
                                                            Availability:
                                                        </strong>{" "}
                                                        {portfolio.availability}
                                                    </span>
                                                )}
                                                {portfolio.rateCard && (
                                                    <span>
                                                        <strong className="text-ink">
                                                            Rates:
                                                        </strong>{" "}
                                                        {portfolio.rateCard}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {portfolio.about && (
                                        <section className="grid gap-1.5">
                                            <h4 className="!text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                                About &amp; Experience
                                            </h4>
                                            <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                                                {portfolio.about}
                                            </p>
                                        </section>
                                    )}

                                    {portfolio.focusAreas.length > 0 && (
                                        <section className="grid gap-2">
                                            <h4 className="!text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                                Skills
                                            </h4>
                                            <div className="flex flex-wrap gap-1.5">
                                                {portfolio.focusAreas.map((skill) => (
                                                    <span
                                                        key={skill}
                                                        className="rounded-full border border-line-subtle bg-surface px-2.5 py-0.5 text-xs text-ink"
                                                    >
                                                        {skill}
                                                    </span>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {portfolio.primaryTools.length > 0 && (
                                        <section className="grid gap-2">
                                            <h4 className="!text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                                Tools
                                            </h4>
                                            <div className="flex flex-wrap gap-1.5">
                                                {portfolio.primaryTools.map((tool) => (
                                                    <span
                                                        key={tool}
                                                        className="rounded-full border border-line-subtle bg-surface px-2.5 py-0.5 text-xs text-ink-muted"
                                                    >
                                                        {tool}
                                                    </span>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {portfolio.media.length > 0 && (
                                        <section className="grid gap-1.5">
                                            <h4 className="!text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                                Work &amp; 3D Samples
                                            </h4>
                                            <ul className="grid gap-1 text-sm text-ink">
                                                {portfolio.media.map((item) => (
                                                    <li key={item.id} className="truncate">
                                                        • {item.caption || `${item.kind} sample`}{" "}
                                                        <span className="text-xs text-ink-muted">
                                                            ({item.kind})
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </section>
                                    )}

                                    {portfolio.links.length > 0 && (
                                        <section className="grid gap-1.5">
                                            <h4 className="!text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                                Links
                                            </h4>
                                            <ul className="grid gap-1 text-sm">
                                                {portfolio.links.map((link, index) => (
                                                    <li key={index} className="truncate text-ink-muted">
                                                        <strong className="text-ink">
                                                            {link.label}:
                                                        </strong>{" "}
                                                        {link.url}
                                                    </li>
                                                ))}
                                            </ul>
                                        </section>
                                    )}
                                </div>
                            </div>

                            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line-subtle px-5 py-3.5">
                                <button
                                    type="button"
                                    onClick={handleDownloadMarkdown}
                                    className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line-subtle bg-canvas-subtle px-4 text-sm font-medium text-ink transition-colors hover:bg-surface-hover"
                                >
                                    Download .md
                                </button>
                                <button
                                    type="button"
                                    onClick={handlePrintPdf}
                                    className="vd-primary inline-flex min-h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold"
                                >
                                    Print / Save PDF
                                </button>
                            </footer>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}
