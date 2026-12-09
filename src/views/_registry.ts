// Resolves a request path to a view loader.
//
// The registry is the file tree: src/views/<path>.ts mirrors
// src/routes/<path>.ts, so a page and its loader are the same path twice and
// nothing has to be kept in a hand-written list. Resolution reuses
// lazyFileRouter's own walk and priority comparator, which is the point — a
// second implementation of route matching is a second route table, and URL
// parity is the one guarantee the Next.js rebuild cannot lose.
//
// Modules whose basename starts with "_" are shared helpers, not views, and
// the walk already skips them.

import path from "node:path";
import { existsSync } from "node:fs";
import {
    resolveRouteEntries,
    type RouteEntry,
} from "@/utils/lazyFileRouter";
import type { ViewLoader } from "./_types";

type ViewEntry = {
    /** Express-shaped pattern, e.g. "/organizations/:slug/members". */
    url: string;
    filePath: string;
    matcher: RegExp;
    paramNames: string[];
};

export type ViewMatch = {
    entry: ViewEntry;
    params: Record<string, string | undefined>;
};

const VIEWS_DIR = path.join(__dirname);

const escapeForRegex = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Compiles an Express pattern into a matcher. Only the two forms the file
 * router emits are supported: ":param" from `[param]` and "*rest" from
 * `[...rest]`.
 */
const compilePattern = (url: string) => {
    const paramNames: string[] = [];
    const segments = url.split("/").filter((segment) => segment.length > 0);
    let source = "^";
    for (const segment of segments) {
        if (segment.startsWith("*")) {
            // Express 5 names its wildcards ("*path"); see
            // convertCatchallSyntax in utils/lazyFileRouter.ts.
            paramNames.push(segment.slice(1) || "*");
            source += "(?:/(.*))?";
            continue;
        }
        if (segment.startsWith(":")) {
            paramNames.push(segment.slice(1));
            source += "/([^/]+)";
            continue;
        }
        source += `/${escapeForRegex(segment)}`;
    }
    if (!segments.length) source += "/";
    source += "/?$";
    return { matcher: new RegExp(source), paramNames };
};

let cachedEntries: ViewEntry[] | null = null;

const buildEntries = (): ViewEntry[] => {
    if (!existsSync(VIEWS_DIR)) return [];
    return resolveRouteEntries(VIEWS_DIR).map((entry: RouteEntry) => {
        const { matcher, paramNames } = compilePattern(entry.url);
        return {
            url: entry.url,
            filePath: entry.filePath,
            matcher,
            paramNames,
        } satisfies ViewEntry;
    });
};

/** The resolved table, in the router's own priority order. */
export const listViewEntries = (): ViewEntry[] => {
    if (!cachedEntries) cachedEntries = buildEntries();
    return cachedEntries;
};

/** Discards the cached table. Tests only. */
export const resetViewRegistry = () => {
    cachedEntries = null;
};

export const matchView = (requestPath: string): ViewMatch | null => {
    const normalized = requestPath.startsWith("/")
        ? requestPath
        : `/${requestPath}`;
    for (const entry of listViewEntries()) {
        const found = entry.matcher.exec(normalized);
        if (!found) continue;
        const params: Record<string, string | undefined> = {};
        entry.paramNames.forEach((name, index) => {
            const raw = found[index + 1];
            if (raw === undefined) return;
            try {
                params[name] = decodeURIComponent(raw);
            } catch {
                params[name] = raw;
            }
        });
        return { entry, params };
    }
    return null;
};

/**
 * Imports a matched view module and returns its loader. A module in the tree
 * that does not export `load` is a bug, not a 404, so it throws.
 */
export const loadViewModule = async (
    entry: ViewEntry,
): Promise<ViewLoader> => {
    const imported = (await import(entry.filePath)) as {
        load?: unknown;
        default?: unknown;
    };
    const candidate = imported.load ?? imported.default;
    if (typeof candidate !== "function") {
        throw new Error(
            `View module ${entry.filePath} does not export a load() function.`,
        );
    }
    return candidate as ViewLoader;
};
