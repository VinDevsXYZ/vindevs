import { Listener } from "@sapphire/framework";
import { Events, type Message } from "discord.js";
import { processDreamersCompanionMessage } from "@/services/DreamersCompanionService";

export default class DreamersCompanionMessageListener extends Listener<typeof Events.MessageCreate> {
    public constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, {
            ...options,
            event: Events.MessageCreate,
        });
    }

    public async run(message: Message) {
        await processDreamersCompanionMessage(message);
    }
}
