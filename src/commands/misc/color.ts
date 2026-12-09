// Configs
import config from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

// Dependencies
import { Command } from "@sapphire/framework";
import { Guild, Role } from "discord.js";

/* Functions */
import { colourRoles } from "@/services/colourService";
import {
    fetchDiscordMember,
    fetchDiscordRolebyName,
} from "@/services/secondProfileService";

export default class extends Command {
    /* Constructor */
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    /* Register Command */
    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) => {
                builder
                    .setName("color")
                    .setDescription("Select a color role.")
                    .addStringOption((opt) =>
                        opt
                            .setName("name")
                            .setDescription("The name of the colour to choose.")
                            .setAutocomplete(true)
                            .setRequired(true)
                    );
            },
            {
                includeWebsiteGuilds: false,
                additionalGuildIds: [config.discordApp.servers.main],
            }
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        await interaction.deferReply({
            flags: ["Ephemeral"],
        });

        // Variables
        const chosenRole = interaction.options.getString("name");
        const interactionGuild = interaction.guild as Guild;

        // Fetch Variables
        let fetchedRoles: Role[] = [];
        const discordMember = await fetchDiscordMember(
            interaction.user.id,
            interactionGuild.id
        );

        // Guild Check
        if (!discordMember) {
            return await interaction.editReply("Could not find member.");
        }

        // Fetch Roles
        let selectedRoleObject;
        let selectedRoleKey;
        for (const colour of Object.values(colourRoles)) {
            const fetchRole = await fetchDiscordRolebyName(
                colour.colourRole,
                interactionGuild.id
            );

            if (fetchRole) {
                fetchedRoles.push(fetchRole);
            }

            if (fetchRole && chosenRole === colour.colourRole) {
                selectedRoleObject = fetchRole;
                selectedRoleKey = colour;
            }
        }

        // Check Role Exists
        if (!selectedRoleObject || !selectedRoleKey) {
            return await interaction.editReply(
                "Could not find the specified color role."
            );
        }

        // Role Lock Check
        if (selectedRoleKey.roleLock) {
            // Fetch Role Lock
            const roleLock = await fetchDiscordRolebyName(
                selectedRoleKey.roleLock,
                interactionGuild.id
            );

            if (!roleLock) {
                return await interaction.editReply(
                    "Could not fetch the role lock."
                );
            }

            // Height Check
            const hasAdmin = discordMember.permissions.has("Administrator");
            const hasRole = discordMember.roles.cache.has(roleLock.id);

            if (!hasAdmin && !hasRole) {
                return await interaction.editReply(
                    "You do not have permission to use this role."
                );
            }
        }

        // Add Role
        await discordMember.roles.add(selectedRoleObject.id);

        // Remove Other Roles
        for (const role of fetchedRoles) {
            const newRole = role.id === selectedRoleObject.id;

            if (!newRole && discordMember.roles.cache.has(role.id)) {
                await discordMember.roles.remove(role.id);
            }
        }

        // Return Added
        return await interaction.editReply(
            "Successfully added the color role."
        );
    }
}
