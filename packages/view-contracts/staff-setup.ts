/**
 * /staff/setup — the per-guild Discord configuration workspace.
 *
 * Three states, because the page answers three different ways with two
 * different statuses, and only one of them is a refusal:
 *
 *   - `syncing`  — a 200. The session knows it is staff but has not resolved
 *                  which guilds yet, so the page shows a waiting screen that
 *                  polls /api/session. Not an error, so not a `kind:"error"`.
 *   - `ready`    — the workspace.
 *   - the refusal — `kind:"error"` with status 403, rendered by the surface as
 *                  this page's own "staff access required" screen.
 *
 * DISCLOSURE. Everything here is a Discord administrative configuration, so
 * the model is shaped by what the viewer may manage, not by what the template
 * chooses to print:
 *
 *   - `guilds` holds only the servers this account manages (every server for a
 *     superuser, otherwise the ones it is staff in or owns). A viewer who
 *     manages nothing gets an empty list, not a filtered render.
 *   - `activeGuild` is the ONLY guild whose configuration travels. The page has
 *     always built one panel; stating it here is what stops a JSON caller from
 *     receiving every server's role and channel wiring in one response.
 *   - `canRegisterGuild` / `activeGuild.canRemove` are the superuser decision,
 *     resolved here. The register panel and the danger zone are not cosmetic.
 *
 * Every option list, label, hint and keyword preset travels in the model
 * because they come from service constants (SKILL_ROLES,
 * MARKETPLACE_CATEGORY_PRESETS, CHANNEL_FIELD_DEFINITIONS, the automod
 * category table) that a rebuilt surface may not import.
 */

/** A `<select>` option: a Discord channel, category or role. */
export type StaffSetupSelectOption = {
    id: string;
    name: string;
};

/** A fixed choice list (automod mode, link policy, invites). */
export type StaffSetupChoice = {
    value: string;
    label: string;
};

/** One entry in the guild rail. */
export type StaffSetupGuildTab = {
    id: string;
    name: string;
    /** `slug || id` — the tab's second line. */
    meta: string;
    active: boolean;
};

export type StaffSetupPickerOptions = {
    channels: StaffSetupSelectOption[];
    forumChannels: StaffSetupSelectOption[];
    voiceChannels: StaffSetupSelectOption[];
    categories: StaffSetupSelectOption[];
    roles: StaffSetupSelectOption[];
};

/**
 * How many of each field group are filled in. The denominators are fixed by
 * the form, except skill roles, which is `skillRoles.length`.
 */
export type StaffSetupCounts = {
    coreRoles: number;
    verificationRoles: number;
    alertChannels: number;
    marketplaceChannels: number;
    directory: number;
    skillRoles: number;
};

export type StaffSetupCoreRoles = {
    staffRoleId: string | null;
    vinDevsStaffRoleId: string | null;
    managementRoleId: string | null;
    middlemanRoleId: string | null;
    classHostRoleId: string | null;
};

export type StaffSetupVerification = {
    verifiedRoleId: string | null;
    unverifiedRoleId: string | null;
    verifiedSeparatorRoleId: string | null;
    unverifiedSeparatorRoleId: string | null;
    handpickedRoleId: string | null;
    /** Always-on separator roles, rendered as a comma-joined text field. */
    separatorRoleIds: string[];
    /** `roleCategories` as the textarea shows it: JSON.stringify(…, null, 2). */
    roleCategoriesJson: string;
    /** Defaults to on: the stored value is only off when explicitly false. */
    autoAssignUnverified: boolean;
};

export type StaffSetupClassHosting = {
    enabled: boolean;
    botAutoJoin: boolean;
    checkStream: boolean;
    checkAudio: boolean;
    showStreamOnWebsite: boolean;
    showAttendees: boolean;
    collectRatings: boolean;
    autoLogOnEnd: boolean;
    streamPreviewUrl: string;
    logChannelId: string;
};

export type StaffSetupPremiumVoice = {
    enabled: boolean;
    categoryId: string;
    archiveCategoryId: string;
    createChannelId: string;
    /** kbps as the number input shows it; "" when nothing is stored. */
    bitrate: string;
};

export type StaffSetupAutomodCategory = {
    key: string;
    label: string;
    /** Child safety and self-harm: the control renders disabled. */
    locked: boolean;
    /** Already accounts for `locked`, which forces the box checked. */
    checked: boolean;
};

export type StaffSetupAutomod = {
    mode: string;
    modeOptions: StaffSetupChoice[];
    categories: StaffSetupAutomodCategory[];
    exemptRoleIds: string[];
    exemptChannelIds: string[];
    commerceChannelIds: string[];
    reportChannelIds: string[];
    linkPolicy: {
        mode: string;
        modeOptions: StaffSetupChoice[];
        allowRoleIds: string[];
        minAccountAgeDays: number;
        minGuildTenureHours: number;
        allowInvites: string;
        inviteOptions: StaffSetupChoice[];
    };
    notify: {
        dmUser: boolean;
        quoteContentInDm: boolean;
    };
    ai: {
        textEnabled: boolean;
        /** The vision layer is not implemented; the control is inert. */
        visionEnabled: boolean;
        hourlyTextBudget: number;
        hourlyVisionBudget: number;
    };
    /** ISO-ish strings as stored, or null when nothing was ever saved. */
    updatedAt: string | null;
    updatedBy: string | null;
};

/** One marketplace posting class and its per-role channel routes. */
export type StaffSetupMarketplaceRoute = {
    categoryKey: string;
    /** Humanized `categoryKey`. */
    title: string;
    filled: number;
    total: number;
    roles: Array<{
        roleKey: string;
        /** The skill definition's label, or the humanized key. */
        label: string;
        /** The skill definition's description, or the generated fallback. */
        hint: string;
        selected: string | null;
    }>;
};

export type StaffSetupDirectoryField = {
    key: string;
    label: string;
    description: string;
    selected: string | null;
    /** The detector's match words for this field. */
    keywords: string[];
};

export type StaffSetupSkillRole = {
    key: string;
    label: string;
    description: string;
    selected: string | null;
};

export type StaffSetupIntegration = {
    id: string;
    name: string;
    keyPrefix: string;
    webhookUrl: string | null;
    webhookEnabled: boolean;
    lastUsedAt: string | null;
    revokedAt: string | null;
    revoked: boolean;
    /** "Revoked" / "Webhook enabled" / "API key active". */
    status: string;
};

/**
 * The one guild whose configuration is open. Only this guild's wiring travels;
 * the others are rail entries.
 */
export type StaffSetupGuildView = {
    id: string;
    /** The stored name, as the name input shows it. */
    name: string;
    slug: string;
    /** `name || id` — the panel heading and the removal confirmation. */
    displayName: string;
    /** The stem new channels and roles are named after ("<name> Staff"). */
    nameForCreate: string;
    /** Superuser only: the danger zone that makes the bot leave. */
    canRemove: boolean;
    options: StaffSetupPickerOptions;
    counts: StaffSetupCounts;
    coreRoles: StaffSetupCoreRoles;
    alertChannels: {
        staffChannelId: string | null;
        scamLogChannelId: string | null;
    };
    marketplaceCore: {
        reviewChannelId: string | null;
        loggingChannelId: string | null;
        assetsChannelId: string | null;
    };
    /** The default name each "Create" button proposes, keyed by field. */
    createNames: Record<string, string | undefined>;
    marketplaceRoutes: StaffSetupMarketplaceRoute[];
    directoryFields: StaffSetupDirectoryField[];
    skillRoles: StaffSetupSkillRole[];
    skillReviewerRoleIds: string[];
    verification: StaffSetupVerification;
    classHosting: StaffSetupClassHosting;
    premiumVoice: StaffSetupPremiumVoice;
    automod: StaffSetupAutomod;
    integrations: StaffSetupIntegration[];
};

export type StaffSetupViewData =
    | {
          state: "syncing";
      }
    | {
          state: "ready";
          /** Superuser only: the "Register a server" panel. */
          canRegisterGuild: boolean;
          guilds: StaffSetupGuildTab[];
          /** "" when no guild is accessible. */
          activeGuildId: string;
          /** Null when this account manages no server. */
          activeGuild: StaffSetupGuildView | null;
          /** The ?success=1 banner's text, "" when there is none. */
          successMessage: string;
      };
