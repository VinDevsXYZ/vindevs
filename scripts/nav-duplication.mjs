#!/usr/bin/env node
// Lists screens that offer the same destination more than once.
//
// Chrome names a place once. When a page body links somewhere the site header
// already carries — or a workspace page links somewhere its own sub-nav already
// carries — the reader is told the same thing twice on one screen. That is the
// UI form of repeating yourself, and it is easy to reintroduce one link at a
// time without anyone noticing the total.
//
// Not every repeat is a fault. A breadcrumb back to the section you are inside
// is doing a different job from the header's link to it, so those are reported
// under "back-links" and are not counted as failures. The exit code is about
// blocks of navigation that restate the chrome.
//
// Usage: node scripts/nav-duplication.mjs [--strict]

import { readFileSync } from "node:fs";
import { glob } from "node:fs/promises";
import { relative } from "node:path";

const WEB = "apps/web";
const HEADER = `${WEB}/components/site-header.tsx`;
const WORKSPACE_NAV = `${WEB}/app/workspaces/_components/navigation.tsx`;
const strict = process.argv.includes("--strict");

const listHrefs = (file) => {
    try {
        return [...readFileSync(file, "utf8").matchAll(/href:\s*"([^"]+)"/g)].map(
            (match) => match[1],
        );
    } catch {
        return [];
    }
};

const header = listHrefs(HEADER);
const workspaceNav = listHrefs(WORKSPACE_NAV);

const problems = [];
const backLinks = [];

// The two navigation components are rendered together on every workspace page,
// so a destination in both is shown twice before any page body runs.
//
// One overlap is not a fault: the header's link to the section itself is the
// anchor you climb back to, and the sub-nav's first tab is that section's index.
// GitHub does exactly this with the repo name and its Code tab. Only a peer
// destination listed in both rows is the product saying the same thing twice.
const SECTION_ROOT = workspaceNav[0];
const chromeOverlap = header.filter(
    (href) => workspaceNav.includes(href) && href !== SECTION_ROOT,
);
if (chromeOverlap.length) {
    problems.push({
        where: "site header + workspace nav",
        hrefs: chromeOverlap,
        note: "shown twice on every workspace page",
    });
}

const pages = [];
for await (const page of glob(`${WEB}/app/**/page.tsx`)) pages.push(page);
pages.sort();

for (const page of pages) {
    const source = readFileSync(page, "utf8");
    const route =
        "/" +
        relative(`${WEB}/app`, page)
            .replace(/\/?page\.tsx$/, "")
            .replace(/\\/g, "/");
    const inWorkspace = route === "/workspaces" || route.startsWith("/workspaces/");
    const chrome = new Set([...header, ...(inWorkspace ? workspaceNav : [])]);

    const hrefs = new Set([
        ...[...source.matchAll(/href=\{?["`](\/[^"`{}]*)["`]\}?/g)].map((m) => m[1]),
        ...[...source.matchAll(/href:\s*"(\/[^"]+)"/g)].map((m) => m[1]),
    ]);

    const repeated = [...hrefs].filter((href) => chrome.has(href)).sort();
    if (!repeated.length) continue;

    // A link to the section this page sits inside is a way back out, not a
    // second copy of the nav.
    const isBackLink = (href) => href !== route && route.startsWith(`${href}/`);

    const restated = repeated.filter((href) => !isBackLink(href));
    const back = repeated.filter(isBackLink);

    if (back.length) backLinks.push({ route, hrefs: back });
    if (restated.length)
        problems.push({
            where: route,
            hrefs: restated,
            note: "page body restates chrome",
        });
}

for (const { where, hrefs, note } of problems)
    console.log(`REPEATED  ${where}\n          ${hrefs.join(", ")}  (${note})`);

if (backLinks.length) {
    console.log("\nback-links (not counted):");
    for (const { route, hrefs } of backLinks)
        console.log(`  ${route} -> ${hrefs.join(", ")}`);
}

console.log(
    `\n${problems.length} screen${problems.length === 1 ? "" : "s"} repeat a navigation destination`,
);
if (strict && problems.length) process.exitCode = 1;
