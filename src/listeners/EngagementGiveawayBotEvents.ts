import {
    Events,
    Listener,
    type ChatInputCommandAcceptedPayload,
    type ChatInputCommandErrorPayload,
    type ChatInputCommandSuccessPayload,
} from "@sapphire/framework";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";

const recordBotGiveawayEvent = (
    payload:
        | ChatInputCommandAcceptedPayload
        | ChatInputCommandSuccessPayload
        | ChatInputCommandErrorPayload,
    triggerKey: "upon_execution" | "upon_success" | "upon_error",
    extraMetadata?: Record<string, unknown>
) => {
    const userId = payload.interaction.user?.id;
    if (!userId || payload.interaction.user?.bot) return;

    void recordEngagementEvent({
        source: "BOT",
        targetKey: payload.command.name,
        triggerKey,
        userId,
        guildId: payload.interaction.guildId,
        channelId: payload.interaction.channelId,
        metadata: {
            commandId: payload.interaction.commandId,
            ...extraMetadata,
        },
    }).catch((error) => {
        console.error("Failed to record bot engagement event:", error);
    });
};

export class EngagementGiveawayAcceptedListener extends Listener<typeof Events.ChatInputCommandAccepted> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            name: "engagement-giveaway-chat-input-accepted",
            event: Events.ChatInputCommandAccepted,
        });
    }

    public run(payload: ChatInputCommandAcceptedPayload) {
        recordBotGiveawayEvent(payload, "upon_execution");
    }
}

export class EngagementGiveawaySuccessListener extends Listener<typeof Events.ChatInputCommandSuccess> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            name: "engagement-giveaway-chat-input-success",
            event: Events.ChatInputCommandSuccess,
        });
    }

    public run(payload: ChatInputCommandSuccessPayload) {
        recordBotGiveawayEvent(payload, "upon_success");
    }
}

export class EngagementGiveawayErrorListener extends Listener<typeof Events.ChatInputCommandError> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            name: "engagement-giveaway-chat-input-error",
            event: Events.ChatInputCommandError,
        });
    }

    public run(error: unknown, payload: ChatInputCommandErrorPayload) {
        recordBotGiveawayEvent(payload, "upon_error", {
            error: error instanceof Error ? error.message : String(error),
        });
    }
}
