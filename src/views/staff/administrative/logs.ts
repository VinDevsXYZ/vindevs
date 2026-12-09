import { canManageVinDevsStaff } from "@/services/GuildService";
import { listInteractionLogs } from "@/services/InteractionLogService";
import { resolveStaffGuildsForUser } from "@/services/StaffService/access";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { queryString } from "../../_context";
import type { ViewLoader } from "../../_types";

type InteractionLog = Awaited<
    ReturnType<typeof listInteractionLogs>
>["entries"][number];

export type StaffInteractionLogsData =
    | { state: "forbidden" }
    | {
          state: "ready";
          limit: number;
          nextCursor: string | undefined;
          entries: Array<
              Pick<
                  InteractionLog,
                  | "interactionType"
                  | "commandName"
                  | "customId"
                  | "userId"
                  | "guildId"
                  | "channelId"
                  | "status"
                  | "payload"
                  | "lastEvent"
              > & {
                  timestamp: Date;
              }
          >;
      };

export const load: ViewLoader<StaffInteractionLogsData> = async (ctx) => {
    const userId = ctx.session?.user.id;
    const staffGuilds = userId ? await resolveStaffGuildsForUser(userId) : [];
    const isSuperuser = userId ? canManageVinDevsStaff(userId) : false;
    const access = userId ? await resolveStaffAccessSnapshot(userId) : null;
    const shell = {
        title: "Interaction logs",
        navActive: "/staff",
        sessionUser: ctx.sessionUser && {
            ...ctx.sessionUser,
            staffGuilds: staffGuilds.map(({ id, name }) => ({ id, name })),
            staffAccess: access ?? ctx.sessionUser.staffAccess ?? null,
        },
        showStaffNav: true,
    };

    if (
        !ctx.session ||
        !(isSuperuser || (access && hasDepartment(access, "administration")))
    ) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        };
    }

    const limitParam = queryString(ctx, "limit");
    const parsedLimit = limitParam ? Number(limitParam) : NaN;
    const limit = Number.isFinite(parsedLimit)
        ? Math.max(1, Math.min(parsedLimit, 100))
        : 50;
    const cursor = queryString(ctx, "cursor") || undefined;
    const { entries, nextCursor } = await listInteractionLogs({
        limit,
        cursor,
    });

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready",
                limit,
                nextCursor,
                entries: entries.map((log) => ({
                    timestamp: log.interactionTimestamp ?? log.createdAt,
                    interactionType: log.interactionType,
                    commandName: log.commandName,
                    customId: log.customId,
                    userId: log.userId,
                    guildId: log.guildId,
                    channelId: log.channelId,
                    status: log.status,
                    payload: log.payload,
                    lastEvent: log.lastEvent,
                })),
            },
        },
    };
};
