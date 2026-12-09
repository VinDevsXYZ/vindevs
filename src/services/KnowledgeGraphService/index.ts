/* Knowledge Graph aggregator.
 *
 * Assembles a per-user knowledge graph from the real production models and
 * emits a single typed payload the 3D Knowledge World (public/ux/knowledge-world.js)
 * renders. Read-only: nothing here mutates data.
 *
 * Nodes come from real per-user data only, workspaces/cases (MiddlemanCase),
 * documents (WorkspaceDocument), tasks (MiddlemanTask), payments
 * (PaymentTransaction), people (case participants + task assignees, resolved
 * live from Discord), and assets (AssetListing / Portfolio / MarketplacePost).
 * Types with no per-user data (scripts, meetings, contracts) are simply absent
 * until such data exists, the world is type-agnostic and will show them the
 * moment nodes of that type are produced.
 *
 * Edges carry meaning: created-by, belongs-to, assigned-to, paid-through,
 * discussed-in, referenced-in, linked-to. All foreign keys are plain strings
 * matched in code (VinDB enforces no referential integrity); ids are used
 * verbatim and never trimmed.
 */
import { Prisma } from "@/utils/prisma";
import { listCasesForUser } from "@/services/CaseService";
import { listWorkspaceDocuments } from "@/services/WorkspaceDocService";
import { listMiddlemanTasks } from "@/services/MiddlemanService/tasks";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";

export type KgNodeType =
    | "you"
    | "organization"
    | "project"
    | "workspace"
    | "document"
    | "task"
    | "payment"
    | "person"
    | "asset"
    | "listing"
    | "skill";

export type KgRel =
    | "created-by"
    | "belongs-to"
    | "referenced-in"
    | "paid-through"
    | "assigned-to"
    | "discussed-in"
    | "linked-to";

/* Edge weight, the ONLY thing the renderer needs to pick a stroke style.
 * "direct" draws solid, "related" draws dashed, so the distinction never
 * depends on hue. Kept here so both surfaces agree on the classification. */
export type KgEdgeWeight = "direct" | "related";

const DIRECT_RELS: ReadonlySet<KgRel> = new Set<KgRel>([
    "belongs-to",
    "created-by",
    "assigned-to",
    "paid-through",
]);

export const edgeWeight = (rel: KgRel): KgEdgeWeight =>
    DIRECT_RELS.has(rel) ? "direct" : "related";

export interface KgNode {
    id: string;
    type: KgNodeType;
    label: string;
    cluster: string;
    clusterLabel?: string;
    createdAt: string | null;
    updatedAt: string | null;
    source: string;
    summary: string;
    href: string | null;
    size: number;
    meta: Record<string, string>;
    /** Real avatar URL when one exists; the renderer falls back to initials. */
    avatarUrl?: string | null;
}

export interface KgEdge {
    source: string;
    target: string;
    rel: KgRel;
}

/** The graph's centre: the viewer (personal graph) or the org (org graph). */
export interface KgHub {
    id: string;
    /** Display name rendered under the avatar circle. */
    label: string;
    /** "@slug" / "@username" style secondary identity, or null when unknown. */
    handle: string | null;
    /** Short chip beside the name: "You", "Studio", "Agency"… */
    chip: string;
    avatarUrl: string | null;
    /** ISO date the hub entity came into existence, or null when unknown. */
    since: string | null;
    sinceLabel: string;
    href: string | null;
    hrefLabel: string;
    summary: string;
}

export interface KnowledgeGraphPayload {
    generatedAt: string;
    viewer: { id: string; label: string };
    hub: KgHub;
    nodes: KgNode[];
    edges: KgEdge[];
    stats: Record<string, number>;
    timeline: { min: string | null; max: string | null };
}

/* ---- caps keep the 3D scene snappy and the fan-out bounded --------------- */
const MAX_CASES = 60;
const MAX_CASES_FOR_CHILDREN = 40;
const MAX_TASKS_PER_CASE = 10;
const MAX_DOCS = 80;
const MAX_PAYMENTS = 60;
const MAX_ASSET_LISTINGS = 40;
const MAX_PORTFOLIOS = 12;
const MAX_POSTS = 30;

const iso = (value: Date | string | null | undefined): string | null => {
    if (!value) return null;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const clean = (value: string | null | undefined, max = 200): string => {
    if (!value) return "";
    const s = String(value).replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
};

const usd = (amount: number | null | undefined): string | null =>
    typeof amount === "number" && Number.isFinite(amount)
        ? `$${amount.toFixed(2)} est.`
        : null;

export async function buildKnowledgeGraph(
    userId: string,
    viewerLabel = "You"
): Promise<KnowledgeGraphPayload> {
    const nodes: KgNode[] = [];
    const edges: KgEdge[] = [];
    const nodeIds = new Set<string>();
    const edgeKeys = new Set<string>();

    const addNode = (node: KgNode) => {
        if (nodeIds.has(node.id)) return;
        nodeIds.add(node.id);
        nodes.push(node);
    };
    const addEdge = (source: string, target: string, rel: KgRel) => {
        if (source === target) return;
        const key = `${source}|${target}|${rel}`;
        if (edgeKeys.has(key)) return;
        edgeKeys.add(key);
        edges.push({ source, target, rel });
    };

    /* ---- Root: you --------------------------------------------------- */
    const YOU = "you";
    addNode({
        id: YOU,
        type: "you",
        label: viewerLabel || "You",
        cluster: "core",
        createdAt: null,
        updatedAt: null,
        source: "Your account",
        summary: "The center of your knowledge world, everything you own, discuss, and pay for connects back here.",
        href: null,
        size: 3,
        meta: {},
    });

    /* Track which ids need a live Discord name + a person's role tally. */
    const personRoles = new Map<string, Map<string, number>>();
    const personWorkspaces = new Map<string, Set<string>>();
    const bumpRole = (id: string, role: string, wsId: string) => {
        if (!id || id === userId) return;
        const roles = personRoles.get(id) ?? new Map<string, number>();
        roles.set(role, (roles.get(role) ?? 0) + 1);
        personRoles.set(id, roles);
        const ws = personWorkspaces.get(id) ?? new Set<string>();
        ws.add(wsId);
        personWorkspaces.set(id, ws);
    };
    // seed labels from any usernames the case list already resolved
    const seededNames = new Map<string, string>();

    // Person edges are deferred until the person nodes exist (after we resolve
    // live Discord names), so we collect them as we walk cases + tasks.
    const pendingPersonEdges: Array<{ from: string; to: string; rel: KgRel }> = [];
    const registerParticipant = (
        pid: string | null,
        role: string,
        wsId: string,
        rel: KgRel
    ) => {
        if (!pid || pid === userId) return;
        bumpRole(pid, role, wsId);
        pendingPersonEdges.push({ from: wsId, to: `person:${pid}`, rel });
    };

    /* ---- Workspaces / cases ----------------------------------------- */
    let cases: Awaited<ReturnType<typeof listCasesForUser>> = [];
    try {
        cases = (await listCasesForUser(userId)).slice(0, MAX_CASES);
    } catch (err) {
        console.warn("[knowledge-graph] cases failed", err);
    }

    for (const c of cases) {
        const wsId = `ws:${c.id}`;
        const title = clean(c.title, 80) || "Workspace";
        const statusLabel = String((c as { caseStatus?: string }).caseStatus ?? "");
        const dealValue = (c as { dealValue?: string }).dealValue ?? "";
        const waitingOn = (c as { waitingOn?: string }).waitingOn ?? "";
        const nextAction = (c as { nextAction?: string }).nextAction ?? "";
        const preview = clean((c as { lastMessagePreview?: string }).lastMessagePreview, 160);
        const participants = [
            c.requesterId,
            c.clientId,
            c.developerId,
            (c as { assignedMiddlemanId?: string | null }).assignedMiddlemanId,
        ].filter((x): x is string => Boolean(x));
        const participantCount = new Set(participants).size;

        addNode({
            id: wsId,
            type: "workspace",
            label: title,
            cluster: wsId,
            clusterLabel: title,
            createdAt: iso(c.createdAt),
            updatedAt: iso(
                (c as { lastActivityAt?: Date | string }).lastActivityAt ?? c.updatedAt
            ),
            source: "Workspace",
            summary:
                preview ||
                nextAction ||
                (statusLabel ? `Status: ${statusLabel}.` : "A protected development workspace."),
            href: `/workspaces?w=${encodeURIComponent(c.id)}`,
            size: 2.2,
            meta: {
                Status: statusLabel || "—",
                ...(dealValue ? { Value: dealValue } : {}),
                ...(waitingOn ? { "Waiting on": waitingOn } : {}),
                Participants: String(participantCount),
            },
        });
        addEdge(wsId, YOU, "belongs-to");

        // participant → person edges (roles)
        registerParticipant(c.requesterId, "Owner", wsId, "created-by");
        registerParticipant(c.clientId, "Client", wsId, "belongs-to");
        registerParticipant(c.developerId, "Developer", wsId, "belongs-to");
        registerParticipant(
            (c as { assignedMiddlemanId?: string | null }).assignedMiddlemanId ?? null,
            "Reviewer",
            wsId,
            "discussed-in"
        );

        // pull pre-resolved usernames off the enriched row when present
        const clientName = (c as { client?: { username?: string } }).client?.username;
        const devName = (c as { developer?: { username?: string } }).developer?.username;
        if (c.clientId && clientName) seededNames.set(c.clientId, clientName);
        if (c.developerId && devName) seededNames.set(c.developerId, devName);
    }

    /* ---- Documents --------------------------------------------------- */
    let docs: Awaited<ReturnType<typeof listWorkspaceDocuments>> = [];
    try {
        docs = (await listWorkspaceDocuments(userId)).slice(0, MAX_DOCS);
    } catch (err) {
        console.warn("[knowledge-graph] documents failed", err);
    }
    // Document Worlds mentions become edges, deferred until every doc node
    // exists (a doc may mention one that appears later in the list).
    const pendingMentionEdges: Array<{ from: string; to: string }> = [];
    for (const d of docs) {
        const id = `doc:${d.id}`;
        const wsId = d.workspaceId ? `ws:${d.workspaceId}` : null;
        // Kept as a reference: the Living Documents envelope below enriches
        // summary/meta after the node is registered.
        const docNode: KgNode = {
            id,
            type: "document",
            label: clean(d.title, 70) || "Untitled document",
            cluster: wsId && nodeIds.has(wsId) ? wsId : "orbit-docs",
            createdAt: iso(d.createdAt),
            updatedAt: iso(d.updatedAt),
            source: "Document",
            summary: clean(d.summary, 220) || "A document in your workspace.",
            href: `/workspaces/documents/${encodeURIComponent(d.id)}`,
            size: 1,
            meta: {
                ...(d.icon ? { Icon: d.icon } : {}),
                ...(d.workspaceId ? { Workspace: "Linked" } : { Scope: "Personal" }),
            },
        };
        addNode(docNode);
        addEdge(id, YOU, "created-by");
        if (wsId && nodeIds.has(wsId)) addEdge(id, wsId, "belongs-to");

        // Legacy rows have no blocksJson; a malformed payload must never
        // break the graph, so parsing is fully fenced.
        const blocksJson = d.blocksJson ?? null;
        if (blocksJson) {
            try {
                const parsed = JSON.parse(blocksJson) as {
                    mentions?: unknown;
                };
                const mentions = Array.isArray(parsed?.mentions)
                    ? parsed.mentions
                    : [];
                let added = 0;
                for (const m of mentions) {
                    if (added >= 20) break;
                    if (!m || typeof m !== "object") continue;
                    const kind = (m as { kind?: unknown }).kind;
                    const target = (m as { id?: unknown }).id;
                    if (typeof target !== "string" || !target) continue;
                    if (kind === "doc") {
                        pendingMentionEdges.push({
                            from: id,
                            to: `doc:${target}`,
                        });
                        added += 1;
                    } else if (kind === "workspace") {
                        pendingMentionEdges.push({
                            from: id,
                            to: `ws:${target}`,
                        });
                        added += 1;
                    }
                }
            } catch {
                /* ignore bad payloads */
            }
        }

        // Living Documents envelope: decisions surface in the summary (so the
        // client-side search finds them), status lands in meta, and doc→doc
        // dependencies become deferred linked-to edges. Like blocksJson above,
        // the payload may be absent or malformed on any row, so parsing is
        // fully fenced and can never break the graph.
        const livingJson = (d as { livingJson?: string | null }).livingJson ?? null;
        if (livingJson) {
            try {
                const living = JSON.parse(livingJson) as {
                    status?: unknown;
                    decisions?: unknown;
                    dependencies?: unknown;
                };
                if (living && typeof living === "object") {
                    const decisions = Array.isArray(living.decisions)
                        ? living.decisions
                        : [];
                    const decisionTitles: string[] = [];
                    for (const decision of decisions) {
                        if (decisionTitles.length >= 3) break;
                        if (!decision || typeof decision !== "object") continue;
                        const title = (decision as { title?: unknown }).title;
                        if (typeof title !== "string" || !title.trim()) continue;
                        decisionTitles.push(clean(title, 60));
                    }
                    if (decisionTitles.length) {
                        docNode.summary = `${docNode.summary} - Decisions: ${decisionTitles.join("; ")}`;
                    }
                    if (typeof living.status === "string" && living.status) {
                        docNode.meta.status = clean(living.status, 40);
                    }
                    const dependencies = Array.isArray(living.dependencies)
                        ? living.dependencies
                        : [];
                    let depEdges = 0;
                    for (const dep of dependencies) {
                        if (depEdges >= 10) break;
                        if (!dep || typeof dep !== "object") continue;
                        const kind = (dep as { kind?: unknown }).kind;
                        const targetId = (dep as { targetId?: unknown }).targetId;
                        if (kind !== "doc") continue;
                        if (typeof targetId !== "string" || !targetId) continue;
                        pendingMentionEdges.push({
                            from: id,
                            to: `doc:${targetId}`,
                        });
                        depEdges += 1;
                    }
                }
            } catch {
                /* ignore bad payloads */
            }
        }
    }
    for (const e of pendingMentionEdges) {
        if (nodeIds.has(e.to)) addEdge(e.from, e.to, "linked-to");
    }

    /* ---- Tasks (fan out over the most recent cases) ------------------ */
    const caseTitle = new Map(cases.map((c) => [c.id, clean(c.title, 60) || "Workspace"]));
    const taskCases = cases.slice(0, MAX_CASES_FOR_CHILDREN);
    const taskLists = await Promise.all(
        taskCases.map((c) =>
            listMiddlemanTasks(c.id).catch(() => [] as Awaited<ReturnType<typeof listMiddlemanTasks>>)
        )
    );
    taskCases.forEach((c, idx) => {
        const wsId = `ws:${c.id}`;
        const tasks = taskLists[idx].slice(0, MAX_TASKS_PER_CASE);
        for (const t of tasks) {
            const id = `task:${t.id}`;
            const assignees: string[] = Array.isArray((t as { assignedToIds?: string[] }).assignedToIds)
                ? (t as { assignedToIds?: string[] }).assignedToIds!
                : [];
            addNode({
                id,
                type: "task",
                label: clean(t.title, 60) || "Task",
                cluster: wsId,
                createdAt: iso(t.createdAt),
                updatedAt: iso(t.updatedAt),
                source: `Task - ${caseTitle.get(c.id) ?? "Workspace"}`,
                summary: clean((t as { description?: string | null }).description, 200) ||
                    `A ${String(t.status ?? "todo")} task.`,
                href: `/workspaces/tasks?w=${encodeURIComponent(c.id)}`,
                size: 0.8,
                meta: {
                    Status: String(t.status ?? "todo"),
                    ...(assignees.length ? { Assignees: String(assignees.length) } : {}),
                    ...((t as { dueAt?: Date | string | null }).dueAt
                        ? { Due: (iso((t as { dueAt?: Date | string | null }).dueAt) ?? "").slice(0, 10) }
                        : {}),
                },
            });
            addEdge(id, wsId, "belongs-to");
            for (const pid of assignees) {
                if (!pid || pid === userId) continue;
                bumpRole(pid, "Assignee", wsId);
                pendingPersonEdges.push({ from: id, to: `person:${pid}`, rel: "assigned-to" });
            }
        }
    });

    /* ---- Payments ---------------------------------------------------- */
    try {
        const payments = await Prisma.paymentTransaction.findMany({
            where: { userId },
            orderBy: { createdAt: "desc" },
            take: MAX_PAYMENTS,
        });
        for (const p of payments as unknown as Array<Record<string, unknown>>) {
            const pid = `pay:${String(p.id)}`;
            const provider = String(p.provider ?? "");
            const status = String(p.status ?? "");
            const type = String(p.type ?? "payment");
            const amount = typeof p.amountUsd === "number" ? p.amountUsd : null;
            const meta = (p.metadata ?? {}) as Record<string, unknown>;
            const linkedCaseId = typeof meta.caseId === "string" ? meta.caseId : null;
            const isRevenue = provider === "stripe" && status === "completed";
            addNode({
                id: pid,
                type: "payment",
                label:
                    (usd(amount) ? usd(amount)!.replace(" est.", "") : "Payment") +
                    ` - ${prettyType(type)}`,
                cluster:
                    linkedCaseId && nodeIds.has(`ws:${linkedCaseId}`)
                        ? `ws:${linkedCaseId}`
                        : "orbit-pay",
                createdAt: iso(p.createdAt as string),
                updatedAt: iso((p.updatedAt as string) ?? (p.createdAt as string)),
                source: provider === "stripe" ? "Stripe" : provider || "Payment",
                summary: isRevenue
                    ? `Completed ${prettyType(type)} payment via Stripe.`
                    : `${prettyType(type)} payment (${status || "pending"}).`,
                href: "/profile/transactions",
                size: 1.2,
                meta: {
                    ...(usd(amount) ? { Amount: usd(amount)! } : {}),
                    Provider: provider || "—",
                    Status: status || "—",
                    Type: prettyType(type),
                    ...(isRevenue ? { Revenue: "Counts (Stripe)" } : {}),
                },
            });
            addEdge(pid, YOU, "paid-through");
            if (linkedCaseId && nodeIds.has(`ws:${linkedCaseId}`)) {
                addEdge(pid, `ws:${linkedCaseId}`, "paid-through");
            }
        }
    } catch (err) {
        console.warn("[knowledge-graph] payments failed", err);
    }

    /* ---- Organizations you actually belong to ------------------------ */
    // Real membership rows only. Someone with no org simply has no
    // "Organizations" type in their graph, which is the honest answer.
    try {
        const { listUserOrganizations } = await import(
            "@/services/OrganizationService"
        );
        const memberships = await listUserOrganizations(userId);
        for (const { org, membership } of memberships) {
            if (!org) continue;
            const id = `org:${org.id}`;
            addNode({
                id,
                type: "organization",
                label: clean(org.name, 60) || "Organization",
                cluster: "orbit-orgs",
                clusterLabel: "Organizations",
                createdAt: iso(org.createdAt),
                updatedAt: iso(org.updatedAt),
                source: "Organization",
                summary:
                    clean(org.tagline, 200) ||
                    `You are ${membership.role === "owner" ? "the owner" : `a ${membership.role}`} here.`,
                href: `/organizations/${encodeURIComponent(org.slug)}`,
                size: 2,
                avatarUrl: org.logoUrl ?? null,
                meta: {
                    Role: String(membership.role),
                    ...(membership.title ? { Title: clean(membership.title, 60) } : {}),
                    Joined: (iso(membership.joinedAt) ?? "").slice(0, 10),
                },
            });
            addEdge(id, YOU, "belongs-to");
        }
    } catch (err) {
        console.warn("[knowledge-graph] organizations failed", err);
    }

    /* ---- Assets: listings, portfolios, marketplace posts ------------- */
    try {
        const listings = await Prisma.assetListing.findMany({
            where: { sellerId: userId },
            orderBy: { updatedAt: "desc" },
            take: MAX_ASSET_LISTINGS,
        });
        for (const a of listings as unknown as Array<Record<string, unknown>>) {
            const id = `asset:listing:${String(a.id)}`;
            const price = typeof a.priceUsd === "number" ? a.priceUsd : null;
            addNode({
                id,
                type: "asset",
                label: clean(String(a.title ?? "Asset"), 60) || "Asset",
                cluster: "orbit-assets",
                createdAt: iso(a.createdAt as string),
                updatedAt: iso(a.updatedAt as string),
                source: "Marketplace asset",
                summary:
                    clean(String(a.shortDescription ?? a.description ?? ""), 200) ||
                    "A marketplace asset you sell.",
                href: "/marketplace/assets",
                size: 1.5,
                meta: {
                    Kind: "Asset listing",
                    ...(price != null ? { Price: `$${price.toFixed(2)}` } : {}),
                    Status: String(a.status ?? "—"),
                },
            });
            addEdge(id, YOU, "created-by");
        }
    } catch (err) {
        console.warn("[knowledge-graph] asset listings failed", err);
    }

    try {
        const portfolios = await Prisma.portfolio.findMany({
            where: { discordId: userId },
            orderBy: { updatedAt: "desc" },
            take: MAX_PORTFOLIOS,
        });
        for (const p of portfolios as unknown as Array<Record<string, unknown>>) {
            const id = `asset:portfolio:${String(p.id)}`;
            const slug = typeof p.slug === "string" ? p.slug : null;
            addNode({
                id,
                type: "asset",
                label: clean(String(p.title ?? "Portfolio"), 60) || "Portfolio",
                cluster: "orbit-assets",
                createdAt: iso(p.createdAt as string),
                updatedAt: iso(p.updatedAt as string),
                source: "Portfolio",
                summary: clean(String(p.tagline ?? ""), 200) || "Your creator portfolio.",
                href: slug ? `/portfolios/${encodeURIComponent(slug)}` : "/portfolios",
                size: 1.6,
                meta: {
                    Kind: "Portfolio",
                    Status: String(p.status ?? "—"),
                    ...(typeof p.isPublic === "boolean"
                        ? { Visibility: p.isPublic ? "Public" : "Private" }
                        : {}),
                },
            });
            addEdge(id, YOU, "created-by");
        }
    } catch (err) {
        console.warn("[knowledge-graph] portfolios failed", err);
    }

    try {
        const posts = await Prisma.marketplacePost.findMany({
            where: { author_id: userId },
            orderBy: { updatedAt: "desc" },
            take: MAX_POSTS,
        });
        for (const p of posts as unknown as Array<Record<string, unknown>>) {
            const id = `asset:post:${String(p.post_id)}`;
            addNode({
                id,
                type: "asset",
                label: clean(String(p.post_title ?? "Marketplace post"), 60) || "Marketplace post",
                cluster: "orbit-assets",
                createdAt: iso(p.createdAt as string),
                updatedAt: iso(p.updatedAt as string),
                source: "Marketplace post",
                summary:
                    clean(String(p.post_description ?? ""), 200) ||
                    "A hiring / for-hire marketplace listing.",
                href: "/marketplace",
                size: 1.4,
                meta: {
                    Kind: "Marketplace post",
                    ...(p.post_category ? { Category: String(p.post_category) } : {}),
                    Status: String(p.post_status ?? "—"),
                },
            });
            addEdge(id, YOU, "created-by");
            const attached = typeof p.attachedPortfolioId === "string" ? p.attachedPortfolioId : null;
            if (attached && nodeIds.has(`asset:portfolio:${attached}`)) {
                addEdge(id, `asset:portfolio:${attached}`, "referenced-in");
            }
        }
    } catch (err) {
        console.warn("[knowledge-graph] marketplace posts failed", err);
    }

    /* ---- People (resolve live names/avatars once) -------------------- */
    const personIds = Array.from(personRoles.keys());
    let summaries = new Map<string, { username: string; avatarUrl: string | null }>();
    if (personIds.length) {
        try {
            summaries = await resolveMiddlemanUserSummaries(personIds);
        } catch (err) {
            console.warn("[knowledge-graph] person resolution failed", err);
        }
    }
    for (const pid of personIds) {
        const id = `person:${pid}`;
        const summary = summaries.get(pid);
        const name =
            summary?.username ||
            seededNames.get(pid) ||
            `User ${pid.slice(0, 6)}`;
        const roles = personRoles.get(pid)!;
        const roleList = Array.from(roles.entries()).sort((a, b) => b[1] - a[1]);
        const primaryRole = roleList[0]?.[0] ?? "Collaborator";
        const wsCount = personWorkspaces.get(pid)?.size ?? 0;
        addNode({
            id,
            type: "person",
            label: clean(name, 40),
            cluster: "orbit-people",
            createdAt: null,
            updatedAt: null,
            source: "Collaborator - Discord",
            summary: `${primaryRole} across ${wsCount} workspace${wsCount === 1 ? "" : "s"} with you.`,
            href: null,
            size: 1.6,
            avatarUrl: summary?.avatarUrl ?? null,
            meta: {
                Role: roleList.map(([r, n]) => (n > 1 ? `${r} ×${n}` : r)).join(", "),
                Workspaces: String(wsCount),
            },
        });
    }

    /* ---- Flush the deferred person edges (both ends now exist) ------- */
    for (const e of pendingPersonEdges) {
        if (nodeIds.has(e.from) && nodeIds.has(e.to)) {
            addEdge(e.from, e.to, e.rel);
        }
    }

    /* ---- Stats + timeline ------------------------------------------- */
    const stats: Record<string, number> = {};
    let minMs = Infinity;
    let maxMs = -Infinity;
    for (const n of nodes) {
        if (n.type !== "you") stats[n.type] = (stats[n.type] ?? 0) + 1;
        for (const ts of [n.createdAt, n.updatedAt]) {
            if (!ts) continue;
            const t = Date.parse(ts);
            if (Number.isFinite(t)) {
                if (t < minMs) minMs = t;
                if (t > maxMs) maxMs = t;
            }
        }
    }

    // "Member since" is the earliest real AuthIdentity row for this user. When
    // there is none the hub simply omits the line rather than inventing one.
    let since: string | null = null;
    let handle: string | null = null;
    let avatarUrl: string | null = null;
    try {
        const identities = (await Prisma.authIdentity.findMany({
            where: { userId },
            orderBy: { createdAt: "asc" },
            take: 5,
        })) as Array<{
            createdAt: Date | string;
            displayName: string | null;
            avatarUrl: string | null;
        }>;
        if (identities.length) {
            since = iso(identities[0].createdAt);
            // AuthIdentity.displayName is a DISPLAY NAME, not a handle. Prefixing
            // it with "@" minted identity strings no record contains ("@Ahmad K.").
            // The username path below is the only real source of a handle; when
            // there is none we show no handle at all.
            avatarUrl = identities.find((i) => i.avatarUrl)?.avatarUrl ?? null;
        }
        // The username summary is the only real source of a handle, so it has to
        // be consulted whenever the handle is missing, not only when the avatar
        // is. (Nesting it under the avatar check meant anyone with an avatar
        // silently lost their handle.)
        if (!avatarUrl || !handle) {
            const self = await resolveMiddlemanUserSummaries([userId]).catch(
                () =>
                    new Map<string, { username: string; avatarUrl: string | null }>(),
            );
            const summary = self.get(userId);
            if (!avatarUrl) avatarUrl = summary?.avatarUrl ?? null;
            if (!handle && summary?.username) {
                handle = `@${clean(summary.username, 40)}`;
            }
        }
    } catch {
        /* identity lookups are decoration, never a reason to fail the graph */
    }

    return {
        generatedAt: new Date().toISOString(),
        viewer: { id: userId, label: viewerLabel || "You" },
        hub: {
            id: YOU,
            label: viewerLabel || "You",
            handle,
            chip: "You",
            avatarUrl,
            since,
            sinceLabel: "Member since",
            href: "/profile",
            hrefLabel: "View full profile",
            summary:
                "Everything you own, discuss and pay for connects back to this node.",
        },
        nodes,
        edges,
        stats,
        timeline: {
            min: Number.isFinite(minMs) ? new Date(minMs).toISOString() : null,
            max: Number.isFinite(maxMs) ? new Date(maxMs).toISOString() : null,
        },
    };
}

function prettyType(type: string): string {
    const map: Record<string, string> = {
        vintokens: "VinTokens",
        premium: "Premium",
        asset_purchase: "Asset",
        middleman: "Deal",
        promoted_game: "Promotion",
        paywall: "Paywall",
        portfolio_importer_subscription: "Importer",
    };
    return map[type] || type.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

/* ==========================================================================
   Organization knowledge graph, the org's institutional memory.

   Same payload contract as buildKnowledgeGraph. The org itself is the hub;
   everything the org genuinely owns hangs off it as a typed node:

     projects   OrgProject
     workspaces MiddlemanCase (orgId)         , the org's protected deals
     person     OrgMembership (active only)
     document   WorkspaceDocument (ownerOrgId)
     listing    MarketplacePost (post_org_id)
     asset      AssetListing (orgId)
     task       MiddlemanTask on org-owned cases
     skill      Organization.skillRoles

   Nothing is synthesised: a type with no rows is simply absent from `stats`
   and the surface renders it as an explicit empty, never as a fake node.
   All org filters are equality on the added orgId columns, re-checked in
   memory by the org work helpers (those columns post-date existing rows).
   ========================================================================== */
export async function buildOrgKnowledgeGraph(
    orgId: string,
    orgLabel = "Organization",
): Promise<KnowledgeGraphPayload> {
    const {
        listOrgCases,
        listOrgDocuments,
        listOrgListings,
        listOrgAssets,
        listOrgBoardTasks,
        resolveOrgMemberNames,
        listMembers,
        ORG_KIND_LABELS,
    } = await import("@/services/OrganizationService");
    const { listOrgProjects } = await import("@/services/OrgProjectService");
    const { SKILL_ROLES } = await import("@/services/SkillRoleService/config");

    const nodes: KgNode[] = [];
    const edges: KgEdge[] = [];
    const nodeIds = new Set<string>();
    const edgeKeys = new Set<string>();
    const addNode = (node: KgNode) => {
        if (nodeIds.has(node.id)) return;
        nodeIds.add(node.id);
        nodes.push(node);
    };
    const addEdge = (source: string, target: string, rel: KgRel) => {
        if (source === target || !nodeIds.has(source) || !nodeIds.has(target)) return;
        const key = `${source}|${target}|${rel}`;
        if (edgeKeys.has(key)) return;
        edgeKeys.add(key);
        edges.push({ source, target, rel });
    };

    /* The org record carries the hub identity (slug for every href, kind for
     * the chip, createdAt for "Working together since", skillRoles for the
     * Skills type). Missing row = the graph still builds, just without them. */
    const org = (await Prisma.organization
        .findUnique({ where: { id: orgId } })
        .catch(() => null)) as {
        id: string;
        name: string;
        slug: string;
        kind: string;
        tagline: string | null;
        logoUrl: string | null;
        createdAt: Date | string;
        skillRoles: string[] | null;
    } | null;

    const slug = org?.slug ?? "";
    const base = slug ? `/organizations/${encodeURIComponent(slug)}` : null;
    const at = (section: string) => (base ? `${base}/${section}` : null);
    const label = clean(org?.name ?? orgLabel, 60) || orgLabel || "Organization";

    const ROOT = "org:root";
    addNode({
        id: ROOT,
        type: "you",
        label,
        cluster: "core",
        createdAt: iso(org?.createdAt ?? null),
        updatedAt: null,
        source: "Organization",
        summary:
            clean(org?.tagline, 200) ||
            "Everything this organization owns and builds connects back to this node.",
        href: base,
        size: 3.4,
        avatarUrl: org?.logoUrl ?? null,
        meta: {},
    });

    const [members, projects, cases, docs, listings, assets, tasks] =
        await Promise.all([
            listMembers(orgId).catch(() => []),
            listOrgProjects(orgId).catch(() => []),
            listOrgCases(orgId).catch(() => []),
            listOrgDocuments(orgId).catch(() => []),
            listOrgListings(orgId).catch(() => []),
            listOrgAssets(orgId).catch(() => []),
            listOrgBoardTasks(orgId).catch(() => []),
        ]);

    /* ---- Projects ---------------------------------------------------- */
    const projectNodeId = new Map<string, string>();
    for (const p of projects) {
        const id = `org:project:${p.id}`;
        projectNodeId.set(p.id, id);
        addNode({
            id,
            type: "project",
            label: clean(p.name, 80) || "Project",
            cluster: "projects",
            clusterLabel: "Projects",
            createdAt: iso(p.createdAt),
            updatedAt: iso(p.updatedAt),
            source: "Project",
            summary: clean(p.description, 200) || `Status: ${String(p.status)}.`,
            href: at("projects"),
            size: 2.2,
            meta: {
                Status: String(p.status),
                ...(p.pinned ? { Pinned: "Yes" } : {}),
            },
        });
        addEdge(id, ROOT, "belongs-to");
    }

    /* ---- Collaborators (active members) ------------------------------ */
    const names = await resolveOrgMemberNames(members.map((m) => m.userId)).catch(
        () => new Map<string, string>(),
    );
    const memberNodeId = new Map<string, string>();
    for (const m of members) {
        const id = `org:person:${m.userId}`;
        memberNodeId.set(m.userId, id);
        addNode({
            id,
            type: "person",
            label: clean(names.get(m.userId) ?? m.userId, 60) || m.userId,
            cluster: "people",
            clusterLabel: "Collaborators",
            createdAt: iso(m.joinedAt),
            updatedAt: iso(m.lastSeenAt ?? m.joinedAt),
            source: "Organization member",
            summary: m.title
                ? `${clean(m.title, 60)} - ${String(m.role)}`
                : `${String(m.role)} in this organization.`,
            href: at("members"),
            size: 1.6,
            meta: {
                Role: String(m.role),
                ...(m.title ? { Title: clean(m.title, 60) } : {}),
                Joined: (iso(m.joinedAt) ?? "").slice(0, 10),
            },
        });
        addEdge(id, ROOT, "belongs-to");
    }
    // A project's real creator, when that person is still a member.
    for (const p of projects) {
        const author = p.createdById ? memberNodeId.get(p.createdById) : null;
        const node = projectNodeId.get(p.id);
        if (author && node) addEdge(node, author, "created-by");
    }

    /* ---- Workspaces (org-owned protected deals) ---------------------- */
    const caseNodeId = new Map<string, string>();
    for (const c of cases) {
        const id = `org:ws:${c.id}`;
        caseNodeId.set(c.id, id);
        addNode({
            id,
            type: "workspace",
            label: clean(c.title, 80) || "Workspace",
            cluster: "workspaces",
            clusterLabel: "Workspaces",
            createdAt: iso(c.updatedAt),
            updatedAt: iso(c.updatedAt),
            source: "Protected workspace",
            summary: c.dealValue
                ? `${c.status} - ${c.dealValue}`
                : `Status: ${c.status}.`,
            href: at("workspaces"),
            size: 2,
            meta: {
                Status: c.status,
                ...(c.dealValue ? { Value: c.dealValue } : {}),
            },
        });
        const project = c.orgProjectId ? projectNodeId.get(c.orgProjectId) : null;
        addEdge(id, project ?? ROOT, "belongs-to");
        // A workspace inside a project is still the org's; the second hop is
        // the weaker "related" edge so the hub stays legible.
        if (project) addEdge(id, ROOT, "linked-to");
    }

    /* ---- Documents ---------------------------------------------------- */
    for (const d of docs) {
        const id = `org:doc:${d.id}`;
        addNode({
            id,
            type: "document",
            label: clean(d.title, 80) || "Document",
            cluster: "documents",
            clusterLabel: "Documents",
            createdAt: iso(d.updatedAt),
            updatedAt: iso(d.updatedAt),
            source: "Document",
            summary: clean(d.summary, 200) || "An organization document.",
            href: `/workspaces/documents/${encodeURIComponent(d.id)}`,
            size: 1.4,
            meta: { ...(d.icon ? { Icon: d.icon } : {}) },
        });
        const project = d.orgProjectId ? projectNodeId.get(d.orgProjectId) : null;
        addEdge(id, project ?? ROOT, "belongs-to");
    }

    /* ---- Marketplace listings ----------------------------------------- */
    const skillKeys = new Set(
        (org?.skillRoles ?? []).filter((k): k is string => Boolean(k)),
    );
    for (const l of listings) {
        const id = `org:listing:${l.id}`;
        addNode({
            id,
            type: "listing",
            label: clean(l.title, 80) || "Listing",
            cluster: "market",
            clusterLabel: "Listings",
            createdAt: iso(l.createdAt),
            updatedAt: iso(l.createdAt),
            source: "Marketplace listing",
            summary:
                [l.role, l.category, l.status].filter(Boolean).join(" - ") ||
                "A marketplace listing published by this organization.",
            href: at("listings"),
            size: 1.5,
            meta: {
                Status: l.status,
                ...(l.role ? { Role: l.role } : {}),
                ...(l.category ? { Category: l.category } : {}),
                ...(l.audience ? { Audience: l.audience } : {}),
            },
        });
        addEdge(id, ROOT, "belongs-to");
        // Real cross-link: a listing hiring for a discipline the org lists as
        // one of its own skills. Exact key match only, never fuzzy.
        if (l.role && skillKeys.has(l.role)) {
            addEdge(id, `org:skill:${l.role}`, "referenced-in");
        }
    }

    /* ---- Assets -------------------------------------------------------- */
    for (const a of assets) {
        const id = `org:asset:${a.id}`;
        addNode({
            id,
            type: "asset",
            label: clean(a.title, 80) || "Asset",
            cluster: "market",
            clusterLabel: "Assets",
            createdAt: iso(a.createdAt),
            updatedAt: iso(a.createdAt),
            source: "Asset listing",
            summary:
                a.priceUsd != null
                    ? `${a.status} - $${a.priceUsd.toFixed(2)}`
                    : `Status: ${a.status}.`,
            href: at("assets"),
            size: 1.4,
            avatarUrl: a.thumbnailUrl ?? null,
            meta: {
                Status: a.status,
                ...(a.priceUsd != null ? { Price: `$${a.priceUsd.toFixed(2)}` } : {}),
            },
        });
        addEdge(id, ROOT, "belongs-to");
    }

    /* ---- Board tasks --------------------------------------------------- */
    for (const t of tasks) {
        const id = `org:task:${t.id}`;
        addNode({
            id,
            type: "task",
            label: clean(t.title, 80) || "Task",
            cluster: "tasks",
            clusterLabel: "Boards",
            createdAt: iso(t.updatedAt),
            updatedAt: iso(t.updatedAt),
            source: "Board task",
            summary: `Status: ${String(t.status)}.`,
            href: at("boards"),
            size: 1,
            meta: { Status: String(t.status) },
        });
        const parent = caseNodeId.get(t.caseId);
        addEdge(id, parent ?? ROOT, "belongs-to");
    }

    /* ---- Skills (what the org says it can deliver) --------------------- */
    // Organization.skillRoles is a curated, normalised list on the org record,
    // so every skill node here is something a human explicitly set.
    const skillLabel = new Map(SKILL_ROLES.map((r) => [r.key, r.label] as const));
    for (const key of skillKeys) {
        const id = `org:skill:${key}`;
        addNode({
            id,
            type: "skill",
            label: clean(skillLabel.get(key) ?? key, 60) || key,
            cluster: "skills",
            clusterLabel: "Skills",
            createdAt: iso(org?.createdAt ?? null),
            updatedAt: null,
            source: "Organization skill",
            summary: "A discipline this organization lists as its own.",
            href: at("settings"),
            size: 1.2,
            meta: { Key: key },
        });
        addEdge(id, ROOT, "belongs-to");
    }
    // Listing→skill edges are queued before the skill nodes exist, so re-run
    // them now that both ends are present (addEdge no-ops on missing nodes).
    for (const l of listings) {
        if (l.role && skillKeys.has(l.role)) {
            addEdge(`org:listing:${l.id}`, `org:skill:${l.role}`, "referenced-in");
        }
    }

    /* ---- Stats + timeline ---------------------------------------------- */
    const stats: Record<string, number> = {};
    let min: string | null = null;
    let max: string | null = null;
    for (const n of nodes) {
        if (n.type === "you") continue;
        stats[n.type] = (stats[n.type] ?? 0) + 1;
        const stamp = n.updatedAt ?? n.createdAt;
        if (stamp) {
            if (!min || stamp < min) min = stamp;
            if (!max || stamp > max) max = stamp;
        }
    }

    // Chip = the org's own collaborative identity type. "Other" is a real
    // stored kind but a useless chip, so it falls back to the generic word.
    const kindRaw = (ORG_KIND_LABELS as Record<string, string>)[
        String(org?.kind ?? "")
    ];
    const kindChip = !kindRaw || kindRaw === "Other" ? "Organization" : kindRaw;

    return {
        generatedAt: new Date().toISOString(),
        viewer: { id: ROOT, label },
        hub: {
            id: ROOT,
            label,
            handle: slug ? `@${slug}` : null,
            chip: kindChip,
            avatarUrl: org?.logoUrl ?? null,
            since: iso(org?.createdAt ?? null),
            sinceLabel: "Organization since",
            href: base,
            hrefLabel: "Open organization home",
            summary:
                clean(org?.tagline, 200) ||
                "Everything this organization owns and builds connects back here.",
        },
        nodes,
        edges,
        stats,
        timeline: { min, max },
    };
}
