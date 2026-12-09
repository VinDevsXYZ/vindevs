import {
    isAdmissionsEvaluator,
    isAdmissionsLeader,
    loadAdmissionsConfig,
    resolveAdmissionsCategory,
} from "@/services/AdmissionsService";
import { getGuildById } from "@/services/GuildService";
import { getSkillRoleKeyLabel } from "@/services/SkillRoleService";
import { Prisma } from "@utils/prisma";
import type { ViewLoader } from "../../_types";

const readQueue = async (userId: string) => {
    const [applications, canEditConfig, config] = await Promise.all([
        Prisma.skillApplication.findMany({
            where: { status: "Pending" },
            orderBy: { createdAt: "asc" },
            take: 50,
        }),
        isAdmissionsLeader(userId),
        loadAdmissionsConfig(),
    ]);
    const guildNames = new Map<string, Promise<string>>();
    const queue = await Promise.all(
        applications.map(async (application) => {
            let guildName = guildNames.get(application.guildId);
            if (!guildName) {
                guildName = getGuildById(application.guildId).then(
                    (guild) => guild?.name ?? application.guildId,
                );
                guildNames.set(application.guildId, guildName);
            }
            const name = await guildName;
            const skillLabel = await getSkillRoleKeyLabel(
                application.guildId,
                application.skillKey,
            );
            return {
                id: application.id,
                applicantId: application.applicantId,
                createdAt: application.createdAt,
                guildName: name,
                skillLabel,
                category: resolveAdmissionsCategory(application.skillKey),
            };
        }),
    );

    return {
        queue,
        admissionsConfig: canEditConfig
            ? {
                  bulletin: config.bulletin,
                  updatedAt: config.updatedAt,
                  updatedBy: config.updatedBy,
                  updatedByViewer: config.updatedBy === userId,
                  codeExampleCount: config.codeExampleCount,
                  modelExampleCount: config.modelExampleCount,
                  generalExampleCount: config.generalExampleCount,
                  allowedLinkHosts: config.allowedLinkHosts,
                  allowedImageHosts: config.allowedImageHosts,
                  allowedVideoHosts: config.allowedVideoHosts,
                  allowedModelHosts: config.allowedModelHosts,
                  requireEnsurers: config.requireEnsurers,
              }
            : null,
    };
};

type StaffAdmissionsData =
    | { state: "sign_in" }
    | { state: "forbidden" }
    | ({ state: "ready" } & Awaited<ReturnType<typeof readQueue>>);

export const load: ViewLoader<StaffAdmissionsData> = async (ctx) => {
    const shell = {
        title: "Admissions",
        navActive: "/staff/admissions",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };
    if (!ctx.session) {
        return {
            kind: "view",
            status: 401,
            envelope: { shell, data: { state: "sign_in" } },
        };
    }

    const { id } = ctx.session.user;
    if (!(await isAdmissionsEvaluator(id))) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        };
    }

    const data = await readQueue(id);
    return {
        kind: "view",
        envelope: { shell, data: { state: "ready", ...data } },
    };
};
