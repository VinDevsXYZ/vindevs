import Colours from "@utils/Colours";
import { ButtonPrompt } from "@utils/ButtonPrompt";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChatInputCommandInteraction,
    ContainerBuilder,
    TextDisplayBuilder,
    type User,
} from "discord.js";
import {
    createMarriage,
    createParentChildLink,
    describeChildLabel,
    describeRelationType,
    isFamilyModuleEnabled,
} from "./index";
import { ensureEphemeralReply, respondToInteraction } from "@/utils/interactionResponses";
import type { FamilyChildLabel, FamilyChildType } from "@/../generated/prisma";

const SeparatorSpacingSize = { Large: 1 };

const buildPromptContainer = (title: string, bodyLines: string[]) => {
    const container = new ContainerBuilder().setAccentColor(
        Colours.Violet.Electric_Indigo
    );
    const text = new TextDisplayBuilder().setContent(
        [`### ${title}`, ...bodyLines].join("\n")
    );
    const declineButton = new ButtonBuilder()
        .setCustomId("FAMILY_DECLINE")
        .setLabel("Decline")
        .setStyle(ButtonStyle.Danger);
    const confirmButton = new ButtonBuilder()
        .setCustomId("FAMILY_CONFIRM")
        .setLabel("Accept")
        .setStyle(ButtonStyle.Success);
    const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        declineButton,
        confirmButton
    );
    container
        .addTextDisplayComponents(text)
        .addSeparatorComponents((sep) =>
            sep.setSpacing(SeparatorSpacingSize.Large)
        )
        .addActionRowComponents(actionRow);
    return container;
};

const buildStatusContainer = (
    title: string,
    bodyLines: string[],
    tone: keyof typeof Colours = "Discord"
) => {
    const toneColor =
        tone === "Green"
            ? Colours.Green.Chartreuse
            : tone === "Orange"
              ? Colours.Orange.Gold
              : tone === "Red"
                ? Colours.Red.Candy_Apple
                : Colours.Discord.Blurple;
    return new ContainerBuilder()
        .setAccentColor(toneColor)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [`### ${title}`, ...bodyLines].join("\n")
            )
        );
};

export const ensureFamilyEnabled = async (
    interaction: ChatInputCommandInteraction
) => {
    const enabled = await isFamilyModuleEnabled();
    if (enabled) return true;
    await ensureEphemeralReply(interaction);
    await respondToInteraction(interaction, {
        content: "The family tree module is currently disabled.",
    });
    return false;
};

const resolveRelationshipLabel = (
    relationType: FamilyChildType,
    label?: FamilyChildLabel | null
) => {
    const relation = describeRelationType(relationType);
    const childLabel = describeChildLabel(label);
    return `${relation} ${childLabel}`;
};

const createTimeoutMessage = (title: string) =>
    buildStatusContainer(
        title,
        ["The request expired before it could be accepted."],
        "Orange"
    );

const createDeclinedMessage = (title: string) =>
    buildStatusContainer(
        title,
        ["The request was declined."],
        "Red"
    );

const createSuccessMessage = (title: string, lines: string[]) =>
    buildStatusContainer(title, lines, "Green");

export const requestMarriage = async ({
    interaction,
    target,
    forced = false,
}: {
    interaction: ChatInputCommandInteraction;
    target: User;
    forced?: boolean;
}) => {
    if (target.bot) {
        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: "Bots cannot be added to the family tree.",
        });
    }

    if (interaction.user.id === target.id) {
        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: "You cannot marry yourself.",
        });
    }

    if (forced) {
        await createMarriage({
            partnerAId: interaction.user.id,
            partnerBId: target.id,
            createdBy: interaction.user.id,
        });
        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: `Marriage recorded between ${interaction.user.username} and ${target.username}.`,
        });
    }

    const promptContainer = buildPromptContainer("Marriage Request", [
        `<@${target.id}>`,
        `${interaction.user.username} wants to add you as a spouse.`,
        "Accept to link your family trees.",
    ]);

    const promptMessage = await interaction.reply({
        allowedMentions: { users: [target.id] },
        components: [promptContainer],
        flags: ["IsComponentsV2"],
        fetchReply: true,
    });

    const prompt = await new ButtonPrompt({
        interactionMessage: promptMessage,
        expectedComponentIds: ["FAMILY_DECLINE", "FAMILY_CONFIRM"],
        expectedUserIds: [target.id],
        collectorTimeout: 30000,
    }).AwaitPrompt();

    if (!prompt) {
        return promptMessage.edit({
            components: [createTimeoutMessage("Marriage Request")],
            allowedMentions: { users: [] },
        });
    }

    await prompt.deferUpdate();

    if (prompt.customId === "FAMILY_DECLINE") {
        return promptMessage.edit({
            components: [createDeclinedMessage("Marriage Request")],
            allowedMentions: { users: [] },
        });
    }

    await createMarriage({
        partnerAId: interaction.user.id,
        partnerBId: target.id,
        createdBy: interaction.user.id,
    });

    return promptMessage.edit({
        components: [
            createSuccessMessage("Marriage Confirmed", [
                `${interaction.user.username} and ${target.username} are now linked.`,
            ]),
        ],
        allowedMentions: { users: [] },
    });
};

export const requestParentChildLink = async ({
    interaction,
    target,
    relationType,
    label,
    forced = false,
}: {
    interaction: ChatInputCommandInteraction;
    target: User;
    relationType: FamilyChildType;
    label?: FamilyChildLabel | null;
    forced?: boolean;
}) => {
    if (target.bot) {
        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: "Bots cannot be added to the family tree.",
        });
    }

    if (interaction.user.id === target.id) {
        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: "You cannot add yourself as a child.",
        });
    }

    if (forced) {
        await createParentChildLink({
            parentId: interaction.user.id,
            childId: target.id,
            relationType,
            label,
            createdBy: interaction.user.id,
        });
        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: `${target.username} has been added as your ${resolveRelationshipLabel(
                relationType,
                label
            )}.`,
        });
    }

    const promptContainer = buildPromptContainer("Family Request", [
        `<@${target.id}>`,
        `${interaction.user.username} wants to add you as their ${resolveRelationshipLabel(
            relationType,
            label
        )}.`,
        "Accept to link your family trees.",
    ]);

    const promptMessage = await interaction.reply({
        allowedMentions: { users: [target.id] },
        components: [promptContainer],
        flags: ["IsComponentsV2"],
        fetchReply: true,
    });

    const prompt = await new ButtonPrompt({
        interactionMessage: promptMessage,
        expectedComponentIds: ["FAMILY_DECLINE", "FAMILY_CONFIRM"],
        expectedUserIds: [target.id],
        collectorTimeout: 30000,
    }).AwaitPrompt();

    if (!prompt) {
        return promptMessage.edit({
            components: [createTimeoutMessage("Family Request")],
            allowedMentions: { users: [] },
        });
    }

    await prompt.deferUpdate();

    if (prompt.customId === "FAMILY_DECLINE") {
        return promptMessage.edit({
            components: [createDeclinedMessage("Family Request")],
            allowedMentions: { users: [] },
        });
    }

    await createParentChildLink({
        parentId: interaction.user.id,
        childId: target.id,
        relationType,
        label,
        createdBy: interaction.user.id,
    });

    return promptMessage.edit({
        components: [
            createSuccessMessage("Family Linked", [
                `${interaction.user.username} and ${target.username} are now linked.`,
            ]),
        ],
        allowedMentions: { users: [] },
    });
};
