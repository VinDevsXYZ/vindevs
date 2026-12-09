// View model for /profile/admissions — this account's skill-admission record.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Only DECIDED applications are listed. A pending one belongs on the
// application page, not here: this is the record of what was approved and what
// was refused, and a row with no decision on it would read as a refusal.
//
// Guild names are resolved once per guild rather than once per row; a member
// with eighty decisions across four guilds would otherwise make eighty lookups.

import { getGuildById } from "@/services/GuildService";
import { getSkillRoleLabel } from "@/services/SkillRoleService";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

export type AdmissionRow = {
    id: string;
    skillKey: string;
    skillLabel: string;
    guildId: string;
    guildName: string;
    /** "approved" or "denied"; nothing else reaches this list. */
    status: string;
    decidedAt: Date | string | null;
    reviewerName: string;
    /** The reviewer's note, when they left one. */
    notes: string | null;
};

export type ProfileAdmissionsData = {
    rows: AdmissionRow[];
    approvedCount: number;
    deniedCount: number;
};

export const load: ViewLoader<ProfileAdmissionsData> = async (
    ctx,
): Promise<ViewResult<ProfileAdmissionsData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/profile/admissions",
        };
    }

    const all = await Prisma.skillApplication
        .findMany({
            where: { applicantId: ctx.session.user.id },
            orderBy: { updatedAt: "desc" },
            take: 80,
            include: { reviewer: { select: { discordId: true } } },
        })
        // A failed read shows an empty record rather than taking the profile
        // down; the page says there are no decisions either way.
        .catch(() => []);

    const decided = all.filter((application) => {
        const status = String(application.status ?? "").toLowerCase();
        return status === "approved" || status === "denied";
    });

    const guildNames = new Map<string, string>();
    for (const application of decided) {
        if (guildNames.has(application.guildId)) continue;
        const guild = await getGuildById(application.guildId);
        guildNames.set(application.guildId, guild?.name ?? application.guildId);
    }

    const rows: AdmissionRow[] = decided.map((application) => ({
        id: application.id,
        skillKey: application.skillKey,
        skillLabel: getSkillRoleLabel(application.skillKey),
        guildId: application.guildId,
        guildName: guildNames.get(application.guildId) ?? application.guildId,
        status: String(application.status ?? "").toLowerCase(),
        decidedAt:
            application.approvedAt ??
            application.updatedAt ??
            application.createdAt,
        reviewerName:
            application.reviewer?.discordId ?? application.reviewerId ?? "-",
        notes: application.reviewerMessage?.trim() || null,
    }));

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Admissions",
                navActive: "/profile",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                rows,
                approvedCount: rows.filter((row) => row.status === "approved")
                    .length,
                deniedCount: rows.filter((row) => row.status === "denied")
                    .length,
            },
        },
    };
};

export default load;
