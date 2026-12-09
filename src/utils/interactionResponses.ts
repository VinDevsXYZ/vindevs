import {
    ChatInputCommandInteraction,
    DiscordAPIError,
    MessageFlags,
    type InteractionEditReplyOptions,
    type InteractionReplyOptions,
    RESTJSONErrorCodes,
} from "discord.js";
import { markInteractionStatus } from "@/services/InteractionLogService";
import {
    hasComponentsV2Flag,
    normalizeMessagePayloadToComponentsV2,
} from "@/utils/discordComponentsV2";

const SUPPRESSED_INTERACTION_CODES = new Set<number>([
    RESTJSONErrorCodes.UnknownInteraction,
    RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged,
]);

const TRANSIENT_RETRY_ATTEMPTS = 2;
const TRANSIENT_RETRY_DELAY_MS = 250;

const isTransientDiscordFailure = (error: unknown) => {
    if (!error || typeof error !== "object") return false;
    if (!("status" in error) || typeof error.status !== "number") {
        return false;
    }
    return error.status >= 500 && error.status < 600;
};

const delay = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

const withTransientDiscordRetry = async <T>(
    action: () => Promise<T>
): Promise<T> => {
    let attempt = 0;
    while (true) {
        try {
            return await action();
        } catch (error) {
            attempt += 1;
            if (
                !isTransientDiscordFailure(error) ||
                attempt >= TRANSIENT_RETRY_ATTEMPTS
            ) {
                throw error;
            }
            await delay(TRANSIENT_RETRY_DELAY_MS * attempt);
        }
    }
};

type InteractionGuardContext = {
    interactionId?: string;
    successStatus?: string;
    errorStatus?: string;
    successMetadata?: Record<string, unknown>;
    errorMetadata?: Record<string, unknown>;
};

export const withUnknownInteractionGuard = async <T>(
    action: () => Promise<T>,
    context?: InteractionGuardContext
): Promise<T | null> => {
    const updateStatus = async (
        status: string | undefined,
        metadata?: Record<string, unknown>
    ) => {
        if (!context?.interactionId || !status) return;
        try {
            await markInteractionStatus(context.interactionId, status, metadata);
        } catch (error) {
            console.error("Failed to update interaction log status:", error);
        }
    };

    try {
        const result = await withTransientDiscordRetry(action);
        await updateStatus(context?.successStatus, context?.successMetadata);
        return result;
    } catch (error) {
        const errorCode =
            error instanceof DiscordAPIError
                ? typeof error.code === "string"
                    ? Number.parseInt(error.code, 10)
                    : error.code
                : null;
        if (
            error instanceof DiscordAPIError &&
            errorCode !== null &&
            Number.isFinite(errorCode) &&
            SUPPRESSED_INTERACTION_CODES.has(errorCode)
        ) {
            await updateStatus(context?.errorStatus, {
                ...(context?.errorMetadata ?? {}),
                errorCode: error.code,
                message: error.message,
            });
            return null;
        }
        throw error;
    }
};

export const ensureEphemeralReply = async (
    interaction: ChatInputCommandInteraction
): Promise<boolean> => {
    if (interaction.deferred || interaction.replied) return true;
    const result = await withUnknownInteractionGuard(
        () => interaction.deferReply({ flags: MessageFlags.Ephemeral }),
        {
            interactionId: interaction.id,
            successStatus: "deferred",
            errorStatus: "expired",
        }
    );
    return result !== null;
};

export const respondToInteraction = async (
    interaction: ChatInputCommandInteraction,
    payload: InteractionReplyOptions | InteractionEditReplyOptions
): Promise<unknown | null> => {
    const normalizedPayload = hasComponentsV2Flag(
        (payload as { flags?: unknown }).flags
    )
        ? normalizeMessagePayloadToComponentsV2(payload)
        : payload;

    if (interaction.deferred || interaction.replied) {
        const { ephemeral, flags, ...rest } =
            normalizedPayload as InteractionReplyOptions &
                InteractionEditReplyOptions;
        void ephemeral;
        const editPayload = rest as unknown as InteractionEditReplyOptions;
        if (Array.isArray(flags)) {
            editPayload.flags = flags.filter(
                (flag) =>
                    flag === "SuppressEmbeds" || flag === "IsComponentsV2"
            ) as InteractionEditReplyOptions["flags"];
        }
        return withUnknownInteractionGuard(
            () => interaction.editReply(editPayload),
            {
                interactionId: interaction.id,
                successStatus: "responded",
                errorStatus: "expired",
            }
        );
    }

    return withUnknownInteractionGuard(
        () => {
            const {
                ephemeral,
                flags,
                ...rest
            } = normalizedPayload as InteractionReplyOptions &
                InteractionEditReplyOptions;
            const replyFlags = Array.isArray(flags)
                ? [...flags]
                : flags
                  ? [flags]
                  : [];
            if (
                ephemeral !== false &&
                !replyFlags.includes("Ephemeral") &&
                !replyFlags.includes(MessageFlags.Ephemeral)
            ) {
                replyFlags.push(MessageFlags.Ephemeral);
            }
            return interaction.reply({
                ...(rest as unknown as InteractionReplyOptions),
                flags: replyFlags as InteractionReplyOptions["flags"],
            });
        },
        {
            interactionId: interaction.id,
            successStatus: "responded",
            errorStatus: "expired",
        }
    );
};
