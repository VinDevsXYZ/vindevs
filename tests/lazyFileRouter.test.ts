import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import express from "express";
import { GET as getView } from "../src/routes/api/view/[...path]";
import { registerLazyFileRoutes } from "../src/utils/lazyFileRouter";

const makeRouteFile = async (root: string, routePath: string) => {
    const fullPath = path.join(root, routePath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(
        fullPath,
        "export function GET(_req, res) { res.end('ok'); }\n",
    );
};

describe("lazy file router", () => {
    test("registers static sibling routes before dynamic detail routes", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "lazy-router-"));
        try {
            await makeRouteFile(root, "marketplace/assets/create.ts");
            await makeRouteFile(root, "marketplace/assets/[id].ts");
            await makeRouteFile(root, "portfolios/create.ts");
            await makeRouteFile(root, "portfolios/[slug]/index.ts");
            await makeRouteFile(root, "cases/new.ts");
            await makeRouteFile(root, "cases/[caseId].ts");

            const urls: string[] = [];
            const app = {
                all(url: string) {
                    urls.push(url);
                },
            };

            registerLazyFileRoutes(app as never, { directory: root });

            expect(urls.indexOf("/marketplace/assets/create")).toBeLessThan(
                urls.indexOf("/marketplace/assets/:id"),
            );
            expect(urls.indexOf("/portfolios/create")).toBeLessThan(
                urls.indexOf("/portfolios/:slug"),
            );
            expect(urls.indexOf("/cases/new")).toBeLessThan(
                urls.indexOf("/cases/:caseId"),
            );
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    test("view dispatch preserves an encoded detail URL through the login redirect", async () => {
        const app = express();
        app.get("/api/view/*path", getView);
        const server = await new Promise<ReturnType<typeof app.listen>>(
            (resolve, reject) => {
                const listener = app.listen(0, "127.0.0.1", () =>
                    resolve(listener),
                );
                listener.once("error", reject);
            },
        );

        try {
            const address = server.address();
            if (!address || typeof address === "string")
                throw new Error("Missing test port");
            const requestedPage =
                "/staff/network/fixture%20id%252Fpart?filter=pending";
            const response = await fetch(
                `http://127.0.0.1:${address.port}/api/view${requestedPage}`,
            );
            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({
                kind: "redirect",
                location: `/login/start?next=${encodeURIComponent(requestedPage)}`,
            });
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });
});
