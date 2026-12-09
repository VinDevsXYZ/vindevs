import { Prisma } from "@utils/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

type CaseRecord = NonNullable<
    Awaited<ReturnType<typeof Prisma.middlemanCase.findUnique>>
>;

export type MiddlemanCaseRoles = {
    isSuperuser: boolean;
    hasGuildAccess: boolean;
    isAssigned: boolean;
    isDeveloper: boolean;
    isClient: boolean;
    isParticipant: boolean;
    /** Staff/assigned reviewer acting in an admin capacity on this case. */
    isAdmin: boolean;
};

export type MiddlemanCaseAccess =
    | { status: 200; caseRecord: CaseRecord; roles: MiddlemanCaseRoles; error?: undefined }
    | { status: 404 | 403; caseRecord: null; roles: null; error: string };

/**
 * Shared access gate for every middleman case endpoint. Returns the case record
 * plus role flags so handlers can apply role-aware rules without re-querying.
 */
export const resolveMiddlemanCaseAccess = async (
    caseId: string,
    userId: string
): Promise<MiddlemanCaseAccess> => {
    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });

    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return { status: 404, caseRecord: null, roles: null, error: "Case not found." };
    }

    const isSuperuser = canManageVinDevsStaff(userId);
    // Legacy cases treat the requester as assigned (self-managed rooms). For
    // Protected Deal cases (dealStage set) the requester is just a participant
    //, otherwise a hiring-post applicant would get admin-capacity powers
    // (approve own milestones, force releases) on their own deal.
    const isAssigned =
        caseRecord.assignedMiddlemanId === userId ||
        (!caseRecord.dealStage && caseRecord.requesterId === userId);
    const isDeveloper = caseRecord.developerId === userId;
    const isClient = caseRecord.clientId === userId;
    const isParticipant = isDeveloper || isClient;

    // Direct participants resolve from the case record + session alone; skip
    // the Discord member fetch + staff snapshot (this gate runs on every chat
    // poll/send, and the member fetch is an uncached REST call).
    if (isSuperuser || isAssigned || isParticipant) {
        return {
            status: 200,
            caseRecord,
            roles: {
                isSuperuser,
                hasGuildAccess: false,
                isAssigned,
                isDeveloper,
                isClient,
                isParticipant,
                isAdmin: isSuperuser || isAssigned,
            },
        };
    }

    const member = await fetchDiscordMember(userId, caseRecord.guildId);
    const memberRoleIds = member ? member.roles.cache.map((role) => role.id) : [];
    const access = await resolveStaffAccessSnapshot(userId, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasGuildAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");

    if (!hasGuildAccess) {
        return {
            status: 403,
            caseRecord: null,
            roles: null,
            error: "You are not allowed to view this case.",
        };
    }

    return {
        status: 200,
        caseRecord,
        roles: {
            isSuperuser,
            hasGuildAccess,
            isAssigned,
            isDeveloper,
            isClient,
            isParticipant,
            isAdmin: hasGuildAccess,
        },
    };
};
