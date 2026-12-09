import { Listener } from "@sapphire/framework";
import { Events, type GuildMember } from "discord.js";
import { queueRoleSync } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { VindbDatabase } from "@/utils/prisma";

export default class extends Listener {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            event: Events.GuildMemberUpdate,
        });
    }

    public async run(oldMember: GuildMember, newMember: GuildMember) {
        if (!newMember || newMember.user.bot) return;
        if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) return;
        const wasPending = Boolean(oldMember?.pending);
        const isPending = Boolean(newMember?.pending);
        const completedScreening = wasPending && !isPending;
        const rolesChanged =
            oldMember.roles.cache.size !== newMember.roles.cache.size ||
            oldMember.roles.cache.some(
                (role) => !newMember.roles.cache.has(role.id)
            );
        if (!completedScreening && !rolesChanged) return;

        try {
            const profile = await fetchProfile(newMember.id);
            await queueRoleSync(newMember.id, newMember.guild.id, { profile });
        } catch (error) {
            console.error(
                "Failed to update roles after member state change:",
                error
            );
        }
    }
}
