/**
 * Manual command/handler loader for --discord-minimal mode.
 *
 * Scans src/commands and src/interaction-handlers, instantiates each class
 * with a minimal fake Piece context (satisfying @sapphire/pieces' Piece
 * constructor), collects slash-command builders via a capturing registry mock,
 * registers them globally via Discord REST, and wires an interactionCreate
 * dispatcher, all without requiring Sapphire's store scanner.
 */

import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import {
    SlashCommandBuilder,
    REST,
    Routes,
    DiscordAPIError,
    RESTJSONErrorCodes,
    type Client,
} from "discord.js";
import { container } from "@sapphire/framework";
import Configuration from "@/Configuration";
import { logMessage } from "@utils/logger";
import {
    markInteractionStatus,
    recordInteraction,
} from "@/services/InteractionLogService";

// ---------------------------------------------------------------------------
// File scanner
// ---------------------------------------------------------------------------

const scanDir = (dir: string): string[] => {
    if (!fs.existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...scanDir(full));
        } else if (entry.isFile() && /\.(ts|js)$/.test(entry.name)) {
            results.push(full);
        }
    }
    return results;
};

// ---------------------------------------------------------------------------
// Minimal fake Piece context (@sapphire/pieces PieceContext shape)
// ---------------------------------------------------------------------------

const makePieceContext = (filePath: string, rootDir: string): unknown => {
    const name = path.basename(filePath).replace(/\.(ts|js)$/, "");
    return {
        store: { container, name: "commands", options: {} },
        // @sapphire/pieces v4: Piece reads context.name, context.path, context.root directly.
        // PieceLocation is constructed internally from path + root.
        name,
        path: filePath,
        root: rootDir,
    };
};

// ---------------------------------------------------------------------------
// Capturing registry mock (satisfies Command.Registry duck-type)
// ---------------------------------------------------------------------------

type CapturedBuilder = {
    json: ReturnType<SlashCommandBuilder["toJSON"]>;
};

const makeCapturingRegistry = (sink: CapturedBuilder[]): unknown => {
    const registry: Record<string, unknown> = {
        registerChatInputCommand(builderOrFn: unknown, _opts?: unknown) {
            try {
                let json: ReturnType<SlashCommandBuilder["toJSON"]>;
                if (typeof builderOrFn === "function") {
                    const b = new SlashCommandBuilder();
                    const r = (builderOrFn as (b: SlashCommandBuilder) => unknown)(b);
                    json = ((r as SlashCommandBuilder | undefined)?.toJSON?.() ??
                        b.toJSON()) as ReturnType<SlashCommandBuilder["toJSON"]>;
                } else {
                    json = (builderOrFn as SlashCommandBuilder).toJSON() as ReturnType<
                        SlashCommandBuilder["toJSON"]
                    >;
                }
                if (json?.name) sink.push({ json });
            } catch (err) {
                // individual builder errors are non-fatal
            }
            return registry;
        },
        registerContextMenuCommand(_builderOrFn: unknown, _opts?: unknown) {
            return registry;
        },
        idHints: [] as string[],
    };
    return registry;
};

// ---------------------------------------------------------------------------
// Dispatch types
// ---------------------------------------------------------------------------

type CommandEntry = {
    chatInputRun?: (i: unknown) => Promise<unknown> | unknown;
    autocompleteRun?: (i: unknown) => Promise<unknown> | unknown;
    contextMenuRun?: (i: unknown) => Promise<unknown> | unknown;
};

type HandlerEntry = {
    name: string;
    parse: (i: unknown) => Promise<{ isSome(): boolean; unwrap?(): unknown }> | { isSome(): boolean; unwrap?(): unknown };
    run: (i: unknown, parsed?: unknown) => Promise<unknown> | unknown;
};

// ---------------------------------------------------------------------------
// Main loader
// ---------------------------------------------------------------------------

export const loadCommands = async (
    srcDir: string
): Promise<{
    commandBuilders: ReturnType<SlashCommandBuilder["toJSON"]>[];
    commandDispatch: Map<string, CommandEntry>;
    handlerDispatch: HandlerEntry[];
}> => {
    const commandsDir = path.join(srcDir, "commands");
    const handlersDir = path.join(srcDir, "interaction-handlers");

    const commandBuilders: ReturnType<SlashCommandBuilder["toJSON"]>[] = [];
    const commandDispatch = new Map<string, CommandEntry>();
    const handlerDispatch: HandlerEntry[] = [];

    // --- Commands ---
    let loaded = 0;
    let failed = 0;
    for (const filePath of scanDir(commandsDir)) {
        try {
            const mod = await import(pathToFileURL(filePath).href);
            const Cls = mod.default;
            if (typeof Cls !== "function") continue;

            const ctx = makePieceContext(filePath, commandsDir);
            const instance = new (Cls as new (ctx: unknown, opts: unknown) => Record<string, unknown>)(ctx, {});

            const captured: CapturedBuilder[] = [];
            const registry = makeCapturingRegistry(captured);

            if (typeof instance.registerApplicationCommands === "function") {
                await (instance.registerApplicationCommands as (r: unknown) => Promise<void> | void)(registry);
            }

            for (const { json } of captured) {
                commandBuilders.push(json);
                commandDispatch.set(json.name, {
                    chatInputRun: typeof instance.chatInputRun === "function"
                        ? (i) => (instance.chatInputRun as (i: unknown) => Promise<unknown>)(i)
                        : undefined,
                    autocompleteRun: typeof instance.autocompleteRun === "function"
                        ? (i) => (instance.autocompleteRun as (i: unknown) => Promise<unknown>)(i)
                        : undefined,
                    contextMenuRun: typeof instance.contextMenuRun === "function"
                        ? (i) => (instance.contextMenuRun as (i: unknown) => Promise<unknown>)(i)
                        : undefined,
                });
            }
            loaded++;
        } catch (err) {
            failed++;
            const rel = path.relative(commandsDir, filePath);
            logMessage(
                `[minimalLoader] Command skipped (${rel}): ${err instanceof Error ? err.message : String(err)}`,
                "bot"
            );
        }
    }

    logMessage(
        `[minimalLoader] Commands: ${loaded} loaded (${commandBuilders.length} builders), ${failed} skipped.`,
        "bot"
    );

    // --- Interaction handlers ---
    let hLoaded = 0;
    let hFailed = 0;
    for (const filePath of scanDir(handlersDir)) {
        try {
            const mod = await import(pathToFileURL(filePath).href);
            const Cls =
                (mod.default as unknown) ??
                Object.values(mod).find((v) => typeof v === "function");
            if (typeof Cls !== "function") continue;

            const ctx = makePieceContext(filePath, handlersDir);
            const instance = new (Cls as new (ctx: unknown, opts: unknown) => Record<string, unknown>)(ctx, {});

            if (typeof instance.run !== "function") continue;

            handlerDispatch.push({
                name: `${path.relative(handlersDir, filePath)}:${(Cls as { name?: string }).name ?? "InteractionHandler"}`,
                parse: (i) => {
                    if (typeof instance.parse !== "function") {
                        return { isSome: () => false };
                    }
                    return Promise.resolve(
                        (instance.parse as (i: unknown) => unknown)(i)
                    ).then((r) => r as { isSome(): boolean; unwrap?(): unknown });
                },
                run: (i, parsed) =>
                    (instance.run as (i: unknown, p?: unknown) => Promise<unknown>)(i, parsed),
            });
            hLoaded++;
        } catch (err) {
            hFailed++;
            const rel = path.relative(handlersDir, filePath);
            logMessage(
                `[minimalLoader] Handler skipped (${rel}): ${err instanceof Error ? err.message : String(err)}`,
                "bot"
            );
        }
    }

    logMessage(
        `[minimalLoader] Handlers: ${hLoaded} loaded, ${hFailed} skipped.`,
        "bot"
    );

    return { commandBuilders, commandDispatch, handlerDispatch };
};

// ---------------------------------------------------------------------------
// Global REST registration
// ---------------------------------------------------------------------------

export const registerCommandsGlobally = async (
    client: Client,
    builders: ReturnType<SlashCommandBuilder["toJSON"]>[]
): Promise<void> => {
    if (!builders.length) {
        logMessage("[minimalLoader] No builders to register.", "bot");
        return;
    }

    const token = Configuration.discordApp.bot.clientToken;
    const appId = (client as unknown as { application?: { id?: string }; user?: { id?: string } })
        .application?.id ?? (client as unknown as { user?: { id?: string } }).user?.id;
    if (!appId) {
        logMessage("[minimalLoader] Cannot register: application ID unavailable.", "error");
        return;
    }

    const rest = new REST({ version: "10" }).setToken(token);
    try {
        await rest.put(Routes.applicationCommands(appId), { body: builders });
        logMessage(
            `[minimalLoader] Registered ${builders.length} command(s) globally.`,
            "bot"
        );
    } catch (err) {
        logMessage(
            `[minimalLoader] Global registration failed: ${err instanceof Error ? err.message : String(err)}`,
            "error"
        );
    }
};

// ---------------------------------------------------------------------------
// interactionCreate dispatcher
// ---------------------------------------------------------------------------

export const wireInteractionDispatch = (
    client: Client,
    commandDispatch: Map<string, CommandEntry>,
    handlerDispatch: HandlerEntry[]
): void => {
    client.on("interactionCreate", async (interaction) => {
        const i = interaction as unknown as Record<string, unknown> & {
            isChatInputCommand(): boolean;
            isContextMenuCommand(): boolean;
            isAutocomplete(): boolean;
            isButton(): boolean;
            isModalSubmit(): boolean;
            isAnySelectMenu(): boolean;
            commandName?: string;
            deferred?: boolean;
            replied?: boolean;
            reply(opts: unknown): Promise<unknown>;
            editReply(opts: unknown): Promise<unknown>;
            followUp(opts: unknown): Promise<unknown>;
        };

        const acknowledgeStaleComponent = () => {
            if (!i.isButton() && !i.isModalSubmit() && !i.isAnySelectMenu()) return;

            setTimeout(() => {
                if (i.deferred || i.replied) return;

                const customId =
                    "customId" in interaction
                        ? String((interaction as { customId?: unknown }).customId ?? "")
                        : "unknown";
                logMessage(
                    `[minimalLoader] No interaction handler acknowledged component customId=${customId} id=${interaction.id}.`,
                    "error"
                );
                void markInteractionStatus(interaction.id, "unhandled_component", {
                    customId,
                });
                void i
                    .reply({
                        content:
                            "This control is no longer active. Run the command again to refresh it.",
                        ephemeral: true,
                    })
                    .catch((error: unknown) => {
                        if (
                            error instanceof DiscordAPIError &&
                            error.code === RESTJSONErrorCodes.UnknownInteraction
                        ) {
                            return;
                        }
                        logMessage(
                            `[minimalLoader] Failed to acknowledge stale component id=${interaction.id}: ${
                                error instanceof Error ? error.message : String(error)
                            }`,
                            "error"
                        );
                    });
            }, 2500).unref?.();
        };

        try {
            // Autocomplete fires on every keystroke; not worth a log row each time.
            if (!i.isAutocomplete()) {
                void recordInteraction(interaction);
            }

            // --- Slash commands ---
            if (i.isChatInputCommand()) {
                const entry = commandDispatch.get(i.commandName ?? "");
                if (entry?.chatInputRun) {
                    await entry.chatInputRun(interaction);
                } else {
                    await i.reply({ content: "This command is not ready yet.", ephemeral: true }).catch(() => {});
                }
                return;
            }

            // --- Context menus ---
            if (i.isContextMenuCommand()) {
                const entry = commandDispatch.get(i.commandName ?? "");
                if (entry?.contextMenuRun) {
                    await entry.contextMenuRun(interaction);
                }
                return;
            }

            // --- Autocomplete ---
            if (i.isAutocomplete()) {
                const entry = commandDispatch.get(i.commandName ?? "");
                if (entry?.autocompleteRun) {
                    await entry.autocompleteRun(interaction);
                }
                return;
            }

            // --- Buttons / modals / select menus, run through parse→run chain ---
            if (i.isButton() || i.isModalSubmit() || i.isAnySelectMenu()) {
                for (const handler of handlerDispatch) {
                    let parsed:
                        | { isSome(): boolean; unwrap?(): unknown }
                        | null = null;
                    try {
                        parsed = await handler.parse(interaction);
                        if (!parsed?.isSome()) continue;
                    } catch (error) {
                        logMessage(
                            `[minimalLoader] Interaction handler parse failed (${handler.name}) id=${interaction.id}: ${
                                error instanceof Error ? error.message : String(error)
                            }`,
                            "error"
                        );
                        continue;
                    }

                    try {
                        await handler.run(interaction, parsed.unwrap?.());
                        void markInteractionStatus(interaction.id, "handled", {
                            handler: handler.name,
                        });
                        return;
                    } catch (error) {
                        void markInteractionStatus(interaction.id, "handler_failed", {
                            handler: handler.name,
                            error: error instanceof Error ? error.message : String(error),
                        });
                        throw error;
                    }
                }

                acknowledgeStaleComponent();
            }
        } catch (err) {
            logMessage(
                `[minimalLoader] Unhandled interaction error: ${err instanceof Error ? err.message : String(err)}`,
                "error"
            );
            void markInteractionStatus(interaction.id, "failed", {
                error: err instanceof Error ? err.message : String(err),
            });
            try {
                const msg = { content: "Something went wrong.", ephemeral: true };
                if (i.deferred || i.replied) {
                    await i.editReply(msg).catch(() => {});
                } else {
                    await i.reply(msg).catch(() => {});
                }
            } catch {}
        }
    });

    logMessage(
        `[minimalLoader] interactionCreate dispatcher wired (${commandDispatch.size} commands, ${handlerDispatch.length} handlers).`,
        "bot"
    );
};
