#!/usr/bin/env node
/**
 * Static audit of the view layer's wiring.
 *
 * `tsc` proves a page compiles against its loader. It does not prove the page
 * uses it properly, and four things can be wrong while everything typechecks:
 *
 *   1. DEAD LOADER — the loader exists and nothing imports it. The page still
 *      does its own reads, and Phase 3 deletes the only caller.
 *   2. UNHANDLED GATE — the page reads `result.envelope` without first handling
 *      a `redirect` or `error`. The loader refused, the page rendered anyway:
 *      an access control turned cosmetic, which is exactly what
 *      docs/frontend-rebuild-plan.md warns about.
 *   3. DOUBLE READ — the page kept the query it handed to the loader. The work
 *      happens twice and the two copies can disagree.
 *   4. LITERAL SHELL — the page renders its own title/description instead of
 *      the model's. Nothing fails; the Express page and the Next.js page simply
 *      disagree about the same page's <head>, and only one of them is right.
 *
 * Usage: node scripts/view-wiring-audit.mjs
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const VIEWS = "src/views";
const ROUTES = "src/routes";

const loaders = [];
const walk = (dir) => {
    for (const name of readdirSync(dir)) {
        if (name.startsWith("_")) continue;
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) {
            loaders.push(path.relative(VIEWS, full));
        }
    }
};
walk(VIEWS);

/** The GET handler's body, which is where all four defects live. */
const getBody = (source) => {
    const at = source.search(/export async function GET\(/);
    if (at === -1) return null;
    const rest = source.slice(at);
    const next = rest.indexOf("\nexport ");
    return next > 0 ? rest.slice(0, next) : rest;
};

// A read that should have moved into the loader. Session and context helpers
// are not reads; `getPremiumState` is resolved per surface in a few places.
const READ =
    /\bawait\s+(Prisma\.\w+\.(?:findMany|findFirst|findUnique|count|aggregate)|list[A-Z]\w*|get[A-Z]\w*|fetch[A-Z]\w*|count[A-Z]\w*|build[A-Z]\w*)\s*\(/g;
const NOT_A_READ = new Set([
    "buildViewContext",
    "buildActionContext",
    "buildAnonymousActionContext",
    "buildSessionUser",
    "getPremiumState",
]);

const problems = { dead: [], gate: [], double: [], shell: [], noLoad: [] };
let wired = 0;

for (const rel of loaders.sort()) {
    const viewSrc = readFileSync(path.join(VIEWS, rel), "utf8");
    if (!/export const load\b|export async function load\b/.test(viewSrc)) {
        problems.noLoad.push(rel);
    }

    // The file router treats `foo/bar.ts` and `foo/bar/index.ts` as the same
    // route, so a loader at views/foo/bar.ts may be served by either spelling.
    // Checking only the first one reported every directory-form route as a
    // loader nothing imports.
    const routeCandidates = [
        path.join(ROUTES, rel),
        path.join(ROUTES, rel.replace(/\.ts$/, ""), "index.ts"),
    ];
    const routePath = routeCandidates.find(existsSync) ?? routeCandidates[0];
    const page = rel.replace(/\.ts$/, "").replace(/(^|\/)index$/, "");
    const nextPath = path.join("apps/web/app", page, "page.tsx");
    const nextSource = existsSync(nextPath) ? readFileSync(nextPath, "utf8") : "";
    const hasNextRoute = nextSource.includes("getView") && nextSource.includes(`"/${page}"`);
    if (!existsSync(routePath)) {
        if (hasNextRoute) {
            wired += 1;
            continue;
        }
        problems.dead.push(`${rel} (no route file at ${routePath})`);
        continue;
    }
    const routeSrc = readFileSync(routePath, "utf8");
    // A directory import (`@/views/foo`) resolves to foo/index.ts, so both
    // spellings count as wired.
    const moduleId = `@/views/${rel.replace(/\.ts$/, "")}`;
    const dirId = moduleId.replace(/\/index$/, "");
    if (!routeSrc.includes(moduleId) && !routeSrc.includes(`${dirId}"`)) {
        // A migrated route can keep its Express renderer as a fallback.
        if (hasNextRoute) wired += 1;
        else problems.dead.push(rel);
        continue;
    }
    wired += 1;

    const body = getBody(routeSrc);
    if (!body) continue;

    const call = body.match(/const\s+(\w+)\s*=\s*await\s+\w*[lL]oad\w*\(/);
    if (call) {
        const name = call[1];
        const tail = body.slice(body.indexOf(call[0]) + call[0].length);
        const handled =
            tail.includes(`${name}.kind !== "view"`) ||
            tail.includes(`${name}.kind === "redirect"`) ||
            /respond(Org|Ce|Staff|Marketplace)NonView\(\s*\n?\s*\w+/.test(tail) ||
            tail.includes(`!isViewOk(${name})`);
        if (tail.includes(`${name}.envelope`) && !handled) {
            problems.gate.push(`${rel}: reads ${name}.envelope unguarded`);
        }
    }

    const reads = [...body.matchAll(READ)]
        .map((hit) => hit[1])
        .filter((name) => !NOT_A_READ.has(name.split(".")[0]) && !NOT_A_READ.has(name));
    if (reads.length) {
        problems.double.push(`${rel}: ${[...new Set(reads)].slice(0, 5).join(", ")}`);
    }

    const spreadsShell = /\.\.\.\s*shell\b|\.\.\.result\.envelope\.shell/.test(body);
    const literalTitle = /renderPage\(\{\s*\n\s*title:/.test(body);
    if (literalTitle && !spreadsShell) {
        problems.shell.push(rel);
    }
}

const report = (label, rows, blurb) => {
    console.log(`\n${label}: ${rows.length}`);
    if (rows.length) console.log(`  ${blurb}`);
    for (const row of rows) console.log(`    ${row}`);
};

console.log(`${loaders.length} loaders, ${wired} wired to a route`);
report("dead loaders", problems.dead, "nothing imports these; the page still does its own reads");
report("missing export load()", problems.noLoad, "the dispatcher cannot call these");
report("unhandled gate", problems.gate, "a refusal would render as a 200");
report("double reads", problems.double, "the page kept a query the loader now owns");
report("literal shell", problems.shell, "the page's <head> can drift from the model's");

const total =
    problems.dead.length +
    problems.noLoad.length +
    problems.gate.length +
    problems.double.length +
    problems.shell.length;
console.log(`\n${total} problem${total === 1 ? "" : "s"}`);
process.exitCode = total ? 1 : 0;
