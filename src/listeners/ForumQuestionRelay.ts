import { Listener } from "@sapphire/framework";
import { Events, type Message } from "discord.js";
import { sendAiOpsLog } from "@/services/AiOpsLogService";

const QUESTION_START_REGEX = /^(how|what|when|where|why|who|can|could|should|is|are|do|does|did)\b/i;

const looksLikeQuestion = (content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return false;
    if (trimmed.includes("?")) return true;
    return QUESTION_START_REGEX.test(trimmed);
};

export default class ForumQuestionRelayListener extends Listener<typeof Events.MessageCreate> {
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
        if (message.author.bot) return;
        if (!message.channel.isDMBased()) return;

        const content = message.content?.trim() ?? "";
        if (!looksLikeQuestion(content)) return;
        if (!message.reference?.messageId) return;

        const reference = await message.fetchReference().catch(() => null);
        const botId = this.container.client.user?.id ?? null;
        if (!reference || !botId || reference.author?.id !== botId) return;

        await sendAiOpsLog({
            title: "DM Question Reply",
            key: `dm-question:${message.id}`,
            autoUpdate: true,
            lines: [
                `DM User: <@${message.author.id}> (${message.author.id})`,
                `Reference message: ${reference.id}`,
                `Message URL: ${message.url}`,
                "",
                content.slice(0, 1200),
            ],
        }).catch(() => null);
    }
}
