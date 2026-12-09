/* Dependencies */
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import type { AutocompleteInteraction, Guild } from "discord.js";
import { DiscordAPIError, RESTJSONErrorCodes } from "discord.js";

/* Functions */
import { colourRoles } from "@/services/colourService";
import {
    fetchDiscordMember,
    fetchDiscordRolebyName,
} from "@/services/secondProfileService";

export class AutocompleteHandler extends InteractionHandler {
    /* Constructor */
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Autocomplete,
        });
    }

    /* Run Function */
    public override async run(
        interaction: AutocompleteInteraction,
        result: InteractionHandler.ParseResult<this>
    ) {
        if (interaction.responded) return;
        try {
            return await interaction.respond(result);
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code ===
                    RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged
            ) {
                return;
            }
            throw error;
        }
    }

    /* Parse Function */
    public override async parse(interaction: AutocompleteInteraction) {
        if (interaction.commandName !== "color") return this.none();

        // Variables
        const interactionGuild = interaction.guild as Guild;
        const focusedOption = interaction.options.getFocused(true);

        const objectEntries = Object.values(colourRoles);
        const passedEntries = [];

        // Fetch Member
        const discordMember = await fetchDiscordMember(
            interaction.user.id,
            interactionGuild.id
        );

        for (const role of objectEntries) {
            if (discordMember && role.roleLock) {
                const roleLock = await fetchDiscordRolebyName(
                    role.roleLock,
                    interactionGuild.id
                );

                if (roleLock) {
                    const hasAdmin =
                        discordMember.permissions.has("Administrator");
                    const hasRole = discordMember.roles.cache.has(roleLock.id);

                    if (hasAdmin || hasRole) {
                        passedEntries.push(role);
                    }
                }
            } else {
                passedEntries.push(role);
            }
        }

        switch (focusedOption.name) {
            case "name": {
                return this.some(
                    passedEntries.map((role) => ({
                        name: role.colourDisplayName,
                        value: role.colourRole,
                    }))
                );
            }
            default:
                return this.none();
        }
    }
}
