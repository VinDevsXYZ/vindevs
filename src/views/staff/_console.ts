import { canManageVinDevsStaff } from "@/services/GuildService";
import { resolveStaffGuildsForUser } from "@/services/StaffService/access";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import type { ViewContext } from "../_types";

export const readStaffConsoleIdentity = async (ctx: ViewContext) => {
    if (!ctx.session) return null;
    const userId = ctx.session.user.id;
    const isSuperuser = canManageVinDevsStaff(userId);
    const snapshot = await resolveStaffAccessSnapshot(userId);
    const staffGuilds = await resolveStaffGuildsForUser(userId, snapshot);
    const sessionUser = ctx.sessionUser && {
        ...ctx.sessionUser,
        staffGuilds: staffGuilds.map(({ id, name }) => ({ id, name })),
        staffAccess: snapshot,
    };
    return { isSuperuser, snapshot, sessionUser };
};
