// Dependencies
import Cache from "node-cache";
import { Listener } from "@sapphire/framework";
import { Events, type Message } from "discord.js";

// Functions
import { CreateDetectionLog } from "@/services/ProfileService/Alts/Manager";

// Rate Limit
const rateLimit = new Cache({ stdTTL: 86400 }); // 24 Hours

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
        if (rateLimit.has(msg.author.id)) return;

        rateLimit.set(msg.author.id, true);
        await CreateDetectionLog(msg.author.id, msg.guildId ?? undefined);
    }
}
