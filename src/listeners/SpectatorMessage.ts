import { Listener } from "@sapphire/framework";
import { Events, type Message } from "discord.js";
import { recordSpectatorMessage } from "@/services/SpectatorService";

export default class SpectatorMessageListener extends Listener<
    typeof Events.MessageCreate
> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            event: Events.MessageCreate,
        });
    }

    public async run(message: Message) {
        try {
            if (message.channel.isDMBased()) return;
            await recordSpectatorMessage(message);
        } catch {
            // Spectator ingestion must never disrupt the gateway.
        }
    }
}
