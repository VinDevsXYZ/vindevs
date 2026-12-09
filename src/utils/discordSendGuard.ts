import {
    ButtonInteraction,
    ChatInputCommandInteraction,
    CommandInteraction,
    DMChannel,
    Message,
    ModalSubmitInteraction,
    NewsChannel,
    TextChannel,
    ThreadChannel,
    User,
    WebhookClient,
} from "discord.js";
import {
    hasComponentsV2Flag,
    normalizeMessagePayloadToComponentsV2,
} from "@/utils/discordComponentsV2";

let installed = false;

const hasLegacyMessageSurface = (payload: Record<string, unknown>) => {
    const content = payload.content;
    const embeds = payload.embeds;
    const components = payload.components;

    return (
        (typeof content === "string" && content.trim().length > 0) ||
        (Array.isArray(embeds) && embeds.length > 0) ||
        (Array.isArray(components) && components.length > 0)
    );
};

const normalizeSendPayload = (payload: unknown) => {
    if (typeof payload === "string") {
        return normalizeMessagePayloadToComponentsV2({ content: payload });
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return payload;
    }

    const record = payload as Record<string, unknown>;
    if (!hasLegacyMessageSurface(record)) return payload;
    if (!hasComponentsV2Flag(record.flags)) return payload;

    return normalizeMessagePayloadToComponentsV2(record);
};

const patchMethod = (
    prototype: Record<string, unknown> | undefined,
    methodName: string
) => {
    if (!prototype) return;
    const original = prototype[methodName];
    if (typeof original !== "function") return;
    if ((original as { __componentsV2Guard?: boolean }).__componentsV2Guard) {
        return;
    }

    const wrapped = function (
        this: unknown,
        payload: unknown,
        ...args: unknown[]
    ) {
        return original.call(this, normalizeSendPayload(payload), ...args);
    };
    (wrapped as { __componentsV2Guard?: boolean }).__componentsV2Guard = true;
    prototype[methodName] = wrapped;
};

export const installDiscordComponentsV2SendGuard = () => {
    if (installed) return;
    installed = true;

    [
        CommandInteraction,
        ChatInputCommandInteraction,
        ButtonInteraction,
        ModalSubmitInteraction,
    ].forEach((InteractionClass) => {
        patchMethod(
            InteractionClass.prototype as unknown as Record<string, unknown>,
            "reply"
        );
        patchMethod(
            InteractionClass.prototype as unknown as Record<string, unknown>,
            "editReply"
        );
        patchMethod(
            InteractionClass.prototype as unknown as Record<string, unknown>,
            "followUp"
        );
    });

    [Message].forEach((MessageClass) => {
        patchMethod(
            MessageClass.prototype as unknown as Record<string, unknown>,
            "reply"
        );
    });

    [User, TextChannel, DMChannel, NewsChannel, ThreadChannel, WebhookClient].forEach(
        (SendClass) => {
            patchMethod(
                SendClass.prototype as unknown as Record<string, unknown>,
                "send"
            );
        }
    );
};
