import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { ButtonInteraction, GuildMember } from "discord.js";
import { canManageBanlogs } from "@/services/BanlogService/access";
import { buildBanlogModal } from "./BanlogModal";

export class BanlogButtonGuardHandler extends InteractionHandler {
    public constructor(ctx: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (interaction.customId !== "BANLOG_OPEN_MODAL") return this.none();
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const memberRoleIds =
            interaction.member instanceof GuildMember
                ? [...interaction.member.roles.cache.keys()]
                : Array.isArray((interaction.member as { roles?: unknown })?.roles)
                  ? ((interaction.member as { roles: string[] }).roles)
                  : [];
        const isInvestigator = await canManageBanlogs(interaction.user.id, {
            guildId: interaction.guildId,
            memberRoleIds,
        });
        if (!isInvestigator) {
            return interaction.reply({
                content:
                    "You do not have permission to file banlogs. This tool is for scam investigators.",
                ephemeral: true,
            });
        }
        return interaction.showModal(buildBanlogModal());
    }
}
