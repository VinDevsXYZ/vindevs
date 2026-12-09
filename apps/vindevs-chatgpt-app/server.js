import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

const __dirname = dirname(fileURLToPath(import.meta.url));

/* Prisma is injectable. Standalone (node server.js) lazily constructs a raw
   client against MONGODB_URI. Embedded in the main VinDevs app,
   configureVinDevsMcp injects the VinDB-wrapped client so model queries AND
   $runCommandRaw hit live VinDB data instead of a retired Mongo. */
let prismaClient = null;
const getPrismaClient = () => {
  if (!prismaClient) {
    const { PrismaClient } = require("../../generated/prisma");
    prismaClient = new PrismaClient();
  }
  return prismaClient;
};
const prisma = new Proxy({}, {
  get(_target, property) {
    const client = getPrismaClient();
    const value = client[property];
    return typeof value === "function" ? value.bind(client) : value;
  },
});
export const configureVinDevsMcp = ({ prisma: injectedPrisma } = {}) => {
  if (injectedPrisma) prismaClient = injectedPrisma;
};

const PORT = Number(process.env.PORT ?? 8787);
const MCP_PATH = "/mcp";
const RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";
const WIDGET_URIS = {
  command: "ui://widget/vindevs-command-center-v2.html",
  discovery: "ui://widget/vindevs-developer-search-v2.html",
  scope: "ui://widget/vindevs-scope-builder-v2.html",
  cases: "ui://widget/vindevs-case-dashboard-v2.html",
  case: "ui://widget/vindevs-case-workspace-v2.html",
  contract: "ui://widget/vindevs-contract-review-v2.html",
  payment: "ui://widget/vindevs-payment-status-v2.html",
  delivery: "ui://widget/vindevs-delivery-review-v2.html",
  notifications: "ui://widget/vindevs-notifications-v2.html",
  draft: "ui://widget/vindevs-draft-review-v2.html",
};

const APP_DOMAIN = process.env.VINDEVS_APP_DOMAIN ?? process.env.WEB_BASE_URL ?? "https://vindevs.com";
const FONT_DOMAINS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];
const PUBLIC_BASE_URL = process.env.VINDEVS_PUBLIC_BASE_URL ?? process.env.WEB_BASE_URL ?? APP_DOMAIN;
const PUBLIC_ORIGIN = process.env.VINDEVS_MCP_PUBLIC_ORIGIN ?? "";
const SESSION_COOKIE = "vindevs_session";
const SESSION_SECRET = process.env.WEB_SESSION_SECRET ?? "";
const RATE_LIMIT_MAX = Number(process.env.VINDEVS_MCP_RATE_LIMIT_PER_MINUTE ?? 90);
const RATE_LIMIT_WINDOW_MS = 60_000;
const OAUTH_CODE_TTL_MS = 5 * 60_000;
const OAUTH_TOKEN_TTL_SECONDS = Number(process.env.VINDEVS_MCP_TOKEN_TTL_SECONDS ?? 60 * 60);
const ALL_SCOPES = ["ai:read", "ai:write", "ai:admin"];
const SUPERUSER_IDS = new Set([
  "990000000000000000",
  ...(process.env.VINDEVS_SUPERUSER_IDS ?? "").split(/[,\s]+/),
  ...(process.env.VINDEVS_SUPERUSER_ID ?? "").split(/[,\s]+/),
].map((id) => id.trim()).filter(Boolean));

const widgetHtml = readFileSync(join(__dirname, "public", "vindevs-widget-v1.html"), "utf8");
const rateBuckets = new Map();

class ToolAuthError extends Error {}
class ToolPermissionError extends Error {}
class ToolRateLimitError extends Error {}
class UserVisibleError extends Error {}

const nowIso = () => new Date().toISOString();
const tokenFrom = (prefix) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const idFrom = (prefix) => `${prefix}_${randomBytes(16).toString("base64url")}`;
const sha256 = (value) => createHash("sha256").update(String(value)).digest("hex");
const hashJson = (input) => sha256(JSON.stringify(input ?? {})).slice(0, 24);
const href = (path) => /^https?:\/\//i.test(path) ? path : `${PUBLIC_BASE_URL}${path}`;
const parseJson = (value, fallback) => {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string" || !value.trim()) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
};
const clampInt = (value, fallback, min = 1, max = 50) => {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
};
const pickPage = (items, page = 1, limit = 10) => {
  const safePage = clampInt(page, 1, 1, 10_000);
  const safeLimit = clampInt(limit, 10, 1, 50);
  return {
    page: safePage,
    limit: safeLimit,
    total: items.length,
    items: items.slice((safePage - 1) * safeLimit, safePage * safeLimit),
  };
};
const getHeader = (headers, name) => {
  const key = name.toLowerCase();
  return typeof headers?.get === "function" ? headers.get(name) : headers?.[key] ?? headers?.[name];
};
const parseCookies = (header = "") => Object.fromEntries(String(header).split(";").map((part) => {
  const index = part.indexOf("=");
  return index >= 0 ? [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())] : ["", ""];
}).filter(([key]) => key));
const originFromHeaders = (headers) => {
  if (PUBLIC_ORIGIN) return PUBLIC_ORIGIN.replace(/\/$/, "");
  const host = getHeader(headers, "host") ?? `localhost:${PORT}`;
  const proto = getHeader(headers, "x-forwarded-proto") ?? (String(host).includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
};
const protectedResourceUrl = (origin) => `${origin}/.well-known/oauth-protected-resource`;
const widgetFor = (kind, title) =>
  widgetHtml
    .replace("<title>VinDevs Command Center</title>", `<title>${title}</title>`)
    .replace("</head>", `<script>window.__VINDEVS_WIDGET_KIND=${JSON.stringify(kind)};</script></head>`);
/* Widget templates attach directly to data tools: one call fetches AND renders,
   no separate render_* round-trip. */
const widgetToolMeta = (kind, invoking, invoked) => ({
  "openai/outputTemplate": WIDGET_URIS[kind],
  ui: { resourceUri: WIDGET_URIS[kind] },
  ...(invoking ? { "openai/toolInvocation/invoking": invoking } : {}),
  ...(invoked ? { "openai/toolInvocation/invoked": invoked } : {}),
});

/* /preview?view=<kind> renders any view with representative data, no auth or
   ChatGPT required. Design iteration only; never served to the MCP client. */
const PREVIEW_SAMPLES = {
  developers: {
    view: "developers",
    total: 3,
    developers: [
      { developerId: "dev_luna", displayName: "Luna Systems", skills: ["Lua", "DataStores", "Economy design"], priceRange: "$35/hr", responseTime: "Replies in 2h", portfolioPreview: "Tycoon economy systems with prestige loops, offline earnings, and anti-exploit sinks.", profileUrl: "#", trustSignals: ["Verified VinDevs session"] },
      { developerId: "dev_atlas", displayName: "Atlas Builds", skills: ["Building", "Lighting", "Terrain"], priceRange: "$300 fixed", portfolioPreview: "High-detail map commissions, 40+ protected cases completed.", profileUrl: "#" },
      { developerId: "dev_nova", displayName: "Nova UI", skills: ["UI", "Motion", "Roact"], priceRange: "R$25k", portfolioPreview: "Interface kits and HUD systems for simulator and tycoon games.", profileUrl: "#" },
    ],
  },
  listings: {
    view: "listings",
    total: 2,
    listings: [
      { listingId: "asset:ui-kit", title: "Simulator UI Kit", summary: "48 themed screens, shop, inventory, quests, settings. Roact source included.", category: "UI kits", priceRange: "$45", ownerName: "Nova UI", tags: ["UI", "Roact"], listingUrl: "#" },
      { listingId: "post:economy", title: "Economy system commission", summary: "Full currency, shop, and prestige economy with telemetry hooks.", category: "Scripting", priceRange: "$250 / R$60k", ownerName: "Luna Systems", tags: ["Lua"], listingUrl: "#" },
    ],
  },
  scope: {
    view: "scope",
    projectTitle: "Tycoon economy with prestige resets",
    summary: "A protected build covering currency flow, prestige resets, offline earnings, and reviewable delivery evidence at each milestone.",
    estimatedBudgetRange: "$250 to $900 depending on complexity",
    estimatedTimeline: "1 to 3 weeks",
    includedItems: ["Core economy loop", "Prestige reset flow", "Offline earnings", "Testing handoff"],
    excludedItems: ["Off-platform payment", "Unapproved asset reuse"],
    riskNotes: ["Confirm ownership before signing.", "Keep payments inside VinDevs."],
    milestones: [
      { title: "Scope lock", description: "Confirm deliverables and references.", recommendedPaymentPercent: 20 },
      { title: "Production", description: "Build agreed work.", recommendedPaymentPercent: 60 },
      { title: "QA and handoff", description: "Resolve revisions and deliver final files.", recommendedPaymentPercent: 20 },
    ],
  },
  cases: {
    view: "cases",
    total: 3,
    cases: [
      { caseId: "case_8f31ab", title: "Protected deal 8f31ab", status: "IN_PROGRESS", role: "CLIENT", nextAction: "Review case", paymentStatus: "AWAITING_CLIENT_PAYMENT", unreadCount: 2 },
      { caseId: "case_2c9d44", title: "Protected deal 2c9d44", status: "PENDING_MIDDLEMAN", role: "DEVELOPER", nextAction: "Awaiting middleman", paymentStatus: "PENDING", unreadCount: 0 },
      { caseId: "case_77e1f0", title: "Protected deal 77e1f0", status: "COMPLETED", role: "CLIENT", nextAction: "Open case", paymentStatus: "RELEASED", unreadCount: 0 },
    ],
  },
  case: {
    view: "case",
    caseId: "case_8f31ab",
    title: "Protected deal 8f31ab",
    status: "IN_PROGRESS",
    nextAction: "Payment required",
    paymentSummary: "AWAITING_CLIENT_PAYMENT - $450",
    contractSummary: "Tycoon economy build: $450 USD, signed in part.",
    deliverySummary: "2 uploaded file(s).",
    participants: [{ role: "client" }, { role: "developer" }, { role: "middleman" }],
    timeline: ["Case opened from accepted offer.", "Contract drafted at $450 USD.", "Milestone 1 evidence uploaded.", "Payment request recorded."],
    blockers: [],
  },
  contract: {
    view: "contract",
    contractId: "contract_91xa",
    title: "Tycoon economy build",
    scope: "Currency loop, prestige resets, offline earnings, QA handoff with acceptance checklist.",
    price: "$450",
    currency: "USD",
    deadline: "2026-07-25",
    contractVersion: 2,
    missingFields: ["Revision allowance"],
    warnings: ["Ownership terms still generic."],
    milestones: [
      { title: "Scope lock", recommendedPaymentPercent: 20 },
      { title: "Production", recommendedPaymentPercent: 60 },
      { title: "QA and handoff", recommendedPaymentPercent: 20 },
    ],
  },
  payment: {
    view: "payment",
    caseId: "case_8f31ab",
    dealValue: 450,
    paidAmount: 90,
    pendingAmount: 360,
    releasedAmount: 0,
    paymentMethod: "PayPal",
    paymentStatus: "AWAITING_CLIENT_PAYMENT",
    nextAction: "Client funds milestone 2",
  },
  delivery: {
    view: "delivery",
    deliveryId: "delivery_4kd2",
    deliveryTitle: "Milestone 2: production build",
    description: "Place file with the full economy loop, telemetry hooks, and a change log against the agreed scope.",
    status: "PENDING_REVIEW",
    files: [{ name: "tycoon-economy-v2.rbxl" }, { name: "changelog.md" }],
    links: ["https://vindevs.com/middleman/case_8f31ab"],
    checklist: ["Matches scope", "Files open correctly", "Prestige reset verified", "Revision allowance clear"],
  },
  notifications: {
    view: "notifications",
    total: 3,
    unread: 2,
    notifications: [
      { notificationId: "notif_1", title: "Payment request recorded", description: "Luna Systems requested $360 for milestone 2.", entityType: "payment", read: false, actionUrl: "#", timestamp: "2026-07-04" },
      { notificationId: "notif_2", title: "Delivery submitted", description: "Milestone 2 build is waiting on your review.", entityType: "delivery", read: false, actionUrl: "#", timestamp: "2026-07-04" },
      { notificationId: "notif_3", title: "Contract updated", description: "Version 2 adds the QA handoff milestone.", entityType: "contract", read: true, timestamp: "2026-07-03" },
    ],
  },
  draft: {
    view: "draft",
    offerDraftId: "offerDraft_ab12",
    preview: "Tycoon economy build\nBudget: $450\nCurrency loop, prestige resets, offline earnings, QA handoff.",
    warnings: ["Draft persisted only.", "send_offer requires explicit confirmation."],
    nextAction: "Review and call send_offer with confirmation.",
  },
};
const previewHtml = (kind) => {
  const sample = PREVIEW_SAMPLES[kind];
  const html = widgetFor(kind in WIDGET_URIS ? kind : "command", "VinDevs widget preview");
  if (!sample) return html;
  const payload = JSON.stringify(sample).replaceAll("</", "<\\/");
  return html.replace("</head>", `<script>window.__VINDEVS_PREVIEW_OUTPUT=${payload};</script></head>`);
};

const scalar = (type, options = {}) => ({ type, ...options });
const anySchema = () => ({});
const arrayOf = (items = anySchema()) => ({ type: "array", items });
const objectOf = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const looseObject = () => ({ type: "object", additionalProperties: true });
const enumOf = (values) => ({ type: "string", enum: values });

const validateInput = (schema, input = {}) => {
  const output = {};
  const properties = schema.properties ?? {};
  for (const key of schema.required ?? []) {
    if (!(key in input) || input[key] === undefined || input[key] === null || input[key] === "") {
      throw new UserVisibleError(`Missing required field: ${key}`);
    }
  }
  for (const [key, definition] of Object.entries(properties)) {
    if (!(key in input)) continue;
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (definition.type === "string") output[key] = String(value);
    else if (definition.type === "number") {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) throw new UserVisibleError(`${key} must be a number.`);
      output[key] = parsed;
    } else if (definition.type === "boolean") output[key] = Boolean(value);
    else if (definition.type === "array") {
      if (!Array.isArray(value)) throw new UserVisibleError(`${key} must be an array.`);
      output[key] = value;
    } else if (definition.type === "object") {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new UserVisibleError(`${key} must be an object.`);
      output[key] = value;
    } else output[key] = value;
    if (definition.enum && !definition.enum.includes(output[key])) throw new UserVisibleError(`${key} must be one of: ${definition.enum.join(", ")}`);
  }
  return output;
};

/* All persistence goes through Prisma model delegates, never $runCommandRaw:
   in VINDB_FORCE_LOCAL_ONLY production mode raw commands are a no-op, so raw
   writes would silently vanish (and raw reads return nothing). */

const signSessionValue = (value) => {
  if (!SESSION_SECRET) throw new Error("WEB_SESSION_SECRET is required for MCP OAuth login.");
  return createHmac("sha256", SESSION_SECRET).update(value).digest("base64url");
};
const decodeSessionCookieValue = (value) => {
  if (!value) return null;
  const separator = value.lastIndexOf(".");
  if (separator < 0) return /^[a-f0-9]{48}$/i.test(value) ? value : null;
  const sessionId = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  if (!/^[a-f0-9]{48}$/i.test(sessionId)) return null;
  const expected = signSessionValue(sessionId);
  return expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? sessionId : null;
};
const restoreWebSessionFromHeaders = async (headers) => {
  const cookies = parseCookies(getHeader(headers, "cookie"));
  const sessionId = decodeSessionCookieValue(cookies[SESSION_COOKIE]);
  if (!sessionId) return null;
  const record = await prisma.webSessionState.findUnique({ where: { id: sessionId } }).catch(() => null);
  if (!record || new Date(record.sessionExpiresAt).getTime() <= Date.now()) return null;
  const user = parseJson(record.userJson, null);
  if (!user?.id) return null;
  return {
    id: record.id,
    user,
    userId: user.id,
    displayName: user.globalName || user.username || user.id,
    staffAccess: parseJson(record.staffAccessJson, null),
    staffGuilds: parseJson(record.staffGuildsJson, []),
    authProvider: record.authProvider || "discord",
  };
};
const isAdminSession = (session) => {
  if (!session?.userId) return false;
  if (SUPERUSER_IDS.has(session.userId)) return true;
  const staff = session.staffAccess;
  if (staff?.isSuperuser || staff?.source === "superuser") return true;
  return Array.isArray(staff?.departments) && staff.departments.some((d) => ["administration", "scam_investigation"].includes(String(d.department ?? d.key ?? "").toLowerCase()));
};
const scopeForSession = (session, requestedScopes = ["ai:read", "ai:write"]) => {
  const allowed = new Set(["ai:read", "ai:write"]);
  if (isAdminSession(session)) allowed.add("ai:admin");
  return requestedScopes.filter((scope) => allowed.has(scope));
};
const tokenHash = (token) => sha256(token);
const bearerToken = (extra) => String(getHeader(extra?.requestInfo?.headers, "authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
const authChallenge = (extra, error = "invalid_token", description = "Login to VinDevs to continue") =>
  `Bearer resource_metadata="${protectedResourceUrl(originFromHeaders(extra?.requestInfo?.headers))}", error="${error}", error_description="${description}"`;
const resolveAuth = async (extra) => {
  const token = bearerToken(extra);
  if (!token) throw new ToolAuthError("Authentication required. Connect VinDevs and log in to continue.");
  const grant = await prisma.aIIntegrationToken.findFirst({
    where: { tokenHash: tokenHash(token), revokedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!grant) throw new ToolAuthError("VinDevs MCP token is invalid or expired. Reconnect VinDevs.");
  return {
    userId: grant.userId,
    displayName: grant.displayName || grant.userId,
    scopes: Array.isArray(grant.scopes) ? grant.scopes : ["ai:read"],
    clientId: grant.clientId,
    sessionId: grant.webSessionId,
    admin: grant.admin === true,
  };
};
const requireScope = (auth, scope) => {
  if (!auth.scopes.includes(scope)) throw new ToolPermissionError(`${scope} scope required.`);
};
const requireConfirmation = (value, expected) => {
  if (expected && String(value ?? "").trim().toUpperCase() !== expected) {
    throw new ToolPermissionError(`Explicit confirmation required: ${expected}`);
  }
};
const ipOf = (extra) => getHeader(extra?.requestInfo?.headers, "x-forwarded-for")?.split(",")[0]?.trim() || getHeader(extra?.requestInfo?.headers, "x-real-ip") || "unknown";
const rateLimit = (auth, extra, name) => {
  const key = `${auth.userId}:${extra?.sessionId ?? ipOf(extra)}:${name}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key) ?? { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
  if (now > bucket.resetAt) Object.assign(bucket, { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS });
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (bucket.count > RATE_LIMIT_MAX) throw new ToolRateLimitError("Rate limit exceeded.");
};
const audit = async ({ auth, toolName, input, output, extra, write }) => {
  const auditLogId = idFrom("audit");
  await prisma.aIMcpAuditLog.create({ data: {
    id: auditLogId,
    auditLogId,
    userId: auth.userId,
    clientId: auth.clientId ?? null,
    toolName,
    inputHash: hashJson(input),
    input,
    outputSummary: Object.keys(output ?? {}).slice(0, 20).join(","),
    relatedEntityId: input?.caseId ?? input?.listingId ?? input?.offerDraftId ?? input?.contractId ?? null,
    write: Boolean(write),
    ip: ipOf(extra),
    sessionId: extra?.sessionId ?? null,
  } });
  return auditLogId;
};
const toolError = (error, extra) => ({
  isError: true,
  content: [{ type: "text", text: error.message }],
  _meta: error instanceof ToolAuthError ? { "mcp/www_authenticate": [authChallenge(extra)] } : {},
});

class VinDevsMcpServer {
  constructor() {
    this.tools = new Map();
    this.resources = [];
    this.prompts = new Map();
  }
  tool(name, config, options, handler) {
    const scopes = options.admin ? ["ai:read", "ai:write", "ai:admin"] : options.write ? ["ai:read", "ai:write"] : ["ai:read"];
    this.tools.set(name, {
      name,
      ...config,
      securitySchemes: [{ type: "oauth2", scopes }],
      _meta: {
        securitySchemes: [{ type: "oauth2", scopes }],
        "openai/toolInvocation/invoking": "Working in VinDevs...",
        "openai/toolInvocation/invoked": "VinDevs action complete.",
        ...(config._meta ?? {}),
      },
      options,
      handler,
    });
  }
  resource(name, uriOrPattern, handler) {
    this.resources.push({ name, uriOrPattern, handler });
  }
  prompt(name, config, handler) {
    this.prompts.set(name, { name, ...config, handler });
  }
  async callTool(params, extra) {
    const tool = this.tools.get(params?.name);
    if (!tool) throw new UserVisibleError(`Unknown tool: ${params?.name}`);
    const input = validateInput(tool.inputSchema, params?.arguments ?? {});
    try {
      const auth = await resolveAuth(extra);
      rateLimit(auth, extra, tool.name);
      requireScope(auth, tool.options.write ? "ai:write" : "ai:read");
      if (tool.options.admin && !auth.admin) throw new ToolPermissionError("Admin role required.");
      requireConfirmation(input.confirmationText, tool.options.confirmation);
      if (input.caseId) await requireCaseAccess(auth, input.caseId);
      const result = await tool.handler(input, { auth, extra });
      if (tool.options.write) {
        result._meta = { ...(result._meta ?? {}), auditLogId: await audit({ auth, toolName: tool.name, input, output: result.structuredContent, extra, write: true }) };
      }
      return result;
    } catch (error) {
      return toolError(error, extra);
    }
  }
  async readResource(uri, extra) {
    const auth = await resolveAuth(extra);
    requireScope(auth, "ai:read");
    for (const resource of this.resources) {
      const vars = matchUri(resource.uriOrPattern, uri);
      if (vars) {
        const value = await resource.handler({ auth, vars });
        if (value?.contents) return value;
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(value, null, 2) }] };
      }
    }
    throw new UserVisibleError(`Unknown resource: ${uri}`);
  }
  async handleRpc(message, extra) {
    if (!message?.id && String(message?.method ?? "").startsWith("notifications/")) return null;
    switch (message?.method) {
      case "initialize":
        return {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } },
          serverInfo: { name: "vindevs-protected-command-center", version: "2.0.0" },
          instructions: "VinDevs MCP is production-backed. Data tools render their own interactive VinDevs widget inline; never call a second tool just to display results. Never finalize contract signing, payment approval, Robux approval, delivery approval, case creation, or invitations unless the corresponding tool requires and receives explicit confirmation.",
        };
      case "ping": return {};
      case "tools/list":
        return { tools: [...this.tools.values()].map(({ handler, options, ...tool }) => tool) };
      case "tools/call":
        return this.callTool(message.params, extra);
      case "resources/list":
        return { resources: this.resources.filter((r) => !r.uriOrPattern.includes("{")).map((r) => ({ name: r.name, title: r.name, uri: r.uriOrPattern })) };
      case "resources/templates/list":
        return { resourceTemplates: this.resources.filter((r) => r.uriOrPattern.includes("{")).map((r) => ({ name: r.name, title: r.name, uriTemplate: r.uriOrPattern })) };
      case "resources/read":
        return this.readResource(message.params?.uri, extra);
      case "prompts/list":
        return { prompts: [...this.prompts.values()].map((p) => ({ name: p.name, title: p.title, description: p.description, arguments: Object.entries(p.args ?? {}).map(([name, required]) => ({ name, required })) })) };
      case "prompts/get": {
        const prompt = this.prompts.get(message.params?.name);
        if (!prompt) throw new UserVisibleError(`Unknown prompt: ${message.params?.name}`);
        return prompt.handler(message.params?.arguments ?? {});
      }
      default:
        throw new UserVisibleError(`Unsupported MCP method: ${message?.method}`);
    }
  }
}

const matchUri = (pattern, uri) => {
  if (pattern === uri) return {};
  const names = [...pattern.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
  if (!names.length) return null;
  const regex = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{([^}]+)\\\}/g, "([^/]+)")}$`);
  const match = String(uri).match(regex);
  return match ? Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(match[i + 1])])) : null;
};

const requireCaseAccess = async (auth, caseId) => {
  const caseRecord = await prisma.middlemanCase.findUnique({ where: { id: caseId } });
  if (!caseRecord) throw new ToolPermissionError("Case not found.");
  if (auth.admin || [caseRecord.requesterId, caseRecord.developerId, caseRecord.clientId, caseRecord.assignedMiddlemanId].includes(auth.userId)) return caseRecord;
  throw new ToolPermissionError("Case access denied.");
};
const caseRole = (caseRecord, userId) => {
  if (caseRecord.developerId === userId) return "DEVELOPER";
  if (caseRecord.clientId === userId || caseRecord.requesterId === userId) return "CLIENT";
  return "MIDDLEMAN";
};
const caseCard = (c, userId) => ({
  caseId: c.id,
  title: `Protected deal ${c.id.slice(0, 8)}`,
  status: c.status,
  role: caseRole(c, userId),
  client: c.clientId,
  developer: c.developerId,
  deadline: null,
  nextAction: resolveCaseNextAction(c),
  unreadCount: 0,
  paymentStatus: c.paymentStatus ?? "PENDING",
  caseUrl: href(`/middleman/${c.id}`),
});
const resolveCaseNextAction = (c) => {
  if (!c.assignedMiddlemanId) return "Awaiting middleman";
  if (String(c.paymentStatus ?? "").toUpperCase().includes("AWAITING")) return "Payment required";
  if (String(c.status ?? "").toUpperCase().includes("REVIEW")) return "Review case";
  return "Open case";
};
const listingCardFromPost = (post, author = null) => ({
  listingId: `post:${post.post_id}`,
  title: post.post_title || "Untitled marketplace post",
  summary: post.post_description?.slice(0, 260) || "No description provided.",
  category: post.post_category || post.post_role || "Marketplace",
  thumbnail: post.post_thumbnail || post.premium_thumbnail || null,
  priceRange: [post.payment_usd && `$${post.payment_usd}`, post.payment_robux && `R$${post.payment_robux}`, post.payment_percentage && `${post.payment_percentage}%`].filter(Boolean).join(" / ") || post.payment_method || "Contact seller",
  ownerName: author?.username || post.author_id,
  ownerAvatar: author?.avatarUrl || null,
  rating: null,
  tags: [post.post_category, post.post_role].filter(Boolean),
  listingUrl: href(`/marketplace?postId=${post.post_id}`),
});
const listingCardFromAsset = (asset, seller = null) => ({
  listingId: `asset:${asset.id}`,
  title: asset.title,
  summary: asset.shortDescription || asset.description?.slice(0, 260) || "No description provided.",
  category: asset.category || asset.assetType || "Asset",
  thumbnail: asset.thumbnailUrl || asset.watermarkUrl || null,
  priceRange: asset.priceUsd != null ? `$${asset.priceUsd}` : asset.priceVinTokens != null ? `${asset.priceVinTokens} VinTokens` : "Contact seller",
  ownerName: seller?.username || asset.sellerId,
  ownerAvatar: seller?.avatarUrl || null,
  rating: null,
  tags: asset.tags ?? [],
  listingUrl: href(`/marketplace/assets/${asset.id}`),
});
const authorDirectory = async (ids) => {
  const rows = ids.length ? await prisma.userIdentitySnapshot.findMany({ where: { userId: { in: [...new Set(ids)] } }, orderBy: { capturedAt: "desc" } }) : [];
  const map = new Map();
  for (const row of rows) if (!map.has(row.userId)) map.set(row.userId, { username: row.username, avatarUrl: row.avatarUrl });
  return map;
};
const publicPortfolioCards = async (input) => {
  const where = { isPublic: true, status: "Approved" };
  const rows = await prisma.portfolio.findMany({
    where: {
      ...where,
      ...(input.query ? { OR: [
        { title: { contains: input.query, mode: "insensitive" } },
        { bio: { contains: input.query, mode: "insensitive" } },
        { tagline: { contains: input.query, mode: "insensitive" } },
        { focusAreas: { hasSome: input.query.split(/\s+/).filter(Boolean) } },
        { primaryTools: { hasSome: input.query.split(/\s+/).filter(Boolean) } },
      ] } : {}),
      ...(input.availability ? { availability: { contains: input.availability, mode: "insensitive" } } : {}),
      ...(input.skills?.length ? { OR: [{ focusAreas: { hasSome: input.skills } }, { primaryTools: { hasSome: input.skills } }] } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  const users = await authorDirectory(rows.map((r) => r.discordId));
  return rows.map((p) => {
    const user = users.get(p.discordId);
    return {
      developerId: p.discordId,
      displayName: p.title || user?.username || p.discordId,
      avatarUrl: user?.avatarUrl || p.thumbnailUrl || null,
      skills: [...(p.focusAreas ?? []), ...(p.primaryTools ?? [])].slice(0, 10),
      rating: null,
      completedCases: null,
      responseTime: null,
      priceRange: p.rateCard || "Contact developer",
      portfolioPreview: p.tagline || p.bio?.slice(0, 260) || "Public VinDevs creator profile.",
      profileUrl: href(`/portfolios/${p.slug}`),
      trustSignals: ["Verified VinDevs session", p.availability ? `Availability: ${p.availability}` : "Protected case compatible"].filter(Boolean),
    };
  });
};

const listNotifications = async (userId, limit = 12, unreadOnly = false) => {
  const [items, unread] = await Promise.all([
    prisma.userNotification.findMany({
      where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: "desc" },
      take: clampInt(limit, 12, 1, 50),
    }).catch(() => []),
    prisma.userNotification.count({ where: { userId, readAt: null } }).catch(() => 0),
  ]);
  const notifications = items.map((item) => ({
    notificationId: item.id,
    title: item.title,
    description: item.body,
    entityType: item.metadata?.relatedEntityType ?? item.kind ?? "notification",
    entityId: item.metadata?.relatedEntityId ?? null,
    actionUrl: item.targetHref ?? null,
    read: Boolean(item.readAt),
    timestamp: item.createdAt,
  }));
  return { notifications, unread: Number(unread ?? 0) };
};
const createNotification = (input) => {
  const id = input.id ?? idFrom("notif");
  return prisma.userNotification.create({ data: {
    id,
    userId: input.userId,
    actorId: input.actorId ?? null,
    kind: input.kind,
    title: input.title.slice(0, 120),
    body: input.body.slice(0, 500),
    targetHref: input.targetHref ?? null,
    metadata: input.metadata ?? undefined,
    readAt: null,
    dmSentAt: null,
  } });
};

const registerTools = (server) => {
  const card = looseObject();
  server.tool("search", {
    title: "Search VinDevs",
    description: "Use this when searching VinDevs developers, listings, cases, or notifications.",
    inputSchema: objectOf({ query: scalar("string") }, ["query"]),
    outputSchema: objectOf({ results: arrayOf(card) }, ["results"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  }, {}, async (input, { auth }) => {
    const [developers, listingResult, cases] = await Promise.all([
      publicPortfolioCards({ query: input.query }),
      searchListingsInternal({ query: input.query, limit: 5 }),
      prisma.middlemanCase.findMany({ where: { OR: [{ requesterId: auth.userId }, { developerId: auth.userId }, { clientId: auth.userId }, { assignedMiddlemanId: auth.userId }] }, take: 5 }),
    ]);
    const results = [
      ...developers.slice(0, 5).map((d) => ({ id: `developer:${d.developerId}`, title: d.displayName, url: d.profileUrl })),
      ...listingResult.items.slice(0, 5).map((l) => ({ id: l.listingId, title: l.title, url: l.listingUrl })),
      ...cases.map((c) => ({ id: `case:${c.id}`, title: `Case ${c.id.slice(0, 8)}`, url: href(`/middleman/${c.id}`) })),
    ];
    return { structuredContent: { results }, content: [{ type: "text", text: `Found ${results.length} VinDevs results.` }] };
  });
  server.tool("fetch", {
    title: "Fetch VinDevs item",
    description: "Use this when fetching full details for a search result.",
    inputSchema: objectOf({ id: scalar("string") }, ["id"]),
    outputSchema: objectOf({ id: scalar("string"), title: scalar("string"), text: scalar("string"), url: scalar("string"), metadata: anySchema() }, ["id", "title", "text", "url"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  }, {}, async ({ id }, { auth }) => {
    if (id.startsWith("case:")) {
      const c = await requireCaseAccess(auth, id.slice(5));
      const text = `Status: ${c.status}. Payment: ${c.paymentStatus ?? "PENDING"}. Developer: ${c.developerId}. Client: ${c.clientId}.`;
      return { structuredContent: { id, title: `Case ${c.id}`, text, url: href(`/middleman/${c.id}`), metadata: { type: "case" } }, content: [{ type: "text", text }] };
    }
    if (id.startsWith("post:") || id.startsWith("asset:")) {
      const details = await getListingDetailsInternal(id);
      return { structuredContent: { id, title: details.title, text: details.description, url: details.listingUrl, metadata: { type: "listing" } }, content: [{ type: "text", text: details.description }] };
    }
    if (id.startsWith("developer:")) {
      const profile = (await publicPortfolioCards({})).find((d) => d.developerId === id.slice(10));
      if (!profile) throw new UserVisibleError("Developer not found.");
      return { structuredContent: { id, title: profile.displayName, text: profile.portfolioPreview, url: profile.profileUrl, metadata: { type: "developer" } }, content: [{ type: "text", text: profile.portfolioPreview }] };
    }
    throw new UserVisibleError("Unsupported fetch id.");
  });

  server.tool("search_developers", {
    title: "Search developers",
    description: "Use this when finding Roblox developers by skill, price, rating, availability, tags, portfolio, and trust score.",
    inputSchema: objectOf({ query: scalar("string"), category: scalar("string"), skills: arrayOf(scalar("string")), budgetMin: scalar("number"), budgetMax: scalar("number"), currency: scalar("string"), availability: scalar("string"), minRating: scalar("number"), sortBy: scalar("string"), page: scalar("number"), limit: scalar("number") }),
    outputSchema: objectOf({ developers: arrayOf(card), page: scalar("number"), limit: scalar("number"), total: scalar("number") }, ["developers", "page", "limit", "total"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("discovery", "Searching VinDevs developers...", "Developer matches ready."),
  }, {}, async (input) => {
    const page = pickPage(await publicPortfolioCards(input), input.page, input.limit);
    return { structuredContent: { view: "developers", developers: page.items, page: page.page, limit: page.limit, total: page.total }, content: [{ type: "text", text: `Found ${page.items.length} public developer profiles.` }] };
  });
  server.tool("search_listings", {
    title: "Search listings",
    description: "Use this when finding lightweight marketplace listing cards.",
    inputSchema: objectOf({ query: scalar("string"), category: scalar("string"), tags: arrayOf(scalar("string")), budgetMin: scalar("number"), budgetMax: scalar("number"), sortBy: scalar("string"), page: scalar("number"), limit: scalar("number") }),
    outputSchema: objectOf({ listings: arrayOf(card), page: scalar("number"), limit: scalar("number"), total: scalar("number") }, ["listings", "page", "limit", "total"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("discovery", "Searching the VinDevs marketplace...", "Listing matches ready."),
  }, {}, async (input) => {
    const page = await searchListingsInternal(input);
    return { structuredContent: { view: "listings", listings: page.items, page: page.page, limit: page.limit, total: page.total }, content: [{ type: "text", text: `Found ${page.items.length} marketplace listings.` }] };
  });
  server.tool("get_listing_details", {
    title: "Get listing details",
    description: "Use this after a user chooses one marketplace listing.",
    inputSchema: objectOf({ listingId: scalar("string") }, ["listingId"]),
    outputSchema: card,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("discovery", "Opening the listing...", "Listing ready."),
  }, {}, async ({ listingId }) => {
    const details = await getListingDetailsInternal(listingId);
    return { structuredContent: { view: "listings", listings: [details], listing: details, total: 1 }, content: [{ type: "text", text: `Fetched ${details.title}.` }] };
  });
  server.tool("generate_project_scope", {
    title: "Generate project scope",
    description: "Use this when turning a Roblox idea into a clean development scope.",
    inputSchema: objectOf({ projectIdea: scalar("string"), category: scalar("string"), budget: scalar("string"), deadline: scalar("string"), styleReferences: arrayOf(scalar("string")), requiredFeatures: arrayOf(scalar("string")), excludedFeatures: arrayOf(scalar("string")), targetPlatform: scalar("string"), notes: scalar("string") }, ["projectIdea"]),
    outputSchema: card,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("scope", "Scoping the project...", "Scope ready for review."),
  }, {}, async (input) => ({ structuredContent: { view: "scope", ...createScope(input) }, content: [{ type: "text", text: "Generated project scope." }] }));
  server.tool("estimate_project_budget", {
    title: "Estimate project budget",
    description: "Use this to estimate likely Roblox development budget and timeline.",
    inputSchema: objectOf({ projectType: scalar("string"), complexity: scalar("string"), features: arrayOf(scalar("string")), qualityLevel: scalar("string"), deadline: scalar("string"), requiredRoles: arrayOf(scalar("string")) }, ["projectType", "complexity"]),
    outputSchema: card,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("scope", "Estimating budget and timeline...", "Estimate ready."),
  }, {}, async (input) => {
    const estimate = estimateBudget(input);
    return {
      structuredContent: {
        view: "scope",
        projectTitle: `${input.projectType} budget estimate`,
        summary: estimate.complexityReasoning,
        estimatedBudgetRange: `$${estimate.lowEstimate} to $${estimate.highEstimate} (mid $${estimate.midEstimate})`,
        estimatedTimeline: estimate.estimatedTimeline,
        milestones: estimate.suggestedMilestones,
        ...estimate,
      },
      content: [{ type: "text", text: "Estimated budget and timeline." }],
    };
  });
  server.tool("suggest_milestones", {
    title: "Suggest milestones",
    description: "Use this to create milestone structure for a project.",
    inputSchema: objectOf({ scope: scalar("string"), totalBudget: scalar("string"), deadline: scalar("string"), projectType: scalar("string") }, ["scope"]),
    outputSchema: objectOf({ milestones: arrayOf(card) }, ["milestones"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("scope", "Structuring milestones...", "Milestone plan ready."),
  }, {}, async (input) => ({ structuredContent: { view: "scope", projectTitle: "Milestone plan", summary: input.scope, milestones: milestonePlan(input) }, content: [{ type: "text", text: "Suggested milestones." }] }));

  registerWriteTools(server);
  registerCommandCenterTool(server);
};

const registerWriteTools = (server) => {
  const card = looseObject();
  server.tool("create_offer_draft", {
    title: "Create offer draft",
    description: "Use this to create a persistent VinDevs offer draft. It never sends the offer.",
    inputSchema: objectOf({ recipientUserId: scalar("string"), listingId: scalar("string"), projectTitle: scalar("string"), scope: scalar("string"), budget: scalar("string"), deadline: scalar("string"), milestones: arrayOf(card), notes: scalar("string") }, ["recipientUserId", "projectTitle", "scope", "budget"]),
    outputSchema: card,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false },
    _meta: widgetToolMeta("draft", "Persisting the offer draft...", "Draft held for your review."),
  }, { write: true }, async (input, { auth }) => {
    const offerDraftId = idFrom("offerDraft");
    await prisma.aIOfferDraft.create({ data: { id: offerDraftId, offerDraftId, recipientUserId: input.recipientUserId, listingId: input.listingId, projectTitle: input.projectTitle, scope: input.scope, budget: input.budget, deadline: input.deadline, milestones: input.milestones ?? undefined, notes: input.notes, createdByUserId: auth.userId, createdVia: "MCP", sourceToolName: "create_offer_draft", status: "DRAFT", confirmationRequired: true, confirmationReceived: false } });
    return { structuredContent: { view: "draft", offerDraftId, preview: `${input.projectTitle}\nBudget: ${input.budget}\n${input.scope}`, warnings: ["Draft persisted only.", "send_offer requires explicit confirmation."], nextAction: "Review and call send_offer with confirmation." }, content: [{ type: "text", text: `Created persistent offer draft ${offerDraftId}. It was not sent.` }] };
  });
  server.tool("send_offer", {
    title: "Send offer",
    description: "Use this to send an existing offer draft after explicit confirmation.",
    inputSchema: objectOf({ offerDraftId: scalar("string"), confirmationText: scalar("string") }, ["offerDraftId", "confirmationText"]),
    outputSchema: card,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false },
  }, { write: true, confirmation: "CONFIRM SEND OFFER" }, async ({ offerDraftId }, { auth }) => {
    const draft = await prisma.aIOfferDraft.findFirst({ where: { offerDraftId, createdByUserId: auth.userId, status: "DRAFT" } });
    if (!draft) throw new UserVisibleError("Offer draft not found or already sent.");
    const offerId = idFrom("offer");
    await prisma.aIOffer.create({ data: { id: offerId, offerId, draftId: offerDraftId, senderUserId: auth.userId, recipientUserId: draft.recipientUserId, status: "SENT", createdVia: "MCP" } });
    await prisma.aIOfferDraft.update({ where: { offerDraftId }, data: { status: "SENT", confirmationReceived: true } });
    await createNotification({ userId: draft.recipientUserId, actorId: auth.userId, kind: "CASE_OFFER_RECEIVED", title: "Protected offer received", body: `${auth.displayName} sent an offer: ${draft.projectTitle}`, targetHref: href(`/middleman`), metadata: { relatedEntityType: "offer", relatedEntityId: offerId } });
    return { structuredContent: { offerId, status: "SENT", offerUrl: href(`/middleman?offer=${offerId}`) }, content: [{ type: "text", text: `Offer ${offerId} sent.` }] };
  });
  server.tool("create_case_from_offer", {
    title: "Create case from offer",
    description: "Use this after an accepted offer to create a real VinDevs middleman case.",
    inputSchema: objectOf({ offerId: scalar("string"), confirmationText: scalar("string") }, ["offerId", "confirmationText"]),
    outputSchema: card,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false },
  }, { write: true, confirmation: "CONFIRM CREATE CASE" }, async ({ offerId }, { auth }) => {
    const offer = await prisma.aIOffer.findFirst({ where: { offerId, status: "ACCEPTED" } });
    if (!offer) throw new UserVisibleError("Offer must be accepted before creating a case.");
    const draft = await prisma.aIOfferDraft.findFirst({ where: { offerDraftId: offer.draftId } });
    const created = await prisma.middlemanCase.create({ data: { guildId: process.env.VINDEVS_DEFAULT_GUILD_ID || auth.userId, requesterId: auth.userId, developerId: draft.recipientUserId, clientId: auth.userId, status: "PENDING_MIDDLEMAN", paymentStatus: "PENDING" } });
    await prisma.middlemanMessage.create({ data: { caseId: created.id, authorId: auth.userId, authorRole: "CLIENT", content: `Case created from accepted offer ${offerId}.\n\n${draft.projectTitle}\n${draft.scope}` } });
    await prisma.aIOffer.update({ where: { offerId }, data: { status: "CASE_CREATED", caseId: created.id } });
    return { structuredContent: { caseId: created.id, caseUrl: href(`/middleman/${created.id}`), status: created.status }, content: [{ type: "text", text: `Created case ${created.id}.` }] };
  });
  server.tool("get_my_cases", {
    title: "Get my cases",
    description: "Use this to fetch the authenticated user's real VinDevs middleman cases.",
    inputSchema: objectOf({ statusFilter: scalar("string"), waitingOnMeOnly: scalar("boolean"), page: scalar("number"), limit: scalar("number") }),
    outputSchema: objectOf({ cases: arrayOf(card), page: scalar("number"), limit: scalar("number"), total: scalar("number") }, ["cases", "page", "limit", "total"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("cases", "Fetching your protected cases...", "Case queue ready."),
  }, {}, async (input, { auth }) => {
    let rows = await prisma.middlemanCase.findMany({ where: auth.admin ? {} : { OR: [{ requesterId: auth.userId }, { developerId: auth.userId }, { clientId: auth.userId }, { assignedMiddlemanId: auth.userId }] }, orderBy: { updatedAt: "desc" }, take: 200 });
    if (input.statusFilter) rows = rows.filter((c) => String(c.status).toLowerCase().includes(input.statusFilter.toLowerCase()));
    if (input.waitingOnMeOnly) rows = rows.filter((c) => ["Awaiting middleman", "Payment required", "Review case"].includes(resolveCaseNextAction(c)));
    const page = pickPage(rows.map((c) => caseCard(c, auth.userId)), input.page, input.limit);
    return { structuredContent: { view: "cases", cases: page.items, page: page.page, limit: page.limit, total: page.total }, content: [{ type: "text", text: `Found ${page.items.length} cases.` }] };
  });
  server.tool("get_case_details", {
    title: "Get case details",
    description: "Use this to fetch a real accessible case overview.",
    inputSchema: objectOf({ caseId: scalar("string") }, ["caseId"]),
    outputSchema: card,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("case", "Opening the case workspace...", "Case workspace ready."),
  }, {}, async ({ caseId }, { auth }) => ({ structuredContent: { view: "case", ...(await caseDetails(auth, caseId)) }, content: [{ type: "text", text: `Fetched case ${caseId}.` }] }));
  server.tool("send_case_message", {
    title: "Send case message",
    description: "Use this to send a message inside a real case workspace.",
    inputSchema: objectOf({ caseId: scalar("string"), message: scalar("string"), attachments: arrayOf(card) }, ["caseId", "message"]),
    outputSchema: card,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false },
  }, { write: true }, async ({ caseId, message }, { auth }) => {
    const c = await requireCaseAccess(auth, caseId);
    const created = await prisma.middlemanMessage.create({ data: { caseId, authorId: auth.userId, authorRole: caseRole(c, auth.userId), content: message.slice(0, 4000) } });
    return { structuredContent: { messageId: created.id, timestamp: created.createdAt }, content: [{ type: "text", text: `Sent message ${created.id}.` }] };
  });
  server.tool("create_progress_update", {
    title: "Create progress update",
    description: "Use this to create a structured progress update as a case message.",
    inputSchema: objectOf({ caseId: scalar("string"), completed: arrayOf(scalar("string")), inProgress: arrayOf(scalar("string")), blockers: arrayOf(scalar("string")), nextSteps: arrayOf(scalar("string")) }, ["caseId"]),
    outputSchema: card,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false },
  }, { write: true }, async (input, { auth }) => {
    const formattedUpdate = [`Progress update`, `Completed: ${(input.completed ?? []).join(", ") || "None listed"}`, `In progress: ${(input.inProgress ?? []).join(", ") || "None listed"}`, `Blockers: ${(input.blockers ?? []).join(", ") || "None"}`, `Next: ${(input.nextSteps ?? []).join(", ") || "None listed"}`].join("\n");
    const c = await requireCaseAccess(auth, input.caseId);
    const created = await prisma.middlemanMessage.create({ data: { caseId: input.caseId, authorId: auth.userId, authorRole: caseRole(c, auth.userId), content: formattedUpdate } });
    return { structuredContent: { updateId: created.id, formattedUpdate, caseUrl: href(`/middleman/${input.caseId}`) }, content: [{ type: "text", text: `Created progress update ${created.id}.` }] };
  });
  registerContractDeliveryPaymentTools(server);
};

const registerContractDeliveryPaymentTools = (server) => {
  const card = looseObject();
  const WRITE_TOOL_WIDGETS = {
    draft_contract: widgetToolMeta("contract", "Drafting the protected contract...", "Contract draft ready for review."),
    submit_delivery: widgetToolMeta("delivery", "Recording the delivery...", "Delivery submitted for review."),
    request_payment: widgetToolMeta("payment", "Recording the payment request...", "Payment request pending."),
  };
  for (const [name, schema, confirmation, handler] of [
    ["add_user_to_case", objectOf({ caseId: scalar("string"), userId: scalar("string"), role: enumOf(["Observer", "Contributor", "Extra Developer", "Client Representative", "Investor"]), permissions: arrayOf(scalar("string")), reason: scalar("string"), confirmationText: scalar("string") }, ["caseId", "userId", "role", "reason", "confirmationText"]), "CONFIRM INVITE USER", async (input, { auth }) => {
      const invitationId = idFrom("caseInvite");
      await prisma.aICaseInvitation.create({ data: { id: invitationId, invitationId, caseId: input.caseId, userId: input.userId, role: input.role, permissions: input.permissions ?? [], reason: input.reason, invitedByUserId: auth.userId, status: "PENDING" } });
      await createNotification({ userId: input.userId, actorId: auth.userId, kind: "CASE_USER_ADDED", title: "Case invitation", body: `${auth.displayName} invited you to case ${input.caseId} as ${input.role}.`, targetHref: href(`/middleman/${input.caseId}`), metadata: { relatedEntityType: "case", relatedEntityId: input.caseId } });
      return { invitationId, status: "PENDING", caseUrl: href(`/middleman/${input.caseId}`) };
    }],
    ["draft_contract", objectOf({ caseId: scalar("string"), title: scalar("string"), scope: scalar("string"), includedItems: arrayOf(scalar("string")), excludedItems: arrayOf(scalar("string")), price: scalar("string"), currency: scalar("string"), deadline: scalar("string"), revisionAllowance: scalar("string"), milestones: arrayOf(card), ownershipTerms: scalar("string"), refundTerms: scalar("string"), deliveryRequirements: scalar("string") }, ["caseId", "title", "scope", "price", "currency", "deadline"]), null, async (input, { auth }) => {
      const contractDraftId = idFrom("contractDraft");
      await prisma.aIContract.create({ data: { id: contractDraftId, contractDraftId, contractId: contractDraftId, caseId: input.caseId, title: input.title, scope: input.scope, includedItems: input.includedItems ?? [], excludedItems: input.excludedItems ?? [], price: input.price, currency: input.currency, deadline: input.deadline, revisionAllowance: input.revisionAllowance, milestones: input.milestones ?? undefined, ownershipTerms: input.ownershipTerms, refundTerms: input.refundTerms, deliveryRequirements: input.deliveryRequirements, version: 1, status: "DRAFT", signatures: [], createdByUserId: auth.userId } });
      return { view: "contract", contractDraftId, title: input.title, scope: input.scope, price: input.price, currency: input.currency, deadline: input.deadline, milestones: input.milestones ?? [], contractVersion: 1, preview: `${input.title}\n${input.price} ${input.currency}\n${input.scope}`, missingFields: [], warnings: ["Draft only. sign_contract requires explicit confirmation."] };
    }],
    ["update_contract_draft", objectOf({ contractDraftId: scalar("string"), fieldsToUpdate: card }, ["contractDraftId", "fieldsToUpdate"]), null, async (input) => {
      const contract = await prisma.aIContract.findFirst({ where: { contractDraftId: input.contractDraftId, status: "DRAFT" } });
      if (!contract) throw new UserVisibleError("Contract draft not found.");
      const CONTRACT_UPDATABLE = ["title", "scope", "includedItems", "excludedItems", "price", "currency", "deadline", "revisionAllowance", "milestones", "ownershipTerms", "refundTerms", "deliveryRequirements"];
      const updates = Object.fromEntries(Object.entries(input.fieldsToUpdate).filter(([key]) => CONTRACT_UPDATABLE.includes(key)));
      await prisma.aIContract.update({ where: { contractDraftId: input.contractDraftId }, data: { ...updates, version: Number(contract.version ?? 1) + 1 } });
      return { updatedPreview: "Contract draft updated.", contractVersion: Number(contract.version ?? 1) + 1, warnings: ["Review all fields before signing."] };
    }],
    ["sign_contract", objectOf({ contractId: scalar("string"), typedSignature: scalar("string"), confirmationText: scalar("string") }, ["contractId", "typedSignature", "confirmationText"]), "CONFIRM SIGN CONTRACT", async (input, { auth }) => {
      const contract = await prisma.aIContract.findFirst({ where: { contractId: input.contractId } });
      if (!contract) throw new UserVisibleError("Contract not found.");
      const signature = { signerUserId: auth.userId, typedSignature: input.typedSignature, timestamp: new Date().toISOString() };
      const signatures = [...(Array.isArray(contract.signatures) ? contract.signatures : []), signature];
      await prisma.aIContract.update({ where: { contractId: input.contractId }, data: { status: "SIGNED_IN_PART", signatures } });
      return { signedStatus: "SIGNED", signer: auth.userId, timestamp: signature.timestamp, contractStatus: "SIGNED_IN_PART" };
    }],
    ["submit_delivery", objectOf({ caseId: scalar("string"), deliveryTitle: scalar("string"), description: scalar("string"), files: arrayOf(card), links: arrayOf(scalar("string")), milestoneId: scalar("string"), confirmationText: scalar("string") }, ["caseId", "deliveryTitle", "description", "confirmationText"]), "CONFIRM SUBMIT DELIVERY", async (input, { auth }) => {
      const deliveryId = idFrom("delivery");
      await prisma.aIDelivery.create({ data: { id: deliveryId, deliveryId, caseId: input.caseId, deliveryTitle: input.deliveryTitle, description: input.description, files: input.files ?? undefined, links: input.links ?? [], milestoneId: input.milestoneId, submittedByUserId: auth.userId, status: "PENDING_REVIEW" } });
      await prisma.middlemanMessage.create({ data: { caseId: input.caseId, authorId: auth.userId, authorRole: "DEVELOPER", content: `Delivery submitted: ${input.deliveryTitle}\n${input.description}\n${(input.links ?? []).join("\n")}` } });
      return { view: "delivery", deliveryId, deliveryTitle: input.deliveryTitle, description: input.description, files: input.files ?? [], links: input.links ?? [], status: "PENDING_REVIEW", reviewUrl: href(`/middleman/${input.caseId}`) };
    }],
    ["request_revision", objectOf({ caseId: scalar("string"), deliveryId: scalar("string"), revisionReason: scalar("string"), requestedChanges: arrayOf(scalar("string")) }, ["caseId", "deliveryId", "revisionReason", "requestedChanges"]), null, async (input, { auth }) => {
      const revisionId = idFrom("revision");
      await prisma.aIDeliveryRevision.create({ data: { id: revisionId, revisionId, caseId: input.caseId, deliveryId: input.deliveryId, revisionReason: input.revisionReason, requestedChanges: input.requestedChanges ?? [], requestedByUserId: auth.userId, status: "REQUESTED" } });
      await prisma.middlemanMessage.create({ data: { caseId: input.caseId, authorId: auth.userId, authorRole: "CLIENT", content: `Revision requested: ${input.revisionReason}\n${input.requestedChanges.join("\n")}` } });
      return { revisionId, status: "REQUESTED" };
    }],
    ["approve_delivery", objectOf({ caseId: scalar("string"), deliveryId: scalar("string"), confirmationText: scalar("string") }, ["caseId", "deliveryId", "confirmationText"]), "CONFIRM APPROVE DELIVERY", async (input, { auth }) => {
      await prisma.aIDelivery.updateMany({ where: { deliveryId: input.deliveryId, caseId: input.caseId }, data: { status: "APPROVED", approvedByUserId: auth.userId, approvedAt: new Date() } });
      await prisma.middlemanCase.update({ where: { id: input.caseId }, data: { status: "COMPLETED" } }).catch(() => null);
      return { approvalStatus: "APPROVED", timestamp: new Date(), nextPaymentAction: "Middleman/admin must confirm payment release separately." };
    }],
    ["request_payment", objectOf({ caseId: scalar("string"), amount: scalar("number"), currency: scalar("string"), reason: scalar("string"), milestoneId: scalar("string"), paymentMethod: scalar("string"), confirmationText: scalar("string") }, ["caseId", "amount", "currency", "reason", "paymentMethod", "confirmationText"]), "CONFIRM REQUEST PAYMENT", async (input, { auth }) => {
      const paymentRequestId = idFrom("paymentRequest");
      await prisma.aIPaymentRequest.create({ data: { id: paymentRequestId, paymentRequestId, caseId: input.caseId, amount: input.amount, currency: input.currency, reason: input.reason, milestoneId: input.milestoneId, paymentMethod: input.paymentMethod, requestedByUserId: auth.userId, status: "PENDING_PAYMENT" } });
      await prisma.middlemanCase.update({ where: { id: input.caseId }, data: { paymentMethod: input.paymentMethod, paymentStatus: "AWAITING_CLIENT_PAYMENT", paymentAmountUsd: input.currency.toUpperCase() === "USD" ? input.amount : undefined } });
      return { view: "payment", paymentRequestId, status: "PENDING_PAYMENT", caseId: input.caseId, dealValue: input.amount, paidAmount: 0, pendingAmount: input.amount, releasedAmount: 0, paymentMethod: input.paymentMethod, paymentStatus: "AWAITING_CLIENT_PAYMENT", nextAction: "Client funds the case", paymentUrl: null };
    }],
    ["request_robux_grant", objectOf({ caseId: scalar("string"), amountRobux: scalar("number"), robloxUserId: scalar("string"), gamepassId: scalar("string"), reason: scalar("string"), relatedDeliveryId: scalar("string"), confirmationText: scalar("string") }, ["caseId", "amountRobux", "robloxUserId", "reason", "confirmationText"]), "CONFIRM REQUEST ROBUX", async (input, { auth }) => {
      const robuxRequestId = idFrom("robuxRequest");
      await prisma.robuxGrantRequest.create({ data: { id: robuxRequestId, robuxRequestId, caseId: input.caseId, amountRobux: input.amountRobux, robloxUserId: input.robloxUserId, gamepassId: input.gamepassId, reason: input.reason, relatedDeliveryId: input.relatedDeliveryId, requestedByUserId: auth.userId, status: "PENDING_ADMIN_REVIEW" } });
      return { robuxRequestId, status: "Pending Admin Review", caseUrl: href(`/middleman/${input.caseId}`) };
    }],
    ["mark_notification_read", objectOf({ notificationId: scalar("string") }, ["notificationId"]), null, async (input, { auth }) => {
      await prisma.userNotification.updateMany({ where: { userId: auth.userId, id: input.notificationId }, data: { readAt: new Date() } });
      return { status: "READ" };
    }],
  ]) {
    server.tool(name, { title: name, description: `Use this for ${name}. Production-backed, permission checked, audited, and confirmation-gated when sensitive.`, inputSchema: schema, outputSchema: card, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false }, ...(WRITE_TOOL_WIDGETS[name] ? { _meta: WRITE_TOOL_WIDGETS[name] } : {}) }, { write: true, confirmation }, async (input, ctx) => ({ structuredContent: await handler(input, ctx), content: [{ type: "text", text: `${name} completed.` }] }));
  }

  for (const [name, schema, meta, handler] of [
    ["get_contract", objectOf({ contractId: scalar("string"), caseId: scalar("string") }), widgetToolMeta("contract", "Pulling up the contract...", "Contract ready for review."), async (input) => {
      const contract = await prisma.aIContract.findFirst({ where: input.contractId ? { contractId: input.contractId } : { caseId: input.caseId } });
      if (!contract) throw new UserVisibleError("Contract not found.");
      return { view: "contract", ...contract };
    }],
    ["get_payment_status", objectOf({ caseId: scalar("string") }, ["caseId"]), widgetToolMeta("payment", "Reading the payment ledger...", "Payment ledger ready."), async (input, { auth }) => {
      const c = await requireCaseAccess(auth, input.caseId);
      const paid = c.paymentStatus === "COMPLETED" || c.paymentStatus === "RELEASED" ? c.paymentAmountUsd ?? 0 : 0;
      return { view: "payment", caseId: input.caseId, dealValue: c.paymentAmountUsd ?? 0, paidAmount: paid, pendingAmount: Math.max(0, (c.paymentAmountUsd ?? 0) - paid), releasedAmount: c.paymentStatus === "RELEASED" ? c.paymentAmountUsd ?? 0 : 0, paymentMethod: c.paymentMethod, paymentStatus: c.paymentStatus ?? "PENDING", nextAction: resolveCaseNextAction(c) };
    }],
  ]) {
    server.tool(name, { title: name, description: `Use this for ${name}.`, inputSchema: schema, outputSchema: card, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true }, _meta: meta }, {}, async (input, ctx) => ({ structuredContent: await handler(input, ctx), content: [{ type: "text", text: `${name} fetched.` }] }));
  }

  for (const [name, schema, confirmation, handler] of [
    ["list_pending_robux_requests", objectOf({ page: scalar("number"), limit: scalar("number") }), null, async (input) => {
      const page = clampInt(input.page, 1, 1, 10_000);
      const limit = clampInt(input.limit, 20, 1, 50);
      const rows = await prisma.robuxGrantRequest.findMany({ where: { status: "PENDING_ADMIN_REVIEW" }, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit });
      return { requests: rows.map((r) => ({ requestId: r.robuxRequestId, caseId: r.caseId, developer: r.requestedByUserId, client: null, amountRobux: r.amountRobux, reason: r.reason, status: r.status, createdAt: r.createdAt })) };
    }],
    ["approve_robux_request", objectOf({ requestId: scalar("string"), adminNote: scalar("string"), confirmationText: scalar("string") }, ["requestId", "confirmationText"]), "CONFIRM APPROVE ROBUX", async (input) => {
      await prisma.robuxGrantRequest.updateMany({ where: { robuxRequestId: input.requestId, status: "PENDING_ADMIN_REVIEW" }, data: { status: "APPROVED", adminNote: input.adminNote ?? null, reviewedAt: new Date() } });
      return { status: "APPROVED", timestamp: new Date() };
    }],
    ["reject_robux_request", objectOf({ requestId: scalar("string"), rejectionReason: scalar("string"), confirmationText: scalar("string") }, ["requestId", "rejectionReason", "confirmationText"]), "CONFIRM REJECT ROBUX", async (input) => {
      await prisma.robuxGrantRequest.updateMany({ where: { robuxRequestId: input.requestId, status: "PENDING_ADMIN_REVIEW" }, data: { status: "REJECTED", rejectionReason: input.rejectionReason, reviewedAt: new Date() } });
      return { status: "REJECTED", timestamp: new Date() };
    }],
  ]) {
    server.tool(name, { title: name, description: `Admin-only Robux review tool: ${name}.`, inputSchema: schema, outputSchema: card, annotations: { readOnlyHint: !confirmation, destructiveHint: false, openWorldHint: false, idempotentHint: !confirmation } }, { write: Boolean(confirmation), admin: true, confirmation }, async (input, ctx) => ({ structuredContent: { ...(await handler(input, ctx)), auditLogId: ctx.auditLogId }, content: [{ type: "text", text: `${name} completed.` }] }));
  }
  server.tool("get_notifications", { title: "Get notifications", description: "Use this to fetch authenticated user notifications.", inputSchema: objectOf({ unreadOnly: scalar("boolean"), page: scalar("number"), limit: scalar("number") }), outputSchema: card, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true }, _meta: widgetToolMeta("notifications", "Fetching your notifications...", "Inbox ready.") }, {}, async (input, { auth }) => {
    const data = await listNotifications(auth.userId, input.limit, input.unreadOnly);
    return { structuredContent: { view: "notifications", ...data, page: 1, limit: input.limit ?? 12, total: data.notifications.length }, content: [{ type: "text", text: `Fetched ${data.notifications.length} notifications.` }] };
  });
};

const registerCommandCenterTool = (server) => {
  server.tool("open_command_center", {
    title: "VinDevs Command Center",
    description: "Use this when the user wants to open VinDevs, asks what the app can do, or no narrower workflow fits yet. Data tools render their own widgets; this is only the home view.",
    inputSchema: objectOf({ title: scalar("string"), subtitle: scalar("string") }),
    outputSchema: looseObject(),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: widgetToolMeta("command", "Opening the VinDevs deal desk...", "Command center ready."),
  }, {}, async (input) => ({
    structuredContent: { view: "command", ...input, safety: ["Authenticated", "Permission checked", "Audited writes", "Sensitive actions require confirmation"] },
    content: [{ type: "text", text: "Opened the VinDevs Command Center." }],
  }));
};

const searchListingsInternal = async (input = {}) => {
  const query = input.query?.trim();
  const postWhere = { post_status: "Approved", ...(input.category ? { post_category: input.category } : {}), ...(query ? { OR: [{ post_title: { contains: query, mode: "insensitive" } }, { post_description: { contains: query, mode: "insensitive" } }, { post_role: { contains: query, mode: "insensitive" } }] } : {}) };
  const assetWhere = { status: "APPROVED", ...(input.category ? { category: input.category } : {}), ...(query ? { OR: [{ title: { contains: query, mode: "insensitive" } }, { description: { contains: query, mode: "insensitive" } }, { tags: { hasSome: query.split(/\s+/).filter(Boolean) } }] } : {}) };
  const [posts, assets] = await Promise.all([
    prisma.marketplacePost.findMany({ where: postWhere, orderBy: { updatedAt: "desc" }, take: 100 }),
    prisma.assetListing.findMany({ where: assetWhere, orderBy: { updatedAt: "desc" }, take: 100 }).catch(() => []),
  ]);
  const users = await authorDirectory([...posts.map((p) => p.author_id), ...assets.map((a) => a.sellerId)]);
  const cards = [...posts.map((p) => listingCardFromPost(p, users.get(p.author_id))), ...assets.map((a) => listingCardFromAsset(a, users.get(a.sellerId)))];
  return pickPage(cards, input.page, input.limit);
};
const getListingDetailsInternal = async (listingId) => {
  if (listingId.startsWith("asset:")) {
    const id = listingId.slice(6);
    const asset = await prisma.assetListing.findUnique({ where: { id } });
    if (!asset || asset.status !== "APPROVED") throw new UserVisibleError("Asset listing not found.");
    const seller = (await authorDirectory([asset.sellerId])).get(asset.sellerId);
    return { ...listingCardFromAsset(asset, seller), description: asset.description, packages: [], deliveryTime: null, revisions: null, ownerProfile: { userId: asset.sellerId, displayName: seller?.username ?? asset.sellerId }, portfolioSamples: [], relatedReviews: [], ctaOptions: ["Draft scope", "Create offer draft", "Open listing"] };
  }
  const id = listingId.startsWith("post:") ? listingId.slice(5) : listingId;
  const post = await prisma.marketplacePost.findUnique({ where: { post_id: id } });
  if (!post || post.post_status !== "Approved") throw new UserVisibleError("Marketplace post not found.");
  const author = (await authorDirectory([post.author_id])).get(post.author_id);
  return { ...listingCardFromPost(post, author), description: post.post_description ?? "", packages: [], deliveryTime: null, revisions: null, ownerProfile: { userId: post.author_id, displayName: author?.username ?? post.author_id }, portfolioSamples: post.portfolioUrl ? [post.portfolioUrl] : [], relatedReviews: [], ctaOptions: ["Draft scope", "Create offer draft", "Open listing"] };
};
const caseDetails = async (auth, caseId) => {
  const c = await requireCaseAccess(auth, caseId);
  const [messages, files, contract] = await Promise.all([
    prisma.middlemanMessage.findMany({ where: { caseId }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.middlemanFile.findMany({ where: { caseId }, orderBy: { uploadedAt: "desc" }, take: 20 }),
    prisma.aIContract.findFirst({ where: { caseId } }).catch(() => null),
  ]);
  return {
    caseId: c.id,
    title: `Protected deal ${c.id.slice(0, 8)}`,
    status: c.status,
    participants: [{ role: "client", userId: c.clientId }, { role: "developer", userId: c.developerId }, c.assignedMiddlemanId ? { role: "middleman", userId: c.assignedMiddlemanId } : null].filter(Boolean),
    timeline: messages.map((m) => `${new Date(m.createdAt).toISOString()}: ${m.content.slice(0, 160)}`),
    contractSummary: contract ? `${contract.title}: ${contract.price} ${contract.currency}` : "No MCP contract attached.",
    paymentSummary: `${c.paymentStatus ?? "PENDING"}${c.paymentAmountUsd ? ` - $${c.paymentAmountUsd}` : ""}`,
    deliverySummary: `${files.length} uploaded file(s).`,
    nextAction: resolveCaseNextAction(c),
    permissions: { canMessage: true, canRequestPayment: [c.clientId, c.requesterId, c.developerId].includes(auth.userId), canApproveDelivery: c.clientId === auth.userId || auth.admin, admin: auth.admin },
    blockers: !c.assignedMiddlemanId ? ["Awaiting middleman assignment"] : [],
    risks: ["Keep payment and delivery actions inside VinDevs."],
  };
};
const createScope = (input) => {
  const included = input.requiredFeatures?.length ? input.requiredFeatures : ["core Roblox implementation", "testing handoff"];
  return {
    projectTitle: input.projectIdea.split(/\s+/).slice(0, 9).join(" ").replace(/[.?!]+$/, "") || "Roblox project",
    summary: `${input.projectIdea} Scoped for protected VinDevs milestones and reviewable delivery evidence.`,
    includedItems: included,
    excludedItems: input.excludedFeatures?.length ? input.excludedFeatures : ["off-platform payment", "unapproved asset reuse"],
    deliverables: ["Source files or place file", "Implementation notes", "Acceptance checklist", "Revision log"],
    milestones: milestonePlan({ scope: input.projectIdea, totalBudget: input.budget, deadline: input.deadline }),
    estimatedBudgetRange: input.budget || "$250-$900 depending on complexity",
    estimatedTimeline: input.deadline ? `Target deadline: ${input.deadline}` : "1-3 weeks",
    riskNotes: ["Confirm ownership before signing.", "Keep payments inside VinDevs.", "Robux requests require admin review."],
    recommendedDeveloperTypes: [input.category || "Roblox specialist", "QA-minded implementer"],
    suggestedContractTerms: ["No hidden signing", "Milestone evidence required", "Payment release after explicit approval"],
  };
};
const milestonePlan = (input) => [
  { title: "Scope lock", description: "Confirm deliverables and references.", expectedDeliverables: ["final scope", "risk list"], recommendedPaymentPercent: 20, dueDateSuggestion: "first 20% of timeline" },
  { title: "Production", description: "Build agreed work.", expectedDeliverables: [input.scope], recommendedPaymentPercent: 60, dueDateSuggestion: "middle 60% of timeline" },
  { title: "QA and handoff", description: "Resolve revisions and deliver final files.", expectedDeliverables: ["QA notes", "final files"], recommendedPaymentPercent: 20, dueDateSuggestion: input.deadline || "final 20% of timeline" },
];
const estimateBudget = (input) => {
  const featureCount = input.features?.length ?? 1;
  const complexity = String(input.complexity).toLowerCase();
  const base = complexity.includes("high") ? 900 : complexity.includes("medium") ? 450 : 180;
  const mid = base + featureCount * 90 + (input.requiredRoles?.length ?? 0) * 120;
  return { lowEstimate: Math.round(mid * 0.7), midEstimate: mid, highEstimate: Math.round(mid * 1.45), estimatedTimeline: input.deadline || `${Math.max(1, Math.ceil(featureCount / 2))}-${Math.max(2, featureCount + 2)} weeks`, complexityReasoning: `${input.projectType} with ${featureCount} feature(s) at ${input.complexity} complexity.`, suggestedMilestones: milestonePlan({ scope: (input.features ?? []).join(", "), deadline: input.deadline }) };
};

const createServerInstance = () => {
  const server = new VinDevsMcpServer();
  for (const [name, uri, kind, title, description] of [
    ["vindevs-command-center-widget", WIDGET_URIS.command, "command", "VinDevs Command Center", "Protected VinDevs command center."],
    ["vindevs-developer-search-widget", WIDGET_URIS.discovery, "discovery", "VinDevs Developer Search", "Developer and listing search widget."],
    ["vindevs-scope-builder-widget", WIDGET_URIS.scope, "scope", "VinDevs Scope Builder", "Project scope, milestones, risks, and contract terms widget."],
    ["vindevs-case-dashboard-widget", WIDGET_URIS.cases, "cases", "VinDevs Case Dashboard", "Case dashboard widget."],
    ["vindevs-case-workspace-widget", WIDGET_URIS.case, "case", "VinDevs Case Workspace", "Focused case progress and next-action widget."],
    ["vindevs-contract-review-widget", WIDGET_URIS.contract, "contract", "VinDevs Contract Review", "Contract review widget."],
    ["vindevs-payment-status-widget", WIDGET_URIS.payment, "payment", "VinDevs Payment Status", "Payment status widget."],
    ["vindevs-delivery-review-widget", WIDGET_URIS.delivery, "delivery", "VinDevs Delivery Review", "Delivery review widget."],
    ["vindevs-notifications-widget", WIDGET_URIS.notifications, "notifications", "VinDevs Notifications", "Notification triage widget."],
    ["vindevs-draft-review-widget", WIDGET_URIS.draft, "draft", "VinDevs Draft Review", "Offer and contract draft review widget."],
  ]) {
    server.resource(name, uri, async () => ({ contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: widgetFor(kind, title), _meta: { ui: { prefersBorder: true, domain: APP_DOMAIN, csp: { connectDomains: [APP_DOMAIN], resourceDomains: [APP_DOMAIN, ...FONT_DOMAINS] } }, "openai/widgetDescription": description, "openai/widgetPrefersBorder": true, "openai/widgetDomain": APP_DOMAIN, "openai/widgetCSP": { connect_domains: [APP_DOMAIN], resource_domains: [APP_DOMAIN, ...FONT_DOMAINS], redirect_domains: [APP_DOMAIN] } } }] }));
  }
  server.resource("Authenticated user", "vindevs://user/me", async ({ auth }) => ({ userId: auth.userId, displayName: auth.displayName, admin: auth.admin }));
  server.resource("Marketplace listings", "vindevs://marketplace/listings", async () => ({ listings: (await searchListingsInternal({ limit: 20 })).items }));
  server.resource("Listing details", "vindevs://marketplace/listings/{listingId}", async ({ vars }) => getListingDetailsInternal(vars.listingId));
  server.resource("Developer profile", "vindevs://developers/{developerId}", async ({ vars }) => (await publicPortfolioCards({})).find((d) => d.developerId === vars.developerId) ?? { error: "Developer not found" });
  server.resource("My cases", "vindevs://cases", async ({ auth }) => ({ cases: (await prisma.middlemanCase.findMany({ where: auth.admin ? {} : { OR: [{ requesterId: auth.userId }, { developerId: auth.userId }, { clientId: auth.userId }, { assignedMiddlemanId: auth.userId }] }, take: 50 })).map((c) => caseCard(c, auth.userId)) }));
  server.resource("Case details", "vindevs://cases/{caseId}", async ({ auth, vars }) => caseDetails(auth, vars.caseId));
  server.resource("Case contract", "vindevs://cases/{caseId}/contract", async ({ auth, vars }) => { await requireCaseAccess(auth, vars.caseId); return (await prisma.aIContract.findFirst({ where: { caseId: vars.caseId } })) ?? { error: "No contract found" }; });
  server.resource("Case timeline", "vindevs://cases/{caseId}/timeline", async ({ auth, vars }) => ({ timeline: (await caseDetails(auth, vars.caseId)).timeline }));
  server.resource("Case payments", "vindevs://cases/{caseId}/payments", async ({ auth, vars }) => ({ payment: (await caseDetails(auth, vars.caseId)).paymentSummary }));
  server.resource("Notifications", "vindevs://notifications", async ({ auth }) => listNotifications(auth.userId, 20));
  registerTools(server);
  registerPrompts(server);
  return server;
};
const registerPrompts = (server) => {
  const message = (text) => ({ messages: [{ role: "user", content: { type: "text", text } }] });
  server.prompt("find_roblox_developer", { title: "Find Roblox Developer", description: "Find Roblox Developer", args: { projectIdea: true, budget: false, deadline: false, style: false, requiredSkills: false } }, (a) => message(`Search VinDevs for developers/listings for: ${a.projectIdea}. Explain matches and offer scope/offer next steps.`));
  server.prompt("create_project_scope", { title: "Create Project Scope", description: "Create Project Scope", args: { idea: true, features: false, budget: false, deadline: false } }, (a) => message(`Call generate_project_scope for ${a.idea}; return deliverables, exclusions, milestones, and contract-ready summary.`));
  server.prompt("draft_protected_contract", { title: "Draft Protected Contract", description: "Draft Protected Contract", args: { caseOrScope: true, parties: false, price: false, deadline: false, revisions: false } }, (a) => message(`Draft a protected contract for ${a.caseOrScope}. Never call sign_contract without explicit confirmation.`));
  server.prompt("summarize_my_cases", { title: "Summarize My Cases", description: "Summarize My Cases", args: { waitingOnMeOnly: false } }, () => message("Call get_my_cases(waitingOnMeOnly=true), then summarize active cases, waiting actions, risks, and deadlines."));
  server.prompt("prepare_delivery_review", { title: "Prepare Delivery Review", description: "Prepare Delivery Review", args: { caseId: true, deliveryId: false } }, (a) => message(`Call get_case_details for ${a.caseId}; prepare an inspection checklist. Do not call approve_delivery without explicit confirmation.`));
};

const json = (res, status, payload, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(payload, null, 2));
};
const parseBody = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  if (String(req.headers["content-type"] ?? "").includes("application/json")) return JSON.parse(raw);
  return Object.fromEntries(new URLSearchParams(raw).entries());
};
const protectedResourceMetadata = (origin) => ({ resource: `${origin}${MCP_PATH}`, authorization_servers: [origin], scopes_supported: ALL_SCOPES, bearer_methods_supported: ["header"], resource_documentation: `${PUBLIC_BASE_URL}/help/vindevs-mcp` });
const authorizationServerMetadata = (origin) => ({ issuer: origin, authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/oauth/token`, registration_endpoint: `${origin}/oauth/register`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256", "plain"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ALL_SCOPES, service_documentation: `${PUBLIC_BASE_URL}/help/vindevs-mcp` });
/* OAuth pages share the widget's brand system: ink hue-205 canvas, ivory text,
   mint accent, gold for the write scope, Manrope/Sora, hairline structure. */
const escapeHtmlAttr = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const OAUTH_PAGE_STYLE = `
  :root{color-scheme:dark;--bg:oklch(15% 0.012 205);--bg-1:oklch(18.5% 0.014 205);--ink:oklch(96% 0.006 95);--muted:oklch(78% 0.011 200);--faint:oklch(62% 0.012 200);--line:oklch(100% 0 0 / 0.09);--line-2:oklch(100% 0 0 / 0.15);--mint:oklch(84% 0.128 174);--mint-ink:oklch(89% 0.085 174);--mint-bg:oklch(84% 0.128 174 / 0.11);--mint-line:oklch(84% 0.128 174 / 0.32);--gold-ink:oklch(87% 0.062 78);--gold-bg:oklch(80% 0.088 76 / 0.12);--gold-line:oklch(80% 0.088 76 / 0.32);--stop-ink:oklch(81% 0.11 24);--stop-bg:oklch(71% 0.16 24 / 0.12);--stop-line:oklch(71% 0.16 24 / 0.32)}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font-family:"Manrope","Segoe UI",system-ui,sans-serif;color:var(--ink);background:radial-gradient(90% 60% at 15% -10%,oklch(84% 0.128 174 / 0.06),transparent 58%),var(--bg);line-height:1.55;-webkit-font-smoothing:antialiased}
  main{width:min(520px,100%);border:1px solid var(--line-2);border-radius:16px;background:linear-gradient(180deg,oklch(100% 0 0 / 0.02),transparent 110px),var(--bg-1);box-shadow:0 22px 54px -30px oklch(0% 0 0 / 0.66);overflow:hidden}
  .rail{display:flex;align-items:center;gap:10px;padding:13px 20px;border-bottom:1px solid var(--line)}
  .mark{width:30px;height:30px;display:grid;place-items:center;border-radius:9px;border:1px solid var(--mint-line);background:var(--mint-bg);color:var(--mint-ink)}
  .mark svg{width:17px;height:17px;display:block}
  .rail b{font-family:"Sora","Manrope",sans-serif;font-size:0.92rem;letter-spacing:-0.01em}
  .rail span{color:var(--faint);font-size:0.8rem}
  .stage{padding:24px 20px}
  h1{margin:0;font-family:"Sora","Manrope",sans-serif;font-size:1.35rem;letter-spacing:-0.02em;line-height:1.15}
  .lede{margin:10px 0 0;color:var(--muted);font-size:0.9rem}
  .lede b{color:var(--ink)}
  .scopes{display:grid;gap:8px;margin:18px 0}
  .scope{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:center;font-size:0.83rem;color:var(--muted)}
  .scope code{font-family:"JetBrains Mono",ui-monospace,Menlo,monospace;font-size:0.72rem;padding:3px 9px;border-radius:999px;border:1px solid var(--line-2);background:oklch(100% 0 0 / 0.02)}
  .scope[data-tone="mint"] code{color:var(--mint-ink);border-color:var(--mint-line);background:var(--mint-bg)}
  .scope[data-tone="gold"] code{color:var(--gold-ink);border-color:var(--gold-line);background:var(--gold-bg)}
  .scope[data-tone="stop"] code{color:var(--stop-ink);border-color:var(--stop-line);background:var(--stop-bg)}
  .note{display:flex;gap:9px;align-items:flex-start;margin:0 0 18px;padding:12px 13px;border:1px solid var(--line);border-radius:11px;background:oklch(100% 0 0 / 0.014);color:var(--muted);font-size:0.8rem;line-height:1.45}
  .note svg{width:15px;height:15px;flex:0 0 auto;margin-top:2px;color:var(--mint)}
  button,.cta{display:flex;width:100%;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--mint-line);background:var(--mint-bg);color:var(--mint-ink);font:inherit;font-size:0.9rem;font-weight:700;cursor:pointer;text-decoration:none;transition:background 0.15s ease,transform 0.15s ease}
  button:hover,.cta:hover{background:oklch(84% 0.128 174 / 0.19)}
  button:active{transform:translateY(1px)}
  .foot{padding:11px 20px;border-top:1px solid var(--line);color:var(--faint);font-size:0.72rem}
`;
const OAUTH_MARK_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7.5 11.2 4.2a2 2 0 0 1 1.6 0L20 7.5v5.7c0 4.2-2.7 6.7-7.6 8.5a1.3 1.3 0 0 1-.8 0C6.7 19.9 4 17.4 4 13.2V7.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m8.6 12 2.4 2.4L15.6 9.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const oauthPage = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700&family=Sora:wght@600;700&family=JetBrains+Mono:wght@500&display=swap"><style>${OAUTH_PAGE_STYLE}</style></head><body><main><header class="rail"><span class="mark">${OAUTH_MARK_SVG}</span><b>VinDevs</b><span>/ Protected deal desk</span></header><section class="stage">${body}</section><footer class="foot">Permission-aware. Confirmation-gated. Audited.</footer></main></body></html>`;
const SCOPE_ROWS = {
  "ai:read": ["mint", "Browse and review your cases, contracts, and payments"],
  "ai:write": ["gold", "Create drafts; every sensitive action still needs your typed confirmation"],
  "ai:admin": ["stop", "Robux review tools, VinDevs administrators only"],
};
const loginRequiredPage = (origin, reqUrl) => oauthPage("Log in to VinDevs", `
  <h1>Log in to VinDevs first</h1>
  <p class="lede">ChatGPT is asking to connect to your VinDevs account, but this browser is not signed in yet. Log in, then you will come straight back here.</p>
  <div class="note">${OAUTH_MARK_SVG}<span>Nothing is shared with ChatGPT until you approve the connection on the next screen.</span></div>
  <a class="cta" href="${escapeHtmlAttr(href(`/login/start?redirectTo=${encodeURIComponent(`${origin}${reqUrl}`)}`))}">Continue to VinDevs login</a>`);
const approvalPage = (params, session) => oauthPage("Connect VinDevs to ChatGPT", `
  <h1>Connect VinDevs to ChatGPT</h1>
  <p class="lede">Signed in as <b>${escapeHtmlAttr(session.displayName)}</b>. ChatGPT will call VinDevs tools as your account with these permissions:</p>
  <div class="scopes">${String(params.scope ?? "ai:read").split(/\s+/).filter((scope) => SCOPE_ROWS[scope]).map((scope) => `<div class="scope" data-tone="${SCOPE_ROWS[scope][0]}"><code>${scope}</code><span>${SCOPE_ROWS[scope][1]}</span></div>`).join("")}</div>
  <div class="note">${OAUTH_MARK_SVG}<span>No offer is sent, contract signed, delivery approved, payment requested, or Robux granted without an explicit typed confirmation from you. Every write is audited.</span></div>
  <form method="post" action="/oauth/authorize">${Object.entries(params).map(([key, value]) => `<input type="hidden" name="${escapeHtmlAttr(key)}" value="${escapeHtmlAttr(value)}">`).join("")}<button type="submit">Authorize VinDevs for ChatGPT</button></form>`);
const requestedScopes = (scopeText) => String(scopeText ?? "ai:read ai:write").split(/\s+/).filter((s) => ALL_SCOPES.includes(s));
const validateRedirect = (redirectUri) => { try { return ["https:", "http:"].includes(new URL(redirectUri).protocol); } catch { return false; } };
const completeAuthorization = async (params, session, origin, res) => {
  if (!params.client_id || params.response_type !== "code" || !validateRedirect(params.redirect_uri)) return json(res, 400, { error: "invalid_request" });
  const scopes = scopeForSession(session, requestedScopes(params.scope));
  const code = tokenFrom("code");
  await prisma.aIOAuthCode.create({ data: { id: tokenHash(code), codeHash: tokenHash(code), clientId: params.client_id, redirectUri: params.redirect_uri, userId: session.userId, displayName: session.displayName, webSessionId: session.id, scopes, admin: isAdminSession(session), codeChallenge: params.code_challenge ?? null, codeChallengeMethod: params.code_challenge_method || "plain", resource: params.resource || origin, expiresAt: new Date(Date.now() + OAUTH_CODE_TTL_MS) } });
  const target = new URL(params.redirect_uri);
  target.searchParams.set("code", code);
  if (params.state) target.searchParams.set("state", params.state);
  res.writeHead(302, { location: target.toString(), "cache-control": "no-store" });
  res.end();
};
const handleOAuth = async (req, res, url) => {
  const origin = originFromHeaders(req.headers);
  /* Both root (RFC default) and path-inserted (/mcp-suffixed, RFC 9728/8414
     style) discovery URLs: ChatGPT's MCP client may compute either form. */
  if (req.method === "GET" && ["/.well-known/oauth-protected-resource", `/.well-known/oauth-protected-resource${MCP_PATH}`].includes(url.pathname)) return json(res, 200, protectedResourceMetadata(origin));
  if (req.method === "GET" && ["/.well-known/oauth-authorization-server", `/.well-known/oauth-authorization-server${MCP_PATH}`, "/oauth/.well-known/oauth-authorization-server", "/.well-known/openid-configuration", `/.well-known/openid-configuration${MCP_PATH}`].includes(url.pathname)) return json(res, 200, authorizationServerMetadata(origin));
  if (req.method === "POST" && url.pathname === "/oauth/register") {
    const input = await parseBody(req);
    const clientId = input.client_id || tokenFrom("client");
    await prisma.aIConnectedApp.upsert({ where: { clientId }, create: { id: clientId, clientId, metadata: input }, update: { metadata: input } });
    return json(res, 201, { client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), redirect_uris: input.redirect_uris ?? [], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
  }
  if (url.pathname === "/oauth/authorize" && (req.method === "GET" || req.method === "POST")) {
    const params = req.method === "GET" ? Object.fromEntries(url.searchParams.entries()) : await parseBody(req);
    const session = await restoreWebSessionFromHeaders(req.headers);
    if (!session) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(loginRequiredPage(origin, req.url));
    }
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(approvalPage(params, session));
    }
    return completeAuthorization(params, session, origin, res);
  }
  if (req.method === "POST" && url.pathname === "/oauth/token") {
    const input = await parseBody(req);
    if (input.grant_type === "refresh_token") {
      const refresh = await prisma.aIIntegrationRefreshToken.findFirst({ where: { tokenHash: tokenHash(input.refresh_token), revokedAt: null } });
      if (!refresh) return json(res, 400, { error: "invalid_grant" });
      const accessToken = tokenFrom("atk");
      await prisma.aIIntegrationToken.create({ data: { id: idFrom("token"), tokenHash: tokenHash(accessToken), ...refresh.grant, expiresAt: new Date(Date.now() + OAUTH_TOKEN_TTL_SECONDS * 1000), revokedAt: null } });
      return json(res, 200, { access_token: accessToken, token_type: "Bearer", expires_in: OAUTH_TOKEN_TTL_SECONDS, scope: refresh.grant.scopes.join(" ") });
    }
    const code = await prisma.aIOAuthCode.findFirst({ where: { codeHash: tokenHash(input.code), consumedAt: null, expiresAt: { gt: new Date() } } });
    if (!code || input.redirect_uri !== code.redirectUri) return json(res, 400, { error: "invalid_grant" });
    if (code.codeChallenge) {
      const expected = code.codeChallengeMethod === "S256" ? createHash("sha256").update(input.code_verifier ?? "").digest("base64url") : input.code_verifier;
      if (expected !== code.codeChallenge) return json(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed." });
    }
    await prisma.aIOAuthCode.update({ where: { id: code.id }, data: { consumedAt: new Date(), expiresAt: new Date(0) } });
    const accessToken = tokenFrom("atk");
    const refreshToken = tokenFrom("rtk");
    const grant = { userId: code.userId, displayName: code.displayName, webSessionId: code.webSessionId, clientId: code.clientId, scopes: code.scopes, admin: code.admin === true, resource: input.resource || code.resource };
    await Promise.all([
      prisma.aIIntegrationToken.create({ data: { id: idFrom("token"), tokenHash: tokenHash(accessToken), ...grant, expiresAt: new Date(Date.now() + OAUTH_TOKEN_TTL_SECONDS * 1000), revokedAt: null } }),
      prisma.aIIntegrationRefreshToken.create({ data: { id: idFrom("refresh"), tokenHash: tokenHash(refreshToken), grant, revokedAt: null } }),
    ]);
    return json(res, 200, { access_token: accessToken, token_type: "Bearer", expires_in: OAUTH_TOKEN_TTL_SECONDS, refresh_token: refreshToken, scope: code.scopes.join(" ") });
  }
  return false;
};

const sendCors = (res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
};
/* Exported so the main VinDevs app can mount these routes on its own Express
   server (same origin as the vindevs_session cookie). Handles /mcp, OAuth,
   and the .well-known discovery endpoints; anything else 404s. */
export const VINDEVS_MCP_HTTP_PATHS = [
  MCP_PATH,
  "/oauth/register",
  "/oauth/authorize",
  "/oauth/token",
  "/.well-known/oauth-protected-resource",
  `/.well-known/oauth-protected-resource${MCP_PATH}`,
  "/.well-known/oauth-authorization-server",
  `/.well-known/oauth-authorization-server${MCP_PATH}`,
  "/oauth/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
  `/.well-known/openid-configuration${MCP_PATH}`,
];
export const vindevsMcpHttpHandler = async (req, res) => {
  if (!req.url) return res.writeHead(400).end("Missing URL");
  const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS", "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id", "Access-Control-Expose-Headers": "Mcp-Session-Id" });
    return res.end();
  }
  const oauthHandled = await handleOAuth(req, res, url);
  if (oauthHandled !== false) return;
  if (req.method === "GET" && url.pathname === "/") return res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(`VinDevs MCP server: ${originFromHeaders(req.headers)}${MCP_PATH}`);
  if (req.method === "GET" && url.pathname === "/preview") return res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(previewHtml(url.searchParams.get("view") ?? "command"));
  if (url.pathname === MCP_PATH && req.method === "GET") return json(res, 200, { name: "vindevs-protected-command-center", mcpPath: MCP_PATH });
  if (url.pathname === MCP_PATH && req.method === "DELETE") return res.writeHead(204).end();
  if (url.pathname === MCP_PATH && req.method === "POST") {
    sendCors(res);
    const server = createServerInstance();
    try {
      const body = await parseBody(req);
      const extra = { requestInfo: { headers: req.headers }, sessionId: getHeader(req.headers, "mcp-session-id") ?? null };
      const handleOne = async (message) => {
        try {
          const result = await server.handleRpc(message, extra);
          return result === null ? null : { jsonrpc: "2.0", id: message.id, result };
        } catch (error) {
          return { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } };
        }
      };
      const output = Array.isArray(body) ? (await Promise.all(body.map(handleOne))).filter(Boolean) : await handleOne(body);
      if (!output) return res.writeHead(204).end();
      return json(res, 200, output);
    } catch (error) {
      console.error("MCP request failed:", error);
      return json(res, 500, { error: "internal_server_error" });
    }
  }
  res.writeHead(404).end("Not Found");
};

const runningStandalone = process.argv[1]
  ? import.meta.url === pathToFileURL(process.argv[1]).href
  : false;
if (runningStandalone) {
  createServer(vindevsMcpHttpHandler).listen(PORT, () => {
    console.log(`VinDevs MCP server listening on http://localhost:${PORT}${MCP_PATH}`);
    console.log("OAuth login requires a valid VinDevs web session cookie.");
  });
}
