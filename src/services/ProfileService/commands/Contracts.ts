import Colours from "@utils/Colours";
import {
    type ChatInputCommandInteraction,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    TextDisplayBuilder,
} from "discord.js";
import formatNumber from "format-number";
import { Prisma } from "@utils/prisma";
import { ButtonPrompt } from "@utils/ButtonPrompt";
import {
    VINYL_BETA_CONFIG,
    ensureVinylGameState,
    getRemainingDailyCap,
    grantVinylGameReward,
    toDayKey,
} from "../functions/VinylGamesEconomy";
import {
    getContractSlot,
    getDailyContractSlots,
} from "../functions/VinylGamesContracts";

const createContractButtons = (
    slot: number,
    options: [string, string, string],
    config?: {
        disabled?: boolean;
        selectedIndex?: number;
        correctIndex?: number;
    }
) => {
    const buttons = options.map((option, index) => {
        const button = new ButtonBuilder()
            .setCustomId(`VINYLS_BETA_CONTRACT_${slot}_${index}`)
            .setLabel(option)
            .setDisabled(config?.disabled ?? false)
            .setStyle(ButtonStyle.Primary);

        if (typeof config?.correctIndex === "number" && index === config.correctIndex) {
            button.setStyle(ButtonStyle.Success);
        } else if (
            typeof config?.selectedIndex === "number" &&
            index === config.selectedIndex
        ) {
            button.setStyle(ButtonStyle.Danger);
        } else if (config?.disabled) {
            button.setStyle(ButtonStyle.Secondary);
        }

        return button;
    });

    return new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
};

export default async function (interaction: ChatInputCommandInteraction) {
    const state = await ensureVinylGameState(interaction.user.id);
    const dayKey = toDayKey();
    const contracts = getDailyContractSlots(interaction.user.id, dayKey);
    const selectedSlot = interaction.options.getInteger("slot");

    if (!selectedSlot) {
        const boardLines = contracts.map((contract) => {
            const completed = state.contractCompletedSlots.includes(contract.slot)
                ? "[DONE]"
                : "[OPEN]";
            return `${completed} **Slot ${contract.slot} - ${contract.title}** (${contract.reward} Vinyl)\n${contract.summary}`;
        });

        const boardContainer = new ContainerBuilder()
            .setAccentColor(Colours.Discord.Blurple)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Contracts Board (Beta)",
                        "Pick a slot to run with `/vinyls contracts slot:<number>`.",
                        "",
                        `Energy: **${state.contractEnergy}/${VINYL_BETA_CONFIG.contractDailyEnergy}**`,
                        `Daily Cap Remaining: **${getRemainingDailyCap(state.dailyEarned)} Vinyl**`,
                        `Diminishing rewards after **${VINYL_BETA_CONFIG.contractDiminishAfterWins}** wins/day.`,
                        "",
                        ...boardLines,
                    ].join("\n")
                )
            );

        return await interaction.reply({
            components: [boardContainer],
            flags: ["IsComponentsV2"],
        });
    }

    if (selectedSlot < 1 || selectedSlot > VINYL_BETA_CONFIG.contractSlotsPerDay) {
        return await interaction.reply({
            content: `Slot must be between 1 and ${VINYL_BETA_CONFIG.contractSlotsPerDay}.`,
            flags: ["Ephemeral"],
        });
    }

    if (state.contractEnergy <= 0) {
        return await interaction.reply({
            content: "You're out of contract energy for today. Come back after reset.",
            flags: ["Ephemeral"],
        });
    }

    if (state.contractCompletedSlots.includes(selectedSlot)) {
        return await interaction.reply({
            content: "That contract slot is already completed for today. Pick another slot.",
            flags: ["Ephemeral"],
        });
    }

    const selectedContract = getContractSlot(
        interaction.user.id,
        dayKey,
        selectedSlot
    );
    if (!selectedContract) {
        return await interaction.reply({
            content: "Failed to load that contract slot.",
            flags: ["Ephemeral"],
        });
    }

    await interaction.deferReply();

    const contractContainer = new ContainerBuilder()
        .setAccentColor(Colours.Discord.Blurple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    `## Contract: ${selectedContract.title}`,
                    selectedContract.prompt,
                    "",
                    `Base Reward: **${selectedContract.reward} Vinyl**`,
                    `Energy after attempt: **${Math.max(0, state.contractEnergy - 1)}**`,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(
            createContractButtons(selectedContract.slot, selectedContract.options)
        );

    const contractMessage = await interaction.editReply({
        components: [contractContainer],
        flags: "IsComponentsV2",
    });

    const expectedIds = selectedContract.options.map(
        (_option, index) => `VINYLS_BETA_CONTRACT_${selectedContract.slot}_${index}`
    );

    const answerInteraction = await new ButtonPrompt({
        interactionMessage: contractMessage,
        expectedComponentIds: expectedIds,
        expectedUserIds: [interaction.user.id],
        collectorTimeout: VINYL_BETA_CONFIG.contractAnswerTimeoutMs,
    }).AwaitPrompt();

    const nextCompletedSlots = [...state.contractCompletedSlots, selectedContract.slot];

    if (!answerInteraction) {
        await Prisma.vinylGameState.update({
            where: { userId: interaction.user.id },
            data: {
                contractEnergy: Math.max(0, state.contractEnergy - 1),
                contractCompletedSlots: nextCompletedSlots,
            },
        });

        const timeoutContainer = new ContainerBuilder()
            .setAccentColor(Colours.Orange.Aerospace)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        `## Contract: ${selectedContract.title}`,
                        "You ran out of time. The contract attempt is consumed for today.",
                        `Energy Left: **${Math.max(0, state.contractEnergy - 1)}**`,
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(
                createContractButtons(selectedContract.slot, selectedContract.options, {
                    disabled: true,
                    correctIndex: selectedContract.correctIndex,
                })
            );

        return await interaction.editReply({
            components: [timeoutContainer],
            flags: "IsComponentsV2",
        });
    }

    await answerInteraction.deferUpdate();
    const selectedIndex = Number(answerInteraction.customId.split("_").pop());
    const formatter = formatNumber();
    const isCorrect = selectedIndex === selectedContract.correctIndex;

    if (!Number.isFinite(selectedIndex)) {
        return await interaction.editReply({
            content: "Failed to parse the selected answer.",
            components: [],
        });
    }

    if (!isCorrect) {
        await Prisma.vinylGameState.update({
            where: { userId: interaction.user.id },
            data: {
                contractEnergy: Math.max(0, state.contractEnergy - 1),
                contractCompletedSlots: nextCompletedSlots,
            },
        });

        const failedContainer = new ContainerBuilder()
            .setAccentColor(Colours.Red.Candy_Apple)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        `## Contract: ${selectedContract.title}`,
                        selectedContract.failureText,
                        "No Vinyl was earned from this slot.",
                        `Energy Left: **${Math.max(0, state.contractEnergy - 1)}**`,
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(
                createContractButtons(selectedContract.slot, selectedContract.options, {
                    disabled: true,
                    selectedIndex,
                    correctIndex: selectedContract.correctIndex,
                })
            );

        return await interaction.editReply({
            components: [failedContainer],
            flags: "IsComponentsV2",
        });
    }

    const rewardsAreDiminished =
        state.contractWins >= VINYL_BETA_CONFIG.contractDiminishAfterWins;
    const adjustedReward = rewardsAreDiminished
        ? Math.max(
              1,
              Math.floor(
                  selectedContract.reward *
                      VINYL_BETA_CONFIG.contractPostDiminishMultiplier
              )
          )
        : selectedContract.reward;
    const payout = await grantVinylGameReward(interaction.user.id, adjustedReward);

    await Prisma.vinylGameState.update({
        where: { userId: interaction.user.id },
        data: {
            contractEnergy: Math.max(0, state.contractEnergy - 1),
            contractWins: {
                increment: 1,
            },
            contractCompletedSlots: nextCompletedSlots,
        },
    });

    const successLines = [
        `## Contract: ${selectedContract.title}`,
        selectedContract.successText,
        "",
        `Base Reward: **${selectedContract.reward} Vinyl**`,
        `Applied Reward: **${adjustedReward} Vinyl**`,
        `Granted Reward: **${payout.grantedAmount} Vinyl**`,
    ];

    if (rewardsAreDiminished) {
        successLines.push(
            `Diminishing returns active (${Math.round(
                VINYL_BETA_CONFIG.contractPostDiminishMultiplier * 100
            )}% payout after ${VINYL_BETA_CONFIG.contractDiminishAfterWins} wins).`
        );
    }

    if (payout.grantedAmount < payout.requestedAmount) {
        successLines.push(
            `Daily cap trimmed this payout. Remaining cap: **${payout.remainingAfter} Vinyl**`
        );
    } else {
        successLines.push(`Remaining cap today: **${payout.remainingAfter} Vinyl**`);
    }

    if (typeof payout.newBalance === "number") {
        successLines.push(`New Balance: **${formatter(payout.newBalance)} Vinyls**`);
    }
    successLines.push(`Energy Left: **${Math.max(0, state.contractEnergy - 1)}**`);

    const successContainer = new ContainerBuilder()
        .setAccentColor(Colours.Green.Chartreuse)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(successLines.join("\n"))
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(
            createContractButtons(selectedContract.slot, selectedContract.options, {
                disabled: true,
                selectedIndex,
                correctIndex: selectedContract.correctIndex,
            })
        );

    return await interaction.editReply({
        components: [successContainer],
        flags: "IsComponentsV2",
    });
}
