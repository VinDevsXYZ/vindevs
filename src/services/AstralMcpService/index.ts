/**
 * AstralMcpService, connect Model Context Protocol (MCP) servers to the
 * Document Worlds AI ("Astral"). Owner-scoped: each user manages their own
 * list. Servers are reached over the MCP "Streamable HTTP" transport
 * (JSON-RPC POST; JSON or SSE responses). Bearer tokens are encrypted at rest.
 *
 * The built-in AI is never replaced, enabled servers simply lend their tools
 * to Astral's answers when a tool-capable model is available (see
 * getEnabledToolsForOwner + callTool, consumed by the document AI handler).
 */

import { Prisma } from "@/utils/prisma";
import { encryptToken, decryptToken } from "@/services/AuthService/tokenCrypto";

export type McpToolInfo = {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
};

export type McpServerView = {
    id: string;
    name: string;
    url: string;
    enabled: boolean;
    status: string; // ok | error | unknown
    statusDetail: string | null;
    tools: McpToolInfo[];
    hasToken: boolean;
    lastCheckedAt: string | null;
};

const MAX_SERVERS_PER_OWNER = 12;
const CONNECT_TIMEOUT_MS = 12_000;
const MAX_TOOLS = 100;

/* ------------------------------------------------------------------ *
 * SSRF guard, best effort. https only, no local / private / metadata
 * targets. (Does not follow DNS, so it is a floor, not a fortress; the
 * fetches also carry no ambient credentials.)
 * ------------------------------------------------------------------ */
const PRIVATE_V4 =
    /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
// IPv6 loopback / ULA (fc00::/7) / link-local (fe80::/10). Applied ONLY to
// actual IPv6 literals so hostnames like fd.io / fcporto.pt aren't blocked.
const isPrivateV6 = (addr: string): boolean => {
    const a = addr.toLowerCase().replace(/%.*$/, ""); // strip zone id
    if (a === "::1" || a === "::" || a === "0:0:0:0:0:0:0:1") return true;
    if (/^f[cd]/.test(a)) return true; // fc00::/7 unique-local
    if (/^fe[89ab]/.test(a)) return true; // fe80::/10 link-local
    // IPv4-mapped (::ffff:a.b.c.d), which WHATWG URL normalizes to hex
    // (::ffff:a00:1), decode the trailing 32 bits and reuse the v4 guard.
    const dotted = a.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (dotted && PRIVATE_V4.test(dotted[1])) return true;
    const hex = a.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
        const hi = parseInt(hex[1], 16);
        const lo = parseInt(hex[2], 16);
        const v4 = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
        if (PRIVATE_V4.test(v4)) return true;
    }
    return false;
};
const assertSafeUrl = (raw: string): string => {
    let u: URL;
    try {
        u = new URL(raw);
    } catch {
        throw new Error("That does not look like a valid URL.");
    }
    if (u.protocol !== "https:") {
        throw new Error("MCP server URLs must use https://");
    }
    const host = u.hostname.toLowerCase();
    // WHATWG URL wraps IPv6 literals in brackets: https://[fd12::1]/ → "[fd12::1]"
    const isIpv6 = host.startsWith("[") && host.endsWith("]");
    if (isIpv6) {
        if (isPrivateV6(host.slice(1, -1))) {
            throw new Error(
                "Local and private network addresses are not allowed."
            );
        }
        return u.toString();
    }
    if (
        host === "localhost" ||
        host.endsWith(".localhost") ||
        host === "0.0.0.0" ||
        host === "169.254.169.254" ||
        host === "metadata.google.internal" ||
        PRIVATE_V4.test(host)
    ) {
        throw new Error("Local and private network addresses are not allowed.");
    }
    return u.toString();
};

/* ------------------------------------------------------------------ *
 * Minimal MCP Streamable HTTP connection (initialize → tools/list/call).
 * ------------------------------------------------------------------ */
type JsonRpc = {
    jsonrpc: "2.0";
    id?: number;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: { message?: string; code?: number };
};

class McpHttpConnection {
    private sessionId: string | null = null;
    private protocolVersion = "2025-06-18";
    private nextId = 1;

    constructor(
        private readonly url: string,
        private readonly token: string | null,
        private readonly signal?: AbortSignal
    ) {}

    private async rpc(
        method: string,
        params?: unknown,
        isNotification = false
    ): Promise<unknown> {
        const id = isNotification ? undefined : this.nextId++;
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
        };
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
        if (method !== "initialize") {
            headers["MCP-Protocol-Version"] = this.protocolVersion;
        }
        const body: JsonRpc = {
            jsonrpc: "2.0",
            ...(id !== undefined ? { id } : {}),
            method,
            ...(params !== undefined ? { params } : {}),
        };
        const res = await fetch(this.url, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
            signal: this.signal,
            redirect: "error",
        });
        const sid = res.headers.get("mcp-session-id");
        if (sid) this.sessionId = sid;

        if (isNotification) {
            if (!res.ok && res.status !== 202) {
                throw new Error(`MCP ${method} failed (HTTP ${res.status}).`);
            }
            return null;
        }
        if (!res.ok) {
            const txt = await res.text().catch(() => "");
            throw new Error(
                `MCP ${method} failed (HTTP ${res.status})` +
                    (txt ? `: ${txt.slice(0, 180)}` : "")
            );
        }
        const ct = res.headers.get("content-type") || "";
        const payload = ct.includes("text/event-stream")
            ? await this.readSse(res, id)
            : ((await res.json().catch(() => null)) as JsonRpc | null);
        if (payload && payload.error) {
            throw new Error(
                `MCP ${method} error: ${payload.error.message || "unknown"}`
            );
        }
        return payload ? payload.result : null;
    }

    // Buffer the SSE body and return the JSON-RPC message matching our id.
    private async readSse(
        res: Response,
        wantId?: number
    ): Promise<JsonRpc | null> {
        const text = await res.text();
        let last: JsonRpc | null = null;
        // SSE events are terminated by a blank line; the spec permits LF, CR,
        // or CRLF, so split on all three (a bare /\n\n/ would collapse a CRLF
        // multi-event stream into one unparseable chunk).
        for (const chunk of text.split(/\r\n\r\n|\r\r|\n\n/)) {
            const data = chunk
                .split(/\r\n|\r|\n/)
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice(5).trim())
                .join("\n");
            if (!data) continue;
            try {
                const obj = JSON.parse(data) as JsonRpc;
                if (obj && (obj.result !== undefined || obj.error !== undefined)) {
                    if (obj.id === wantId) return obj;
                    last = obj;
                }
            } catch {
                /* skip non-JSON events (comments, pings) */
            }
        }
        return last;
    }

    async initialize(): Promise<void> {
        const result = (await this.rpc("initialize", {
            protocolVersion: this.protocolVersion,
            capabilities: {},
            clientInfo: { name: "AstralDocs", version: "1.0.0" },
        })) as { protocolVersion?: string } | null;
        if (result && typeof result.protocolVersion === "string") {
            this.protocolVersion = result.protocolVersion;
        }
        await this.rpc("notifications/initialized", undefined, true);
    }

    async listTools(): Promise<McpToolInfo[]> {
        const result = (await this.rpc("tools/list", {})) as {
            tools?: Array<{
                name?: unknown;
                description?: unknown;
                inputSchema?: unknown;
            }>;
        } | null;
        const tools = result && Array.isArray(result.tools) ? result.tools : [];
        return tools
            .filter((t) => t && typeof t.name === "string")
            .slice(0, MAX_TOOLS)
            .map((t) => ({
                name: String(t.name),
                description:
                    typeof t.description === "string"
                        ? t.description.slice(0, 400)
                        : undefined,
                inputSchema:
                    t.inputSchema && typeof t.inputSchema === "object"
                        ? (t.inputSchema as Record<string, unknown>)
                        : undefined,
            }));
    }

    async callTool(
        name: string,
        args: Record<string, unknown>
    ): Promise<unknown> {
        return this.rpc("tools/call", { name, arguments: args || {} });
    }
}

const withTimeout = async <T>(
    fn: (signal: AbortSignal) => Promise<T>
): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);
    try {
        return await fn(controller.signal);
    } finally {
        clearTimeout(timer);
    }
};

// Handshake + tool discovery for a URL/token pair.
const discover = (url: string, token: string | null): Promise<McpToolInfo[]> =>
    withTimeout(async (signal) => {
        const conn = new McpHttpConnection(url, token, signal);
        await conn.initialize();
        return conn.listTools();
    });

/* ------------------------------------------------------------------ *
 * Persistence + service surface.
 * ------------------------------------------------------------------ */
type McpRow = {
    id: string;
    ownerId: string;
    name: string;
    url: string;
    encryptedToken: string | null;
    enabled: boolean;
    status: string;
    statusDetail: string | null;
    toolsJson: string | null;
    lastCheckedAt: Date | null;
    updatedAt: Date | null;
};

const parseTools = (toolsJson: string | null): McpToolInfo[] => {
    if (!toolsJson) return [];
    try {
        const parsed = JSON.parse(toolsJson);
        return Array.isArray(parsed) ? (parsed as McpToolInfo[]) : [];
    } catch {
        return [];
    }
};

const toView = (row: McpRow): McpServerView => ({
    id: row.id,
    name: row.name || "MCP server",
    url: row.url,
    enabled: !!row.enabled,
    status: row.status || "unknown",
    statusDetail: row.statusDetail ?? null,
    tools: parseTools(row.toolsJson),
    hasToken: !!row.encryptedToken,
    lastCheckedAt: row.lastCheckedAt
        ? new Date(row.lastCheckedAt).toISOString()
        : null,
});

const errorMessage = (err: unknown): string =>
    err instanceof Error ? err.message : "Could not reach the server.";

const listRows = async (ownerId: string): Promise<McpRow[]> => {
    // VinDB null-filters are unreliable; query by ownerId only, sort in memory.
    const rows = (await Prisma.mcpServerConfig.findMany({
        where: { ownerId },
    })) as unknown as McpRow[];
    return rows.sort(
        (a, b) =>
            new Date(b.updatedAt ?? 0).getTime() -
            new Date(a.updatedAt ?? 0).getTime()
    );
};

export const AstralMcpService = {
    async listServers(ownerId: string): Promise<McpServerView[]> {
        const rows = await listRows(ownerId);
        return rows.map(toView);
    },

    async addServer(
        ownerId: string,
        input: { name?: string; url: string; token?: string }
    ): Promise<McpServerView> {
        const safeUrl = assertSafeUrl(String(input.url || "").trim());
        const existing = await listRows(ownerId);
        if (existing.length >= MAX_SERVERS_PER_OWNER) {
            throw new Error(
                `You can connect up to ${MAX_SERVERS_PER_OWNER} MCP servers.`
            );
        }
        if (existing.some((r) => r.url === safeUrl)) {
            throw new Error("That server is already connected.");
        }
        const token = (input.token || "").trim();
        const name =
            (input.name || "").trim().slice(0, 80) ||
            (() => {
                try {
                    return new URL(safeUrl).hostname;
                } catch {
                    return "MCP server";
                }
            })();

        // Try to connect + discover, but persist either way so a temporarily
        // unreachable server is visible and retryable in the installer.
        let status = "ok";
        let statusDetail: string | null = null;
        let tools: McpToolInfo[] = [];
        try {
            tools = await discover(safeUrl, token || null);
            statusDetail = `${tools.length} tool${tools.length === 1 ? "" : "s"}`;
        } catch (err) {
            status = "error";
            statusDetail = errorMessage(err);
        }

        const row = (await Prisma.mcpServerConfig.create({
            data: {
                ownerId,
                name,
                url: safeUrl,
                encryptedToken: token ? encryptToken(token) : null,
                enabled: status === "ok",
                status,
                statusDetail,
                toolsJson: JSON.stringify(tools),
                lastCheckedAt: new Date(),
            },
        })) as unknown as McpRow;
        return toView(row);
    },

    async refreshServer(
        id: string,
        ownerId: string
    ): Promise<McpServerView | null> {
        const rows = await listRows(ownerId);
        const row = rows.find((r) => r.id === id);
        if (!row) return null;
        const token = decryptToken(row.encryptedToken);
        let status = "ok";
        let statusDetail: string | null = null;
        let tools: McpToolInfo[] = [];
        try {
            tools = await discover(row.url, token || null);
            statusDetail = `${tools.length} tool${tools.length === 1 ? "" : "s"}`;
        } catch (err) {
            status = "error";
            statusDetail = errorMessage(err);
        }
        const updated = (await Prisma.mcpServerConfig.update({
            where: { id },
            data: {
                status,
                statusDetail,
                toolsJson: JSON.stringify(tools),
                lastCheckedAt: new Date(),
                ...(status === "error" ? { enabled: false } : {}),
            },
        })) as unknown as McpRow;
        return toView(updated);
    },

    async setEnabled(
        id: string,
        ownerId: string,
        enabled: boolean
    ): Promise<McpServerView | null> {
        const rows = await listRows(ownerId);
        const row = rows.find((r) => r.id === id);
        if (!row) return null;
        const updated = (await Prisma.mcpServerConfig.update({
            where: { id },
            data: { enabled },
        })) as unknown as McpRow;
        return toView(updated);
    },

    async removeServer(id: string, ownerId: string): Promise<boolean> {
        const rows = await listRows(ownerId);
        const row = rows.find((r) => r.id === id);
        if (!row) return false;
        await Prisma.mcpServerConfig.delete({ where: { id } });
        return true;
    },

    // For the AI tool-calling loop: enabled servers that actually have tools.
    async getEnabledToolsForOwner(ownerId: string): Promise<
        Array<{
            serverId: string;
            name: string;
            url: string;
            token: string | null;
            tools: McpToolInfo[];
        }>
    > {
        const rows = await listRows(ownerId);
        return rows
            .filter((r) => r.enabled && r.status === "ok")
            .map((r) => ({
                serverId: r.id,
                name: r.name,
                url: r.url,
                token: decryptToken(r.encryptedToken) || null,
                tools: parseTools(r.toolsJson),
            }))
            .filter((s) => s.tools.length > 0);
    },

    // Execute one tool call against a specific owned server. Returns a compact
    // text rendering of the MCP tool result for feeding back to the model.
    async callTool(
        ownerId: string,
        serverId: string,
        toolName: string,
        args: Record<string, unknown>
    ): Promise<string> {
        const rows = await listRows(ownerId);
        const row = rows.find((r) => r.id === serverId);
        if (!row) throw new Error("Unknown MCP server.");
        const token = decryptToken(row.encryptedToken) || null;
        const result = await withTimeout(async (signal) => {
            const conn = new McpHttpConnection(row.url, token, signal);
            await conn.initialize();
            return conn.callTool(toolName, args);
        });
        return renderToolResult(result);
    },
};

// MCP tool results are { content: [{type:"text", text}|{type:...}], isError? }.
const renderToolResult = (result: unknown): string => {
    if (result == null) return "";
    const r = result as {
        content?: Array<{ type?: string; text?: string }>;
        isError?: boolean;
    };
    if (Array.isArray(r.content)) {
        const text = r.content
            .map((c) =>
                c && c.type === "text" && typeof c.text === "string"
                    ? c.text
                    : JSON.stringify(c)
            )
            .join("\n")
            .slice(0, 8000);
        return r.isError ? `Tool error: ${text}` : text;
    }
    return JSON.stringify(result).slice(0, 8000);
};
