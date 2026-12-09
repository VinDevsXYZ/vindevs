export type Infraction = "BAN" | "SOFTBAN" | "KICK" | "MUTE" | "WARN";

export type InfractionTypesObject = {
    [key in Infraction]: string;
};

export const InfractionType: InfractionTypesObject = {
    BAN: "BAN",
    SOFTBAN: "SOFTBAN",
    KICK: "KICK",
    MUTE: "MUTE",
    WARN: "WARN",
};
