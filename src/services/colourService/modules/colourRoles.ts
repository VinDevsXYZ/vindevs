const StaffLocked: Record<string, colourRoleItem> = {
    /* Staff Locked */
    MOD: {
        colourDisplayName: "Moderator",
        colourRole: "Violet",
        roleLock: "Moderator",
    },
    SI: {
        colourDisplayName: "Scam Investigator",
        colourRole: "Mughal",
        roleLock: "Scam Investigator",
    },
    MP: {
        colourDisplayName: "Marketplace Staff",
        colourRole: "Mauve",
        roleLock: "Marketplace",
    },
    AR: {
        colourDisplayName: "Application Reader",
        colourRole: "Turquoise",
        roleLock: "Application Reader",
    },

    STAFF: {
        colourDisplayName: "Staff Member",
        colourRole: "Sunset",
        roleLock: "Staff",
    },
    TRIAL_STAFF: {
        colourDisplayName: "Trial Staff",
        colourRole: "Salmon",
        roleLock: "Trial Staff",
    },
};

const RoleLocked: Record<string, colourRoleItem> = {
    /* Role Locked */
    BotDeveloper: {
        colourDisplayName: "Bot Developer",
        colourRole: "Bot Developer Aura",
        roleLock: "Bot Development Team",
    },
    Booster: {
        colourDisplayName: "Server Booster",
        colourRole: "Magnetic Aura",
        roleLock: "Server Booster",
    },
};

export const colourRoles: Record<string, colourRoleItem> = {
    ...StaffLocked,
    ...RoleLocked,

    /* Default Colours */
    Blue: {
        colourDisplayName: "Blue",
        colourRole: "Blue",
    },
    Purple: {
        colourDisplayName: "Purple",
        colourRole: "Purple",
    },
    Magenta: {
        colourDisplayName: "Magenta",
        colourRole: "Magenta",
    },
    Orange: {
        colourDisplayName: "Orange",
        colourRole: "Orange",
    },
    Yellow: {
        colourDisplayName: "Yellow",
        colourRole: "Yellow",
    },
    Green: {
        colourDisplayName: "Green",
        colourRole: "Green",
    },
};

type colourRoleItem = {
    colourDisplayName: string;
    colourRole: string;

    roleLock?: string;
};
