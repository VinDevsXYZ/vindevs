import { listCasesForUser } from "@/services/CaseService";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import type { ViewLoader } from "../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceSummary,
} from "./_workspace";

type RoleKey = "owner" | "dispute" | "developer" | "client";

const ROLE_LABEL: Record<RoleKey, string> = {
    owner: "Owner",
    dispute: "Dispute staff",
    developer: "Developer",
    client: "Client",
};

// Capability matrix rendered for transparency and enforced server-side by
// the case-access check (isParticipant / isAdmin) in each API. Dispute staff
// only join a workspace when a dispute is escalated.
const CAPABILITIES: Array<{
    label: string;
    client: boolean;
    developer: boolean;
    dispute: boolean;
}> = [
    { label: "Send messages", client: true, developer: true, dispute: true },
    {
        label: "Create & edit tasks",
        client: true,
        developer: true,
        dispute: true,
    },
    { label: "Write documents", client: true, developer: true, dispute: true },
    {
        label: "Upload deliveries",
        client: false,
        developer: true,
        dispute: true,
    },
    {
        label: "Fund & request payments",
        client: true,
        developer: true,
        dispute: true,
    },
    {
        label: "Release funds & resolve disputes",
        client: false,
        developer: false,
        dispute: true,
    },
    {
        label: "Manage members & roles",
        client: false,
        developer: false,
        dispute: true,
    },
];

type WorkspaceMembersData = {
    workspaces: WorkspaceSummary[];
    active: WorkspaceSummary | null;
    capabilities: typeof CAPABILITIES;
    members: Array<{
        role: RoleKey;
        roleLabel: string;
        name: string;
        avatarUrl: string | null;
        isViewer: boolean;
    }>;
};

export const load: ViewLoader<WorkspaceMembersData> = async (ctx) => {
    if (!ctx.session) return workspaceLogin("/workspaces/members");
    const userId = ctx.session.user.id;
    const workspaces = (await listCasesForUser(userId)).filter(
        (w) => !isHiddenGuildId(w.guildId),
    );
    const requestedId = typeof ctx.query.w === "string" ? ctx.query.w : null;
    const active = requestedId
        ? (workspaces.find((w) => w.id === requestedId) ?? null)
        : (workspaces[0] ?? null);

    if (!active) {
        return {
            kind: "view",
            envelope: {
                shell: workspaceShell(ctx, "Members - Workspaces"),
                data: {
                    workspaces: workspaces.map(workspaceSummary),
                    active: null,
                    capabilities: CAPABILITIES,
                    members: [],
                },
            },
        };
    }

    const access = await resolveMiddlemanCaseAccess(active.id, userId);
    const rec = access.caseRecord;

    const roster: Array<{ id: string; role: RoleKey }> = [];
    const seen = new Set<string>();
    const push = (id: string | null | undefined, role: RoleKey) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        roster.push({ id, role });
    };
    if (rec) {
        // Functional roles first so a requester who is ALSO the client or
        // developer keeps their real role; a distinct requester (e.g. a staff
        // opener) falls through to "Owner".
        push(rec.assignedMiddlemanId, "dispute");
        push(rec.developerId, "developer");
        push(rec.clientId, "client");
        push(rec.requesterId, "owner");
    }
    const summaries = await resolveMiddlemanUserSummaries(
        roster.map((r) => r.id),
    );

    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                `Members - ${active.title}`,
                "Workspace members, roles, and permissions.",
            ),
            data: {
                workspaces: workspaces.map(workspaceSummary),
                active: workspaceSummary(active),
                capabilities: CAPABILITIES,
                members: roster.map(({ id, role }) => ({
                    role,
                    roleLabel: ROLE_LABEL[role],
                    name:
                        summaries.get(id)?.username ?? `User ${id.slice(0, 5)}`,
                    avatarUrl: summaries.get(id)?.avatarUrl ?? null,
                    isViewer: id === userId,
                })),
            },
        },
    };
};
