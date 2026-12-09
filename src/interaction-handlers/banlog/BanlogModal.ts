import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ButtonInteraction,
    ModalBuilder,
    ModalSubmitInteraction,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import {
    buildBanlogEmbed,
    normalizeBanlogInput,
    splitIdentifierList,
    splitInvestigationList,
    storePendingBanlog,
    type BanlogCreateInput,
} from "@/services/BanlogService";

export const buildBanlogModal = () => {
    const modal = new ModalBuilder()
        .setCustomId("BANLOG_MODAL")
        .setTitle("Scam Investigation Banlog");

    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
                .setCustomId("banlog_suspect")
                .setLabel("Suspect Discord IDs / usernames")
                .setRequired(true)
                .setPlaceholder(
                    "Discord ID first. Add aliases or Roblox IDs on new lines.",
                )
                .setStyle(TextInputStyle.Paragraph),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
                .setCustomId("banlog_summary")
                .setLabel("Incident summary")
                .setRequired(true)
                .setPlaceholder(
                    "What happened, who was affected, and why this is banlog-worthy.",
                )
                .setStyle(TextInputStyle.Paragraph),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
                .setCustomId("banlog_case")
                .setLabel("Case profile")
                .setRequired(false)
                .setPlaceholder(
                    "severity: high\nstatus: confirmed\ntype: impersonation scam\namount: 2,500 Robux\nplatforms: Discord, Roblox",
                )
                .setStyle(TextInputStyle.Paragraph),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
                .setCustomId("banlog_evidence")
                .setLabel("Evidence links / attachments")
                .setRequired(false)
                .setPlaceholder(
                    "One URL per line. Screenshots, message links, payment proof, archive links.",
                )
                .setStyle(TextInputStyle.Paragraph),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
                .setCustomId("banlog_handling")
                .setLabel("Victims, actions, next steps")
                .setRequired(false)
                .setPlaceholder(
                    "victim: 123\ninfraction: abc\naction: guild ban\nnext: verify restitution\nguild: 456",
                )
                .setStyle(TextInputStyle.Paragraph),
        ),
    );
    return modal;
};

const parseDetails = (raw: string | undefined) => {
    const details = new Map<string, string[]>();
    const loose: string[] = [];

    for (const line of String(raw ?? "").split(/\n+/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const match = trimmed.match(/^([a-z][a-z0-9 _-]{1,32})\s*:\s*(.+)$/i);
        if (!match) {
            loose.push(trimmed);
            continue;
        }
        const key = match[1]!.toLowerCase().replace(/[\s-]+/g, "_");
        const value = match[2]!.trim();
        details.set(key, [...(details.get(key) ?? []), value]);
    }

    return {
        loose,
        get: (...keys: string[]) =>
            keys
                .flatMap((key) => details.get(key) ?? [])
                .find((value) => value.trim().length > 0),
        getAll: (...keys: string[]) =>
            keys.flatMap((key) => details.get(key) ?? []),
    };
};

const buildInputFromModal = (
    interaction: ModalSubmitInteraction,
): BanlogCreateInput => {
    const suspectsRaw = interaction.fields.getTextInputValue("banlog_suspect");
    const summary = interaction.fields.getTextInputValue("banlog_summary");
    const caseDetails = parseDetails(
        interaction.fields.getTextInputValue("banlog_case"),
    );
    const handlingDetails = parseDetails(
        interaction.fields.getTextInputValue("banlog_handling"),
    );
    const suspectTokens = splitIdentifierList(suspectsRaw);
    const suspectDiscordIds = suspectTokens.filter((value) =>
        /^\d{12,24}$/.test(value),
    );
    const suspectRobloxIds = splitIdentifierList(
        caseDetails.get("roblox", "roblox_id", "roblox_ids"),
    );
    const targetId = suspectDiscordIds[0] ?? suspectTokens[0] ?? "unknown";
    const evidence = splitInvestigationList(
        interaction.fields.getTextInputValue("banlog_evidence"),
    );

    return {
        targetId,
        reason: summary,
        createdById: interaction.user.id,
        guildId:
            handlingDetails.get("guild", "guild_id") ??
            caseDetails.get("guild", "guild_id"),
        infractionId: handlingDetails.get("infraction", "infraction_id"),
        suspectDiscordIds,
        suspectRobloxIds,
        suspectUsernames: suspectTokens.filter(
            (value) => !/^\d{5,24}$/.test(value),
        ),
        victimDiscordIds: splitIdentifierList(
            handlingDetails
                .getAll("victim", "victims", "victim_id", "victim_ids")
                .join("\n"),
        ),
        relatedCaseIds: splitIdentifierList(
            handlingDetails
                .getAll("related", "related_case", "related_cases")
                .join("\n"),
        ),
        evidenceLinks: evidence.filter((value) => /^https?:\/\//i.test(value)),
        evidenceAttachments: evidence.filter(
            (value) => !/^https?:\/\//i.test(value),
        ),
        classification: caseDetails.get("type", "classification", "scam_type"),
        platforms: splitInvestigationList(
            caseDetails.get("platform", "platforms"),
        ),
        amountLost: caseDetails.get("amount", "amount_lost", "loss"),
        status: caseDetails.get("status"),
        severity: caseDetails.get("severity"),
        evidenceQuality: caseDetails.get("evidence", "evidence_quality"),
        actionsTaken: splitInvestigationList(
            handlingDetails
                .getAll("action", "actions", "action_taken", "actions_taken")
                .join("\n"),
        ),
        nextSteps: splitInvestigationList(
            handlingDetails
                .getAll("next", "next_step", "next_steps")
                .join("\n"),
        ),
        resolution: handlingDetails.get("resolution", "outcome"),
        caseNotes:
            [...caseDetails.loose, ...handlingDetails.loose].join("\n") || null,
    };
};

export class BanlogModalOpenHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options,
    ) {
        super(ctx, {
            ...options,
            // Explicit names keep the two pieces in this file from colliding
            // on the shared file-derived store name.
            name: "banlogModalOpenButton",
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (interaction.customId !== "BANLOG_OPEN_MODAL") return this.none();
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const member = interaction.member;
        // Check if permissions is PermissionsBitField before calling .has
        const hasManageMessages =
            member &&
            typeof member.permissions !== "string" &&
            member.permissions.has("ManageMessages");
        if (!hasManageMessages) {
            return interaction.reply({
                content: "You do not have permission to file banlogs.",
                ephemeral: true,
            });
        }
        return interaction.showModal(buildBanlogModal());
    }
}

export class BanlogModalSubmitHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options,
    ) {
        super(ctx, {
            ...options,
            name: "banlogModalSubmit",
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (interaction.customId !== "BANLOG_MODAL") return this.none();
        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
        const input = buildInputFromModal(interaction);
        const normalized = await normalizeBanlogInput(input);
        const pendingId = storePendingBanlog(input);
        const preview = buildBanlogEmbed(normalized).setFooter({
            text: "Confirm to create the banlog and publish it to the scamlog channel.",
        });

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`banlog_confirm:${pendingId}`)
                .setLabel("Create Investigation")
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId(`banlog_cancel:${pendingId}`)
                .setLabel("Cancel")
                .setStyle(ButtonStyle.Secondary),
        );

        return interaction.reply({
            content: "Review the banlog entry before publishing:",
            embeds: [preview],
            components: [row],
            ephemeral: true,
        });
    }
}
