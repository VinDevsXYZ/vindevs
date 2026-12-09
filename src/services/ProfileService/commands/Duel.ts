import Colours from "@utils/Colours";
import {
    type ChatInputCommandInteraction,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    TextDisplayBuilder,
    type User,
} from "discord.js";
import formatNumber from "format-number";
import { ButtonPrompt } from "@utils/ButtonPrompt";
import { pickVinylQuestion } from "../functions/VinylGamesQuestionBank";
import {
    VINYL_BETA_CONFIG,
    grantVinylGameReward,
} from "../functions/VinylGamesEconomy";

const DUEL_ACCEPT = "VINYLS_BETA_DUEL_ACCEPT";
const DUEL_DECLINE = "VINYLS_BETA_DUEL_DECLINE";

const createDuelAnswerRow = (
    options: [string, string, string, string],
    config?: {
        disabled?: boolean;
        selectedIndex?: number;
        correctIndex?: number;
    }
) => {
    const buttons = options.map((option, index) => {
        const button = new ButtonBuilder()
            .setCustomId(`VINYLS_BETA_DUEL_${index}`)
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

const createDuelAcceptRow = (disabled = false) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(DUEL_DECLINE)
            .setLabel("Decline")
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(DUEL_ACCEPT)
            .setLabel("Accept")
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled)
    );

const resolveOpponent = (
    challenger: User,
    opponent: User,
    userId: string
): User => (userId === challenger.id ? opponent : challenger);

export default async function (interaction: ChatInputCommandInteraction) {
    const opponent = interaction.options.getUser("user", true);

    if (opponent.bot) {
        return await interaction.reply({
            content: "You can only duel real users.",
            flags: ["Ephemeral"],
        });
    }

    if (opponent.id === interaction.user.id) {
        return await interaction.reply({
            content: "You cannot duel yourself.",
            flags: ["Ephemeral"],
        });
    }

    await interaction.deferReply();

    const acceptContainer = new ContainerBuilder()
        .setAccentColor(Colours.Discord.Blurple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Vinyl Duel (Beta)",
                    `<@${interaction.user.id}> challenged <@${opponent.id}>.`,
                    "",
                    "No wagers and no gambling.",
                    `Winner reward: **${VINYL_BETA_CONFIG.duelWinnerReward} Vinyl** (daily cap applies).`,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(createDuelAcceptRow());

    const duelMessage = await interaction.editReply({
        components: [acceptContainer],
        flags: "IsComponentsV2",
    });

    const acceptPrompt = await new ButtonPrompt({
        interactionMessage: duelMessage,
        expectedComponentIds: [DUEL_ACCEPT, DUEL_DECLINE],
        expectedUserIds: [opponent.id],
        collectorTimeout: VINYL_BETA_CONFIG.duelAcceptTimeoutMs,
    }).AwaitPrompt();

    if (!acceptPrompt) {
        const timeoutContainer = new ContainerBuilder()
            .setAccentColor(Colours.Orange.Aerospace)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Vinyl Duel (Beta)",
                        `${opponent.username} did not respond in time.`,
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(createDuelAcceptRow(true));

        return await interaction.editReply({
            components: [timeoutContainer],
            flags: "IsComponentsV2",
        });
    }

    await acceptPrompt.deferUpdate();

    if (acceptPrompt.customId === DUEL_DECLINE) {
        const declinedContainer = new ContainerBuilder()
            .setAccentColor(Colours.Red.Candy_Apple)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Vinyl Duel (Beta)",
                        `${opponent.username} declined the duel.`,
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(createDuelAcceptRow(true));

        return await interaction.editReply({
            components: [declinedContainer],
            flags: "IsComponentsV2",
        });
    }

    const duelQuestion = pickVinylQuestion(
        `${interaction.user.id}:${opponent.id}:${Date.now()}:duel`
    );
    const questionContainer = new ContainerBuilder()
        .setAccentColor(Colours.Discord.Blurple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Vinyl Duel (Beta)",
                    `Category: **${duelQuestion.category}**`,
                    duelQuestion.prompt,
                    "",
                    "First correct answer wins.",
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(createDuelAnswerRow(duelQuestion.options));

    await interaction.editReply({
        components: [questionContainer],
        flags: "IsComponentsV2",
    });

    const eligibleUsers = new Set([interaction.user.id, opponent.id]);
    const answerLog: string[] = [];
    const duelStartedAt = Date.now();
    let winner: User | null = null;
    let loser: User | null = null;
    let finalSelectedIndex: number | undefined;

    while (eligibleUsers.size > 0 && !winner) {
        const elapsed = Date.now() - duelStartedAt;
        const remainingTime = VINYL_BETA_CONFIG.duelAnswerTimeoutMs - elapsed;
        if (remainingTime <= 0) break;

        const answerPrompt = await duelMessage
            .awaitMessageComponent({
                filter: (componentInteraction) => {
                    if (!componentInteraction.isButton()) return false;
                    if (!eligibleUsers.has(componentInteraction.user.id)) return false;
                    return componentInteraction.customId.startsWith("VINYLS_BETA_DUEL_");
                },
                time: remainingTime,
            })
            .catch(() => null);

        if (!answerPrompt) {
            break;
        }

        await answerPrompt.deferUpdate();
        const selectedIndex = Number(answerPrompt.customId.split("_").pop());
        if (!Number.isFinite(selectedIndex)) {
            eligibleUsers.delete(answerPrompt.user.id);
            answerLog.push(`<@${answerPrompt.user.id}> submitted an invalid answer.`);
            continue;
        }

        finalSelectedIndex = selectedIndex;

        if (selectedIndex === duelQuestion.correctIndex) {
            winner = answerPrompt.user;
            loser = resolveOpponent(interaction.user, opponent, winner.id);
            answerLog.push(`<@${answerPrompt.user.id}> answered correctly.`);
            break;
        }

        eligibleUsers.delete(answerPrompt.user.id);
        answerLog.push(`<@${answerPrompt.user.id}> answered incorrectly.`);
    }

    if (!winner || !loser) {
        const noWinnerLines = [
            "## Vinyl Duel (Beta)",
            "No winner this round.",
            ...answerLog,
            `Correct Answer: **${duelQuestion.options[duelQuestion.correctIndex]}**`,
        ];

        if (!answerLog.length) {
            noWinnerLines.splice(2, 0, "No answer was submitted before timeout.");
        }

        const noWinnerContainer = new ContainerBuilder()
            .setAccentColor(Colours.Orange.Aerospace)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(noWinnerLines.join("\n"))
            )
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(
                createDuelAnswerRow(duelQuestion.options, {
                    disabled: true,
                    selectedIndex: finalSelectedIndex,
                    correctIndex: duelQuestion.correctIndex,
                })
            );

        return await interaction.editReply({
            components: [noWinnerContainer],
            flags: "IsComponentsV2",
        });
    }

    const payout = await grantVinylGameReward(
        winner.id,
        VINYL_BETA_CONFIG.duelWinnerReward
    );
    const formatter = formatNumber();

    const resultLines = [
        "## Vinyl Duel (Beta)",
        `<@${winner.id}> wins the duel against <@${loser.id}>.`,
        ...answerLog,
        "",
        `Requested Reward: **${VINYL_BETA_CONFIG.duelWinnerReward} Vinyl**`,
        `Granted Reward: **${payout.grantedAmount} Vinyl**`,
    ];

    if (payout.grantedAmount < payout.requestedAmount) {
        resultLines.push(
            `Daily cap trimmed payout for <@${winner.id}>. Remaining cap: **${payout.remainingAfter} Vinyl**`
        );
    } else {
        resultLines.push(
            `Remaining daily cap for <@${winner.id}>: **${payout.remainingAfter} Vinyl**`
        );
    }

    if (typeof payout.newBalance === "number") {
        resultLines.push(
            `Winner Balance: **${formatter(payout.newBalance)} Vinyls**`
        );
    }

    resultLines.push(
        `Correct Answer: **${duelQuestion.options[duelQuestion.correctIndex]}**`
    );

    const resultContainer = new ContainerBuilder()
        .setAccentColor(Colours.Green.Chartreuse)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(resultLines.join("\n")))
        .addSeparatorComponents((sep) => sep.setSpacing(2))
        .addActionRowComponents(
            createDuelAnswerRow(duelQuestion.options, {
                disabled: true,
                selectedIndex: finalSelectedIndex,
                correctIndex: duelQuestion.correctIndex,
            })
        );

    return await interaction.editReply({
        components: [resultContainer],
        flags: "IsComponentsV2",
    });
}
