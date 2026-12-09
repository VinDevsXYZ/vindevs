import { createCsrfToken } from "@/services/AuthService/csrf";
import { fetchCaseForUser, listCasesForUser } from "@/services/CaseService";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import {
    resolveMessageBlockMedia,
    resolveMiddlemanAttachmentUrl,
} from "@/services/MiddlemanService/attachments";
import { resolveChatPosting } from "@/services/MiddlemanService/dealFlow";
import { decodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { aggregateReactionsForMessages } from "@/services/MiddlemanService/reactions";
import type { DealCaseViewData } from "@contracts/workspaces";
import type { ViewLoader } from "../_types";
import { workspaceLogin, workspaceShell } from "../workspaces/_workspace";

export const load: ViewLoader<DealCaseViewData> = async (ctx) => {
    const caseId = ctx.params.caseId;
    if (!caseId) {
        return {
            kind: "error",
            status: 404,
            code: "case_not_found",
            message: "Deal room not found.",
        };
    }
    if (!ctx.session) {
        return workspaceLogin(`/cases/${encodeURIComponent(caseId)}`);
    }

    const userId = ctx.session.user.id;
    const [detail, summaries] = await Promise.all([
        fetchCaseForUser(caseId, userId),
        listCasesForUser(userId),
    ]);
    if (!detail) {
        return {
            kind: "error",
            status: 404,
            code: "case_not_found",
            message: "This deal room is unavailable.",
        };
    }

    const matchedSummary = summaries.find((item) => item.id === detail.id);
    const title =
        detail.dealTitle?.trim() ||
        matchedSummary?.title ||
        "Protected Deal Room";
    const posting = resolveChatPosting(detail as never);
    const reactions = await aggregateReactionsForMessages(
        detail.messages.map((m) => m.id),
        userId,
    );

    const viewerRole: DealCaseViewData["viewerRole"] =
        detail.clientId === userId
            ? "client"
            : detail.developerId === userId
              ? "developer"
              : "reviewer";

    return {
        kind: "view",
        cacheControl: "no-store, private",
        envelope: {
            shell: workspaceShell(
                ctx,
                title,
                "Deal status, milestones, files, and project messages.",
            ),
            data: {
                id: detail.id,
                title,
                caseStatus: detail.caseStatus,
                dealValue: detail.dealValue,
                nextAction: detail.nextAction,
                waitingOn: detail.waitingOn,
                createdAt: new Date(detail.createdAt).toISOString(),
                updatedAt: new Date(detail.updatedAt).toISOString(),
                client: detail.client,
                developer: detail.developer,
                viewerId: userId,
                viewerRole,
                posting,
                csrfToken: createCsrfToken(ctx.session.id),
                thread: {
                    authors: [...detail.messageAuthors],
                    messages: detail.messages.map(
                        ({ id, authorId, createdAt, content }) => {
                            const payload = resolveMessageBlockMedia(
                                decodeMiddlemanMessageContent(content),
                            );
                            return {
                                id,
                                authorId,
                                createdAt: new Date(createdAt).toISOString(),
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
                                reactions: reactions.get(id) ?? [],
                            };
                        },
                    ),
                },
                files: detail.files.map((file) => ({
                    id: file.id,
                    fileName: file.fileName,
                    fileType: file.fileType,
                    fileSize: file.fileSize,
                    uploadedAt: new Date(file.uploadedAt).toISOString(),
                    url: file.storagePath.startsWith("/api/media/")
                        ? signMediaPath(file.storagePath, 60 * 60 * 24 * 7)
                        : file.storagePath,
                })),
            },
        },
    };
};
