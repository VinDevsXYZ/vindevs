import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Express, Request, Response } from "express";
import { Prisma } from "@/utils/prisma";

type VinDevsMcpModule = {
    configureVinDevsMcp: (options: { prisma: unknown }) => void;
    vindevsMcpHttpHandler: (req: Request, res: Response) => Promise<void>;
    VINDEVS_MCP_HTTP_PATHS: string[];
};

/**
 * Mounts the ChatGPT MCP server (apps/vindevs-chatgpt-app) on the main web
 * app, so https://www.vindevs.xyz/mcp works without a separate process or
 * proxy rules. The MCP module gets the VinDB-wrapped Prisma client injected,
 * which keeps its reads/writes on live data with Mongo retired, and its OAuth
 * consent page shares the origin of the vindevs_session cookie.
 *
 * Register BEFORE the readiness gate and any body parsers: the MCP handler
 * parses its own request bodies and must answer during main-app warmup.
 */
export const installVinDevsMcp = async (expressApp: Express) => {
    if (/^(1|true|yes|on)$/i.test(process.env.VINDEVS_MCP_EMBEDDED_DISABLED ?? "")) {
        console.log("VinDevs MCP embed disabled via VINDEVS_MCP_EMBEDDED_DISABLED.");
        return false;
    }

    try {
        const modulePath = pathToFileURL(
            path.resolve("apps/vindevs-chatgpt-app/server.js"),
        ).href;
        const mcp = (await import(modulePath)) as VinDevsMcpModule;
        mcp.configureVinDevsMcp({ prisma: Prisma });
        for (const route of mcp.VINDEVS_MCP_HTTP_PATHS) {
            expressApp.all(route, (req, res) => {
                void mcp.vindevsMcpHttpHandler(req, res);
            });
        }
        console.log(
            `VinDevs MCP mounted at ${mcp.VINDEVS_MCP_HTTP_PATHS[0]} (${mcp.VINDEVS_MCP_HTTP_PATHS.length} routes, VinDB-wrapped Prisma).`,
        );
        return true;
    } catch (error) {
        console.error("VinDevs MCP mount failed; continuing without it:", error);
        return false;
    }
};
