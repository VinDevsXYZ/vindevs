// Configs
import { getGuildById } from "@/services/GuildService";

// Dependencies
import Cache from "node-cache";
import { Listener } from "@sapphire/framework";
import { Events, type Message } from "discord.js";

/* Functions */
import { UpdateRoles } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { VindbDatabase } from "@/utils/prisma";

const roleUpdateLimiter = new Cache({ stdTTL: 3600 });

export default class extends Listener {
    constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, {
            ...options,
            event: Events.MessageCreate,
        });
    }

    public async run(msg: Message) {
        if (msg.author.bot) return;
        if (msg.channel.isDMBased()) return;
        if (!msg.member || !msg.guildId) return;
        if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) return;

        const limiterKey = `${msg.guildId}:${msg.author.id}`;
        if (roleUpdateLimiter.has(limiterKey)) return;
        roleUpdateLimiter.set(limiterKey, true);

        const guildConfig = await getGuildById(msg.guildId);
        const verificationConfig = guildConfig?.verificationConfig ?? {};

        const verifiedRoleId = verificationConfig.verifiedRoleId;
        const unverifiedRoleId = verificationConfig.unverifiedRoleId;
        const shouldAutoAssignUnverified =
            verificationConfig.autoAssignUnverified !== false;

        const hasLegacyVerified = msg.member.roles.cache.find(
            (role) => role.name === "Legacy Verified"
        );

        const hasUnverified = unverifiedRoleId
            ? msg.member.roles.cache.has(unverifiedRoleId)
            : msg.member.roles.cache.some((role) => role.name === "Unverified");
        const hasVerified = verifiedRoleId
            ? msg.member.roles.cache.has(verifiedRoleId)
            : msg.member.roles.cache.some((role) => role.name === "Verified");

        if (!hasLegacyVerified && (hasVerified || hasUnverified || !shouldAutoAssignUnverified)) {
            return;
        }

        try {
            await UpdateRoles(msg.member.id, msg.guildId);
        } catch (error) {
            console.error("Failed to update roles:", error);
        }
    }
}
