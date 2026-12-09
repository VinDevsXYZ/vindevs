import { Command } from "@sapphire/framework";
import { PermissionFlagsBits } from "discord.js";
import Configuration from "@/Configuration";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { refreshAssetListingNetwork } from "@/services/AssetMarketplaceService";
import {
    getForumAssetSyncState,
    syncForumAssetsForSale,
    type ForumAssetSyncSummary,
} from "@/services/AssetMarketplaceService/forumIngest";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

const formatTime = (value: string | null) => {
    if (!value) return "Never";
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return value;
    const unix = Math.floor(timestamp / 1000);
    return `<t:${unix}:F> (<t:${unix}:R>)`;
};

const formatSyncSummary = (summary: ForumAssetSyncSummary) =>
    [
        `• Forums scanned: ${summary.scannedForums}`,
        `• Threads scanned: ${summary.scannedThreads}`,
        `• Listings imported: ${summary.importedListings}`,
        `• Seller prompts sent: ${summary.promptedSellers}`,
        `• Listings deactivated: ${summary.deactivatedListings}`,
    ].join("\n");

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("forumsync")
                    .setDescription(
                        "Run or inspect the forum-to-assets sync pipeline."
                    )
                    .setDMPermission(false)
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.ManageMessages
                    )
                    .addStringOption((option) =>
                        option
                            .setName("action")
                            .setDescription("Choose run to scan now, or status.")
                            .setRequired(true)
                            .addChoices(
                                {
                                    name: "Run Sync",
                                    value: "run",
                                },
                                {
                                    name: "Status",
                                    value: "status",
                                }
                            )
                    )
                    .addBooleanOption((option) =>
                        option
                            .setName("wait")
                            .setDescription(
                                "Wait for sync completion before this command replies."
                            )
                    )
                    .addBooleanOption((option) =>
                        option
                            .setName("refresh-assets")
                            .setDescription(
                                "Refresh asset marketplace forum posts after sync."
                            )
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        if (!interaction.guildId) {
            await respondToInteraction(interaction, {
                content: "This command can only be used inside a guild.",
            });
            return;
        }

        const memberRoles =
            interaction.member && "roles" in interaction.member
                ? Array.isArray(interaction.member.roles)
                    ? interaction.member.roles
                    : interaction.member.roles.cache.map((role) => role.id)
                : [];

        const access = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: interaction.guildId,
            memberRoleIds: memberRoles,
        });

        const isSuperuser = canManageVinDevsStaff(interaction.user.id);
        const canManageForumSync =
            isSuperuser ||
            hasDepartment(access, "marketplace", {
                guildId: interaction.guildId,
            }) ||
            hasDepartment(access, "administration", {
                guildId: interaction.guildId,
            });

        if (!canManageForumSync) {
            await respondToInteraction(interaction, {
                content:
                    "Marketplace or Administration staff access is required.",
            });
            return;
        }

        const action = interaction.options.getString("action", true);

        if (action === "status") {
            const state = getForumAssetSyncState();
            const lines = [
                `Forum sync status: **${state.running ? "Running" : "Idle"}**`,
                `• Started: ${formatTime(state.startedAt)}`,
                `• Finished: ${formatTime(state.finishedAt)}`,
            ];

            if (state.lastSummary) {
                lines.push("", "Last run summary:", formatSyncSummary(state.lastSummary));
            }

            if (state.lastError) {
                lines.push("", `Last error: ${state.lastError}`);
            }

            await respondToInteraction(interaction, {
                content: lines.join("\n"),
            });
            return;
        }

        const refreshAssets =
            interaction.options.getBoolean("refresh-assets", false) ?? true;
        const waitForCompletion =
            interaction.options.getBoolean("wait", false) ?? false;

        if (!waitForCompletion) {
            const state = getForumAssetSyncState();
            if (state.running) {
                await respondToInteraction(interaction, {
                    content:
                        "A forum sync is already running. Use `/forumsync action:status` to monitor progress.",
                });
                return;
            }

            void (async () => {
                try {
                    const summary = await syncForumAssetsForSale();
                    if (refreshAssets) {
                        await refreshAssetListingNetwork();
                    }
                    console.log(
                        `[ForumSync] Manual run complete: ${summary.scannedForums} forums, ${summary.scannedThreads} threads, ${summary.promptedSellers} prompts.`
                    );
                } catch (error) {
                    console.error("[ForumSync] Manual run failed:", error);
                }
            })();

            await respondToInteraction(interaction, {
                content:
                    "Forum sync started in the background. Use `/forumsync action:status` for progress and last-run details.",
            });
            return;
        }

        try {
            const summary = await syncForumAssetsForSale();
            const lines = ["Forum sync completed.", formatSyncSummary(summary)];

            if (refreshAssets) {
                const refreshSummary = await refreshAssetListingNetwork();
                lines.push(
                    "",
                    "Asset post refresh:",
                    `• Listings scanned: ${refreshSummary.scanned}`,
                    `• Listings refreshed: ${refreshSummary.refreshedListings}`,
                    `• Messages edited: ${refreshSummary.editedMessages}`,
                    `• Deliveries created: ${refreshSummary.createdDeliveries}`,
                    `• Deliveries removed: ${refreshSummary.removedDeliveries}`,
                    `• Failures: ${refreshSummary.failedListings}`
                );
            }

            await respondToInteraction(interaction, {
                content: lines.join("\n"),
            });
        } catch (error) {
            await respondToInteraction(interaction, {
                content:
                    error instanceof Error
                        ? `Forum sync failed: ${error.message}`
                        : "Forum sync failed.",
            });
        }
    }
}
