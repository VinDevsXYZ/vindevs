/**
 * Turns the Phase 0 captures into the inventory the rebuild phases consume.
 *
 *   node scripts/baseline-report.mjs > baseline/INVENTORY.md
 *
 * The screenshots say what the product looked like. This says what it is made
 * of: how many forms have to keep working, where the gates actually bite, which
 * pages carry a canvas or an iframe, and how much of the old house style
 * (`title=` tooltips, inline styles) the rebuild must not inherit.
 */
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const OUT = process.env.BASELINE_OUT ?? path.resolve("baseline");
const read = (f) => JSON.parse(readFileSync(f, "utf8"));

const extracts = [];
const extractRoot = path.join(OUT, "extract");
if (existsSync(extractRoot)) {
    for (const profile of readdirSync(extractRoot)) {
        const dir = path.join(extractRoot, profile);
        if (!statSync(dir).isDirectory()) continue;
        for (const file of readdirSync(dir)) {
            if (!file.endsWith(".json")) continue;
            try {
                extracts.push(read(path.join(dir, file)));
            } catch {}
        }
    }
}

const desktop = extracts.filter((e) => e.viewport === "desktop");
const byProfile = (name) => desktop.filter((e) => e.profile === name);

const sum = (rows, pick) => rows.reduce((n, r) => n + (pick(r) ?? 0), 0);
const top = (rows, pick, n = 12) =>
    rows
        .map((r) => ({ url: r.url, v: pick(r) ?? 0 }))
        .filter((r) => r.v > 0)
        .sort((a, b) => b.v - a.v)
        .slice(0, n);

const staffDesktop = byProfile("staff");
const uniq = new Map();
for (const e of staffDesktop) if (!uniq.has(e.url)) uniq.set(e.url, e);
const pages = [...uniq.values()].sort((a, b) => a.url.localeCompare(b.url));

const manifest = existsSync(path.join(OUT, "manifest.json")) ? read(path.join(OUT, "manifest.json")) : null;

const line = (s = "") => process.stdout.write(s + "\n");

line("# Baseline inventory");
line();
line("Generated from the Phase 0 captures. Counts are from the `staff` profile at");
line("desktop width, the widest view of the product, unless stated otherwise.");
line();

if (manifest) {
    line("## Coverage");
    line();
    line("| | |");
    line("| --- | ---: |");
    line(`| Page files on disk | ${manifest.routeCounts.pageFilesOnDisk} |`);
    line(`| Shared \`_\` modules (not routes) | ${manifest.routeCounts.sharedUnderscoreModules} |`);
    line(`| Routable page URLs | ${manifest.routeCounts.routablePages} |`);
    line(`| — static patterns | ${manifest.routeCounts.staticPatterns} |`);
    line(`| — dynamic patterns | ${manifest.routeCounts.dynamicPatterns} (${manifest.routeCounts.dynamicPatternsResolved} resolved from real links) |`);
    line(`| — POST-only (no page to capture) | ${manifest.routeCounts.postOnlyPages} |`);
    line(`| Captures | ${manifest.captures} |`);
    line(`| Failures | ${manifest.failures.length} |`);
    line(`| Non-200 responses | ${manifest.nonOkStatuses.length} |`);
    line();
}

line("## What has to keep working");
line();
line("| | Count |");
line("| --- | ---: |");
line(`| Pages | ${pages.length} |`);
line(`| Forms | ${sum(pages, (r) => r.extract?.counts?.forms)} |`);
line(`| Form fields | ${sum(pages, (r) => r.extract?.counts?.inputs)} |`);
line(`| Buttons | ${sum(pages, (r) => r.extract?.counts?.buttons)} |`);
line(`| Links | ${sum(pages, (r) => r.extract?.counts?.links)} |`);
line(`| Pages with a \`<canvas>\` | ${pages.filter((r) => (r.extract?.counts?.canvases ?? 0) > 0).length} |`);
line(`| Pages with an \`<iframe>\` | ${pages.filter((r) => (r.extract?.counts?.iframes ?? 0) > 0).length} |`);
line();

line("### Heaviest pages by form surface");
line();
line("These are the Phase 8/9 pages that cost the most to rebuild, and the ones");
line("whose POST targets must exist before Phase 3 deletes the page that posts.");
line();
line("| Page | Fields |");
line("| --- | ---: |");
for (const r of top(pages, (x) => x.extract?.counts?.inputs)) line(`| \`${r.url}\` | ${r.v} |`);
line();

line("### Pages carrying a canvas (three.js / whiteboard / charts)");
line();
const canvasPages = pages.filter((r) => (r.extract?.counts?.canvases ?? 0) > 0);
if (!canvasPages.length) line("_None captured._");
else for (const r of canvasPages) line(`- \`${r.url}\` — ${r.extract.counts.canvases} canvas`);
line();

line("## House style the rebuild must not inherit");
line();
line("`DESIGN.md` bans `title=` on icon controls (the tooltip primitive replaces it)");
line("and the system bans raw values in component CSS. This is the size of that debt");
line("in the old frontend:");
line();
line("| | Count |");
line("| --- | ---: |");
line(`| \`title=\` attributes | ${sum(pages, (r) => r.extract?.legacy?.titleAttrs)} |`);
line(`| Inline \`style=\` attributes | ${sum(pages, (r) => r.extract?.legacy?.inlineStyles)} |`);
line();
line("Worst offenders by inline style:");
line();
line("| Page | Inline styles |");
line("| --- | ---: |");
for (const r of top(pages, (x) => x.extract?.legacy?.inlineStyles)) line(`| \`${r.url}\` | ${r.v} |`);
line();

line("## Where the gates bite");
line();
line("Same URL, three profiles. A row that is not identical across the three is a");
line("page whose access control must be reproduced in the Phase 2 loader, not in");
line("the React tree.");
line();
const urls = new Set(desktop.map((e) => e.url));
const rows = [];
for (const url of [...urls].sort()) {
    const cell = (p) => {
        const e = desktop.find((x) => x.url === url && x.profile === p);
        if (!e) return "—";
        if (!e.ok) return "err";
        if (e.redirectedOffsite) return `→ ${new URL(e.redirectedOffsite).host}`;
        return e.redirected ? `${e.status} → \`${e.finalUrl}\`` : String(e.status);
    };
    const a = cell("signed-out"), b = cell("member"), c = cell("staff");
    if (a === b && b === c) continue;
    rows.push(`| \`${url}\` | ${a} | ${b} | ${c} |`);
}
if (!rows.length) line("_No differences captured yet._");
else {
    line("| Page | signed-out | member | staff |");
    line("| --- | --- | --- | --- |");
    for (const r of rows) line(r);
}
line();

// A fullPage screenshot is as wide as the document's scroll width, so a shot
// wider than its viewport is a page that scrolls sideways. At 375px that is a
// straightforward mobile layout bug.
const pngSize = (file) => {
    try {
        const b = readFileSync(file);
        return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    } catch {
        return null;
    }
};

const overflow = [];
const shotRoot = path.join(OUT, "shots");
if (existsSync(shotRoot)) {
    for (const profile of readdirSync(shotRoot)) {
        const dir = path.join(shotRoot, profile);
        if (!statSync(dir).isDirectory()) continue;
        for (const file of readdirSync(dir)) {
            if (!file.endsWith(".png")) continue;
            const viewport = file.endsWith(".mobile.png") ? "mobile" : "desktop";
            const expected = viewport === "mobile" ? 375 : 1440;
            const size = pngSize(path.join(dir, file));
            if (!size || size.w <= expected) continue;
            overflow.push({
                profile,
                viewport,
                slug: file.replace(/\.(desktop|mobile)\.png$/, ""),
                width: size.w,
                over: size.w - expected,
            });
        }
    }
}

if (overflow.length) {
    line("## Pages that scroll sideways");
    line();
    line("A full-page screenshot is as wide as the document, so anything wider than");
    line("its viewport has horizontal overflow. `DESIGN.md` requires no horizontal");
    line("page scroll at the narrowest supported width, so every mobile row here is a");
    line("bug the rebuild must not reproduce.");
    line();
    const mobile = overflow.filter((o) => o.viewport === "mobile");
    const desk = overflow.filter((o) => o.viewport === "desktop");
    line(`Mobile (375px): **${new Set(mobile.map((o) => o.slug)).size}** pages. ` +
         `Desktop (1440px): **${new Set(desk.map((o) => o.slug)).size}** pages.`);
    line();
    line("| Page | Viewport | Document width | Overflow |");
    line("| --- | --- | ---: | ---: |");
    const seen = new Set();
    for (const o of [...mobile, ...desk].sort((a, b) => b.over - a.over)) {
        const k = `${o.slug}|${o.viewport}`;
        if (seen.has(k)) continue;
        seen.add(k);
        if (seen.size > 25) break;
        line(`| \`${o.slug}\` | ${o.viewport} | ${o.width}px | +${o.over}px |`);
    }
    line();
}

if (manifest?.dynamicUnresolved?.length) {
    line("## Dynamic routes nothing links to");
    line();
    line("No page in the product renders an href matching these patterns, so the");
    line("baseline could not capture one. Each is either reached only from a Discord");
    line("deep link, or it is dead. Worth deciding before rebuilding it.");
    line();
    for (const r of manifest.dynamicUnresolved) line(`- \`${r.url}\` — ${r.file}`);
    line();
}
