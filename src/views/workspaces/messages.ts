import { fetchCaseForUser, listCasesForUser } from "@/services/CaseService";
import { decodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { aggregateReactionsForMessages } from "@/services/MiddlemanService/reactions";
import {
    resolveMessageBlockMedia,
    resolveMiddlemanAttachmentUrl,
} from "@/services/MiddlemanService/attachments";
import { resolveChatPosting } from "@/services/MiddlemanService/dealFlow";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { listGameProjects } from "@/services/GameWorkspace";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import type { ViewContext, ViewResult } from "../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceCase,
    type WorkspaceSummary,
} from "./_workspace";

export type WorkspaceConversation = WorkspaceSummary &
    Pick<
        WorkspaceCase,
        "lastActivityAt" | "lastMessagePreview" | "unreadMessages"
    >;
const summary = (workspace: WorkspaceCase) => ({
    ...workspaceSummary(workspace),
    lastActivityAt: workspace.lastActivityAt,
    lastMessagePreview: workspace.lastMessagePreview,
    unreadMessages: workspace.unreadMessages,
    dealValue: workspace.dealValue,
    clientName: workspace.client.username,
    developerName: workspace.developer.username,
    clientAvatar: workspace.client.avatarUrl ?? null,
    developerAvatar: workspace.developer.avatarUrl ?? null,
});

const readMessages = async (
    ctx: ViewContext,
    userId: string,
    viewerName: string,
) => {
    const [rawWorkspaces, gameProjects] = await Promise.all([
        listCasesForUser(userId),
        listGameProjects(userId).catch(() => []),
    ]);
    const workspaces = rawWorkspaces.filter((w) => !isHiddenGuildId(w.guildId));
    const requestedId = typeof ctx.query.w === "string" ? ctx.query.w : null;
    const active = requestedId
        ? (workspaces.find((w) => w.id === requestedId) ?? null)
        : (workspaces[0] ?? null);

    // Same rule the deal surface and POST /message use. This pane hard-coded
    // data-can-post="1" for every workspace in the list, closed offers
    // included, so the composer accepted a message the API then 409'd.
    const posting = active
        ? resolveChatPosting(active as never)
        : { canPost: false, blockReason: null };

    // Server-render the thread with the same markup the deal surface uses.
    // This pane used to ship a skeleton and let workspace-chat.js rebuild every
    // message from JSON with its own idea of what a payment card looks like.
    const thread = active ? await fetchCaseForUser(active.id, userId) : null;
    const threadReactions = thread
        ? await aggregateReactionsForMessages(
              thread.messages.map((message) => message.id),
              userId,
          )
        : new Map();
    return {
        workspaces: workspaces.map(summary),
        gameProjects,
        active: active && {
            ...summary(active),
            client: active.client,
            developer: active.developer,
        },
        posting,
        viewerId: userId,
        viewerName,
        thread: thread
            ? {
                  id: thread.id,
                  authors: [...thread.messageAuthors],
                  messages: thread.messages.map(
                      ({ id, authorId, authorRole, content, createdAt }) => {
                          const payload = resolveMessageBlockMedia(
                              decodeMiddlemanMessageContent(content),
                          );
                          return {
                              id,
                              authorId,
                              authorRole,
                              createdAt,
                              payload: {
                                  ...payload,
                                  attachments: payload.attachments.map(
                                      (attachment) => ({
                                          ...attachment,
                                          url: resolveMiddlemanAttachmentUrl(
                                              attachment,
                                          ),
                                      }),
                                  ),
                              },
                              reactions: threadReactions.get(id) ?? [],
                          };
                      },
                  ),
              }
            : null,
    };
};

export const load = async (
    ctx: ViewContext,
): Promise<
    ViewResult<Awaited<ReturnType<typeof readMessages>> & { csrfToken: string }>
> => {
    if (!ctx.session) return workspaceLogin("/workspaces/messages");
    const { user } = ctx.session;
    const data = await readMessages(
        ctx,
        user.id,
        user.globalName || user.username || "",
    );
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                data.active
                    ? `Messages - ${data.active.title}`
                    : "Messages - Workspaces",
                "Chat across your VinDevs workspaces.",
            ),
            data: { ...data, csrfToken: createCsrfToken(ctx.session.id) },
        },
    };
};
