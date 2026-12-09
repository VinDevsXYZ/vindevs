/**
 * Phase 0 — visual + structural baseline of the pre-Next.js frontend.
 *
 * Captures every routable page of the Express string-template frontend as it
 * exists at tag `pre-nextjs`, across three local-test profiles and two widths.
 * After Phase 3 deletes src/routes/** and public/ux/**, this directory is the
 * only record of what the product looked like, and the only thing Phase 7-9
 * parity can be checked against.
 *
 * Dynamic routes are not guessed: pass 1 captures the static routes and
 * harvests every internal href, pass 2 matches those real hrefs against the
 * dynamic patterns. So the dynamic captures are pages that are genuinely
 * reachable from the product, with ids that genuinely exist.
 *
 * Notes on this app specifically:
 *  - Never wait for networkidle. Several surfaces hold an SSE stream open
 *    (org activity, case rooms, presence), so networkidle never fires.
 *  - Several surfaces run three.js render loops (knowledge world, growth
 *    studio) that never stop painting; the settle is a fixed delay, not a
 *    quiet-network heuristic.
 *  - Animations and carets are frozen so reruns diff cleanly.
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

const ORIGIN = process.env.BASELINE_ORIGIN ?? "http://127.0.0.1:3100";
const OUT_DIR = process.env.BASELINE_OUT ?? path.resolve("baseline");
const ROUTES_FILE = path.join(OUT_DIR, "routes.json");
const SETTLE_MS = Number(process.env.BASELINE_SETTLE_MS ?? 900);
const NAV_TIMEOUT_MS = Number(process.env.BASELINE_NAV_TIMEOUT_MS ?? 30000);
const CONCURRENCY = Number(process.env.BASELINE_CONCURRENCY ?? 4);
const MAX_DYNAMIC_PER_PATTERN = Number(process.env.BASELINE_MAX_DYNAMIC ?? 2);
const ONLY = process.env.BASELINE_ONLY?.trim() || "";
const ONLY_PROFILE = process.env.BASELINE_PROFILE?.trim() || "";
const ONLY_VIEWPORT = process.env.BASELINE_VIEWPORT?.trim() || "";
const HREFS_FILE = process.env.BASELINE_HREFS || "";
const PHASE = process.env.BASELINE_PHASE?.trim() || "all"; // all | static | dynamic
const JOB_TIMEOUT_MS = Number(process.env.BASELINE_JOB_TIMEOUT_MS ?? 90000);

// Closing a context that still holds an SSE stream open can hang forever, and
// a hung close silently stalls every remaining combo. Nothing here is worth
// waiting on: bound every teardown and move on.
const withTimeout = async (label, promise, ms = 15000) => {
    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => {
            console.warn(`  (timed out after ${ms}ms: ${label})`);
            resolve(null);
        }, ms);
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        clearTimeout(timer);
    }
};

const PROFILES = [
    { name: "signed-out", cookie: "visitor" },
    { name: "member", cookie: "both" },
    { name: "staff", cookie: "staff" },
];

const WIDTHS = [
    { name: "desktop", width: 1440, height: 900 },
    { name: "mobile", width: 375, height: 812 },
];

const FREEZE_CSS = `
*, *::before, *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
  caret-color: transparent !important;
  scroll-behavior: auto !important;
}
`;

const slugify = (url) => {
    const s = url === "/" ? "_root" : url.replace(/^\//, "");
    return s
        .replace(/\*/g, "_catchall")
        .replace(/:/g, "$")
        .replace(/\//g, "__")
        .replace(/[^A-Za-z0-9_$.-]/g, "-") || "_root";
};

const ensure = (dir) => mkdirSync(dir, { recursive: true });

// ---- route table -----------------------------------------------------------

if (!existsSync(ROUTES_FILE)) {
    console.error(`Missing ${ROUTES_FILE}. Run the route enumerator first.`);
    process.exit(1);
}
const table = JSON.parse(readFileSync(ROUTES_FILE, "utf8"));
const pageRoutes = table.routes.filter((r) => r.layer === "page");

// A page with no GET (and no catch-all default export) cannot be captured.
const capturable = pageRoutes.filter(
    (r) => r.methods.includes("GET") || r.methods.includes("DEFAULT"),
);
const postOnly = pageRoutes.filter(
    (r) => !r.methods.includes("GET") && !r.methods.includes("DEFAULT"),
);

const staticRoutes = capturable.filter((r) => !r.dynamic);
const dynamicRoutes = capturable.filter((r) => r.dynamic);

// Express pattern -> regex, to test harvested hrefs against.
const patternToRegex = (url) => {
    const source = url
        .split("/")
        .filter(Boolean)
        .map((seg) => {
            if (seg === "*") return "(?<catchall>.+)";
            if (seg.startsWith(":")) return "([^/]+)";
            return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        })
        .join("/");
    return new RegExp(`^/${source}/?$`);
};

const dynamicMatchers = dynamicRoutes.map((r) => ({
    route: r,
    regex: patternToRegex(r.url),
}));

// Every capturable page in the router's own priority order. An href has to be
// resolved the way Express resolves it: `/organizations/new` is served by the
// STATIC `/organizations/new`, not by `/organizations/:slug`, because the
// router registers higher-priority routes first. Matching hrefs against the
// dynamic patterns alone made static pages look like dynamic instances, which
// both inflated the resolved count and left the real dynamic pages uncaptured.
const allMatchers = capturable.map((r) => ({ route: r, regex: patternToRegex(r.url) }));

// routes.json is already sorted by the router's priority comparator, so the
// first match wins exactly as app.all() registration order makes it win.
const routeFor = (href) => allMatchers.find((m) => m.regex.test(href))?.route ?? null;

// ---- capture ---------------------------------------------------------------

const results = [];
const harvestedHrefs = new Set();

const ORIGIN_HOST = new URL(ORIGIN).origin;

const capturePage = async (page, profile, widthSpec, route, targetUrl, offsite) => {
    const slug = slugify(route.url === targetUrl ? route.url : targetUrl);
    const record = {
        pattern: route.url,
        url: targetUrl,
        file: route.file,
        profile: profile.name,
        viewport: widthSpec.name,
        slug,
    };

    const consoleErrors = [];
    const onConsole = (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 500));
    };
    page.on("console", onConsole);

    try {
        if (offsite) offsite.url = null;

        // Walk the redirect chain with the request client first, so a page
        // that hands off to Discord, Google or Roblox is never opened in the
        // browser at all. page.route() cannot do this: a server redirect is
        // followed inside Chromium and the handler never sees the hop.
        // Where a page sends people is a fact about our page; what the
        // destination looks like is not ours to capture, and following it
        // dragged OAuth state tokens into a committed artifact.
        let probePath = targetUrl;
        for (let hop = 0; hop < 6; hop += 1) {
            const probe = await page
                .context()
                .request.get(`${ORIGIN}${probePath}`, { maxRedirects: 0, timeout: NAV_TIMEOUT_MS })
                .catch(() => null);
            if (!probe) break;
            const status = probe.status();
            if (status < 300 || status > 399) break;
            const location = probe.headers()["location"];
            if (!location) break;
            const next = new URL(location, `${ORIGIN}${probePath}`);
            if (next.origin !== ORIGIN_HOST) {
                record.ok = true;
                record.status = status;
                record.redirectedOffsite = `${next.origin}${next.pathname}`;
                record.finalUrl = null;
                const extractDir = path.join(OUT_DIR, "extract", profile.name);
                ensure(extractDir);
                writeFileSync(
                    path.join(extractDir, `${slug}.${widthSpec.name}.json`),
                    JSON.stringify(record, null, 2),
                );
                results.push(record);
                return record;
            }
            probePath = next.pathname + next.search;
        }

        let response;
        try {
            response = await page.goto(`${ORIGIN}${targetUrl}`, {
                waitUntil: "domcontentloaded",
                timeout: NAV_TIMEOUT_MS,
            });
        } catch (navError) {
            // Navigation to a third-party origin is blocked on purpose (see
            // the route handler in runQueue). A page that redirects off-site
            // is a fact about OUR page, so record where it sends people and
            // stop there — the baseline is of this product, not of Discord's
            // consent screen, and following the redirect also dragged OAuth
            // state tokens into a committed artifact.
            if (offsite?.url) {
                record.ok = true;
                record.redirectedOffsite = offsite.url;
                record.status = null;
                record.finalUrl = offsite.url;
                const extractDir = path.join(OUT_DIR, "extract", profile.name);
                ensure(extractDir);
                writeFileSync(
                    path.join(extractDir, `${slug}.${widthSpec.name}.json`),
                    JSON.stringify(record, null, 2),
                );
                results.push(record);
                return record;
            }
            throw navError;
        }
        record.status = response?.status() ?? null;
        const finalParsed = new URL(page.url());
        // Path only. Query strings on these redirects carry OAuth state, and
        // they change every run, which would make the baseline undiffable.
        record.finalUrl = finalParsed.pathname;
        record.finalQueryKeys = [...finalParsed.searchParams.keys()];
        record.redirected = record.finalUrl !== targetUrl.split("?")[0];
        record.contentType = (response?.headers()["content-type"] ?? "").split(";")[0] || null;

        // Not every route under src/routes serves a page. /sitemap.xml and
        // /robots.txt are routes like any other, and Chromium's XML viewer
        // wedges fullPage screenshots indefinitely — one of them stalled a
        // whole combo for 15 minutes with no timeout to break it. Record the
        // document and skip the parts that only make sense for HTML.
        if (record.contentType && record.contentType !== "text/html") {
            const body = await response?.text().catch(() => "");
            record.bytes = Buffer.byteLength(body ?? "");
            record.ok = true;
            record.nonHtml = true;
            const assetDir = path.join(OUT_DIR, "documents", profile.name);
            ensure(assetDir);
            const ext = record.contentType.includes("xml")
                ? "xml"
                : record.contentType.includes("json")
                  ? "json"
                  : "txt";
            const docName = slug.endsWith(`.${ext}`) ? slug : `${slug}.${ext}`;
            writeFileSync(path.join(assetDir, docName), body ?? "");
            const extractDir = path.join(OUT_DIR, "extract", profile.name);
            ensure(extractDir);
            writeFileSync(
                path.join(extractDir, `${slug}.${widthSpec.name}.json`),
                JSON.stringify(record, null, 2),
            );
            results.push(record);
            return record;
        }

        await page.addStyleTag({ content: FREEZE_CSS }).catch(() => {});
        await page.waitForTimeout(SETTLE_MS);

        const extract = await page.evaluate(() => {
            const text = (el) => (el?.textContent ?? "").trim().replace(/\s+/g, " ");
            const abs = (href) => {
                try {
                    return new URL(href, location.href);
                } catch {
                    return null;
                }
            };
            const internal = [];
            for (const a of document.querySelectorAll("a[href]")) {
                const u = abs(a.getAttribute("href"));
                if (!u || u.origin !== location.origin) continue;
                if (!u.pathname.startsWith("/")) continue;
                internal.push(u.pathname);
            }
            return {
                title: document.title,
                lang: document.documentElement.lang || null,
                dataPage: document.body?.dataset?.page ?? null,
                headings: [...document.querySelectorAll("h1,h2,h3")]
                    .slice(0, 60)
                    .map((h) => ({ level: h.tagName.toLowerCase(), text: text(h).slice(0, 200) })),
                landmarks: {
                    header: document.querySelectorAll("header").length,
                    nav: document.querySelectorAll("nav").length,
                    main: document.querySelectorAll("main").length,
                    footer: document.querySelectorAll("footer").length,
                },
                counts: {
                    links: document.querySelectorAll("a[href]").length,
                    buttons: document.querySelectorAll("button").length,
                    inputs: document.querySelectorAll("input,select,textarea").length,
                    forms: document.querySelectorAll("form").length,
                    images: document.querySelectorAll("img").length,
                    canvases: document.querySelectorAll("canvas").length,
                    svgs: document.querySelectorAll("svg").length,
                    iframes: document.querySelectorAll("iframe").length,
                },
                forms: [...document.querySelectorAll("form")].slice(0, 30).map((f) => ({
                    action: f.getAttribute("action"),
                    method: (f.getAttribute("method") || "get").toLowerCase(),
                    fields: [...f.querySelectorAll("input,select,textarea")]
                        .slice(0, 40)
                        .map((i) => ({ name: i.getAttribute("name"), type: i.getAttribute("type") || i.tagName.toLowerCase() })),
                })),
                // Native-dialog and title= violations the rebuild must not reproduce.
                legacy: {
                    titleAttrs: document.querySelectorAll("[title]").length,
                    inlineStyles: document.querySelectorAll("[style]").length,
                },
                internalLinks: [...new Set(internal)].sort(),
                textLength: (document.body?.innerText ?? "").length,
            };
        });

        for (const href of extract.internalLinks) harvestedHrefs.add(href);
        record.extract = { ...extract, internalLinks: extract.internalLinks.length };

        const html = await page.content();
        const htmlDir = path.join(OUT_DIR, "html", profile.name);
        ensure(htmlDir);
        writeFileSync(path.join(htmlDir, `${slug}.html`), html);
        record.htmlBytes = Buffer.byteLength(html);

        const shotDir = path.join(OUT_DIR, "shots", profile.name);
        ensure(shotDir);
        const shotPath = path.join(shotDir, `${slug}.${widthSpec.name}.png`);
        await page.screenshot({ path: shotPath, fullPage: true, animations: "disabled" });
        record.shot = path.relative(OUT_DIR, shotPath);
        record.consoleErrors = consoleErrors.slice(0, 10);
        record.ok = true;

        // Written last, so the file on disk carries the final status. Written
        // earlier it recorded every successful page as a failure, because
        // record.ok had not been set yet.
        const extractDir = path.join(OUT_DIR, "extract", profile.name);
        ensure(extractDir);
        writeFileSync(
            path.join(extractDir, `${slug}.${widthSpec.name}.json`),
            JSON.stringify({ ...record, extract, internalLinks: extract.internalLinks }, null, 2),
        );
    } catch (error) {
        record.ok = false;
        record.error = error instanceof Error ? error.message.split("\n")[0] : String(error);
        record.consoleErrors = consoleErrors.slice(0, 10);
        // A failed page still gets an extract file, so coverage analysis sees
        // the gap instead of silently skipping the URL.
        const extractDir = path.join(OUT_DIR, "extract", profile.name);
        ensure(extractDir);
        writeFileSync(
            path.join(extractDir, `${slug}.${widthSpec.name}.json`),
            JSON.stringify(record, null, 2),
        );
    } finally {
        page.off("console", onConsole);
    }

    results.push(record);
    return record;
};

const runQueue = async (browser, profile, widthSpec, jobs) => {
    const context = await browser.newContext({
        viewport: { width: widthSpec.width, height: widthSpec.height },
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
        isMobile: widthSpec.width < 768,
        hasTouch: widthSpec.width < 768,
        userAgent:
            widthSpec.width < 768
                ? "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36"
                : undefined,
    });
    await context.addCookies([
        {
            name: "vindevs_test_profile",
            value: profile.cookie,
            domain: "127.0.0.1",
            path: "/",
        },
    ]);

    let cursor = 0;
    const workers = Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
        const page = await context.newPage();
        page.setDefaultTimeout(NAV_TIMEOUT_MS);
        const offsite = { url: null };
        while (true) {
            const index = cursor++;
            if (index >= jobs.length) break;
            const job = jobs[index];
            const r =
                (await withTimeout(
                    `capture ${job.url}`,
                    capturePage(page, profile, widthSpec, job.route, job.url, offsite),
                    JOB_TIMEOUT_MS,
                )) || {
                    ok: false,
                    url: job.url,
                    pattern: job.route.url,
                    profile: profile.name,
                    viewport: widthSpec.name,
                    error: `capture exceeded ${JOB_TIMEOUT_MS}ms`,
                };
            if (!r.ok && r.error?.startsWith("capture exceeded")) results.push(r);
            const tag = r.ok ? String(r.status ?? "?") : "ERR";
            process.stdout.write(
                `[${profile.name}/${widthSpec.name}] ${index + 1}/${jobs.length} ${tag} ${job.url}${r.ok ? "" : ` — ${r.error}`}\n`,
            );
        }
        await withTimeout("page.close", page.close().catch(() => {}), 10000);
    });
    await Promise.all(workers);
    await withTimeout("context.close", context.close().catch(() => {}), 10000);
};

const PARTS_DIR = path.join(OUT_DIR, "_parts");

const loadHrefs = () => {
    const f = HREFS_FILE || path.join(PARTS_DIR, "hrefs.json");
    if (!existsSync(f)) return [];
    try {
        return JSON.parse(readFileSync(f, "utf8"));
    } catch {
        return [];
    }
};

const saveHrefs = (hrefs) => {
    ensure(PARTS_DIR);
    writeFileSync(path.join(PARTS_DIR, "hrefs.json"), JSON.stringify([...hrefs].sort(), null, 1));
};

// Dynamic patterns resolved from hrefs the product actually renders, so the
// ids in the baseline are ids that genuinely exist.
const resolveDynamic = (hrefs) => {
    const resolved = new Map();
    for (const href of [...hrefs].sort()) {
        const route = routeFor(href);
        if (!route || !route.dynamic) continue;
        const list = resolved.get(route.url) ?? [];
        if (list.length >= MAX_DYNAMIC_PER_PATTERN) continue;
        if (!list.includes(href)) list.push(href);
        resolved.set(route.url, list);
    }
    return resolved;
};

const buildManifest = () => {
    ensure(PARTS_DIR);
    const all = [];
    // Only the per-combo result files. _parts/ also holds hrefs.json and
    // dynamic-jobs.json, which are inputs, not results — merging those made
    // the pinned job list show up as 20 capture failures with no error.
    const PART_NAME = /^(static|dynamic|all)\.[^.]+\.[^.]+\.json$/;
    for (const f of readdirSync(PARTS_DIR)) {
        if (!PART_NAME.test(f)) continue;
        try {
            all.push(...JSON.parse(readFileSync(path.join(PARTS_DIR, f), "utf8")));
        } catch {}
    }
    const hrefs = loadHrefs();
    const resolved = resolveDynamic(hrefs);
    const unresolved = dynamicMatchers
        .filter(({ route }) => !(resolved.get(route.url) ?? []).length)
        .map(({ route }) => ({ url: route.url, file: route.file }));

    const expected = PROFILES.length * WIDTHS.length;
    const byUrl = new Map();
    for (const r of all) {
        const k = `${r.url}`;
        byUrl.set(k, (byUrl.get(k) ?? 0) + 1);
    }

    const manifest = {
        generatedAt: new Date().toISOString(),
        tag: "pre-nextjs",
        origin: ORIGIN,
        settleMs: SETTLE_MS,
        note:
            "Captured from the local-test server (NODE_ENV=development, LOCAL_TEST_DISABLE_AUTH=1, " +
            "Discord off, VinDB local-only against data/localhost-vindb).",
        profiles: PROFILES.map((p) => ({ name: p.name, testProfileCookie: p.cookie })),
        viewports: WIDTHS,
        routeCounts: {
            pageFilesOnDisk: 193,
            sharedUnderscoreModules: 14,
            routablePages: pageRoutes.length,
            capturableGet: capturable.length,
            staticPatterns: staticRoutes.length,
            dynamicPatterns: dynamicRoutes.length,
            dynamicPatternsResolved: resolved.size,
            postOnlyPages: postOnly.length,
        },
        postOnlyPages: postOnly.map((r) => ({ url: r.url, file: r.file, methods: r.methods })),
        pageRoutesWithPostHandlers: pageRoutes
            .filter((r) => r.methods.includes("POST"))
            .map((r) => ({ url: r.url, file: r.file, methods: r.methods })),
        dynamicResolved: Object.fromEntries(resolved),
        dynamicUnresolved: unresolved,
        harvestedHrefs: hrefs.length,
        captures: all.length,
        incompleteCoverage: [...byUrl]
            .filter(([, n]) => n < expected)
            .map(([url, n]) => ({ url, captures: n, expected })),
        failures: all
            .filter((r) => !r.ok)
            .map((r) => ({ url: r.url, profile: r.profile, viewport: r.viewport, error: r.error })),
        nonOkStatuses: all
            .filter((r) => r.ok && r.status !== 200)
            .map((r) => ({ url: r.url, profile: r.profile, status: r.status, finalUrl: r.finalUrl })),
        results: all,
    };
    writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));
    return manifest;
};

const main = async () => {
    ensure(OUT_DIR);
    ensure(PARTS_DIR);

    if (process.argv.includes("--merge")) {
        const m = buildManifest();
        console.log(
            `Merged ${m.captures} captures. ${m.failures.length} failures, ${m.nonOkStatuses.length} non-200, ` +
                `${m.incompleteCoverage.length} URLs below full coverage, ` +
                `${m.routeCounts.dynamicPatternsResolved}/${m.routeCounts.dynamicPatterns} dynamic patterns resolved.`,
        );
        return;
    }

    const profiles = PROFILES.filter((p) => !ONLY_PROFILE || p.name === ONLY_PROFILE);
    const widths = WIDTHS.filter((w) => !ONLY_VIEWPORT || w.name === ONLY_VIEWPORT);
    if (!profiles.length || !widths.length) {
        console.error("No profile/viewport matched the filters.");
        process.exit(1);
    }

    let jobs;
    if (PHASE === "dynamic") {
        // Resolved once and pinned. hrefs.json grows as combos run, so
        // resolving per invocation gave each combo a different URL list and
        // left some dynamic pages captured in one profile only.
        const pinned = path.join(PARTS_DIR, "dynamic-jobs.json");
        let urls;
        if (existsSync(pinned)) {
            urls = JSON.parse(readFileSync(pinned, "utf8"));
        } else {
            const resolved = resolveDynamic(loadHrefs());
            urls = [];
            for (const { route } of dynamicMatchers) {
                for (const url of resolved.get(route.url) ?? []) urls.push({ pattern: route.url, url });
            }
            writeFileSync(pinned, JSON.stringify(urls, null, 1));
        }
        const byPattern = new Map(dynamicMatchers.map(({ route }) => [route.url, route]));
        jobs = urls
            .map(({ pattern, url }) => ({ route: byPattern.get(pattern), url }))
            .filter((j) => j.route);
    } else {
        jobs = staticRoutes.map((route) => ({ route, url: route.url }));
    }
    if (ONLY) jobs = jobs.filter((j) => j.url.includes(ONLY));

    if (!jobs.length) {
        console.log(`Nothing to do for phase=${PHASE}.`);
        return;
    }

    for (const profile of profiles) {
        for (const widthSpec of widths) {
            // A fresh browser per combo: a wedged browser cannot stall the
            // combos that follow, and each combo's results land on disk before
            // the next one starts.
            results.length = 0;
            const browser = await chromium.launch({ headless: true });
            console.log(
                `\n== ${PHASE} ${profile.name}/${widthSpec.name} — ${jobs.length} URLs ==`,
            );
            try {
                await runQueue(browser, profile, widthSpec, jobs);
            } finally {
                await withTimeout("browser.close", browser.close().catch(() => {}), 10000);
            }
            writeFileSync(
                path.join(PARTS_DIR, `${PHASE}.${profile.name}.${widthSpec.name}.json`),
                JSON.stringify(results, null, 2),
            );
            saveHrefs(new Set([...loadHrefs(), ...harvestedHrefs]));
        }
    }

    const m = buildManifest();
    console.log(
        `\nDone. ${m.captures} captures on disk, ${m.failures.length} failures, ${m.nonOkStatuses.length} non-200.`,
    );
};

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
