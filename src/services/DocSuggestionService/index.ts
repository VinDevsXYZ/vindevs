import { Prisma } from "@/utils/prisma";
import { escapeHtml } from "@/utils/render";
import { stripToPlainText } from "@/utils/htmlSanitizer";
import { callAiJson, hasAiTextProvider } from "@/services/AiAssistService";
import {
    applyLivingPatch,
    LIVING_STATUS_KEYS,
    type LivingActor,
    type LivingEnvelope,
    type LivingStatus,
} from "@/services/WorkspaceDocService/living";
import type { WorkspaceDocumentRecord } from "@/services/WorkspaceDocService";

/** Living Documents, the human-approved suggestion bridge.
 *
 *  The analyze step reads a document, asks the configured AI provider for
 *  structure (status/roles/dependencies/references/decisions/tasks/
 *  milestones), and persists each finding as a PENDING DocSuggestion row.
 *  Nothing is applied until a human approves it:
 *    - envelope kinds mutate livingJson server-side on approval;
 *    - create_task / create_milestone run through the SAME services and
 *      stage gates as manual creation (dealActionBlockReason etc.);
 *    - add_blocks returns server-built escaped blocks for the client editor
 *      to insert (the world payload is client-authoritative).
 *
 *  The platform works fully without AI: no provider -> analyze returns
 *  not_configured and every UI entry point stays hidden or disabled.
 */

export const SUGGESTION_KINDS = [
    "set_status",
    "add_roles",
    "add_dependencies",
    "add_references",
    "add_decision",
    "add_blocks",
    "create_task",
    "create_milestone",
] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

export type DocSuggestionRecord = NonNullable<
    Awaited<ReturnType<typeof Prisma.docSuggestion.findFirst>>
>;

const DETAIL_MAX = 500;
const TITLE_MAX = 160;
const ANALYZE_TEXT_MAX = 24_000;

export type SerializedDocSuggestion = {
    id: string;
    docId: string;
    kind: string;
    title: string;
    detail: string | null;
    status: string;
    payload: Record<string, unknown> | null;
    createdAt: string;
};

export const serializeDocSuggestion = (
    row: DocSuggestionRecord
): SerializedDocSuggestion => {
    let payload: Record<string, unknown> | null = null;
    if (row.payloadJson) {
        try {
            const parsed = JSON.parse(row.payloadJson);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                payload = parsed as Record<string, unknown>;
            }
        } catch {
            payload = null;
        }
    }
    return {
        id: row.id,
        docId: row.docId,
        kind: row.kind,
        title: row.title,
        detail: row.detail ?? null,
        status: row.status,
        payload,
        createdAt: new Date(row.createdAt).toISOString(),
    };
};

export const listDocSuggestions = async (
    docId: string,
    options?: { statuses?: string[] }
) => {
    const rows = (await Prisma.docSuggestion.findMany({
        where: { docId },
        orderBy: { createdAt: "asc" },
    })) as DocSuggestionRecord[];
    const statuses = options?.statuses ?? ["pending"];
    return rows.filter((row) => statuses.includes(row.status)).slice(0, 60);
};

/* ---- Analysis ------------------------------------------------------------- */

const clampText = (value: unknown, max: number) =>
    typeof value === "string"
        ? value.replace(/\s+/g, " ").trim().slice(0, max)
        : "";

const asArray = (value: unknown): unknown[] =>
    Array.isArray(value) ? value : [];

const buildAnalysisPrompt = (doc: {
    title: string;
    docType: string | null;
    text: string;
    hasWorkspace: boolean;
}) => {
    const lines = [
        "You are Astral, an assistant that extracts OPTIONAL structure from a project document. Analyze the document and propose structure a human can approve or dismiss. Never invent facts that are not grounded in the text.",
        "",
        'Respond with ONLY a JSON object of this exact shape (all fields optional, omit anything you are not confident about):',
        "{",
        '  "status": "draft|in_review|approved|deprecated",',
        '  "roles": [{"label": "Role name", "note": "why this role is involved"}],',
        '  "dependencies": [{"rel": "depends_on|supersedes|replaces|blocks", "label": "short description of the other work"}],',
        '  "references": [{"kind": "github|figma|discord|url", "label": "link label", "href": "https://..."}],',
        '  "decisions": [{"title": "decision recorded in the text", "detail": "context and tradeoffs"}],',
        doc.hasWorkspace
            ? '  "tasks": [{"title": "actionable task", "description": "what done looks like"}],'
            : "",
        doc.hasWorkspace
            ? '  "milestones": [{"title": "milestone", "description": "scope of the milestone"}],'
            : "",
        "}",
        "",
        "Rules:",
        "- Extract only what the document actually states or strongly implies.",
        "- roles: distinct responsibilities mentioned (max 3).",
        "- dependencies: other systems/documents/features this work depends on, supersedes, replaces, or blocks (max 5).",
        "- references: only URLs that literally appear in the text (max 5).",
        "- decisions: choices the document records as made, with their why (max 3).",
        doc.hasWorkspace
            ? "- tasks: concrete work items a team could pick up (max 6). milestones: larger checkpoints (max 2). Never include money amounts."
            : "- Do not include tasks or milestones.",
        "",
        `Document title: ${doc.title}`,
        doc.docType ? `Document type: ${doc.docType}` : "",
        "Document text:",
        '"""',
        doc.text,
        '"""',
    ];
    return lines.filter(Boolean).join("\n");
};

type PendingSeed = {
    kind: SuggestionKind;
    title: string;
    detail: string | null;
    payload: Record<string, unknown> | null;
};

const coerceAnalysis = (
    raw: Record<string, unknown>,
    options: { hasWorkspace: boolean; currentStatus: LivingStatus | null }
): PendingSeed[] => {
    const seeds: PendingSeed[] = [];

    const status = clampText(raw.status, 24);
    if (
        status &&
        status !== "archived" &&
        (LIVING_STATUS_KEYS as readonly string[]).includes(status) &&
        status !== options.currentStatus
    ) {
        seeds.push({
            kind: "set_status",
            title: `Set status to ${status.replace("_", " ")}`,
            detail: null,
            payload: { status },
        });
    }

    const roles = asArray(raw.roles)
        .map((entry) => {
            const r = (entry ?? {}) as Record<string, unknown>;
            const label = clampText(r.label, 60);
            if (!label) return null;
            const note = clampText(r.note, 200);
            return note ? { label, note } : { label };
        })
        .filter(Boolean)
        .slice(0, 3) as Array<{ label: string; note?: string }>;
    if (roles.length) {
        seeds.push({
            kind: "add_roles",
            title: `Add ${roles.length} role${roles.length === 1 ? "" : "s"}: ${roles
                .map((r) => r.label)
                .join(", ")}`.slice(0, TITLE_MAX),
            detail: roles
                .map((r) => (r.note ? `${r.label}, ${r.note}` : r.label))
                .join(" - ")
                .slice(0, DETAIL_MAX),
            payload: { roles },
        });
    }

    const dependencies = asArray(raw.dependencies)
        .map((entry) => {
            const d = (entry ?? {}) as Record<string, unknown>;
            const label = clampText(d.label, 120);
            const rel = clampText(d.rel, 24);
            if (!label) return null;
            const validRel = [
                "depends_on",
                "supersedes",
                "replaces",
                "blocks",
            ].includes(rel)
                ? rel
                : "depends_on";
            return { rel: validRel, kind: "url" as const, label };
        })
        .filter(Boolean)
        .slice(0, 5) as Array<{ rel: string; kind: "url"; label: string }>;
    if (dependencies.length) {
        seeds.push({
            kind: "add_dependencies",
            title: `Record ${dependencies.length} dependenc${dependencies.length === 1 ? "y" : "ies"}`,
            detail: dependencies
                .map((d) => `${d.rel.replace("_", " ")}: ${d.label}`)
                .join(" - ")
                .slice(0, DETAIL_MAX),
            payload: { dependencies },
        });
    }

    const references = asArray(raw.references)
        .map((entry) => {
            const r = (entry ?? {}) as Record<string, unknown>;
            const label = clampText(r.label, 120);
            const href = clampText(r.href, 500);
            const kind = clampText(r.kind, 24);
            if (!label || !href || !/^https?:\/\//i.test(href)) return null;
            if (/['"()<>\s\\]/.test(href)) return null;
            const validKind = ["github", "figma", "discord", "url"].includes(
                kind
            )
                ? kind
                : "url";
            return { kind: validKind, label, href };
        })
        .filter(Boolean)
        .slice(0, 5) as Array<{ kind: string; label: string; href: string }>;
    if (references.length) {
        seeds.push({
            kind: "add_references",
            title: `Add ${references.length} reference${references.length === 1 ? "" : "s"}`,
            detail: references
                .map((r) => r.label)
                .join(" - ")
                .slice(0, DETAIL_MAX),
            payload: { references },
        });
    }

    for (const entry of asArray(raw.decisions).slice(0, 3)) {
        const d = (entry ?? {}) as Record<string, unknown>;
        const title = clampText(d.title, 200);
        if (!title) continue;
        const detail = clampText(d.detail, 2000);
        seeds.push({
            kind: "add_decision",
            title: `Record decision: ${title}`.slice(0, TITLE_MAX),
            detail: detail.slice(0, DETAIL_MAX) || null,
            payload: { decision: detail ? { title, detail } : { title } },
        });
    }

    if (options.hasWorkspace) {
        for (const entry of asArray(raw.tasks).slice(0, 6)) {
            const t = (entry ?? {}) as Record<string, unknown>;
            const title = clampText(t.title, 160);
            if (!title) continue;
            const description = clampText(t.description, 1000);
            seeds.push({
                kind: "create_task",
                title: `Create task: ${title}`.slice(0, TITLE_MAX),
                detail: description.slice(0, DETAIL_MAX) || null,
                payload: description ? { title, description } : { title },
            });
        }
        for (const entry of asArray(raw.milestones).slice(0, 2)) {
            const m = (entry ?? {}) as Record<string, unknown>;
            const title = clampText(m.title, 160);
            if (!title) continue;
            const description = clampText(m.description, 1000);
            seeds.push({
                kind: "create_milestone",
                title: `Create milestone: ${title}`.slice(0, TITLE_MAX),
                detail: description.slice(0, DETAIL_MAX) || null,
                payload: description ? { title, description } : { title },
            });
        }
    }

    return seeds;
};

export const analyzeWorkspaceDocument = async (options: {
    doc: WorkspaceDocumentRecord & { livingJson?: string | null };
    living: LivingEnvelope | null;
    createdById: string;
}): Promise<
    | { ok: true; suggestions: SerializedDocSuggestion[] }
    | { ok: false; reason: "not_configured" | "ai_failed" | "empty_doc" }
> => {
    if (!hasAiTextProvider()) return { ok: false, reason: "not_configured" };

    const text = stripToPlainText(options.doc.content || "")
        .trim()
        .slice(0, ANALYZE_TEXT_MAX);
    if (text.length < 40) return { ok: false, reason: "empty_doc" };

    const prompt = buildAnalysisPrompt({
        title: options.doc.title,
        docType: options.doc.docType ?? null,
        text,
        hasWorkspace: Boolean(options.doc.workspaceId),
    });

    const contextKey = `doc-structure:${options.createdById}`;
    // Free-tier providers flake on JSON occasionally; one retry is the
    // repo-wide convention.
    let parsed = await callAiJson(prompt, contextKey, {
        workload: "doc_structure",
        userId: options.createdById,
    });
    if (!parsed) {
        parsed = await callAiJson(prompt, contextKey, {
            workload: "doc_structure",
            userId: options.createdById,
        });
    }
    if (!parsed) return { ok: false, reason: "ai_failed" };

    const seeds = coerceAnalysis(parsed, {
        hasWorkspace: Boolean(options.doc.workspaceId),
        currentStatus: options.living?.status ?? null,
    });

    // Re-analyzing replaces the previous PENDING set; resolved rows stay as
    // history. Delete by (docId,status) directly rather than by a stale id
    // snapshot, so a suggestion approved between snapshot and delete is not
    // destroyed (the snapshot-then-delete-by-id race).
    await Prisma.docSuggestion.deleteMany({
        where: { docId: options.doc.id, status: "pending" },
    });

    const created: DocSuggestionRecord[] = [];
    for (const seed of seeds.slice(0, 16)) {
        created.push(
            (await Prisma.docSuggestion.create({
                data: {
                    docId: options.doc.id,
                    docProduct: "workspace",
                    ownerId: options.doc.ownerId,
                    createdById: options.createdById,
                    source: "astral",
                    kind: seed.kind,
                    title: seed.title,
                    detail: seed.detail,
                    payloadJson: seed.payload
                        ? JSON.stringify(seed.payload)
                        : null,
                    caseId: options.doc.workspaceId ?? null,
                },
            })) as DocSuggestionRecord
        );
    }

    return { ok: true, suggestions: created.map(serializeDocSuggestion) };
};

/* ---- Resolution / apply ---------------------------------------------------- */

type ResolveResult =
    | {
          ok: true;
          suggestion: SerializedDocSuggestion;
          living?: LivingEnvelope | null;
          task?: unknown;
          milestone?: unknown;
          blocks?: Array<Record<string, unknown>>;
      }
    | { ok: false; status: number; error: string };

/** Approve/dismiss a suggestion. Approval APPLIES it:
 *  - envelope kinds merge into livingJson (decision stamped with approver);
 *  - create_task / create_milestone go through the normal middleman
 *    services behind resolveMiddlemanCaseAccess + dealActionBlockReason;
 *  - add_blocks flips to approved and returns blocks for the client to
 *    insert (the client then posts action:"applied").
 *  Dismiss requires suggest access; approve requires approve access,
 *  resolved by the caller and passed in as booleans so this service stays
 *  free of route concerns. */
export const resolveDocSuggestion = async (options: {
    suggestionId: string;
    docId: string;
    action: "approve" | "dismiss" | "applied" | "failed";
    actor: LivingActor;
    canSuggest: boolean;
    canApprove: boolean;
}): Promise<ResolveResult> => {
    const row = (await Prisma.docSuggestion.findUnique({
        where: { id: options.suggestionId },
    })) as DocSuggestionRecord | null;
    if (!row || row.docId !== options.docId) {
        return { ok: false, status: 404, error: "Suggestion not found." };
    }

    const stamp = {
        resolvedById: options.actor.id,
        resolvedAt: new Date(),
    };

    if (options.action === "dismiss") {
        if (!options.canSuggest && !options.canApprove) {
            return { ok: false, status: 403, error: "No suggest access." };
        }
        if (row.status !== "pending") {
            return { ok: false, status: 409, error: "Already resolved." };
        }
        const updated = (await Prisma.docSuggestion.update({
            where: { id: row.id },
            data: { status: "dismissed", ...stamp },
        })) as DocSuggestionRecord;
        return { ok: true, suggestion: serializeDocSuggestion(updated) };
    }

    if (options.action === "applied" || options.action === "failed") {
        // Client-side apply outcome for add_blocks.
        if (!options.canApprove) {
            return { ok: false, status: 403, error: "No approve access." };
        }
        if (row.status !== "approved") {
            return { ok: false, status: 409, error: "Not awaiting apply." };
        }
        const updated = (await Prisma.docSuggestion.update({
            where: { id: row.id },
            data: { status: options.action, ...stamp },
        })) as DocSuggestionRecord;
        return { ok: true, suggestion: serializeDocSuggestion(updated) };
    }

    // action === "approve"
    if (!options.canApprove) {
        return { ok: false, status: 403, error: "No approve access." };
    }

    // Atomic claim: flip pending -> "applying" in a single updateMany. A
    // count of 0 means a concurrent request (double-click / two tabs) already
    // took it, so the side effect runs exactly once, no duplicate tasks,
    // milestones, or envelope entries.
    const claim = await Prisma.docSuggestion.updateMany({
        where: { id: row.id, status: "pending" },
        data: { status: "applying" },
    });
    if (!claim.count) {
        return { ok: false, status: 409, error: "Already resolved." };
    }

    let payload: Record<string, unknown> = {};
    if (row.payloadJson) {
        try {
            const parsed = JSON.parse(row.payloadJson);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                payload = parsed as Record<string, unknown>;
            }
        } catch {
            payload = {};
        }
    }

    // Settle the claimed row to a terminal status.
    const settle = async (
        status: "applied" | "approved",
        extra: Partial<ResolveResult & { ok: true }> = {}
    ): Promise<ResolveResult> => {
        const updated = (await Prisma.docSuggestion.update({
            where: { id: row.id },
            data: { status, ...stamp },
        })) as DocSuggestionRecord;
        return {
            ok: true as const,
            suggestion: serializeDocSuggestion(updated),
            ...extra,
        };
    };
    // Release the claim when the apply could not complete. Retryable failures
    // (a deal-stage freeze that may lift later) go back to "pending" so the
    // card stays actionable; terminal ones (bad payload, could-not-persist)
    // end at "failed" so the same suggestion isn't retried forever.
    const release = async (
        httpStatus: number,
        error: string,
        terminal: boolean
    ): Promise<ResolveResult> => {
        await Prisma.docSuggestion
            .update({
                where: { id: row.id },
                data: terminal ? { status: "failed", ...stamp } : { status: "pending" },
            })
            .catch(() => {});
        return { ok: false, status: httpStatus, error };
    };
    const applyEnvelope = (
        patch: Parameters<typeof applyLivingPatch>[0]["patch"]
    ) => applyLivingPatch({ docId: row.docId, actor: options.actor, patch });

    try {
        switch (row.kind as SuggestionKind) {
            case "set_status": {
                const status = clampText(payload.status, 24);
                if (!(LIVING_STATUS_KEYS as readonly string[]).includes(status)) {
                    return release(400, "Bad payload.", true);
                }
                const living = await applyEnvelope({
                    status: status as LivingStatus,
                });
                if (!living) {
                    return release(409, "Could not apply, the document is unavailable.", true);
                }
                return settle("applied", { living });
            }
            case "add_roles": {
                const roles = asArray(payload.roles)
                    .map((entry) => {
                        const r = (entry ?? {}) as Record<string, unknown>;
                        const label = clampText(r.label, 60);
                        if (!label) return null;
                        const note = clampText(r.note, 200);
                        return note ? { label, note } : { label };
                    })
                    .filter(Boolean) as Array<{ label: string; note?: string }>;
                if (!roles.length) return release(400, "Bad payload.", true);
                const living = await applyEnvelope({ roles });
                if (!living) {
                    return release(409, "Could not apply, the document structure is full.", true);
                }
                return settle("applied", { living });
            }
            case "add_dependencies": {
                const dependencies = asArray(payload.dependencies)
                    .map((entry) => {
                        const d = (entry ?? {}) as Record<string, unknown>;
                        const label = clampText(d.label, 120);
                        const rel = clampText(d.rel, 24);
                        if (!label) return null;
                        return {
                            rel: (
                                [
                                    "depends_on",
                                    "supersedes",
                                    "replaces",
                                    "blocks",
                                ].includes(rel)
                                    ? rel
                                    : "depends_on"
                            ) as "depends_on",
                            kind: "url" as const,
                            label,
                        };
                    })
                    .filter(Boolean) as Array<{
                    rel: "depends_on";
                    kind: "url";
                    label: string;
                }>;
                if (!dependencies.length) return release(400, "Bad payload.", true);
                const living = await applyEnvelope({ dependencies });
                if (!living) {
                    return release(409, "Could not apply, the document structure is full.", true);
                }
                return settle("applied", { living });
            }
            case "add_references": {
                const references = asArray(payload.references)
                    .map((entry) => {
                        const r = (entry ?? {}) as Record<string, unknown>;
                        const label = clampText(r.label, 120);
                        const href = clampText(r.href, 500);
                        const kind = clampText(r.kind, 24);
                        if (!label || !href) return null;
                        return {
                            kind: (
                                ["github", "figma", "discord", "url"].includes(
                                    kind
                                )
                                    ? kind
                                    : "url"
                            ) as "url",
                            label,
                            href,
                        };
                    })
                    .filter(Boolean) as Array<{
                    kind: "url";
                    label: string;
                    href: string;
                }>;
                if (!references.length) return release(400, "Bad payload.", true);
                const living = await applyEnvelope({ references });
                if (!living) {
                    return release(409, "Could not apply, the document structure is full.", true);
                }
                return settle("applied", { living });
            }
            case "add_decision": {
                const decisionRaw = (
                    payload.decision && typeof payload.decision === "object"
                        ? payload.decision
                        : {}
                ) as Record<string, unknown>;
                const title = clampText(decisionRaw.title, 200);
                if (!title) return release(400, "Bad payload.", true);
                const detail = clampText(decisionRaw.detail, 2000);
                const living = await applyEnvelope({
                    decision: detail ? { title, detail } : { title },
                });
                if (!living) {
                    return release(409, "Could not apply, the decision log is full.", true);
                }
                return settle("applied", { living });
            }
            case "add_blocks": {
                const blocks = asArray(payload.blocks)
                    .map((entry) => {
                        const b = (entry ?? {}) as Record<string, unknown>;
                        const type = clampText(b.type, 24);
                        const text = clampText(b.text, 4000);
                        if (!text) return null;
                        const safeType = ["text", "heading", "todo"].includes(
                            type
                        )
                            ? type
                            : "text";
                        return {
                            type: safeType,
                            html: escapeHtml(text),
                            meta: { ai: true },
                        };
                    })
                    .filter(Boolean)
                    .slice(0, 12) as Array<Record<string, unknown>>;
                if (!blocks.length) return release(400, "Bad payload.", true);
                // World payloads are client-authoritative: hand the blocks
                // back and let the editor insert + save, then confirm via
                // "applied" (or "failed" if the save doesn't land).
                return settle("approved", { blocks });
            }
            case "create_task": {
                if (!row.caseId) return release(400, "No workspace.", true);
                const gate = await gateWorkspaceWrite(
                    row.caseId,
                    options.actor.id,
                    "tasks"
                );
                // A stage freeze / access issue is retryable later, so the
                // card returns to pending rather than dying.
                if (!gate.ok) return release(gate.status, gate.error, false);
                const title = clampText(payload.title, 160);
                if (!title) return release(400, "Bad payload.", true);
                const { createMiddlemanTask } = await import(
                    "@/services/MiddlemanService/tasks"
                );
                const task = await createMiddlemanTask({
                    caseId: row.caseId,
                    title,
                    description: clampText(payload.description, 1000) || null,
                    status: "todo",
                    createdById: options.actor.id,
                    createdByRole: gate.role,
                });
                return settle("applied", { task });
            }
            case "create_milestone": {
                if (!row.caseId) return release(400, "No workspace.", true);
                const gate = await gateWorkspaceWrite(
                    row.caseId,
                    options.actor.id,
                    "milestones"
                );
                if (!gate.ok) return release(gate.status, gate.error, false);
                const title = clampText(payload.title, 160);
                if (!title) return release(400, "Bad payload.", true);
                const { createMilestone } = await import(
                    "@/services/MiddlemanService/milestones"
                );
                // NEVER pass amounts here: robux payout sizing sums
                // amountRobux across ALL milestones regardless of status, so
                // an AI-suggested amount could inflate a real payout.
                // Suggested milestones are informational (PENDING).
                const milestone = await createMilestone(row.caseId, {
                    title,
                    description: clampText(payload.description, 1000) || null,
                });
                return settle("applied", { milestone });
            }
            default:
                return release(400, "Unknown suggestion.", true);
        }
    } catch (error) {
        console.warn("[living-docs] suggestion apply failed", error);
        // Unexpected throw: release the claim so the row is never stuck in
        // the transient "applying" state.
        return release(500, "Could not apply the suggestion.", false);
    }
};

/** Same gates manual task/milestone creation uses: case membership plus the
 *  deal-stage freeze, with the superuser bypass. */
const gateWorkspaceWrite = async (
    caseId: string,
    userId: string,
    area: "tasks" | "milestones"
): Promise<
    | { ok: true; role: string }
    | { ok: false; status: number; error: string }
> => {
    const { resolveMiddlemanCaseAccess } = await import(
        "@/services/MiddlemanService/access"
    );
    const access = await resolveMiddlemanCaseAccess(caseId, userId);
    if (access.status !== 200 || !access.roles) {
        return {
            ok: false,
            status: access.status === 404 ? 404 : 403,
            error: access.error ?? "No workspace access.",
        };
    }
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return {
            ok: false,
            status: 403,
            error: "Only the deal parties can do that.",
        };
    }
    const { dealActionBlockReason } = await import(
        "@/services/MiddlemanService/dealFlow"
    );
    const blocked = dealActionBlockReason(access.caseRecord, area);
    if (blocked && !access.roles.isSuperuser) {
        return { ok: false, status: 409, error: blocked };
    }
    const role = access.roles.isDeveloper
        ? "DEVELOPER"
        : access.roles.isClient
          ? "CLIENT"
          : "MIDDLEMAN";
    return { ok: true, role };
};
