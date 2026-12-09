/**
 * Automod gateway listeners.
 *
 * Two pieces in one file, each with an explicit `name:`, Sapphire's store
 * keys pieces by name and two unnamed pieces in the same file silently evict
 * one another. `MessageAuditLog.ts` is the in-repo precedent.
 *
 * These listeners deliberately do nothing beyond handing the message to the
 * service. All gating (managed guild, config off, immunity, dedupe) lives in
 * `evaluateMessage` so the create and edit paths cannot drift apart.
 */

import { Listener } from "@sapphire/framework";
import { Events, type Message, type PartialMessage } from "discord.js";
import { evaluateMessage } from "@/services/AutomodService";

export class AutomodMessageCreateListener extends Listener<
    typeof Events.MessageCreate
> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options,
    ) {
        super(context, {
            ...options,
            name: "automod-message-create",
            event: Events.MessageCreate,
        });
    }

    public async run(message: Message) {
        await evaluateMessage(message);
    }
}

export class AutomodMessageUpdateListener extends Listener<
    typeof Events.MessageUpdate
> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options,
    ) {
        super(context, {
            ...options,
            name: "automod-message-update",
            event: Events.MessageUpdate,
        });
    }

    /**
     * Re-scan on edit.
     *
     * Posting something clean and editing it into a scam is a complete bypass
     * of any create-only filter, so this path is not optional.
     *
     * Unlike the audit log, embed-only updates are NOT discarded here: Discord's
     * link unfurl arrives as a `messageUpdate` a second after posting, and the
     * unfurled title/description of a casino landing page is high-grade
     * intelligence we would otherwise throw away.
     */
    public async run(
        oldMessage: Message | PartialMessage,
        newMessage: Message | PartialMessage,
    ) {
        let hydrated: Message;
        try {
            hydrated = newMessage.partial
                ? await newMessage.fetch()
                : (newMessage as Message);
        } catch {
            // Deleted between the edit and our fetch, nothing to moderate.
            return;
        }

        if (hydrated.author?.bot) return;

        const contentChanged =
            oldMessage.partial || oldMessage.content !== hydrated.content;
        const embedsChanged =
            (oldMessage.embeds?.length ?? 0) !== hydrated.embeds.length;

        if (!contentChanged && !embedsChanged) return;

        await evaluateMessage(hydrated, { isEdit: true });
    }
}
