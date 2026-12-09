import { Listener } from "@sapphire/framework";
import { Events, type MessageReaction, type PartialMessageReaction, type PartialUser, type User } from "discord.js";
import { syncMiddlemanMessageReactionsFromDiscord } from "@/services/MiddlemanService/reactionSync";

export default class MiddlemanDMReactionAddListener extends Listener {
    constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, { ...options, event: Events.MessageReactionAdd });
    }

    public async run(
        reaction: MessageReaction | PartialMessageReaction,
        user: User | PartialUser
    ) {
        if (user.bot) return;
        try {
            const resolvedReaction = reaction.partial
                ? await reaction.fetch()
                : reaction;
            const resolvedMessage = resolvedReaction.message.partial
                ? await resolvedReaction.message.fetch()
                : resolvedReaction.message;
            await syncMiddlemanMessageReactionsFromDiscord(resolvedMessage);
        } catch {
            // Non-fatal sync path.
        }
    }
}
