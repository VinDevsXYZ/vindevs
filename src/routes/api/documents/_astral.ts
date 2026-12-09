import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    callAiJson,
    callAiText,
    callAiWithTools,
    hasAiTextProvider,
    hasAiToolProvider,
    type AiToolSpec,
} from "@/services/AiAssistService";
import { AstralMcpService } from "@/services/AstralMcpService";
import { escapeHtml } from "@/utils/render";

// When the user has connected MCP servers, let their tools inform an "ask"
// answer via an OpenRouter tool-calling loop. Returns null on any miss so the
// caller falls straight back to the normal single-shot answer.
const answerWithMcpTools = async (
    userId: string,
    prompt: string,
    contextKey: string
): Promise<string | null> => {
    if (!hasAiToolProvider()) return null;
    const servers = await AstralMcpService.getEnabledToolsForOwner(userId).catch(
        () => []
    );
    if (!servers.length) return null;

    const specs: AiToolSpec[] = [];
    const lookup = new Map<string, { serverId: string; toolName: string }>();
    const sanitize = (s: string) =>
        s.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
    servers.forEach((srv, si) => {
        srv.tools.forEach((tool) => {
            if (specs.length >= 40) return; // keep the tool list model-friendly
            const exposed = `mcp_${si}_${sanitize(tool.name)}`.slice(0, 60);
            if (lookup.has(exposed)) return;
            lookup.set(exposed, {
                serverId: srv.serverId,
                toolName: tool.name,
            });
            specs.push({
                type: "function",
                function: {
                    name: exposed,
                    description: `[${srv.name}] ${
                        tool.description || tool.name
                    }`.slice(0, 300),
                    parameters:
                        tool.inputSchema &&
                        typeof tool.inputSchema === "object"
                            ? tool.inputSchema
                            : { type: "object", properties: {} },
                },
            });
        });
    });
    if (!specs.length) return null;

    const system =
        "You are Astral, a writing assistant inside a document editor. " +
        "You have access to the user's connected tools, call them when they " +
        "help answer the request, then reply concisely in plain prose.";
    return callAiWithTools(
        system,
        prompt,
        specs,
        async (name, args) => {
            const target = lookup.get(name);
            if (!target) return `Unknown tool: ${name}`;
            return AstralMcpService.callTool(
                userId,
                target.serverId,
                target.toolName,
                args
            );
        },
        contextKey,
        4,
        { workload: "doc_assist", userId }
    ).catch(() => null);
};

/** Astral in-document assistant, shared by the workspace editor
 *  (/api/workspaces/documents/ai) and the staff Documents product
 *  (/api/documents/ai). All generation happens server-side through
 *  AiAssistService (single-shot, non-streaming, nullable by design).
 *  Callers plug in their own access gate + title lookup. */

const TEXT_MAX = 24_000;
const SELECTION_MAX = 4_000;
const PROMPT_MAX = 2_000;
const TASKS_MAX = 12;
const TASK_TITLE_MAX = 200;
const SECTIONS_MAX = 12;

const ACTIONS = new Set([
    "continue",
    "improve",
    "summarize",
    "tasks",
    "outline",
    "ask",
]);

// In-memory per-user limiter: 8 requests per rolling minute across BOTH
// products (AI calls are globally serialized in AiAssistService, so this
// also protects the queue).
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 8;
const recentCalls = new Map<string, number[]>();

const isRateLimited = (userId: string) => {
    const now = Date.now();
    const stamps = (recentCalls.get(userId) ?? []).filter(
        (t) => now - t < RATE_WINDOW_MS
    );
    if (stamps.length >= RATE_MAX) {
        recentCalls.set(userId, stamps);
        return true;
    }
    stamps.push(now);
    recentCalls.set(userId, stamps);
    if (recentCalls.size > 2000) {
        for (const [key, list] of recentCalls) {
            if (list.every((t) => now - t >= RATE_WINDOW_MS)) {
                recentCalls.delete(key);
            }
        }
    }
    return false;
};

const cleanLine = (value: unknown, max: number) =>
    typeof value === "string"
        ? value.replace(/\s+/g, " ").trim().slice(0, max)
        : "";

const buildContext = (title: string, text: string) =>
    `Document title: ${title || "Untitled document"}\n\nDocument content:\n${text || "(the document is empty)"}`;

const buildPrompt = (options: {
    action: string;
    title: string;
    text: string;
    selection: string;
    question: string;
}) => {
    const context = buildContext(options.title, options.text);
    switch (options.action) {
        case "continue":
            return [
                "You are Astral, a writing assistant working inside a document editor.",
                "Continue writing the document below from where it ends. Match its tone, voice, and formatting.",
                "Return ONLY the continuation as plain text paragraphs. No preamble, no labels, no quotation marks around the answer.",
                "",
                context,
                options.selection
                    ? `\nContinue from the end of this passage:\n${options.selection}`
                    : "",
            ].join("\n");
        case "improve":
            return [
                "You are Astral, a writing assistant working inside a document editor.",
                "Rewrite the selected passage so it is clearer and tighter while keeping its meaning and tone.",
                "Return ONLY the rewritten passage as plain text. No preamble, no explanations.",
                "",
                context,
                `\nSelected passage to rewrite:\n${options.selection || options.text}`,
            ].join("\n");
        case "summarize":
            return [
                "You are Astral, a writing assistant working inside a document editor.",
                "Summarize the document below in 3 to 6 short sentences.",
                "Return ONLY the summary as plain text. No preamble, no headings.",
                "",
                context,
            ].join("\n");
        case "ask":
            return [
                "You are Astral, a writing assistant working inside a document editor.",
                "Answer the question using only the document below. If the document does not contain the answer, say so in one sentence.",
                "Return ONLY the answer as plain text. No preamble.",
                "",
                context,
                `\nQuestion: ${options.question}`,
            ].join("\n");
        case "tasks":
            return [
                "You are Astral, a writing assistant working inside a document editor.",
                "Extract the concrete, actionable tasks from the document below.",
                `Respond with JSON of exactly this shape: {"tasks":[{"title":"..."}]}. At most ${TASKS_MAX} tasks, each title under ${TASK_TITLE_MAX} characters, imperative phrasing.`,
                "Return ONLY the JSON object. No preamble, no code fences.",
                "",
                context,
            ].join("\n");
        case "outline":
            return [
                "You are Astral, a writing assistant working inside a document editor.",
                "Turn the document below into a structured plan.",
                `Respond with JSON of exactly this shape: {"sections":[{"heading":"...","summary":"..."}]}. At most ${SECTIONS_MAX} sections; each heading under 120 characters, each summary one or two sentences.`,
                "Return ONLY the JSON object. No preamble, no code fences.",
                "",
                context,
            ].join("\n");
        default:
            return context;
    }
};

const coerceTasks = (raw: Record<string, unknown> | null): string[] | null => {
    if (!raw || !Array.isArray(raw.tasks)) return null;
    const titles: string[] = [];
    for (const entry of raw.tasks) {
        if (titles.length >= TASKS_MAX) break;
        const title =
            typeof entry === "string"
                ? cleanLine(entry, TASK_TITLE_MAX)
                : cleanLine(
                      (entry as { title?: unknown } | null)?.title,
                      TASK_TITLE_MAX
                  );
        if (title) titles.push(title);
    }
    return titles.length ? titles : null;
};

const coerceSections = (
    raw: Record<string, unknown> | null
): Array<{ heading: string; summary: string }> | null => {
    if (!raw || !Array.isArray(raw.sections)) return null;
    const sections: Array<{ heading: string; summary: string }> = [];
    for (const entry of raw.sections) {
        if (sections.length >= SECTIONS_MAX) break;
        if (!entry || typeof entry !== "object") continue;
        const heading = cleanLine((entry as { heading?: unknown }).heading, 120);
        const summary = cleanLine(
            (entry as { summary?: unknown }).summary,
            600
        );
        if (!heading) continue;
        sections.push({ heading, summary });
    }
    return sections.length ? sections : null;
};

export async function handleDocAstral(
    req: Request,
    res: Response,
    options: {
        /** Look up the document title for prompt context. Return "" when the
         *  doc is missing or not readable by this user, never throw. */
        resolveTitle: (docId: string, userId: string) => Promise<string>;
        /** Extra product-level gate on top of the session check. */
        authorize?: (userId: string) => Promise<boolean>;
    }
) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    if (options.authorize && !(await options.authorize(session.user.id))) {
        return res
            .status(403)
            .json({ success: false, error: "Access required." });
    }

    const action =
        typeof req.body?.action === "string" ? req.body.action : "";
    if (!ACTIONS.has(action)) {
        return res
            .status(400)
            .json({ success: false, error: "Unknown action." });
    }
    const text =
        typeof req.body?.text === "string"
            ? req.body.text.slice(0, TEXT_MAX)
            : "";
    const selection =
        typeof req.body?.selection === "string"
            ? req.body.selection.slice(0, SELECTION_MAX)
            : "";
    const question =
        typeof req.body?.prompt === "string"
            ? req.body.prompt.slice(0, PROMPT_MAX).trim()
            : "";
    // VinDB ids can contain spaces, never trim.
    const docId = typeof req.body?.docId === "string" ? req.body.docId : "";

    if (action === "ask" && !question) {
        return res
            .status(400)
            .json({ success: false, error: "Ask needs a question." });
    }

    if (isRateLimited(session.user.id)) {
        return res.status(429).json({
            success: false,
            error: "Slow down. Astral is already working.",
        });
    }

    if (!hasAiTextProvider()) {
        return res.status(503).json({
            success: false,
            error: "No AI provider configured.",
            reason: "not_configured",
        });
    }

    let title = "";
    if (docId) {
        title = await options
            .resolveTitle(docId, session.user.id)
            .catch(() => "");
    }

    const contextKey = `doc-assist:${session.user.id}`;
    const prompt = buildPrompt({ action, title, text, selection, question });

    try {
        if (action === "tasks" || action === "outline") {
            // Free-tier models flake; retry the JSON call once (repo pattern).
            const request = () =>
                callAiJson(prompt, contextKey, {
                    workload: "doc_assist",
                    userId: session.user.id,
                });
            if (action === "tasks") {
                let tasks = coerceTasks(await request());
                if (!tasks) tasks = coerceTasks(await request());
                if (!tasks) {
                    return res.status(502).json({
                        success: false,
                        error: "Astral could not answer. Try again.",
                        reason: "ai_failed",
                    });
                }
                return res.json({
                    success: true,
                    kind: "blocks",
                    blocks: tasks.map((taskTitle) => ({
                        type: "todo",
                        // Engine wraps todo html in its own checkbox row, so
                        // html here is the inner label text only (no ul/li).
                        html: escapeHtml(taskTitle),
                        meta: { checked: false, status: "todo", ai: true },
                    })),
                });
            }
            let sections = coerceSections(await request());
            if (!sections) sections = coerceSections(await request());
            if (!sections) {
                return res.status(502).json({
                    success: false,
                    error: "Astral could not answer. Try again.",
                    reason: "ai_failed",
                });
            }
            const blocks: Array<{
                type: string;
                html: string;
                meta: Record<string, unknown>;
            }> = [];
            for (const section of sections) {
                blocks.push({
                    type: "heading",
                    // Engine builds the h1/h2/h3 wrapper from meta.level, so
                    // heading html is the inner text only.
                    html: escapeHtml(section.heading),
                    meta: { level: 2, ai: true },
                });
                if (section.summary) {
                    blocks.push({
                        type: "text",
                        html: `<p>${escapeHtml(section.summary)}</p>`,
                        meta: { ai: true },
                    });
                }
            }
            return res.json({ success: true, kind: "blocks", blocks });
        }

        // "ask" can lean on the user's connected MCP tools; every other action
        // is pure text generation. Tool answers fall back to the plain answer.
        let answer: string | null = null;
        if (action === "ask") {
            answer = await answerWithMcpTools(
                session.user.id,
                prompt,
                `${contextKey}:mcp`
            );
        }
        if (!answer) {
            answer = await callAiText(prompt, contextKey, {
                workload: "doc_assist",
                userId: session.user.id,
            }).catch(() => null);
        }
        if (!answer) {
            return res.status(502).json({
                success: false,
                error: "Astral could not answer. Try again.",
                reason: "ai_failed",
            });
        }
        return res.json({ success: true, kind: "text", text: answer });
    } catch (error) {
        console.error("Document AI action failed:", error);
        return res.status(502).json({
            success: false,
            error: "Astral could not answer. Try again.",
            reason: "ai_failed",
        });
    }
}
