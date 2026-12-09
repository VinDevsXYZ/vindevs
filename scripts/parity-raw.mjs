#!/usr/bin/env node
// Raw-response parity harness for Phase 2 of docs/frontend-rebuild-plan.md.
//
// Why this exists alongside baseline/: the Phase 0 captures store the
// SERIALIZED DOM (Playwright page.content()), which is post-hydration and
// attribute-normalized — self-closing slashes gone, client-added attributes
// present. That is the right artifact for a visual record, and the wrong one
// for proving a loader extraction changed nothing: the noise swamps the signal.
//
// So this fetches the raw bytes Express emits, with no browser in the loop.
// Capture once before touching a page, once after, and diff. A byte-identical
// pair is proof the extraction was a pure move.
//
// Usage:
//   node scripts/parity-raw.mjs capture <outDir> [--urls file] [--only prefix] [--profiles a,b]
//   node scripts/parity-raw.mjs diff <beforeDir> <afterDir>
//
// Env: PARITY_ORIGIN (default http://127.0.0.1:3100)

import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

const ORIGIN = process.env.PARITY_ORIGIN ?? "http://127.0.0.1:3100";

// Same three local-test profiles the Phase 0 capture used, so a parity run and
// a baseline capture are comparing the same three access levels.
//
// --profiles overrides them, which is how a surface the default three cannot
// reach gets covered at all: the organization pages are gated on membership,
// and none of the default profiles is a member of any org in the local
// database, so without this they would only ever be compared as refusals.
const ALL_PROFILES = {
    "signed-out": "visitor",
    member: "both",
    staff: "staff",
    creator: "creator",
    buyer: "buyer",
    premium: "premium",
    superuser: "superuser",
};

const resolveProfiles = (names) =>
    (names ? names.split(",").map((n) => n.trim()).filter(Boolean) : Object.keys(ALL_PROFILES).slice(0, 3)).map(
        (name) => {
            const cookie = ALL_PROFILES[name];
            if (!cookie) {
                console.error(`unknown profile "${name}"; known: ${Object.keys(ALL_PROFILES).join(", ")}`);
                process.exit(2);
            }
            return { name, cookie };
        },
    );

let PROFILES = resolveProfiles(null);

const slugFor = (url) =>
    url === "/" ? "root" : url.replace(/^\/+/, "").replace(/\//g, "__").replace(/[^\w.@-]/g, "_");

const readUrls = (file) =>
    readFileSync(file, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));

// Pages the Phase 0 crawl never reached are listed here and join the DEFAULT
// run, so they are covered by `npm run parity:capture` rather than only by
// somebody remembering to pass --urls. /marketplace/listing/:slug is the one
// that mattered: the most crawler-exposed page in the product, and absent from
// the manifest entirely.
//
// The other files in baseline/parity-urls/ stay opt-in because they need a
// different profile set — organizations.txt is gated on membership and only
// renders for `creator`, so folding it in here would capture nine access-denied
// pages and call it coverage.
const DEFAULT_EXTRA_URLS = "baseline/parity-urls/default-extra.txt";

const urlsFromManifest = () => {
    const manifest = JSON.parse(readFileSync("baseline/manifest.json", "utf8"));
    const extra = existsSync(DEFAULT_EXTRA_URLS)
        ? readUrls(DEFAULT_EXTRA_URLS)
        : [];
    return [
        ...new Set([
            ...manifest.results.map((entry) => entry.url),
            ...extra,
        ]),
    ].sort();
};

const capture = async (outDir, { urlsFile, only, profiles }) => {
    if (profiles) PROFILES = resolveProfiles(profiles);
    const urls = (urlsFile ? readUrls(urlsFile) : urlsFromManifest()).filter(
        (url) => !only || url.startsWith(only),
    );
    mkdirSync(outDir, { recursive: true });
    const index = [];
    let done = 0;
    for (const url of urls) {
        for (const profile of PROFILES) {
            const name = `${profile.name}__${slugFor(url)}.html`;
            let status = 0;
            let body = "";
            let location = null;
            try {
                // redirect: "manual" keeps a 302 a 302: following it here would
                // compare the destination instead of the page under test.
                const response = await fetch(`${ORIGIN}${url}`, {
                    headers: { cookie: `vindevs_test_profile=${profile.cookie}` },
                    redirect: "manual",
                });
                status = response.status;
                location = response.headers.get("location");
                body = await response.text();
            } catch (error) {
                status = -1;
                body = `FETCH FAILED: ${error.message}`;
            }
            writeFileSync(path.join(outDir, name), body);
            index.push({ url, profile: profile.name, status, location, bytes: body.length, file: name });
        }
        done += 1;
        if (done % 25 === 0) process.stderr.write(`  ${done}/${urls.length}\n`);
    }
    writeFileSync(path.join(outDir, "index.json"), `${JSON.stringify({ origin: ORIGIN, capturedAt: new Date().toISOString(), entries: index }, null, 2)}\n`);
    console.log(`captured ${index.length} responses from ${urls.length} urls -> ${outDir}`);
    // A capture started before the server finished booting records -1 for
    // everything and then reports 453 "status changes", which looks like a
    // catastrophic regression and is not one. Say so here instead.
    const unreachable = index.filter((entry) => entry.status === -1).length;
    if (unreachable) {
        console.error(
            `WARNING: ${unreachable}/${index.length} requests never reached ${ORIGIN}. The server was probably still starting — wait for it and capture again; this directory is not a usable baseline.`,
        );
        process.exitCode = 1;
    }
};

// Per-request values that differ between any two runs of the same code and
// would otherwise drown the signal: CSRF tokens, OAuth state blobs, session
// ids, cache-busting stamps. Normalised at COMPARE time only — the captured
// files stay verbatim, so a suspicious page can still be read as it was served.
const NOISE = [
    [/csrf:v1:[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "csrf:v1:<token>"],
    [/\bstate=[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]+/g, "state=<oauth-state>"],
    [/\b[0-9a-f]{48,64}\b/g, "<sessionid>"],
    [/\bnonce=[A-Za-z0-9_-]{8,}/g, "nonce=<nonce>"],
    // Discord CDN attachment signatures expire, so they are re-signed per
    // request; see the discord-cdn-expiring-images note.
    // Signed media URLs: Discord CDN attachments (ex/is/hm) and the model/asset
    // proxy's own expiring signatures. Re-signed per request, so they differ
    // between any two captures.
    // The separator may be a literal "&" or an HTML-escaped "&amp;", because
    // the same signed URL appears both in an href and inside a JSON payload.
    [
        /(\?|&amp;|&)(ex|is|hm|expires|signature|sig|token)=[^&"'\s<\\]+/g,
        "$1$2=<sig>",
    ],
    // "generatedAt" stamps and relative clocks move between any two runs. This
    // flattens ALL instant-precision timestamps, including genuine data, so a
    // change that is only a date change will not be reported. Accepted: the
    // thing under test is whether a loader extraction moved logic, and a date
    // that differs by 90 seconds between two captures is never that signal.
    [/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "<timestamp>"],
    [/\b[A-Z][a-z]{2} \d{1,2} at \d{1,2}:\d{2}\s?(?:AM|PM)/g, "<localtime>"],
    // Relative times roll over while a capture pair is being taken. "162d ago"
    // becoming "163d ago" overnight is the clock, not a regression.
    [
        /\b\d+\s?(?:s|m|h|d|w|mo|y|sec|min|hour|day|week|month|year)s?\s+(ago|avg)\b/g,
        "<relative> $1",
    ],
    [/\b(?:just now|moments ago|yesterday|today)\b/gi, "<relative>"],
    // A sitemap's lastmod is today's date, so a capture pair that straddles
    // midnight disagrees about every entry.
    [/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g, "<lastmod><date></lastmod>"],
    // Time-of-day greetings. Narrow on purpose: this matches the greeting and
    // nothing else that happens to contain the word.
    [/\bGood (?:morning|afternoon|evening)\b/g, "Good <timeofday>"],
];

const denoise = (value) => {
    if (value === null || value === undefined) return value;
    let out = String(value);
    for (const [pattern, replacement] of NOISE) out = out.replace(pattern, replacement);
    return out;
};

const diff = (beforeDir, afterDir) => {
    const load = (dir) => JSON.parse(readFileSync(path.join(dir, "index.json"), "utf8"));
    const before = load(beforeDir);
    const after = load(afterDir);
    const key = (entry) => `${entry.profile} ${entry.url}`;
    const beforeMap = new Map(before.entries.map((entry) => [key(entry), entry]));
    const afterMap = new Map(after.entries.map((entry) => [key(entry), entry]));

    const changed = [];
    const statusChanged = [];
    const missing = [];
    for (const [id, beforeEntry] of beforeMap) {
        const afterEntry = afterMap.get(id);
        if (!afterEntry) {
            missing.push(id);
            continue;
        }
        if (
            beforeEntry.status !== afterEntry.status ||
            denoise(beforeEntry.location) !== denoise(afterEntry.location)
        ) {
            statusChanged.push({
                id,
                before: `${beforeEntry.status} ${denoise(beforeEntry.location) ?? ""}`.trim(),
                after: `${afterEntry.status} ${denoise(afterEntry.location) ?? ""}`.trim(),
            });
            continue;
        }
        const beforeHtml = readFileSync(path.join(beforeDir, beforeEntry.file), "utf8");
        const afterHtml = readFileSync(path.join(afterDir, afterEntry.file), "utf8");
        if (denoise(beforeHtml) !== denoise(afterHtml)) {
            changed.push({ id, beforeBytes: beforeHtml.length, afterBytes: afterHtml.length, file: afterEntry.file });
        }
    }
    const added = [...afterMap.keys()].filter((id) => !beforeMap.has(id));

    console.log(`compared ${beforeMap.size} responses`);
    console.log(`identical       : ${beforeMap.size - changed.length - statusChanged.length - missing.length}`);
    console.log(`body changed    : ${changed.length}`);
    console.log(`status changed  : ${statusChanged.length}`);
    console.log(`missing in after: ${missing.length}`);
    console.log(`new in after    : ${added.length}`);
    for (const entry of statusChanged) console.log(`  STATUS ${entry.id}: ${entry.before} -> ${entry.after}`);
    for (const entry of changed) console.log(`  BODY   ${entry.id}: ${entry.beforeBytes} -> ${entry.afterBytes} bytes (${entry.file})`);
    for (const id of missing) console.log(`  GONE   ${id}`);
    process.exitCode = changed.length || statusChanged.length || missing.length ? 1 : 0;
};

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => {
    const at = rest.indexOf(`--${name}`);
    return at === -1 ? undefined : rest[at + 1];
};

if (command === "capture") {
    const outDir = rest[0];
    if (!outDir || outDir.startsWith("--")) {
        console.error("usage: parity-raw.mjs capture <outDir> [--urls file] [--only prefix]");
        process.exit(2);
    }
    await capture(outDir, {
        urlsFile: flag("urls"),
        only: flag("only"),
        profiles: flag("profiles"),
    });
} else if (command === "diff") {
    const [beforeDir, afterDir] = rest;
    if (!beforeDir || !afterDir || !existsSync(beforeDir) || !existsSync(afterDir)) {
        console.error("usage: parity-raw.mjs diff <beforeDir> <afterDir>");
        process.exit(2);
    }
    diff(beforeDir, afterDir);
} else {
    console.error("usage: parity-raw.mjs capture|diff ...");
    process.exit(2);
}
