// Dependencies
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";

// Functions
import LinkContainer from "@/services/ProfileService/Generators/containers/LinkContainer";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { queueRoleSync } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { withUnknownInteractionGuard } from "@/utils/interactionResponses";

export class ButtonHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    // Interaction ID Check
    public override parse(interaction: ButtonInteraction) {
        if (interaction.customId !== "LINKED_REFRESH") return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        // Guild Check
        if (!interaction.inGuild()) {
            await withUnknownInteractionGuard(
                () =>
                    interaction.reply({
                        content: "This command must be ran in a guild!",
                        flags: ["Ephemeral"],
                    }),
                {
                    interactionId: interaction.id,
                    successStatus: "responded",
                    errorStatus: "expired",
                }
            );
            return;
        }

        // Defer Reply
        const deferResult = await withUnknownInteractionGuard(
            () => interaction.deferReply({ flags: ["Ephemeral"] }),
            {
                interactionId: interaction.id,
                successStatus: "deferred",
                errorStatus: "expired",
            }
        );
        if (deferResult === null) return;

        // Fetch Profile
        const profileCheck = await fetchProfile(interaction.user.id);

        /* No Linked Account */
        if (!profileCheck.robloxId) {
            await withUnknownInteractionGuard(
                () =>
                    interaction.editReply({
                        content: "We couldn't find your linked account.",
                    }),
                {
                    interactionId: interaction.id,
                    successStatus: "responded",
                    errorStatus: "expired",
                }
            );
            return;
        }

        /* LINKED ACCOUNT */

        // Update Roles
        // Update roles while the summary card is being rebuilt.
        void queueRoleSync(interaction.user.id, undefined, {
            allowDuringFailover: true,
            profile: profileCheck,
        });

        const LinkComponent = await LinkContainer(interaction.user.id, {
            prioritizeDiscordProfile: true,
            profile: profileCheck,
        });
        if (!LinkComponent) {
            await withUnknownInteractionGuard(
                () =>
                    interaction.editReply({
                        content:
                            "Linked account is refreshed, but we could not render the summary card right now.",
                    }),
                {
                    interactionId: interaction.id,
                    successStatus: "responded",
                    errorStatus: "expired",
                }
            );
            return;
        }

        // Return Component
        await withUnknownInteractionGuard(
            () =>
                interaction.editReply({
                    content: null,
                    components: LinkComponent,
                    flags: ["IsComponentsV2"],
                }),
            {
                interactionId: interaction.id,
                successStatus: "responded",
                errorStatus: "expired",
            }
        );
    }
}
