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
    isDailyChoiceOnCooldown,
    nextDailyChoiceAt,
    unixTimestamp,
} from "../functions/VinylGamesEconomy";

const DAILY_SAFE = "VINYLS_BETA_DAILY_SAFE";
const DAILY_FOCUS = "VINYLS_BETA_DAILY_FOCUS";
const DAILY_SKILL = "VINYLS_BETA_DAILY_SKILL";

const createDailyChoiceRow = (disabled = false) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(DAILY_SAFE)
            .setLabel("Safe (+5)")
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(DAILY_FOCUS)
            .setLabel("Focus (+8 if correct)")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(DAILY_SKILL)
            .setLabel("Skill (+10 if correct)")
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled)
    );

const createSkillRow = (
    options: [string, string, string, string],
    config?: {
        disabled?: boolean;
        selectedIndex?: number;
        correctIndex?: number;
    }
) => {
    const buttons = options.map((option, index) => {
        const button = new ButtonBuilder()
            .setCustomId(`VINYLS_BETA_DAILY_SKILL_Q_${index}`)
            .setLabel(option)
            .setStyle(ButtonStyle.Primary)
            .setDisabled(config?.disabled ?? false);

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

const runKnowledgeCheck = async (
    interaction: ChatInputCommandInteraction,
    interactionMessage: Awaited<ReturnType<ChatInputCommandInteraction["editReply"]>>,
    title: string,
    reward: number,
    seedSuffix: string
) => {
    const question = pickVinylQuestion(`${interaction.user.id}:${Date.now()}:${seedSuffix}`);

    const questionContainer = new ContainerBuilder()
        .setAccentColor(Colours.Discord.Blurple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    title,
                    `Category: **${question.category}**`,
                    question.prompt,
                    "",
                    `Reward for correct answer: **${reward} Vinyl**`,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(createSkillRow(question.options));

    await interaction.editReply({
        components: [questionContainer],
        flags: "IsComponentsV2",
    });

    const answerPrompt = await new ButtonPrompt({
        interactionMessage,
        expectedComponentIds: question.options.map(
            (_option, index) => `VINYLS_BETA_DAILY_SKILL_Q_${index}`
        ),
        expectedUserIds: [interaction.user.id],
        collectorTimeout: VINYL_BETA_CONFIG.dailyChoiceAnswerTimeoutMs,
    }).AwaitPrompt();

    if (!answerPrompt) {
        await interaction.editReply({
            components: [
                new ContainerBuilder()
                    .setAccentColor(Colours.Orange.Aerospace)
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            [
                                title,
                                "Time ran out. Daily claim is consumed with **+0 Vinyl** reward.",
                                `Correct Answer: **${question.options[question.correctIndex]}**`,
                            ].join("\n")
                        )
                    )
                    .addSeparatorComponents((sep) => sep.setSpacing(2))
                    .addActionRowComponents(
                        createSkillRow(question.options, {
                            disabled: true,
                            correctIndex: question.correctIndex,
                        })
                    ),
            ],
            flags: "IsComponentsV2",
        });

        return {
            requestedReward: 0,
            title,
            description: "No reward was granted from this check.",
        };
    }

    await answerPrompt.deferUpdate();
    const selectedIndex = Number(answerPrompt.customId.split("_").pop());
    const answeredCorrectly = Number.isFinite(selectedIndex)
        ? selectedIndex === question.correctIndex
        : false;
    const requestedReward = answeredCorrectly ? reward : 0;

    await interaction.editReply({
        components: [
            new ContainerBuilder()
                .setAccentColor(
                    answeredCorrectly ? Colours.Green.Chartreuse : Colours.Red.Candy_Apple
                )
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        [
                            title,
                            answeredCorrectly
                                ? `Correct answer. You earned **+${requestedReward} Vinyl**.`
                                : "Incorrect answer. You earned **+0 Vinyl**.",
                            `Correct Answer: **${question.options[question.correctIndex]}**`,
                        ].join("\n")
                    )
                )
                .addSeparatorComponents((sep) => sep.setSpacing(2))
                .addActionRowComponents(
                    createSkillRow(question.options, {
                        disabled: true,
                        selectedIndex: Number.isFinite(selectedIndex)
                            ? selectedIndex
                            : undefined,
                        correctIndex: question.correctIndex,
                    })
                ),
        ],
        flags: "IsComponentsV2",
    });

    return {
        requestedReward,
        title,
        description: answeredCorrectly
            ? "Knowledge check passed."
            : "Knowledge check was not passed.",
    };
};

export default async function (interaction: ChatInputCommandInteraction) {
    const state = await ensureVinylGameState(interaction.user.id);

    if (isDailyChoiceOnCooldown(state.dailyChoiceClaimedAt)) {
        const nextClaimAt = unixTimestamp(nextDailyChoiceAt(state.dailyChoiceClaimedAt!));
        return await interaction.reply({
            content: `You've already claimed today's daily. Try again at <t:${nextClaimAt}:t> (<t:${nextClaimAt}:R>).`,
            flags: ["Ephemeral"],
        });
    }

    await interaction.deferReply();
    const formatter = formatNumber();

    const dailyContainer = new ContainerBuilder()
        .setAccentColor(Colours.Discord.Blurple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Daily Choice (Beta)",
                    "Pick one lane. This claim is locked for 24 hours.",
                    "",
                    `Safe: **+${VINYL_BETA_CONFIG.dailyChoiceSafeReward} Vinyl** guaranteed`,
                    `Focus: **+${VINYL_BETA_CONFIG.dailyChoiceFocusReward} Vinyl** if correct`,
                    `Skill: **+${VINYL_BETA_CONFIG.dailyChoiceSkillReward} Vinyl** if correct`,
                    "",
                    "No wagering or chance-based payouts.",
                    `Daily Cap Remaining: **${getRemainingDailyCap(state.dailyEarned)} Vinyl**`,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(createDailyChoiceRow());

    const dailyMessage = await interaction.editReply({
        components: [dailyContainer],
        flags: "IsComponentsV2",
    });

    const choicePrompt = await new ButtonPrompt({
        interactionMessage: dailyMessage,
        expectedComponentIds: [DAILY_SAFE, DAILY_FOCUS, DAILY_SKILL],
        expectedUserIds: [interaction.user.id],
        collectorTimeout: 20_000,
    }).AwaitPrompt();

    if (!choicePrompt) {
        const timeoutContainer = new ContainerBuilder()
            .setAccentColor(Colours.Orange.Aerospace)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Daily Choice (Beta)",
                        "No lane selected in time. Daily claim was not consumed.",
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(createDailyChoiceRow(true));

        return await interaction.editReply({
            components: [timeoutContainer],
            flags: "IsComponentsV2",
        });
    }

    await choicePrompt.deferUpdate();

    const claimTime = new Date();
    let requestedReward = 0;
    let resultTitle = "## Daily Choice (Beta)";
    let resultDescription = "";

    if (choicePrompt.customId === DAILY_SAFE) {
        requestedReward = VINYL_BETA_CONFIG.dailyChoiceSafeReward;
        resultDescription = `Safe lane selected. Guaranteed **+${requestedReward} Vinyl**.`;
    } else if (choicePrompt.customId === DAILY_FOCUS) {
        const focusResult = await runKnowledgeCheck(
            interaction,
            dailyMessage,
            "## Daily Focus Check",
            VINYL_BETA_CONFIG.dailyChoiceFocusReward,
            "daily-focus"
        );

        requestedReward = focusResult.requestedReward;
        resultTitle = focusResult.title;
        resultDescription = focusResult.description;
    } else if (choicePrompt.customId === DAILY_SKILL) {
        const skillResult = await runKnowledgeCheck(
            interaction,
            dailyMessage,
            "## Daily Skill Check",
            VINYL_BETA_CONFIG.dailyChoiceSkillReward,
            "daily-skill"
        );

        requestedReward = skillResult.requestedReward;
        resultTitle = skillResult.title;
        resultDescription = skillResult.description;
    }

    await Prisma.vinylGameState.update({
        where: { userId: interaction.user.id },
        data: {
            dailyChoiceClaimedAt: claimTime,
        },
    });

    const payout = await grantVinylGameReward(interaction.user.id, requestedReward);

    const summaryLines = [
        resultTitle,
        resultDescription,
        "",
        `Requested Reward: **${requestedReward} Vinyl**`,
        `Granted Reward: **${payout.grantedAmount} Vinyl**`,
    ];

    if (payout.grantedAmount < payout.requestedAmount) {
        summaryLines.push(
            `Daily cap trimmed your payout. Remaining cap: **${payout.remainingAfter} Vinyl**`
        );
    } else {
        summaryLines.push(`Remaining cap today: **${payout.remainingAfter} Vinyl**`);
    }

    if (typeof payout.newBalance === "number") {
        summaryLines.push(`New Balance: **${formatter(payout.newBalance)} Vinyls**`);
    }

    const summaryContainer = new ContainerBuilder()
        .setAccentColor(
            payout.grantedAmount > 0 ? Colours.Green.Chartreuse : Colours.Discord.Blurple
        )
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(summaryLines.join("\n"))
        );

    return await interaction.editReply({
        components: [summaryContainer],
        flags: "IsComponentsV2",
    });
}
