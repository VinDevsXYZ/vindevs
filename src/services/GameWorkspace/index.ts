import { randomUUID } from "node:crypto";
import type {
    GameImport,
    GameOperationsReading,
} from "@contracts/game-operations";
import { Prisma } from "@/utils/prisma";
import {
    gameProjectLimits,
    type GameProjectMessage,
    type GameProjectTask,
    type GameStudioEscrowContract,
    type GameStudioHub,
    type GameStudioPlan,
    type GameTaskObservation,
} from "@contracts/game-projects";

const CHAT_PATH_PREFIX = "__chat__/";
const STUDIO_HUB_PATH = "__studio__/config.json";
const emptyStudioHub = (): GameStudioHub => ({
    team: [],
    plans: [],
    videos: [],
    mcpServerUrl: "",
    mcpNotes: "",
    competitors: [],
    knowledgeLinks: [],
    budget: [],
    risks: [],
    creditsUsd: 0,
    escrowTasks: [],
});
const projectFields = { id: true, name: true, universeId: true } as const;
const MAX_PROJECTS = 50;
const MAX_TASKS = 200;
const MAX_NOTES = 100;
const MAX_CHAT_MESSAGES = 200;
export const listGameProjects = (ownerId: string) =>
    Prisma.gameWorkspaceProject.findMany({
        where: { ownerId },
        select: projectFields,
        orderBy: { createdAt: "desc" },
        take: MAX_PROJECTS,
    });

export const gameProjectForOwner = (ownerId: string, id: string) =>
    Prisma.gameWorkspaceProject.findFirst({
        where: { ownerId, id },
        select: projectFields,
    });

function sanitizeHttpUrl(value: unknown, max = 300) {
    const raw = field(value, max);
    if (!raw) return "";
    try {
        const parsed = new URL(raw);
        return parsed.protocol === "https:" || parsed.protocol === "http:"
            ? parsed.toString()
            : "";
    } catch {
        return "";
    }
}

function normalizeStudioHub(raw: unknown): GameStudioHub {
    const src =
        raw && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : {};
    const team = Array.isArray(src.team)
        ? src.team.slice(0, 30).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const name = row ? field(row.name, 80) : "";
              if (!name) return [];
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      name,
                      role: row
                          ? field(row.role, 60) || "Developer"
                          : "Developer",
                      handle: row ? field(row.handle, 80) : "",
                  },
              ];
          })
        : [];
    const plans = Array.isArray(src.plans)
        ? src.plans.slice(0, 40).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const title = row ? field(row.title, 140) : "";
              if (!title) return [];
              const status: GameStudioPlan["status"] =
                  row?.status === "in-progress" || row?.status === "shipped"
                      ? row.status
                      : "planned";
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      title,
                      status,
                      detail: row ? field(row.detail, 600) : "",
                  },
              ];
          })
        : [];
    const videos = Array.isArray(src.videos)
        ? src.videos.slice(0, 20).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const url = row ? sanitizeHttpUrl(row.url, 300) : "";
              if (!url) return [];
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      title: (row ? field(row.title, 140) : "") || "Video",
                      url,
                  },
              ];
          })
        : [];
    const competitors = Array.isArray(src.competitors)
        ? src.competitors
              .slice(0, 20)
              .map((item) => field(item, 160))
              .filter(Boolean)
        : [];
    const knowledgeLinks = Array.isArray(src.knowledgeLinks)
        ? src.knowledgeLinks.slice(0, 30).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const url = row ? sanitizeHttpUrl(row.url, 300) : "";
              const title = row ? field(row.title, 140) : "";
              if (!url || !title) return [];
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      title,
                      url,
                  },
              ];
          })
        : [];
    const budget = Array.isArray(src.budget)
        ? src.budget.slice(0, 30).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const label = row ? field(row.label, 100) : "";
              if (!label) return [];
              const allocatedUsd = Math.max(0, Number(row?.allocatedUsd) || 0);
              const spentUsd = Math.max(0, Number(row?.spentUsd) || 0);
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      label,
                      allocatedUsd,
                      spentUsd,
                  },
              ];
          })
        : [];
    const risks = Array.isArray(src.risks)
        ? src.risks.slice(0, 30).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const title = row ? field(row.title, 140) : "";
              if (!title) return [];
              const severity: "low" | "medium" | "high" =
                  row?.severity === "high" || row?.severity === "low"
                      ? row.severity
                      : "medium";
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      title,
                      severity,
                      mitigation: row ? field(row.mitigation, 400) : "",
                  },
              ];
          })
        : [];
    const trimCap = (value: unknown, limit: number) =>
        typeof value === "string" ? value.trim().slice(0, limit) : "";
    const sanitizeSignature = (value: unknown) => {
        if (typeof value !== "string") return "";
        const trimmed = value.trim();
        if (!trimmed) return "";
        if (trimmed.startsWith("data:image/png;base64,")) {
            return trimmed.length <= 60_000 &&
                /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(trimmed)
                ? trimmed
                : "";
        }
        return trimmed.replace(/[\r\n\t]+/g, " ").slice(0, 120);
    };
    const sanitizeContract = (
        raw: unknown,
    ): GameStudioEscrowContract | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const row = raw as Record<string, unknown>;
        const contractNumber =
            trimCap(row.contractNumber, 40) ||
            `VD-CTR-${Date.now().toString(36).toUpperCase()}`;
        const invoiceNumber =
            trimCap(row.invoiceNumber, 40) ||
            `VD-INV-${Date.now().toString(36).toUpperCase()}`;
        const clientLegalName = trimCap(row.clientLegalName, 120);
        const developerLegalName = trimCap(row.developerLegalName, 120);
        const scopeSummary = trimCap(row.scopeSummary, 1600);
        const clientSignature = sanitizeSignature(row.clientSignature);
        const developerSignature = sanitizeSignature(row.developerSignature);
        const adultsConfirmed = Boolean(row.adultsConfirmed);
        const platformDisclaimerConfirmed = Boolean(
            row.platformDisclaimerConfirmed,
        );
        const signedAt =
            adultsConfirmed &&
            platformDisclaimerConfirmed &&
            clientLegalName.length >= 2 &&
            developerLegalName.length >= 2 &&
            clientSignature &&
            developerSignature &&
            typeof row.signedAt === "string" &&
            Number.isFinite(Date.parse(row.signedAt))
                ? new Date(row.signedAt).toISOString()
                : null;
        return {
            contractNumber,
            invoiceNumber,
            clientLegalName,
            developerLegalName,
            scopeSummary,
            clientSignature,
            developerSignature,
            adultsConfirmed,
            platformDisclaimerConfirmed,
            signedAt,
        };
    };

    const rawCredits = Number(src.creditsUsd);
    const creditsUsd = Number.isFinite(rawCredits)
        ? Math.max(0, Math.min(1_000_000, Math.round(rawCredits)))
        : 0;
    const escrowTasks = Array.isArray(src.escrowTasks)
        ? src.escrowTasks.slice(0, 40).flatMap((entry) => {
              const row =
                  entry && typeof entry === "object"
                      ? (entry as Record<string, unknown>)
                      : null;
              const taskTitle = row ? field(row.taskTitle, 140) : "";
              const developerName = row ? field(row.developerName, 80) : "";
              const amountUsd = Math.max(
                  1,
                  Math.min(
                      1_000_000,
                      Math.round(Number(row?.amountUsd ?? 0) || 0),
                  ),
              );
              if (!taskTitle || !developerName) return [];
              const founderApproved = Boolean(row?.founderApproved);
              const developerApproved = Boolean(row?.developerApproved);
              const rawStatus = row?.status;
              let status: "escrow" | "released" | "mod_review" | "refunded" =
                  rawStatus === "released" ||
                  rawStatus === "mod_review" ||
                  rawStatus === "refunded"
                      ? rawStatus
                      : "escrow";
              if (status === "escrow" && founderApproved && developerApproved) {
                  status = "released";
              }
              const createdAt =
                  typeof row?.createdAt === "string" &&
                  Number.isFinite(Date.parse(row.createdAt))
                      ? new Date(row.createdAt).toISOString()
                      : undefined;
              return [
                  {
                      id: row
                          ? field(row.id, 60) || randomUUID()
                          : randomUUID(),
                      taskTitle,
                      developerName,
                      ...(row && trimCap(row.memberId, 60)
                          ? { memberId: trimCap(row.memberId, 60) }
                          : {}),
                      amountUsd,
                      status,
                      founderApproved,
                      developerApproved,
                      disputeReason: row ? field(row.disputeReason, 240) : "",
                      ...(createdAt ? { createdAt } : {}),
                      ...(row?.contract
                          ? { contract: sanitizeContract(row.contract) }
                          : {}),
                  },
              ];
          })
        : [];
    return {
        team,
        plans,
        videos,
        mcpServerUrl: sanitizeHttpUrl(src.mcpServerUrl, 300),
        mcpNotes: field(src.mcpNotes, 1500),
        competitors,
        knowledgeLinks,
        budget,
        risks,
        creditsUsd,
        escrowTasks,
    };
}

function parseChatNote(note: {
    id: string;
    path: string;
    body: string;
    createdAt: Date;
}): GameProjectMessage | null {
    if (!note.path.startsWith(CHAT_PATH_PREFIX)) return null;
    try {
        const parsed = JSON.parse(note.body) as Partial<GameProjectMessage>;
        if (typeof parsed.body !== "string" || !parsed.body.trim()) return null;
        return {
            id: note.id,
            authorId:
                typeof parsed.authorId === "string" ? parsed.authorId : "",
            authorName:
                typeof parsed.authorName === "string" &&
                parsed.authorName.trim()
                    ? parsed.authorName.trim()
                    : "Developer",
            body: parsed.body,
            createdAt:
                typeof parsed.createdAt === "string"
                    ? parsed.createdAt
                    : note.createdAt.toISOString(),
        };
    } catch {
        return null;
    }
}

export async function readGameProject(projectId: string) {
    const [tasks, rawNotes, snapshots] = await Promise.all([
        Prisma.gameWorkspaceTask.findMany({
            where: { projectId },
            orderBy: { createdAt: "desc" },
            take: MAX_TASKS,
            select: {
                id: true,
                title: true,
                instructions: true,
                checks: true,
                done: true,
                status: true,
                priority: true,
                assigneeId: true,
                dueDate: true,
                observation: true,
            },
        }),
        Prisma.gameWorkspaceNote.findMany({
            where: { projectId },
            orderBy: { path: "asc" },
            take: MAX_NOTES + MAX_CHAT_MESSAGES,
            select: { id: true, path: true, body: true, createdAt: true },
        }),
        Prisma.gameWorkspaceSnapshot.findMany({
            where: { projectId },
            orderBy: { createdAt: "desc" },
            take: 20,
            select: { id: true, reading: true },
        }),
    ]);
    const notes: { id: string; path: string; body: string }[] = [];
    const messages: GameProjectMessage[] = [];
    let hub = emptyStudioHub();
    for (const entry of rawNotes) {
        if (entry.path === STUDIO_HUB_PATH) {
            try {
                hub = normalizeStudioHub(JSON.parse(entry.body));
            } catch {
                hub = emptyStudioHub();
            }
        } else if (entry.path.startsWith(CHAT_PATH_PREFIX)) {
            const parsed = parseChatNote(entry);
            if (parsed) messages.push(parsed);
        } else if (notes.length < MAX_NOTES) {
            notes.push({ id: entry.id, path: entry.path, body: entry.body });
        }
    }
    messages.sort((left, right) =>
        left.createdAt.localeCompare(right.createdAt),
    );
    return {
        tasks: tasks.map(({ observation, ...task }) => ({
            ...task,
            status: (task.done
                ? "done"
                : task.status === "doing"
                  ? "doing"
                  : "todo") as GameProjectTask["status"],
            priority: (["high", "urgent"].includes(task.priority ?? "")
                ? task.priority
                : "normal") as GameProjectTask["priority"],
            assigneeId: task.assigneeId ?? null,
            dueDate: task.dueDate ?? null,
            observation: observation as GameTaskObservation | null,
        })),
        notes,
        messages,
        hub,
        snapshots: snapshots.map(({ id, reading }) => ({
            id,
            reading: reading as unknown as GameOperationsReading,
        })),
    };
}

export async function listGameProjectMessages(projectId: string) {
    const rows = await Prisma.gameWorkspaceNote.findMany({
        where: { projectId },
        orderBy: { createdAt: "asc" },
        take: MAX_NOTES + MAX_CHAT_MESSAGES,
        select: { id: true, path: true, body: true, createdAt: true },
    });
    return rows
        .map(parseChatNote)
        .filter((msg): msg is GameProjectMessage => Boolean(msg))
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export async function createGameProjectMessage(
    ownerId: string,
    projectId: string,
    authorName: string,
    rawBody: unknown,
): Promise<
    | { ok: true; messages: GameProjectMessage[] }
    | { error: string; status?: number }
> {
    const project = await gameProjectForOwner(ownerId, projectId);
    if (!project) return { error: "Game project not found.", status: 404 };
    const body = typeof rawBody === "string" ? rawBody.trim() : "";
    if (!body || body.length > 2000) {
        return { error: "Enter a message between 1 and 2,000 characters." };
    }
    const createdAt = new Date().toISOString();
    const record: GameProjectMessage = {
        id: randomUUID(),
        authorId: ownerId,
        authorName: authorName.trim() || "Developer",
        body,
        createdAt,
    };
    const path = `${CHAT_PATH_PREFIX}${Date.now()}-${record.id.slice(0, 8)}`;
    await Prisma.gameWorkspaceNote.create({
        data: {
            projectId,
            path,
            body: JSON.stringify(record),
        },
    });
    return { ok: true, messages: await listGameProjectMessages(projectId) };
}

const field = (value: unknown, limit: number) =>
    typeof value === "string" && value.trim().length <= limit
        ? value.trim()
        : "";

function universe(value: unknown) {
    const id = field(value, 16);
    return /^[1-9]\d{0,15}$/.test(id) ? id : null;
}

export type GameWorkspaceWrite =
    | { error: string; status?: number }
    | { id?: string; count?: number; task?: GameProjectTask; ok: true };

export async function createGameProject(
    ownerId: string,
    body: Record<string, unknown>,
): Promise<GameWorkspaceWrite> {
    const name = field(body.name, 100);
    if (!name)
        return { error: "Enter a project name of up to 100 characters." };
    const universeId = universe(body.universeId);
    if (body.universeId && !universeId)
        return { error: "Enter a Roblox Universe ID or leave it blank." };
    if (
        (await Prisma.gameWorkspaceProject.count({ where: { ownerId } })) >=
        MAX_PROJECTS
    )
        return {
            error: "This account has reached 50 game projects.",
            status: 409,
        };
    const project = await Prisma.gameWorkspaceProject.create({
        data: { ownerId, name, universeId },
        select: projectFields,
    });
    return { ok: true, id: project.id };
}

function observation(value: unknown): GameTaskObservation | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const raw = value as Record<string, unknown>;
    if (
        raw.kind !== "Price comparison" &&
        raw.kind !== "LiveOps" &&
        raw.kind !== "SecOps"
    )
        return;
    const universeId = universe(raw.universeId);
    const experience = field(raw.experience, 160);
    const detail = field(raw.detail, 1800);
    const observedAt = field(raw.observedAt, 40);
    if (
        !universeId ||
        !experience ||
        !detail ||
        !observedAt ||
        !Number.isFinite(Date.parse(observedAt))
    )
        return;
    return {
        kind: raw.kind,
        universeId,
        experience,
        detail,
        observedAt: new Date(observedAt).toISOString(),
    };
}

export async function changeGameProject(
    ownerId: string,
    projectId: string,
    body: Record<string, unknown>,
): Promise<GameWorkspaceWrite> {
    const project = await gameProjectForOwner(ownerId, projectId);
    if (!project) return { error: "Game project not found.", status: 404 };

    const taskMetadata = async () => {
        const status = body.taskStatus ?? "todo";
        const priority = body.priority ?? "normal";
        if (
            !["todo", "doing", "done"].includes(String(status)) ||
            !["normal", "high", "urgent"].includes(String(priority))
        )
            return { error: "Choose a valid task status and priority." };
        const assigneeId = field(body.assigneeId, 80) || null;
        const dueDate = field(body.dueDate, 10) || null;
        if ((body.assigneeId && !assigneeId) || (body.dueDate && !dueDate))
            return { error: "Choose a valid owner and due date." };
        if (
            dueDate &&
            (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
                !Number.isFinite(Date.parse(dueDate)) ||
                new Date(dueDate).toISOString().slice(0, 10) !== dueDate)
        )
            return { error: "Choose a valid due date." };
        if (assigneeId) {
            const { hub } = await readGameProject(projectId);
            if (!(hub.team ?? []).some((member) => member.id === assigneeId))
                return { error: "Choose a member of this project." };
        }
        return {
            status: String(status),
            priority: String(priority),
            assigneeId,
            dueDate,
            done: status === "done",
        };
    };
    if (body.action === "create-task" || body.action === "update-task") {
        const title = field(body.title, 160);
        const instructions = field(body.instructions, 4000);
        const checks = field(body.checks, 2400);
        if (!title)
            return { error: "Enter a task name of up to 160 characters." };
        if ((body.instructions && !instructions) || (body.checks && !checks))
            return { error: "Shorten the task instructions or checks." };
        const metadata = await taskMetadata();
        if ("error" in metadata) return { error: metadata.error! };
        if (body.action === "update-task") {
            const id = field(body.taskId, 80);
            if (!id) return { error: "Choose a task." };
            const updated = await Prisma.gameWorkspaceTask.updateMany({
                where: { id, projectId },
                data: { title, instructions, checks, ...metadata },
            });
            return updated.count
                ? { ok: true, id }
                : { error: "Task not found.", status: 404 };
        }
        const source = observation(body.observation);
        if (
            body.observation != null &&
            (!source ||
                (project.universeId &&
                    source.universeId !== project.universeId))
        ) {
            return { error: "Choose a project for this Roblox experience." };
        }
        if (
            (await Prisma.gameWorkspaceTask.count({ where: { projectId } })) >=
            MAX_TASKS
        )
            return {
                error: "This project has reached 200 tasks.",
                status: 409,
            };
        const task = await Prisma.gameWorkspaceTask.create({
            data: {
                projectId,
                title,
                instructions,
                checks,
                ...metadata,
                ...(source ? { observation: source } : {}),
            },
        });
        return {
            ok: true,
            id: task.id,
            task: {
                id: task.id,
                title,
                instructions,
                checks,
                ...metadata,
                status: metadata.status as GameProjectTask["status"],
                priority: metadata.priority as GameProjectTask["priority"],
                observation: source ?? null,
            },
        };
    }

    if (body.action === "delete-task") {
        const id = field(body.taskId, 80);
        if (!id) return { error: "Choose a task." };
        const removed = await Prisma.gameWorkspaceTask.deleteMany({
            where: { id, projectId },
        });
        return removed.count
            ? { ok: true, id }
            : { error: "Task not found.", status: 404 };
    }

    if (body.action === "set-task-status") {
        const id = field(body.taskId, 80);
        if (
            !id ||
            (typeof body.done !== "boolean" &&
                !["todo", "doing", "done"].includes(String(body.taskStatus)))
        )
            return { error: "Select a task status." };
        const updated = await Prisma.gameWorkspaceTask.updateMany({
            where: { id, projectId },
            data: {
                done: body.taskStatus
                    ? body.taskStatus === "done"
                    : Boolean(body.done),
                status: body.taskStatus
                    ? String(body.taskStatus)
                    : body.done
                      ? "done"
                      : "todo",
            },
        });
        return updated.count
            ? { ok: true, id }
            : { error: "Task not found.", status: 404 };
    }

    if (body.action === "import-notes") {
        if (
            !Array.isArray(body.notes) ||
            !body.notes.length ||
            body.notes.length > gameProjectLimits.files
        )
            return { error: "Choose up to 24 Markdown notes to import." };
        const notes = new Map<string, string>();
        for (const raw of body.notes) {
            const path = field(raw?.path, 240);
            const content = field(raw?.body, gameProjectLimits.note);
            if (
                !/\.md$/i.test(path) ||
                path.split("/").some((part) => !part || part.startsWith(".")) ||
                /[\\\x00-\x1f]/.test(path) ||
                !content
            ) {
                return {
                    error: "Use named Markdown files with readable text.",
                };
            }
            if (notes.has(path))
                return {
                    error: "The selected notes contain the same path twice.",
                };
            notes.set(path, content);
        }
        if (
            [...notes.values()].reduce(
                (size, value) => size + value.length,
                0,
            ) > gameProjectLimits.total
        )
            return { error: "Choose a smaller group of notes." };
        const existing = await Prisma.gameWorkspaceNote.findMany({
            where: { projectId },
            select: { path: true },
        });
        const nextPaths = new Set([
            ...existing
                .map((note) => note.path)
                .filter(
                    (notePath) =>
                        !notePath.startsWith(CHAT_PATH_PREFIX) &&
                        notePath !== STUDIO_HUB_PATH,
                ),
            ...notes.keys(),
        ]);
        if (nextPaths.size > MAX_NOTES)
            return {
                error: "This project has reached 100 notes.",
                status: 409,
            };
        for (const [path, content] of notes) {
            await Prisma.gameWorkspaceNote.upsert({
                where: { projectId_path: { projectId, path } },
                update: { body: content },
                create: { projectId, path, body: content },
            });
        }
        return { ok: true, count: notes.size };
    }

    if (body.action === "update-studio-hub") {
        const hub = normalizeStudioHub(body.hub);
        const existingHubNote = await Prisma.gameWorkspaceNote.findUnique({
            where: {
                projectId_path: { projectId, path: STUDIO_HUB_PATH },
            },
            select: { body: true },
        });
        let prevHub = emptyStudioHub();
        if (existingHubNote?.body) {
            try {
                prevHub = normalizeStudioHub(JSON.parse(existingHubNote.body));
            } catch {
                prevHub = emptyStudioHub();
            }
        }
        const sumCommitted = (source: GameStudioHub) =>
            (source.creditsUsd ?? 0) +
            (source.escrowTasks ?? []).reduce(
                (acc, task) =>
                    task.status === "escrow" || task.status === "mod_review"
                        ? acc + (task.amountUsd || 0)
                        : acc,
                0,
            );
        if (sumCommitted(hub) > sumCommitted(prevHub)) {
            return {
                error: "VinDevs Credits must be charged via live payment checkout.",
                status: 400,
            };
        }
        await Prisma.gameWorkspaceNote.upsert({
            where: {
                projectId_path: { projectId, path: STUDIO_HUB_PATH },
            },
            update: { body: JSON.stringify(hub) },
            create: {
                projectId,
                path: STUDIO_HUB_PATH,
                body: JSON.stringify(hub),
            },
        });
        return { ok: true };
    }

    return { error: "Choose a valid project action." };
}

export async function creditGameProjectBalance(
    ownerId: string,
    projectId: string,
    amountUsd: number,
) {
    const project = await gameProjectForOwner(ownerId, projectId);
    if (!project) {
        throw new Error("Game project not found or not owned by buyer.");
    }
    const addAmount = Math.max(0, Math.round(Number(amountUsd) || 0));
    if (addAmount <= 0) {
        throw new Error("Project credit amount must be greater than zero.");
    }
    const current = await readGameProject(projectId);
    const nextCredits = Math.min(
        1_000_000,
        (current.hub.creditsUsd ?? 0) + addAmount,
    );
    const nextHub: GameStudioHub = {
        ...current.hub,
        creditsUsd: nextCredits,
    };
    await Prisma.gameWorkspaceNote.upsert({
        where: {
            projectId_path: { projectId, path: STUDIO_HUB_PATH },
        },
        update: { body: JSON.stringify(nextHub) },
        create: {
            projectId,
            path: STUDIO_HUB_PATH,
            body: JSON.stringify(nextHub),
        },
    });
    return nextCredits;
}

export async function readGameSnapshot(projectId: string, snapshotId?: string) {
    const entry = await Prisma.gameWorkspaceSnapshot.findFirst({
        where: { projectId, ...(snapshotId ? { id: snapshotId } : {}) },
        orderBy: { createdAt: "desc" },
        select: { id: true, inputs: true, reading: true },
    });
    if (!entry) return null;
    return {
        id: entry.id,
        inputs: entry.inputs as unknown as GameImport[],
        reading: entry.reading as unknown as GameOperationsReading,
    };
}

export async function saveGameSnapshot(
    projectId: string,
    inputs: GameImport[],
    reading: GameOperationsReading,
) {
    await Prisma.gameWorkspaceSnapshot.create({
        data: { projectId, inputs, reading },
    });
}

const CONSULTATION_LABELS = {
    liveops: "LiveOps",
    secops: "SecOps",
    monetization: "Monetization",
    other: "Other",
} as const;

export async function bookVinDevsConsultation(options: {
    ownerId: string;
    ownerName: string;
    projectId?: string;
    projectName?: string;
    focus: string;
    nature: string;
}): Promise<
    { ok: true; projectId: string } | { error: string; status?: number }
> {
    const focusKey = options.focus.toLowerCase();
    if (
        focusKey !== "liveops" &&
        focusKey !== "secops" &&
        focusKey !== "monetization" &&
        focusKey !== "other"
    ) {
        return {
            error: "Select LiveOps, SecOps, Monetization, or Other.",
            status: 400,
        };
    }

    const nature = options.nature.trim().slice(0, 2000);
    if (!nature) {
        return {
            error: "Describe the nature of the consultation first.",
            status: 400,
        };
    }

    let resolvedId = options.projectId?.trim() || "";
    if (resolvedId) {
        const existing = await gameProjectForOwner(options.ownerId, resolvedId);
        if (!existing) {
            return {
                error: "Selected game project was not found.",
                status: 404,
            };
        }
    } else {
        const created = await createGameProject(options.ownerId, {
            name:
                options.projectName?.trim() ||
                `VinDevs ${CONSULTATION_LABELS[focusKey]} Consultation`,
        });
        if ("error" in created) return created;
        if (!created.id) {
            return {
                error: "Could not create a game project for consultation.",
                status: 500,
            };
        }
        resolvedId = created.id;
    }

    const focusLabel = CONSULTATION_LABELS[focusKey];
    const current = await readGameProject(resolvedId);
    const consultantMember = {
        id: "vindevs-advisory",
        name: "VinDevs Advisory Team",
        role: `VinDevs Consultant (${focusLabel})`,
        handle: "@VinDevs",
    };

    const nextTeam = current.hub.team.some((m) => m.id === "vindevs-advisory")
        ? current.hub.team.map((m) =>
              m.id === "vindevs-advisory" ? consultantMember : m,
          )
        : [consultantMember, ...current.hub.team];

    const nextHub: GameStudioHub = {
        ...current.hub,
        team: nextTeam,
        plans: [
            {
                id: randomUUID(),
                title: `VinDevs ${focusLabel} Consultation`,
                status: "in-progress",
                detail: nature,
            },
            ...current.hub.plans,
        ],
    };

    const saved = await changeGameProject(options.ownerId, resolvedId, {
        action: "update-studio-hub",
        hub: nextHub,
    });
    if ("error" in saved) return saved;

    await createGameProjectMessage(
        options.ownerId,
        resolvedId,
        options.ownerName || "Founder",
        `Booked VinDevs Consultation (${focusLabel}): ${nature}`,
    );

    return { ok: true, projectId: resolvedId };
}
