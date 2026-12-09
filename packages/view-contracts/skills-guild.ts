/**
 * /skills/:guildId — applying for network skill roles.
 *
 * One application applies across every server, so the cards describe the
 * NETWORK state, not one guild's. The resolved guild still matters in one
 * place: its id is submitted with the application, so it is the server the
 * request is recorded against.
 *
 * `status` is derived from the reader's own applications. The application rows
 * themselves do not travel: they carry review state that belongs to the
 * reviewers, and the page only ever needed the label and whether the button is
 * live.
 */

export type SkillRoleFamily = { key: string; label: string; accent: string };

export type SkillRoleCard = {
    key: string;
    label: string;
    description: string;
    family: SkillRoleFamily;
    /** "Not Applied" | "Setup Required" | "Pending Review" | "Approved" | "Denied" */
    statusLabel: string;
    buttonLabel: string;
    disabled: boolean;
    /** False when no server in the network has a role mapped for this key. */
    configured: boolean;
};

export type SkillsGuildViewData = {
    signedIn: boolean;
    /**
     * The resolved server, after falling back to VinDevs and then to any
     * configured server. Submitted with the application.
     */
    guildId: string;
    roles: SkillRoleCard[];
    /** Seeded to the page for the application modal. */
    admissionsConfig: { bulletin: string } & Record<string, unknown>;
    roleCategories: Record<string, string>;
    questionnaires: Record<string, unknown>;
};
