import { Listener } from "@sapphire/framework";
import { Events, type Interaction } from "discord.js";
import { recordInteraction } from "@/services/InteractionLogService";

export default class InteractionLoggerListener extends Listener<typeof Events.InteractionCreate> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            event: Events.InteractionCreate,
        });
    }

    public async run(interaction: Interaction) {
        // Autocomplete fires on every keystroke; not worth a log row each time.
        if (interaction.isAutocomplete()) return;
        try {
            void recordInteraction(interaction);
        } catch (error) {
            console.error("Failed to persist interaction log:", error);
        }
    }
}
