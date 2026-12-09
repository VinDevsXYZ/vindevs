/**
 * Dumps the resolved route table of the Express surface to JSON.
 *
 *   node scripts/baseline-routes.mjs src/routes baseline/routes.json
 *
 * This is a faithful re-implementation of resolveRouteEntries() from
 * src/utils/lazyFileRouter.ts — same walk, same ignore rules (`_` prefix,
 * `.d.ts`), same bracket -> `:param` and `[...rest]` -> `*` transforms, same
 * priority sort. It exists as a separate script so the table can be produced
 * without booting the app (and so it still works after Phase 3, when the page
 * half of the table should come back empty).
 *
 * If lazyFileRouter.ts ever changes its transforms, this file has to change
 * with it, or the baseline stops describing the routes the app actually serves.
 *
 * Also reports which page routes export write handlers. Phase 0 used this to
 * correct the plan: 26 page files export `POST`, so the page layer is not
 * read-only and deleting it does delete write paths.
 */
import { readdirSync, readFileSync } from "node:fs";
import path, { parse } from "node:path";
import { writeFileSync } from "node:fs";

const ROOT = process.argv[2];
const OUT = process.argv[3];

const VALID = new Set([".ts", ".js", ".mjs", ".tsx", ".jsx"]);
const IGNORE_PREFIX_CHAR = "_";

const isFileIgnored = (p) =>
    !VALID.has(p.ext.toLowerCase()) ||
    p.base.toLowerCase().endsWith(".d.ts") ||
    p.name.startsWith(IGNORE_PREFIX_CHAR) ||
    p.dir.startsWith(`/${IGNORE_PREFIX_CHAR}`);

const mergePaths = (...paths) =>
    "/" + paths.map((v) => v.replace(/^\/|\/$/g, "")).filter((v) => v !== "").join("/");

const bracketPattern = /\[([^}]*)\]/g;
const transformBrackets = (v) =>
    bracketPattern.test(v) ? v.replace(bracketPattern, (_m, inner) => `:${inner}`) : v;
const convertParamSyntax = (rp) => mergePaths(...rp.split("/").map(transformBrackets));
const convertCatchallSyntax = (url) => url.replace(/:\.\.\.(\w+)/g, "*$1");

const buildRoutePath = (p) => {
    const dir = p.dir === p.root ? "/" : p.dir.startsWith("/") ? p.dir : `/${p.dir}`;
    if (p.name === "index" || p.name.startsWith("index.")) return dir === "/" ? "/" : dir;
    return `${dir === "/" ? "" : dir}/${p.name}`;
};
const buildRouteUrl = (rp) => convertCatchallSyntax(convertParamSyntax(rp));
const segs = (url) => url.split("/").filter((s) => s.length > 0);
const priority = (url) => {
    const s = segs(url);
    return {
        depth: s.length,
        staticSegments: s.filter((x) => !x.startsWith(":") && !x.startsWith("*")).length,
        dynamicSegments: s.filter((x) => x.startsWith(":")).length,
        catchallSegments: s.filter((x) => x.startsWith("*")).length,
    };
};
const cmp = (l, r) => {
    if (l.catchallSegments !== r.catchallSegments) return l.catchallSegments - r.catchallSegments;
    if (l.depth !== r.depth) return r.depth - l.depth;
    if (l.staticSegments !== r.staticSegments) return r.staticSegments - l.staticSegments;
    if (l.dynamicSegments !== r.dynamicSegments) return l.dynamicSegments - r.dynamicSegments;
    return 0;
};

const walk = (dir, tree = []) => {
    const out = [];
    for (const d of readdirSync(dir, { withFileTypes: true })) {
        if (d.isDirectory()) {
            if (d.name.startsWith(IGNORE_PREFIX_CHAR)) continue;
            out.push(...walk(path.join(dir, d.name), [...tree, d.name]));
            continue;
        }
        if (!d.isFile()) continue;
        out.push({ name: d.name, path: dir, rel: mergePaths(...tree, d.name) });
    }
    return out;
};

const entries = walk(ROOT)
    .map((f) => {
        const p = parse(f.rel);
        if (isFileIgnored(p)) return null;
        const url = buildRouteUrl(buildRoutePath(p));
        return { url, priority: priority(url), rel: f.rel, file: path.relative(process.cwd(), path.join(f.path, f.name)) };
    })
    .filter(Boolean)
    .sort((a, b) => cmp(a.priority, b.priority) || a.url.localeCompare(b.url));

const methodsOf = (file) => {
    const src = readFileSync(file, "utf8");
    const found = new Set();
    for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE", "DEL", "HEAD", "OPTIONS"]) {
        if (new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${m}\\b`).test(src)) found.add(m);
    }
    if (/export\s+default/.test(src)) found.add("DEFAULT");
    return [...found];
};

const rows = entries.map((e) => {
    const isApi = e.rel.startsWith("/api/");
    const dynamic = e.priority.dynamicSegments > 0 || e.priority.catchallSegments > 0;
    return { ...e, layer: isApi ? "api" : "page", dynamic, methods: methodsOf(e.file) };
});

const pages = rows.filter((r) => r.layer === "page");
const summary = {
    generatedAt: new Date().toISOString(),
    source: "src/routes (enumerated with the live lazyFileRouter transforms)",
    total: rows.length,
    api: rows.length - pages.length,
    pages: pages.length,
    pagesStatic: pages.filter((p) => !p.dynamic).length,
    pagesDynamic: pages.filter((p) => p.dynamic).length,
    pagesGetOnly: pages.filter((p) => p.methods.length === 1 && p.methods[0] === "GET").length,
    pagesWithWriteMethods: pages.filter((p) => p.methods.some((m) => ["POST","PUT","PATCH","DELETE","DEL"].includes(m))).map((p) => ({ url: p.url, methods: p.methods })),
};

writeFileSync(OUT, JSON.stringify({ summary, routes: rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
