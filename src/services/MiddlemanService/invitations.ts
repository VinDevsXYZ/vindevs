import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@/utils/prisma";

// Persistence goes through the MiddlemanInvite model delegate (NOT
// $runCommandRaw): in VinDB local-only mode raw Mongo commands are silently
// skipped, which used to make invites report success while persisting nothing.
const inviteDelegate = () => (Prisma as any).middlemanInvite;

const DEFAULT_TTL_HOURS = 48;

export type MiddlemanInviteRecord = {
    id: string;
    caseId: string;
    token: string;
    inviteeId?: string | null;
    createdById: string;
    mode: "link" | "dm";
    expiresAt: Date | string;
    acceptedAt?: Date | string | null;
    acceptedById?: string | null;
    createdAt: Date | string;
};

export const listMiddlemanInvites = async (
    caseId: string
): Promise<MiddlemanInviteRecord[]> =>
    inviteDelegate().findMany({
        where: { caseId },
        orderBy: { createdAt: "desc" },
        take: 20,
    });

export const createMiddlemanInvite = async (input: {
    caseId: string;
    createdById: string;
    inviteeId?: string | null;
    mode: "link" | "dm";
    ttlHours?: number;
}) => {
    const ttlHours = Math.max(1, Math.min(24 * 14, input.ttlHours ?? DEFAULT_TTL_HOURS));
    const now = new Date();
    const record: MiddlemanInviteRecord = {
        id: `invite_${randomUUID()}`,
        caseId: input.caseId,
        token: randomBytes(24).toString("base64url"),
        inviteeId: input.inviteeId?.trim() || null,
        createdById: input.createdById,
        mode: input.mode,
        expiresAt: new Date(now.getTime() + ttlHours * 60 * 60 * 1000),
        acceptedAt: null,
        acceptedById: null,
        createdAt: now,
    };
    await inviteDelegate().create({ data: record });
    return record;
};

export const findMiddlemanInviteByToken = async (
    token: string
): Promise<MiddlemanInviteRecord | null> =>
    inviteDelegate()
        .findUnique({ where: { token } })
        .catch(() => null);

export const acceptMiddlemanInvite = async (token: string, userId: string) => {
    const invite = await findMiddlemanInviteByToken(token);
    if (!invite) return { invite: null, status: "missing" as const };
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
        return { invite, status: "expired" as const };
    }
    if (invite.inviteeId && invite.inviteeId !== userId) {
        return { invite, status: "wrong_user" as const };
    }
    const now = new Date();
    await inviteDelegate().update({
        where: { token },
        data: { acceptedAt: now, acceptedById: userId },
    });
    return {
        invite: { ...invite, acceptedAt: now, acceptedById: userId },
        status: "accepted" as const,
    };
};

export const serializeMiddlemanInvite = (invite: MiddlemanInviteRecord) => ({
    id: invite.id,
    caseId: invite.caseId,
    inviteeId: invite.inviteeId ?? null,
    mode: invite.mode,
    expiresAt: new Date(invite.expiresAt).toISOString(),
    acceptedAt: invite.acceptedAt ? new Date(invite.acceptedAt).toISOString() : null,
    acceptedById: invite.acceptedById ?? null,
});
