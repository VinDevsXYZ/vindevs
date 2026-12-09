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
import { pickVinylQuestion } from "../functions/VinylGamesQuestionBank";
import {
    VINYL_BETA_CONFIG,
    ensureVinylGameState,
    getRemainingDailyCap,
    grantVinylGameReward,
    isQuizOnCooldown,
    unixTimestamp,
} from "../functions/VinylGamesEconomy";

const createQuizButtons = (
    options: [string, string, string, string],
    config?: {
        disabled?: boolean;
        selectedIndex?: number;
        correctIndex?: number;
    }
) => {
    const buttons = options.map((option, index) => {
        const button = new ButtonBuilder()
            .setCustomId(`VINYLS_BETA_QUIZ_${index}`)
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

    if (state.quizPaidCount >= VINYL_BETA_CONFIG.quizMaxPaidPerDay) {
        return await interaction.reply({
            content: `You reached the paid quiz limit for today (${VINYL_BETA_CONFIG.quizMaxPaidPerDay}/${VINYL_BETA_CONFIG.quizMaxPaidPerDay}).`,
            flags: ["Ephemeral"],
        });
    }

    if (isQuizOnCooldown(state.quizCooldownUntil)) {
        const cooldownUntil = unixTimestamp(state.quizCooldownUntil!);
        return await interaction.reply({
            content: `Quiz cooldown is active until <t:${cooldownUntil}:t> (<t:${cooldownUntil}:R>).`,
            flags: ["Ephemeral"],
        });
    }

    await interaction.deferReply();

    const cooldownUntil = new Date(Date.now() + VINYL_BETA_CONFIG.quizCooldownMs);
    await Prisma.vinylGameState.update({
        where: {
            userId: interaction.user.id,
        },
        data: {
            quizCooldownUntil: cooldownUntil,
        },
    });

    const quizQuestion = pickVinylQuestion(
        `${interaction.user.id}:${Date.now()}:quiz`
    );
    const quizContainer = new ContainerBuilder()
        .setAccentColor(Colours.Discord.Blurple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Vinyl Quiz (Beta)",
                    `Category: **${quizQuestion.category}**`,
                    quizQuestion.prompt,
                    "",
                    `Streak: **${state.quizStreak}**`,
                    `Daily Paid Quizzes: **${state.quizPaidCount}/${VINYL_BETA_CONFIG.quizMaxPaidPerDay}**`,
                    `Daily Cap Remaining: **${getRemainingDailyCap(state.dailyEarned)}** Vinyl`,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(createQuizButtons(quizQuestion.options));

    const quizMessage = await interaction.editReply({
        components: [quizContainer],
        flags: "IsComponentsV2",
    });

    const expectedIds = quizQuestion.options.map(
        (_option, index) => `VINYLS_BETA_QUIZ_${index}`
    );
    const answerInteraction = await new ButtonPrompt({
        interactionMessage: quizMessage,
        expectedComponentIds: expectedIds,
        expectedUserIds: [interaction.user.id],
        collectorTimeout: VINYL_BETA_CONFIG.quizAnswerTimeoutMs,
    }).AwaitPrompt();

    if (!answerInteraction) {
        await Prisma.vinylGameState.update({
            where: { userId: interaction.user.id },
            data: {
                quizStreak: 0,
            },
        });

        const timeoutContainer = new ContainerBuilder()
            .setAccentColor(Colours.Orange.Aerospace)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Vinyl Quiz (Beta)",
                        "Time ran out. Your quiz streak has been reset.",
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(
                createQuizButtons(quizQuestion.options, {
                    disabled: true,
                    correctIndex: quizQuestion.correctIndex,
                })
            );

        return await interaction.editReply({
            components: [timeoutContainer],
            flags: "IsComponentsV2",
        });
    }

    await answerInteraction.deferUpdate();
    const selectedIndex = Number(answerInteraction.customId.split("_").pop());
    const isCorrect = selectedIndex === quizQuestion.correctIndex;
    const formatter = formatNumber();

    if (!Number.isFinite(selectedIndex)) {
        return await interaction.editReply({
            content: "Failed to parse the selected answer.",
            components: [],
        });
    }

    if (!isCorrect) {
        await Prisma.vinylGameState.update({
            where: {
                userId: interaction.user.id,
            },
            data: {
                quizStreak: 0,
            },
        });

        const failedContainer = new ContainerBuilder()
            .setAccentColor(Colours.Red.Candy_Apple)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Vinyl Quiz (Beta)",
                        "Incorrect. Your streak has been reset to **0**.",
                        "",
                        `Correct Answer: **${quizQuestion.options[quizQuestion.correctIndex]}**`,
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(
                createQuizButtons(quizQuestion.options, {
                    disabled: true,
                    selectedIndex,
                    correctIndex: quizQuestion.correctIndex,
                })
            );

        return await interaction.editReply({
            components: [failedContainer],
            flags: "IsComponentsV2",
        });
    }

    const streakAfterWin = state.quizStreak + 1;
    const requestedReward = Math.min(8, 3 + Math.min(state.quizStreak, 5));
    const payout = await grantVinylGameReward(interaction.user.id, requestedReward);

    await Prisma.vinylGameState.update({
        where: { userId: interaction.user.id },
        data: {
            quizStreak: streakAfterWin,
            quizPaidCount: {
                increment: 1,
            },
        },
    });

    const resultLines = [
        "## Vinyl Quiz (Beta)",
        `Correct. Streak is now **${streakAfterWin}**.`,
        "",
        `Requested Reward: **${requestedReward} Vinyl**`,
        `Granted Reward: **${payout.grantedAmount} Vinyl**`,
    ];

    if (payout.grantedAmount < payout.requestedAmount) {
        resultLines.push(
            `Daily cap trimmed your reward. Remaining cap: **${payout.remainingAfter} Vinyl**`
        );
    } else {
        resultLines.push(`Remaining cap today: **${payout.remainingAfter} Vinyl**`);
    }

    if (typeof payout.newBalance === "number") {
        resultLines.push(`New Balance: **${formatter(payout.newBalance)} Vinyls**`);
    }

    const successContainer = new ContainerBuilder()
        .setAccentColor(Colours.Green.Chartreuse)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(resultLines.join("\n")))
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(
            createQuizButtons(quizQuestion.options, {
                disabled: true,
                selectedIndex,
                correctIndex: quizQuestion.correctIndex,
            })
        );

    return await interaction.editReply({
        components: [successContainer],
        flags: "IsComponentsV2",
    });
}
