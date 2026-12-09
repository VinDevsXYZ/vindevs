import { GuildMember } from "discord.js";

export function CheckHierarchy(
    member1: GuildMember,
    member2?: GuildMember
): HierarchyResponse {
    if (!member2) {
        return {
            reason: "User is not in guild.",
            check: true,
        };
    }

    if (member1.id === member2.id) {
        return {
            reason: "You cannot moderate yourself.",
            check: false,
        };
    }

    if (member1.id === member1.guild.ownerId) {
        return {
            reason: "The user is the guild owner.",
            check: true,
        };
    }

    if (member2.id === member2.guild.ownerId) {
        return {
            reason: "You can not moderate the guild owner.",
            check: false,
        };
    }

    const isHigher =
        member1.roles.highest.position > member2.roles.highest.position;
    if (isHigher) {
        return {
            reason: "Hierarchy Check",
            check: isHigher,
        };
    }

    return {
        reason: "You cannot moderate a user higher ranking than you.",
        check: false,
    };
}

export type HierarchyResponse = {
    reason: string;
    check: boolean;
};
