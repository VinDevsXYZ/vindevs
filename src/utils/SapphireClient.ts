/*
 * SapphireClient
 *
 * This is a version of the Sapphire Discord Client, with some personal tweaks.
 */

import { SapphireClient, LogLevel } from "@sapphire/framework";
import {
    REST,
    Routes,
    GatewayIntentBits,
    Partials,
    Events,
    MessageFlags,
    type ChatInputCommandInteraction,
    type ClientEvents,
} from "discord.js";

type ShardDisconnectEvent = ClientEvents[Events.ShardDisconnect][0];
type ShardDisconnectShardId = ClientEvents[Events.ShardDisconnect][1];
type ShardReadyShardId = ClientEvents[Events.ShardReady][0];
type ShardReadyUnavailableGuilds = ClientEvents[Events.ShardReady][1];
type ShardResumeShardId = ClientEvents[Events.ShardResume][0];
type ShardResumeReplayedEvents = ClientEvents[Events.ShardResume][1];

const parsePositiveIntegerEnv = (
    value: string | undefined,
    fallback: number
) => {
    const parsed = Number.parseInt(value?.trim() ?? "", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const discordWaitGuildTimeoutMs = parsePositiveIntegerEnv(
    process.env.DISCORD_WAIT_GUILD_TIMEOUT_MS,
    15_000
);
const interactionAckWatchdogMs = parsePositiveIntegerEnv(
    process.env.DISCORD_INTERACTION_ACK_WATCHDOG_MS,
    1_500
);
const interactionFallbackDispatchMs = parsePositiveIntegerEnv(
    process.env.DISCORD_INTERACTION_FALLBACK_DISPATCH_MS,
    Math.max(interactionAckWatchdogMs + 500, 2_000)
);

export class Client extends SapphireClient {
    /* Public Variables */
    private AppToken: string;
    public AppId: string;

    /* Constructor */
    constructor(config: {
        token: string;
        clientid: string;
        shards?: "auto" | number[];
        shardCount?: number;
    }) {
        const shardingOptions = {
            ...(Array.isArray(config.shards) ? { shards: config.shards } : {}),
            ...(Array.isArray(config.shards) && typeof config.shardCount === "number"
                ? { shardCount: config.shardCount }
                : {}),
        };

        super({
            intents: Object.values(GatewayIntentBits).filter(
                (value): value is GatewayIntentBits => typeof value === "number"
            ),
            partials: Object.values(Partials).filter(
                (value): value is Partials => typeof value === "number"
            ),
            waitGuildTimeout: discordWaitGuildTimeoutMs,
            ...shardingOptions,
            logger: {
                level: LogLevel.Error,
            },
        });

        this.AppToken = config.token.trim();
        this.AppId = config.clientid.trim();

        // Sapphire loads command stores before super.login(), and those stores can
        // perform authenticated REST calls during boot.
        if (this.AppToken.length > 0) {
            this.rest.setToken(this.AppToken);
        }

        if (config.shards === "auto") {
            console.warn(
                "[BOT] SapphireClient: received shards='auto'. Falling back to Discord.js default single-process shard handling."
            );
        }

        const frameworkCommandRuns = new WeakSet<ChatInputCommandInteraction>();
        this.on(
            "chatInputCommandRun" as never,
            ((interaction: ChatInputCommandInteraction) => {
                frameworkCommandRuns.add(interaction);
                console.log(
                    `[BOT] Sapphire command run started: /${interaction.commandName} id=${interaction.id}.`
                );
            }) as never
        );
        this.on(
            "unknownChatInputCommand" as never,
            ((payload: {
                interaction?: ChatInputCommandInteraction;
                context?: { commandId?: string; commandName?: string };
            }) => {
                console.warn(
                    `[BOT] Sapphire could not resolve chat command: name=${payload.context?.commandName ?? payload.interaction?.commandName ?? "unknown"} id=${payload.context?.commandId ?? payload.interaction?.commandId ?? "unknown"}.`
                );
            }) as never
        );
        this.on(
            "chatInputCommandError" as never,
            ((error: unknown, payload?: { interaction?: ChatInputCommandInteraction }) => {
                console.error(
                    `[BOT] Sapphire chat command error for /${payload?.interaction?.commandName ?? "unknown"} id=${payload?.interaction?.id ?? "unknown"}: ${
                        error instanceof Error ? error.stack ?? error.message : String(error)
                    }`
                );
            }) as never
        );

        this.prependListener(Events.InteractionCreate, (interaction) => {
            if (!interaction.isChatInputCommand()) return;

            console.log(
                `[BOT] Interaction received: /${interaction.commandName} id=${interaction.id} guild=${interaction.guildId ?? "dm"} user=${interaction.user.id}`
            );

            setTimeout(() => {
                if (interaction.deferred || interaction.replied) return;

                interaction
                    .deferReply({ flags: MessageFlags.Ephemeral })
                    .then(() => {
                        console.warn(
                            `[BOT] Interaction watchdog deferred /${interaction.commandName} id=${interaction.id} after ${interactionAckWatchdogMs}ms.`
                        );
                    })
                    .catch((error: unknown) => {
                        console.error(
                            `[BOT] Interaction watchdog failed for /${interaction.commandName} id=${interaction.id}: ${
                                error instanceof Error ? error.message : String(error)
                            }`
                        );
                    });
            }, interactionAckWatchdogMs).unref?.();

            setTimeout(() => {
                if (frameworkCommandRuns.has(interaction)) return;

                const commandStore = this.stores.get("commands");
                const command =
                    commandStore.get(interaction.commandId) ??
                    commandStore.get(interaction.commandName);
                if (!command?.chatInputRun) {
                    console.error(
                        `[BOT] Interaction fallback could not resolve /${interaction.commandName} id=${interaction.id}. commandStoreSize=${commandStore.size}.`
                    );
                    if (interaction.deferred || interaction.replied) {
                        void interaction
                            .editReply(
                                "This command is loaded in Discord, but the bot process could not resolve its handler. Please try again after the bot finishes restarting."
                            )
                            .catch(() => null);
                    }
                    return;
                }

                frameworkCommandRuns.add(interaction);
                console.warn(
                    `[BOT] Interaction fallback dispatching /${interaction.commandName} id=${interaction.id} after ${interactionFallbackDispatchMs}ms.`
                );
                void (command as {
                    chatInputRun: (
                        interaction: ChatInputCommandInteraction,
                        context: { commandId: string; commandName: string }
                    ) => Promise<unknown>;
                })
                    .chatInputRun(interaction, {
                        commandId: interaction.commandId,
                        commandName: interaction.commandName,
                    })
                    .catch((error: unknown) => {
                        console.error(
                            `[BOT] Interaction fallback failed for /${interaction.commandName} id=${interaction.id}: ${
                                error instanceof Error
                                    ? error.stack ?? error.message
                                    : String(error)
                            }`
                        );
                        if (interaction.deferred || interaction.replied) {
                            void interaction
                                .editReply(
                                    "This command failed after the bot accepted it. Please try again shortly."
                                )
                                .catch(() => null);
                        }
                    });
            }, interactionFallbackDispatchMs).unref?.();
        });
    }

    public async Connect(options?: { timeoutMs?: number }): Promise<this> {
        const timeoutMs =
            typeof options?.timeoutMs === "number" &&
            Number.isFinite(options.timeoutMs) &&
            options.timeoutMs > 0
                ? options.timeoutMs
                : 0;

        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

        return await new Promise<this>((resolve, reject) => {
            let settled = false;

            const cleanup = () => {
                this.off(Events.ClientReady, handleReady);
                this.off(Events.Error, handleError);
                this.off(Events.ShardError, handleShardError);
                this.off(Events.Invalidated, handleInvalidated);
                this.off(Events.ShardDisconnect, handleShardDisconnect);
                this.off(Events.ShardReady, handleShardReady);
                this.off(Events.ShardReconnecting, handleShardReconnecting);
                this.off(Events.ShardResume, handleShardResume);
                this.off(Events.Debug, handleDebug);
                if (timeoutHandle) {
                    clearTimeout(timeoutHandle);
                    timeoutHandle = null;
                }
            };

            const finishReject = (error: unknown) => {
                if (settled) return;
                settled = true;
                cleanup();
                try {
                    this.destroy();
                } catch {}
                const message =
                    error instanceof Error ? error.stack ?? error.message : String(error);
                reject(new Error(`Discord login failed: ${message}`));
            };

            const finishResolve = () => {
                if (settled) return;
                settled = true;
                cleanup();
                console.log(
                    `[BOT] Discord client ready. user=${this.user?.tag ?? "unknown"} ping=${this.ws.ping}ms`
                );
                resolve(this);
            };

            const handleReady = () => {
                finishResolve();
            };

            const handleError = (error: unknown) => {
                finishReject(error);
            };

            const handleShardError = (error: Error) => {
                finishReject(error);
            };

            const handleInvalidated = () => {
                finishReject(new Error("Discord session was invalidated."));
            };

            const handleShardDisconnect = (
                event: ShardDisconnectEvent,
                shardId: ShardDisconnectShardId
            ) => {
                if (settled || this.isReady()) return;
                finishReject(
                    new Error(
                        `Discord shard ${shardId} disconnected before ready (code ${event.code}).`
                    )
                );
            };

            const handleShardReady = (
                shardId: ShardReadyShardId,
                unavailableGuilds: ShardReadyUnavailableGuilds
            ) => {
                console.log(
                    `[BOT] Discord shard ${shardId} ready${
                        unavailableGuilds?.size
                            ? ` with ${unavailableGuilds.size} unavailable guild(s)`
                            : ""
                    }.`
                );
            };

            const handleShardReconnecting = (shardId: number) => {
                console.warn(`[BOT] Discord shard ${shardId} reconnecting before ready.`);
            };

            const handleDebug = (message: string) => {
                if (
                    /gateway|identify|session|heartbeat|websocket|resume|connect/i.test(
                        message
                    )
                ) {
                    console.log(`[BOT] Discord gateway debug: ${message}`);
                }
            };

            const handleShardResume = (
                shardId: ShardResumeShardId,
                replayedEvents: ShardResumeReplayedEvents
            ) => {
                console.log(
                    `[BOT] Discord shard ${shardId} resumed (${replayedEvents} replayed event(s)).`
                );
            };

            this.once(Events.ClientReady, handleReady);
            this.once(Events.Error, handleError);
            this.once(Events.ShardError, handleShardError);
            this.once(Events.Invalidated, handleInvalidated);
            this.once(Events.ShardDisconnect, handleShardDisconnect);
            this.on(Events.ShardReady, handleShardReady);
            this.on(Events.ShardReconnecting, handleShardReconnecting);
            this.on(Events.ShardResume, handleShardResume);
            this.on(Events.Debug, handleDebug);

            if (timeoutMs > 0) {
                timeoutHandle = setTimeout(() => {
                    finishReject(
                        new Error(`Discord login timed out after ${timeoutMs}ms`)
                    );
                }, timeoutMs);
                timeoutHandle.unref?.();
            }

            if (!this.AppToken) {
                finishReject(
                    new Error(
                        "Discord bot token is empty. Set DISCORD_TOKEN to a valid token."
                    )
                );
                return;
            }

            this.rest.setToken(this.AppToken);

            console.log(
                `[BOT] Discord login starting (waitGuildTimeout=${discordWaitGuildTimeoutMs}ms).`
            );
            void this.login(this.AppToken)
                .then(() => {
                    console.log(
                        `[BOT] Discord login promise resolved. clientReady=${this.isReady()}.`
                    );
                    if (this.isReady()) {
                        finishResolve();
                    }
                })
                .catch((error) => {
                    finishReject(error);
                });

            queueMicrotask(() => {
                if (this.isReady()) {
                    finishResolve();
                }
            });
        });
    }

    /** Clears all global application commands linked to the bot. */
    public async ClearGlobalCommands() {
        const restAPI = new REST().setToken(this.AppToken);

        try {
            await restAPI.put(Routes.applicationCommands(this.AppId), {
                body: [],
            });

            console.log("Successfully deleted all application commands.");
        } catch (e) {
            return null;
        }
    }
}
