// Dependencies
import { Listener } from "@sapphire/framework";
import { Events, type GuildMember } from "discord.js";

// Functions
import { UpdateRoles } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { logPrismaError, VindbDatabase } from "@/utils/prisma";

export default class extends Listener {
    constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, {
            ...options,
            event: Events.GuildMemberAdd,
        });
    }

    public async run(member: GuildMember) {
        if (member.user.bot) return;
        if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) return;

        if (member.pending) {
            setTimeout(async () => {
                try {
                    const fresh = await member.guild.members
                        .fetch(member.id)
                        .catch(() => null);
                    if (!fresh || fresh.pending) return;
                    await fetchProfile(fresh.id);
                    await UpdateRoles(fresh.id, fresh.guild.id);
                } catch (error) {
                    logPrismaError("Failed to auto update roles after delay", error);
                }
            }, 15000);
        }

        try {
            await fetchProfile(member.id);
            return await UpdateRoles(member.id, member.guild.id);
        } catch (error) {
            logPrismaError("Failed to auto update roles", error);
            return null;
        }
    }
}
