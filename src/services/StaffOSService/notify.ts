import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";

/**
 * Best-effort Discord DM delivery for Staff OS events. Runs inside the bot
 * process, so it reuses the live client. Never throws, a closed DM or a
 * not-yet-ready client must not break the action that triggered it.
 */
const sendStaffDm = async (userId: string, embed: EmbedBuilder): Promise<void> => {
    try {
        const client = container.client;
        if (!client || typeof client.isReady !== "function" || !client.isReady()) {
            return;
        }
        const user = await client.users.fetch(userId);
        await user.send({ embeds: [embed] });
    } catch {
        // DMs disabled, user not reachable, or client not ready, ignore.
    }
};

const TONE = {
    good: 0x5fe3c5,
    warn: 0xf3c061,
    bad: 0xff6b6b,
    neutral: 0x8ea0bd,
} as const;

const PUNISHMENT_COPY: Record<
    string,
    { title: string; color: number; lead: string }
> = {
    reminder: {
        title: "Staff reminder",
        color: TONE.warn,
        lead: "A leader logged a reminder on your staff record.",
    },
    deduction: {
        title: "Vintoken deduction",
        color: TONE.warn,
        lead: "Vintokens were deducted from your balance.",
    },
    strike: {
        title: "You received a strike",
        color: TONE.bad,
        lead: "A strike was added to your staff record.",
    },
    demotion: {
        title: "You were demoted",
        color: TONE.bad,
        lead: "Your rank was lowered.",
    },
    removal: {
        title: "Removed from staff",
        color: TONE.bad,
        lead: "You were removed from your staff department(s).",
    },
};

export const notifyPunishment = (
    userId: string,
    data: {
        type: string;
        reason: string;
        severity: string;
        sideEffect?: string | null;
    }
) => {
    const copy = PUNISHMENT_COPY[data.type] ?? {
        title: "Staff record updated",
        color: TONE.warn,
        lead: "Your staff record was updated.",
    };
    const embed = new EmbedBuilder()
        .setColor(copy.color)
        .setTitle(copy.title)
        .setDescription(copy.lead)
        .addFields(
            { name: "Reason", value: data.reason.slice(0, 1000) },
            { name: "Severity", value: data.severity, inline: true }
        )
        .setFooter({ text: "Staff Operating System" })
        .setTimestamp();
    if (data.sideEffect) {
        embed.addFields({ name: "Effect", value: data.sideEffect.slice(0, 500) });
    }
    return sendStaffDm(userId, embed);
};

export const notifyLeaveDecision = (
    userId: string,
    data: { decision: string; note?: string | null; start?: Date; end?: Date }
) => {
    const decided =
        data.decision === "approve"
            ? { title: "Leave approved", color: TONE.good, lead: "Your leave of absence was approved. Enjoy the time off." }
            : data.decision === "reject"
              ? { title: "Leave declined", color: TONE.bad, lead: "Your leave request was not approved." }
              : { title: "Leave needs more info", color: TONE.warn, lead: "A leader asked for more detail on your leave request." };
    const embed = new EmbedBuilder()
        .setColor(decided.color)
        .setTitle(decided.title)
        .setDescription(decided.lead)
        .setFooter({ text: "Staff Operating System" })
        .setTimestamp();
    if (data.start && data.end) {
        embed.addFields({
            name: "Window",
            value: `${data.start.toISOString().slice(0, 10)} → ${data.end.toISOString().slice(0, 10)}`,
        });
    }
    if (data.note) embed.addFields({ name: "Note", value: data.note.slice(0, 500) });
    return sendStaffDm(userId, embed);
};

export const notifyPromotionDecision = (
    userId: string,
    data: { decision: string; department: string; toRank: string; note?: string | null }
) => {
    const approved = data.decision === "approve";
    const embed = new EmbedBuilder()
        .setColor(approved ? TONE.good : TONE.neutral)
        .setTitle(approved ? "Promotion approved 🎉" : "Promotion not approved")
        .setDescription(
            approved
                ? `You've been promoted to **${data.toRank}** in ${data.department}.`
                : `Your promotion request for ${data.department} was not approved this round. Keep building.`
        )
        .setFooter({ text: "Staff Operating System" })
        .setTimestamp();
    if (data.note) embed.addFields({ name: "Note", value: data.note.slice(0, 500) });
    return sendStaffDm(userId, embed);
};

export const notifyEvaluation = (
    userId: string,
    data: { overall: number; strengths?: string | null; growthAreas?: string | null }
) => {
    const embed = new EmbedBuilder()
        .setColor(TONE.good)
        .setTitle("New evaluation from a leader")
        .setDescription(
            `A team leader reviewed your work. Overall score: **${data.overall.toFixed(1)}/5**.\nOpen your Staff Workspace to see the full picture.`
        )
        .setFooter({ text: "Staff Operating System" })
        .setTimestamp();
    if (data.strengths) embed.addFields({ name: "Strengths", value: data.strengths.slice(0, 500) });
    if (data.growthAreas) embed.addFields({ name: "Growth areas", value: data.growthAreas.slice(0, 500) });
    return sendStaffDm(userId, embed);
};

export const notifyReward = (
    userId: string,
    data: { amount: number; reason: string }
) => {
    const embed = new EmbedBuilder()
        .setColor(TONE.good)
        .setTitle("Quota reward earned")
        .setDescription(`You earned **${data.amount} Vintokens**. ${data.reason}`)
        .setFooter({ text: "Staff Operating System" })
        .setTimestamp();
    return sendStaffDm(userId, embed);
};
