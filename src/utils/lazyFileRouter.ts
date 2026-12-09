import { readdirSync } from "node:fs";
import path, { parse, type ParsedPath } from "node:path";
import { pathToFileURL } from "node:url";
import type {
    Express,
    NextFunction,
    Request,
    RequestHandler,
    Response,
} from "express";

type FileEntry = {
    name: string;
    path: string;
    rel: string;
};

export type RouteEntry = {
    url: string;
    priority: RoutePriority;
    filePath: string;
    rel: string;
};

export type RoutePriority = {
    depth: number;
    staticSegments: number;
    dynamicSegments: number;
    catchallSegments: number;
};

type LazyRouteRegistrationOptions = {
    directory: string;
    logger?: (message: string) => void;
};

type LazyRouteHandler = {
    handler: RequestHandler;
    preload: () => Promise<Record<string, unknown>>;
};

const VALID_FILE_EXTENSIONS = new Set([".ts", ".js", ".mjs", ".tsx", ".jsx"]);
const INVALID_NAME_SUFFIXES = [".d.ts"];
const IGNORE_PREFIX_CHAR = "_";
const TRACE_LAZY_ROUTE_IMPORTS = /^(1|true|yes|on)$/i.test(
    process.env.LAZY_ROUTE_TRACE_IMPORTS?.trim() ?? "",
);
const LAZY_ROUTE_PRELOAD_PATHS = new Set(
    (process.env.LAZY_ROUTE_PRELOAD_PATHS ?? "")
        .split(/[,\s]+/)
        .map((entry) => entry.trim())
        .filter(Boolean),
);
const LAZY_ROUTE_PRELOAD_DELAY_MS = Math.max(
    0,
    Number.parseInt(
        process.env.LAZY_ROUTE_PRELOAD_DELAY_MS?.trim() ?? "100",
        10,
    ) || 0,
);
const LOCAL_TEST_FAST_STAFF =
    /^(1|true|yes|on)$/i.test(
        process.env.LOCAL_TEST_DISABLE_AUTH?.trim() ?? "",
    ) &&
    /^(1|true|yes|on)$/i.test(
        process.env.STARTUP_DISABLE_DISCORD_BOOT?.trim() ?? "",
    );

const isFileIgnored = (parsedFile: ParsedPath) =>
    !VALID_FILE_EXTENSIONS.has(parsedFile.ext.toLowerCase()) ||
    INVALID_NAME_SUFFIXES.some((suffix) =>
        parsedFile.base.toLowerCase().endsWith(suffix),
    ) ||
    parsedFile.name.startsWith(IGNORE_PREFIX_CHAR) ||
    parsedFile.dir.startsWith(`/${IGNORE_PREFIX_CHAR}`);

const mergePaths = (...paths: string[]) =>
    "/" +
    paths
        .map((value) => value.replace(/^\/|\/$/g, ""))
        .filter((value) => value !== "")
        .join("/");

const bracketPattern = /\[([^}]*)\]/g;

const transformBrackets = (value: string) =>
    bracketPattern.test(value)
        ? value.replace(bracketPattern, (_match, inner) => `:${inner}`)
        : value;

const convertParamSyntax = (routePath: string) => {
    const subpaths: string[] = [];

    for (const subpath of routePath.split("/")) {
        subpaths.push(transformBrackets(subpath));
    }

    return mergePaths(...subpaths);
};

// Express 5 runs path-to-regexp v8, which rejects a bare "*" with "Missing
// parameter name". The wildcard has to keep its name ("*path"), and it then
// arrives in req.params as an ARRAY of segments rather than a joined string.
// The old bare-"*" form crashed route registration outright, which went
// unnoticed only because no [...rest] route file existed yet.
const convertCatchallSyntax = (url: string) =>
    url.replace(/:\.\.\.(\w+)/g, "*$1");

const buildRoutePath = (parsedFile: ParsedPath): string => {
    const normalizedDir =
        parsedFile.dir === parsedFile.root
            ? "/"
            : parsedFile.dir.startsWith("/")
              ? parsedFile.dir
              : `/${parsedFile.dir}`;

    if (parsedFile.name === "index") {
        return normalizedDir === "/" ? "/" : normalizedDir;
    }

    if (parsedFile.name.startsWith("index.")) {
        return normalizedDir === "/" ? "/" : normalizedDir;
    }

    return `${normalizedDir === "/" ? "" : normalizedDir}/${parsedFile.name}`;
};

const buildRouteUrl = (routePath: string) =>
    convertCatchallSyntax(convertParamSyntax(routePath));

const splitRouteSegments = (url: string) =>
    url.split("/").filter((segment) => segment.length > 0);

export const calculateRoutePriority = (url: string): RoutePriority => {
    const segments = splitRouteSegments(url);
    return {
        depth: segments.length,
        staticSegments: segments.filter(
            (segment) => !segment.startsWith(":") && !segment.startsWith("*"),
        ).length,
        dynamicSegments: segments.filter((segment) => segment.startsWith(":"))
            .length,
        catchallSegments: segments.filter((segment) => segment.startsWith("*"))
            .length,
    };
};

export const compareRoutePriority = (
    left: RoutePriority,
    right: RoutePriority,
) => {
    if (left.catchallSegments !== right.catchallSegments) {
        return left.catchallSegments - right.catchallSegments;
    }
    if (left.depth !== right.depth) {
        return right.depth - left.depth;
    }
    if (left.staticSegments !== right.staticSegments) {
        return right.staticSegments - left.staticSegments;
    }
    if (left.dynamicSegments !== right.dynamicSegments) {
        return left.dynamicSegments - right.dynamicSegments;
    }
    return 0;
};

const getMethodKeys = (method: string) => {
    const normalizedMethod = method.trim().toUpperCase();
    const lowerMethod =
        normalizedMethod === "DEL" ? "delete" : normalizedMethod.toLowerCase();
    const keys = [normalizedMethod, lowerMethod];

    // HEAD should reuse GET handlers when no explicit HEAD export exists.
    if (normalizedMethod === "HEAD") {
        keys.push("GET", "get");
    }

    return keys;
};

const isHandler = (
    value: unknown,
): value is RequestHandler | RequestHandler[] =>
    typeof value === "function" || Array.isArray(value);

const getHandlers = (value: RequestHandler | RequestHandler[]) =>
    Array.isArray(value) ? value : [value];

const walkTree = (directory: string, tree: string[] = []): FileEntry[] => {
    const results: FileEntry[] = [];

    for (const dirent of readdirSync(directory, { withFileTypes: true })) {
        const fileName = dirent.name;

        if (dirent.isDirectory()) {
            if (fileName.startsWith(IGNORE_PREFIX_CHAR)) continue;
            results.push(
                ...walkTree(path.join(directory, fileName), [
                    ...tree,
                    fileName,
                ]),
            );
            continue;
        }

        if (!dirent.isFile()) continue;

        results.push({
            name: fileName,
            path: directory,
            rel: mergePaths(...tree, fileName),
        });
    }

    return results;
};

// Exported so the view-model registry (src/views/_registry.ts) resolves its
// own tree with THIS walk and THIS priority sort. Two implementations of route
// resolution is two route tables that drift; URL parity is the one thing the
// Next.js rebuild cannot lose.
export const resolveRouteEntries = (directory: string): RouteEntry[] =>
    walkTree(directory)
        .map((file) => {
            const parsed = parse(file.rel);
            if (isFileIgnored(parsed)) return null;

            const routePath = buildRoutePath(parsed);
            const url = buildRouteUrl(routePath);
            return {
                url,
                priority: calculateRoutePriority(url),
                filePath: path.join(file.path, file.name),
                rel: file.rel,
            } satisfies RouteEntry;
        })
        .filter((entry): entry is RouteEntry => Boolean(entry))
        .sort((left, right) => {
            const priority = compareRoutePriority(
                left.priority,
                right.priority,
            );
            if (priority !== 0) return priority;
            return left.url.localeCompare(right.url);
        });

const runHandlers = async (
    handlers: RequestHandler[],
    req: Request,
    res: Response,
    next: NextFunction,
) => {
    let index = -1;

    const dispatch = async (position: number, err?: unknown): Promise<void> => {
        if (err) {
            next(err);
            return;
        }

        if (res.headersSent) {
            return;
        }

        if (position <= index) {
            next(new Error("Lazy route next() called multiple times."));
            return;
        }

        index = position;
        const handler = handlers[position];
        if (!handler) {
            if (!res.headersSent) {
                next();
            }
            return;
        }

        let advanced = false;

        await new Promise<void>((resolve, reject) => {
            const localNext: NextFunction = (nextErr?: unknown) => {
                advanced = true;
                if (nextErr) {
                    reject(nextErr);
                    return;
                }
                resolve();
            };

            try {
                const result = handler(req, res, localNext);
                if (
                    result &&
                    typeof (result as Promise<unknown>).then === "function"
                ) {
                    void (result as Promise<unknown>).then(() => {
                        if (!advanced) {
                            resolve();
                        }
                    }, reject);
                    return;
                }

                if (handler.length < 3) {
                    resolve();
                }
            } catch (error) {
                reject(error);
            }
        });

        if (advanced && !res.headersSent) {
            await dispatch(position + 1);
        }
    };

    try {
        await dispatch(0);
    } catch (error) {
        next(error);
    }
};

const buildLazyHandler = (
    filePath: string,
    rel: string,
    logger?: (message: string) => void,
): LazyRouteHandler => {
    let modulePromise: Promise<Record<string, unknown>> | null = null;

    const loadModule = () => {
        if (!modulePromise) {
            const startedAt = Date.now();
            let finished = false;
            if (TRACE_LAZY_ROUTE_IMPORTS) {
                logger?.(`Lazy route importing ${rel}.`);
            }
            const slowImportTimer = setTimeout(() => {
                if (!finished) {
                    logger?.(
                        `Lazy route import still pending after ${Date.now() - startedAt}ms: ${rel}`,
                    );
                }
            }, 1000);

            modulePromise = (
                import(pathToFileURL(filePath).href) as Promise<
                    Record<string, unknown>
                >
            ).finally(() => {
                finished = true;
                clearTimeout(slowImportTimer);
                const elapsedMs = Date.now() - startedAt;
                if (elapsedMs > 250) {
                    logger?.(`Lazy route imported ${rel} in ${elapsedMs}ms.`);
                }
            });
        }
        return modulePromise;
    };

    const handler: RequestHandler = async (req, res, next) => {
        try {
            if (
                LOCAL_TEST_FAST_STAFF &&
                ((rel === "/staff/index.ts" && req.path === "/staff") ||
                    (rel === "/index.ts" && req.path === "/"))
            ) {
                // Only shortcut to staff setup for the superuser testing
                // profile (setup is superuser/admin-gated); other profiles
                // need the real pages to test from their perspective.
                const { resolveActiveLocalTestProfile } = await import(
                    "@/services/AuthService/localTestProfiles"
                );
                if (resolveActiveLocalTestProfile(req).key === "superuser") {
                    res.redirect(302, "/staff/setup");
                    return;
                }
            }
            const exports = await loadModule();
            const namedHandler = getMethodKeys(req.method)
                .map((methodKey) => exports[methodKey])
                .find((candidate) => isHandler(candidate));

            if (isHandler(namedHandler)) {
                await runHandlers(getHandlers(namedHandler), req, res, next);
                return;
            }

            if (isHandler(exports.default)) {
                await runHandlers(getHandlers(exports.default), req, res, next);
                return;
            }

            const nestedDefault =
                exports.default &&
                typeof exports.default === "object" &&
                "default" in (exports.default as Record<string, unknown>)
                    ? (exports.default as Record<string, unknown>).default
                    : null;

            if (isHandler(nestedDefault)) {
                await runHandlers(getHandlers(nestedDefault), req, res, next);
                return;
            }

            next();
        } catch (error) {
            const decorated =
                error instanceof Error
                    ? new Error(`[lazy-route:${rel}] ${error.message}`)
                    : error;
            next(decorated);
        }
    };

    return {
        handler,
        preload: loadModule,
    };
};

export const registerLazyFileRoutes = (
    app: Express,
    options: LazyRouteRegistrationOptions,
) => {
    const routes = resolveRouteEntries(options.directory);
    const preloadRoutes: Array<{
        url: string;
        rel: string;
        preload: () => Promise<unknown>;
    }> = [];

    for (const route of routes) {
        const lazyRoute = buildLazyHandler(
            route.filePath,
            route.rel,
            options.logger,
        );
        app.all(route.url, lazyRoute.handler);

        if (LAZY_ROUTE_PRELOAD_PATHS.has(route.url)) {
            preloadRoutes.push({
                url: route.url,
                rel: route.rel,
                preload: lazyRoute.preload,
            });
        }
    }

    options.logger?.(
        `Registered ${routes.length} lazy route wrapper(s) from ${options.directory}.`,
    );

    if (preloadRoutes.length > 0) {
        const preload = () => {
            options.logger?.(
                `Preloading ${preloadRoutes.length} lazy route module(s): ${preloadRoutes
                    .map((route) => route.url)
                    .join(", ")}.`,
            );
            for (const route of preloadRoutes) {
                void route.preload().catch((error) => {
                    const message =
                        error instanceof Error ? error.message : String(error);
                    options.logger?.(
                        `Failed to preload lazy route ${route.url} (${route.rel}): ${message}`,
                    );
                });
            }
        };

        if (LAZY_ROUTE_PRELOAD_DELAY_MS > 0) {
            const timer = setTimeout(preload, LAZY_ROUTE_PRELOAD_DELAY_MS);
            timer.unref?.();
        } else {
            setImmediate(preload);
        }
    }

    return routes.length;
};
