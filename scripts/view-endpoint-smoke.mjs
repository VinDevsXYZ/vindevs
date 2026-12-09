#!/usr/bin/env node
// Proves every extracted loader answers through /api/view, and that what it
// answers survives JSON.
//
// The page surface calls the loader directly, so the parity harness exercises
// it — but it never goes through the dispatcher and never gets serialized. Two
// classes of defect hide in that gap:
//
//   1. The dispatcher resolves params from the catchall rather than from
//      Express's route match, so a loader that reads a param the page supplied
//      differently answers differently here.
//   2. A `Set` or a `Map` in the view model serializes to `{}` with no error
//      anywhere (src/views/_types.ts says so at the top of the envelope type).
//      The page never notices, because it holds the real object. The Next.js
//      app gets an empty one and silently renders nothing — or, for a
//      permission set, renders a control nobody should see.
//
// So this walks src/views, resolves each pattern to a real URL, and checks the
// answer parses, carries a known `kind`, and contains no suspicious `{}`.
//
// Usage: node scripts/view-endpoint-smoke.mjs [--profile staff]

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const ORIGIN = process.env.SMOKE_ORIGIN ?? "http://127.0.0.1:3100";
const args = process.argv.slice(2);
const profileArg = args.indexOf("--profile");
const PROFILE = profileArg === -1 ? "staff" : args[profileArg + 1];

// ---------------------------------------------------------------- the tree
const VIEWS = "src/views";
const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
        if (name.startsWith("_")) continue;
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) out.push(full);
    }
    return out;
};

const patternFor = (file) => {
    const rel = path.relative(VIEWS, file).replace(/\.ts$/, "");
    const segments = rel.split(path.sep);
    if (segments.at(-1) === "index") segments.pop();
    const url = segments
        .map((segment) =>
            segment.startsWith("[...")
                ? "*"
                : segment.startsWith("[")
                  ? `:${segment.slice(1, -1)}`
                  : segment,
        )
        .join("/");
    return `/${url}`.replace(/\/+$/, "") || "/";
};

// Concrete URLs for the dynamic patterns, taken from what the Phase 0 capture
// actually reached. A pattern with no instance is reported, not guessed: a made
// up id exercises the not-found branch and says nothing about the real one.
const instances = new Map();
if (existsSync("baseline/manifest.json")) {
    const manifest = JSON.parse(readFileSync("baseline/manifest.json", "utf8"));
    for (const entry of manifest.results ?? []) {
        if (entry.pattern?.includes(":") && !instances.has(entry.pattern)) {
            instances.set(entry.pattern, entry.url);
        }
    }
}

// The capture could not reach every surface — the organization pages are gated
// on membership and none of its profiles was a member — so the hand-written
// lists in baseline/parity-urls/ fill the rest in. Matched against the patterns
// rather than listed per pattern, so adding a URL to a list is enough.
const extraUrls = [];
if (existsSync("baseline/parity-urls")) {
    for (const name of readdirSync("baseline/parity-urls")) {
        if (!name.endsWith(".txt")) continue;
        extraUrls.push(
            ...readFileSync(path.join("baseline/parity-urls", name), "utf8")
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line && !line.startsWith("#")),
        );
    }
}

const matches = (pattern, url) => {
    const p = pattern.split("/").filter(Boolean);
    const u = url.split("?")[0].split("/").filter(Boolean);
    if (p.length !== u.length) return false;
    return p.every(
        (segment, at) => segment.startsWith(":") || segment === u[at],
    );
};

// ------------------------------------------------------------- the checks
/**
 * Walks a parsed view model looking for an empty object where data should be.
 * An empty `{}` at a key whose name suggests a collection is what a Set or a
 * Map looks like after JSON.stringify.
 */
const COLLECTION_HINT =
    /permission|feature|role|set$|map$|ids$|names$|counts|tags|items|options|entries/i;

/**
 * True when the model carries any content at all: a non-empty array anywhere
 * in it. A page with nothing to show — this account has filed no applications,
 * this queue is clear — legitimately has empty keyed objects beside its empty
 * arrays, and flagging those teaches people to ignore the check. The Set/Map
 * bug this detector exists for only shows up on a model that HAS content.
 */
const hasContent = (value) => {
    if (Array.isArray(value)) {
        return value.length > 0 || value.some(hasContent);
    }
    if (value && typeof value === "object") {
        return Object.values(value).some(hasContent);
    }
    return false;
};

const emptyObjectLeaks = (value, trail = []) => {
    const found = [];
    if (Array.isArray(value)) {
        value.forEach((entry, at) =>
            found.push(...emptyObjectLeaks(entry, [...trail, `[${at}]`])),
        );
        return found;
    }
    if (value && typeof value === "object") {
        const keys = Object.keys(value);
        const key = trail.at(-1) ?? "";
        if (!keys.length && COLLECTION_HINT.test(String(key))) {
            found.push(trail.join("."));
        }
        for (const entry of keys) {
            found.push(...emptyObjectLeaks(value[entry], [...trail, entry]));
        }
    }
    return found;
};

const files = walk(VIEWS).sort();
const pad = (value, width) => String(value).padEnd(width);
let failures = 0;
let skipped = 0;

console.log(`profile: ${PROFILE}   origin: ${ORIGIN}\n`);
console.log(`${pad("pattern", 46)} ${pad("st", 4)} ${pad("kind", 9)} notes`);
console.log("-".repeat(96));

for (const file of files) {
    const pattern = patternFor(file);
    const url = pattern.includes(":")
        ? (instances.get(pattern) ??
          extraUrls.find((candidate) => matches(pattern, candidate)))
        : pattern;
    if (!url) {
        skipped += 1;
        console.log(
            `${pad(pattern, 46)} ${pad("-", 4)} ${pad("-", 9)} skipped: no instance in the Phase 0 capture`,
        );
        continue;
    }

    let status = 0;
    let body = null;
    let raw = "";
    try {
        const response = await fetch(`${ORIGIN}/api/view${url}`, {
            headers: { cookie: `vindevs_test_profile=${PROFILE}` },
        });
        status = response.status;
        raw = await response.text();
        body = JSON.parse(raw);
    } catch (error) {
        status = status || -1;
    }

    const notes = [];
    if (status === 404 && body?.code === "no_view") {
        notes.push("DISPATCHER MISS: the registry does not resolve this path");
    }
    if (status >= 500) notes.push(`server error: ${raw.slice(0, 120)}`);
    if (!body) notes.push("response did not parse as JSON");
    if (body && !["view", "redirect", "error"].includes(body.kind)) {
        notes.push(`unknown kind ${JSON.stringify(body.kind)}`);
    }
    // A model in a blocked state (the gate chain on the marketplace create
    // pages, a not-found detail page) carries deliberately empty collections,
    // because there is nothing to fill them with and the surface renders a
    // different page. Only a model that claims to be ready is worth checking.
    const blocked =
        (typeof body?.data?.state === "string" && body.data.state !== "ready") ||
        body?.data?.notFound === true;
    if (body?.kind === "view" && !blocked && hasContent(body.data)) {
        const leaks = emptyObjectLeaks(body.data);
        if (leaks.length) {
            notes.push(`EMPTY COLLECTION (Set/Map?): ${leaks.slice(0, 4).join(", ")}`);
        }
    }

    if (notes.length) failures += 1;
    console.log(
        `${pad(pattern, 46)} ${pad(status, 4)} ${pad(body?.kind ?? "-", 9)} ${
            notes.length ? notes.join("; ") : "ok"
        }`,
    );
}

console.log("-".repeat(96));
console.log(
    `${files.length} loaders — ${failures} with problems, ${skipped} skipped for want of a real instance`,
);
process.exitCode = failures ? 1 : 0;
