import type { Request, Response } from "express";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { saveStaffSetup } from "@/actions/staff/saveStaffSetup";
import {
    renderButton,
    renderHero,
    renderPage,
    renderSection,
} from "@utils/render";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/setup";
import type { StaffSetupChoice, StaffSetupGuildView } from "@contracts/staff-setup";

type GuildChannelOption = {
    id: string;
    name: string;
};

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

import {
    CHANNEL_FIELD_DEFINITIONS,
    CHANNEL_KEYWORD_PRESETS,
    FIELD_CHANNEL_CREATE_NAMES,
} from "@/utils/staffSetupOptions";

const renderAutomodOptions = (
    options: StaffSetupChoice[],
    selected: string
) =>
    options
        .map(
            ({value, label}) =>
                `<option value="${escapeHtml(value)}"${
                    value === selected ? " selected" : ""
                }>${escapeHtml(label)}</option>`
        )
        .join("");

const renderSelect = (
    name: string,
    options: GuildChannelOption[],
    selected?: string,
    includeEmpty = true,
    attributes?: Record<string, string>,
    placeholderLabel = "-- Select Channel --"
) => {
    const renderedOptions = options
        .map((option) => {
            const isSelected = option.id === selected ? " selected" : "";
            return `<option value="${escapeHtml(option.id)}"${isSelected}>${escapeHtml(option.name)}</option>`;
        })
        .join("");

    const placeholder = includeEmpty
        ? `<option value="">${escapeHtml(placeholderLabel)}</option>`
        : "";

    const attrEntries = Object.entries(attributes ?? {});
    const attrString = attrEntries
        .map(([key, value]) => `${key}="${escapeHtml(value)}"`)
        .join(" ");

    const attrPart = attrString ? ` ${attrString}` : "";

    return `<select name="${name}" data-select-panel data-select-search="true"${attrPart}>${placeholder}${renderedOptions}</select>`;
};

const countFilledValues = (values: unknown[]) =>
    values.filter((value) =>
        typeof value === "string" ? value.trim().length > 0 : Boolean(value)
    ).length;

const isGuildOwner = (session: any, guildId: string) =>
    Boolean(
        session?.guilds?.some(
            (guild: { id: string; owner?: boolean }) =>
                guild.id === guildId && Boolean(guild.owner)
        )
    );

const renderSetupIcon = (kind: string) => {
    const paths: Record<string, string> = {
        guild: '<path d="M4 20V7l8-3 8 3v13"/><path d="M9 20v-5h6v5"/><path d="M8 10h.01"/><path d="M16 10h.01"/>',
        workspace:
            '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/><path d="M8 4v16"/>',
        spark: '<path d="m12 3 1.9 4.8L19 9.7l-4 3.2 1.3 5.1L12 15l-4.3 3 1.3-5.1-4-3.2 5.1-1.9z"/>',
        role: '<path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Z"/><path d="M4 20a8 8 0 0 1 16 0"/>',
        shield:
            '<path d="M12 3 5 6v5c0 4.4 2.9 8.5 7 10 4.1-1.5 7-5.6 7-10V6z"/><path d="m9.5 12.5 1.7 1.7 3.3-3.7"/>',
        channel:
            '<path d="M5 9h14"/><path d="M5 15h14"/><path d="M8 5 5 19"/><path d="M19 5 16 19"/>',
        marketplace:
            '<path d="M4 10h16"/><path d="M6 10v8h12v-8"/><path d="M7 10 5.5 6h13L17 10"/><path d="M9.5 14h5"/>',
        department:
            '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="8.5" y="13" width="7" height="7" rx="1.5"/>',
        voice:
            '<path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/><path d="M9 21h6"/>',
        skills:
            '<path d="m12 4 2.6 5.2L20 10l-4 3.9.9 5.5L12 17l-4.9 2.4.9-5.5L4 10l5.4-.8z"/>',
        team: '<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="3.5"/><path d="M21 21v-2a4 4 0 0 0-3-3.9"/><path d="M16.5 3.2a3.5 3.5 0 0 1 0 6.6"/>',
        automate:
            '<path d="M9 3h6"/><path d="M12 3v5"/><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M8 13h.01"/><path d="M12 13h4"/><path d="M8 17h8"/>',
        warning:
            '<path d="M12 3 2.7 19h18.6z"/><path d="M12 9v4"/><path d="M12 16h.01"/>',
    };
    const markup = paths[kind] ?? paths.spark;
    return `
        <span class="setup-icon setup-icon--${escapeHtml(kind)}" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                ${markup}
            </svg>
        </span>
    `;
};

const renderSetupHeading = ({
    icon,
    eyebrow,
    title,
    description,
    titleTag = "h3",
    badgeClass = "setup-badge setup-badge--muted",
}: {
    icon: string;
    eyebrow: string;
    title: string;
    description: string;
    titleTag?: "h2" | "h3";
    badgeClass?: string;
}) => `
    <div class="setup-heading-block">
        ${renderSetupIcon(icon)}
        <div class="setup-heading-block__copy">
            <span class="${badgeClass}">${escapeHtml(eyebrow)}</span>
            <${titleTag}>${escapeHtml(title)}</${titleTag}>
            <p>${escapeHtml(description)}</p>
        </div>
    </div>
`;

const renderSetupStat = (
    label: string,
    value: string,
    detail: string,
    icon: string
) => `
    <div class="setup-stat">
        <div class="setup-stat__header">
            ${renderSetupIcon(icon)}
            <span class="setup-stat__label">${escapeHtml(label)}</span>
        </div>
        <strong class="setup-stat__value">${escapeHtml(value)}</strong>
        <span class="setup-stat__detail">${escapeHtml(detail)}</span>
    </div>
`;

const renderSetupPickerCard = ({
    id,
    name,
    label,
    options,
    selected,
    placeholder,
    hint,
    guildId,
    createType,
    createName,
    className,
    iconName,
}: {
    id: string;
    name: string;
    label: string;
    options: Array<{ id: string; name: string }>;
    selected?: string | null;
    placeholder: string;
    hint: string;
    guildId: string;
    createType?: "role" | "channel" | "forum";
    createName?: string;
    className?: string;
    iconName?: string;
}) => {
    const control = renderSelect(
        name,
        options as GuildChannelOption[],
        selected ?? undefined,
        true,
        { id, "aria-label": label },
        placeholder
    );
    const action =
        createType && createName
            ? renderButton({
                  label: "Create",
                  tone: "ghost",
                  size: "sm",
                  attributes: {
                      type: "button",
                      "data-create": createType,
                      "data-guild": guildId,
                      "data-target": id,
                      "data-create-name": createName,
                  },
              })
            : "";
    const resolvedIcon =
        iconName ??
        (placeholder.includes("Voice")
            ? "voice"
            : placeholder.includes("Category")
              ? "department"
              : placeholder.includes("Role")
                ? "role"
                : "channel");

    return `
        <div class="card setup-picker-card${className ? ` ${className}` : ""}">
            <div class="setup-picker-card__header">
                ${renderSetupIcon(resolvedIcon)}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">${escapeHtml(label)}</span>
                </div>
            </div>
            <div class="field-row u-row-8-2">
                ${control}
                ${action}
            </div>
            <span class="form-hint">${escapeHtml(hint)}</span>
        </div>
    `;
};

const renderGuildSection = (guild: StaffSetupGuildView) => {
    const { channels, forumChannels, roles, categories, voiceChannels } =
        guild.options;
    const automod = guild.automod;
    const safeGuildName = escapeHtml(guild.name);
    const safeGuildSlug = escapeHtml(guild.slug);
    const guildNameForCreate = guild.nameForCreate;
    const reviewerRolesValue = escapeHtml(
        guild.skillReviewerRoleIds.join(", ")
    );
    const roleCategoriesValue = escapeHtml(
        guild.verification.roleCategoriesJson
    );
    const autoAssignChecked = guild.verification.autoAssignUnverified;
    const premiumVoiceEnabled = guild.premiumVoice.enabled;
    const premiumVoiceCategoryValue = guild.premiumVoice.categoryId;
    const premiumVoiceArchiveValue = guild.premiumVoice.archiveCategoryId;
    const premiumVoiceCreateValue = guild.premiumVoice.createChannelId;
    const premiumVoiceBitrateValue = guild.premiumVoice.bitrate;
    const classHostingEnabled = guild.classHosting.enabled;
    const classBotAutoJoinChecked = guild.classHosting.botAutoJoin;
    const classCheckStreamChecked = guild.classHosting.checkStream;
    const classCheckAudioChecked = guild.classHosting.checkAudio;
    const classShowStreamChecked = guild.classHosting.showStreamOnWebsite;
    const classShowAttendeesChecked = guild.classHosting.showAttendees;
    const classCollectRatingsChecked = guild.classHosting.collectRatings;
    const classAutoLogChecked = guild.classHosting.autoLogOnEnd;
    const classStreamPreviewValue = guild.classHosting.streamPreviewUrl;
    const classLogChannelValue = guild.classHosting.logChannelId;
    const {
        coreRoles: coreRoleCount,
        verificationRoles: verificationRoleCount,
        alertChannels: alertChannelCount,
        marketplaceChannels: marketplaceChannelCount,
        directory: directoryCount,
        skillRoles: skillRoleCount,
    } = guild.counts;
    const staffRoleInputId = `${guild.id}-cfg-staff-role`;
    const middlemanRoleInputId = `${guild.id}-cfg-middleman-role`;
    const classHostRoleInputId = `${guild.id}-cfg-class-host-role`;
    const vinStaffRoleInputId = `${guild.id}-cfg-vin-role`;
    const managementRoleInputId = `${guild.id}-cfg-management-role`;
    const verifiedRoleInputId = `${guild.id}-cfg-verified-role`;
    const unverifiedRoleInputId = `${guild.id}-cfg-unverified-role`;
    const verifiedSeparatorRoleInputId = `${guild.id}-cfg-verified-separator-role`;
    const unverifiedSeparatorRoleInputId = `${guild.id}-cfg-unverified-separator-role`;
    const handpickedRoleInputId = `${guild.id}-cfg-handpicked-role`;
    const staffChannelInputId = `${guild.id}-cfg-staff-channel`;
    const scamChannelInputId = `${guild.id}-cfg-scam-channel`;
    const reviewChannelInputId = `${guild.id}-cfg-review-channel`;
    const loggingChannelInputId = `${guild.id}-cfg-logging-channel`;
    const assetsChannelInputId = `${guild.id}-cfg-assets-channel`;
    const premiumVoiceCategoryInputId = `${guild.id}-cfg-premium-voice-category`;
    const premiumVoiceArchiveInputId = `${guild.id}-cfg-premium-voice-archive`;
    const premiumVoiceCreateInputId = `${guild.id}-cfg-premium-voice-create`;
    const classLogChannelInputId = `${guild.id}-cfg-class-log-channel`;
    const statsMarkup = [
        renderSetupStat(
            "Core roles",
            `${coreRoleCount}/4`,
            "Staff, management, and dispute routing.",
            "role"
        ),
        renderSetupStat(
            "Verification",
            `${verificationRoleCount}/5`,
            autoAssignChecked
                ? "Verified flow can auto-place unverified members."
                : "Auto-assignment is currently disabled.",
            "shield"
        ),
        renderSetupStat(
            "Routing",
            `${marketplaceChannelCount}/11`,
            "Marketplace channels and per-category destinations.",
            "marketplace"
        ),
        renderSetupStat(
            "Automation",
            `${directoryCount}/9`,
            `${alertChannelCount}/2 alert channels plus the shared automation bindings.`,
            "automate"
        ),
        renderSetupStat(
            "Skill roles",
            `${skillRoleCount}/${guild.skillRoles.length}`,
            "Discord roles granted from approved VinDevs skills.",
            "skills"
        ),
        renderSetupStat(
            "Staff server",
            "Moved",
            "Register with /staffserver register; manage channels at /staff/server.",
            "team"
        ),
    ].join("");

    const coreRoleCards = [
        renderSetupPickerCard({
            id: staffRoleInputId,
            name: `guilds[${guild.id}][staffRoleId]`,
            label: "Staff role",
            options: roles,
            selected: guild.coreRoles.staffRoleId,
            placeholder: "-- Select Role --",
            hint: "Primary role granted to trusted staff in this guild.",
            guildId: guild.id,
            createType: "role",
            createName: `${guildNameForCreate} Staff`,
        }),
        renderSetupPickerCard({
            id: vinStaffRoleInputId,
            name: `guilds[${guild.id}][vinDevsStaffRoleId]`,
            label: "VinDevs management role",
            options: roles,
            selected: guild.coreRoles.vinDevsStaffRoleId,
            placeholder: "-- Select Role --",
            hint: "Escalation role for VinDevs-operated actions.",
            guildId: guild.id,
            createType: "role",
            createName: `${guildNameForCreate} Management`,
        }),
        renderSetupPickerCard({
            id: managementRoleInputId,
            name: `guilds[${guild.id}][managementRoleId]`,
            label: "Management role",
            options: roles,
            selected: guild.coreRoles.managementRoleId,
            placeholder: "-- Select Role --",
            hint: "Needed for records that require management signatures.",
            guildId: guild.id,
            createType: "role",
            createName: `${guildNameForCreate} Management`,
        }),
        renderSetupPickerCard({
            id: middlemanRoleInputId,
            name: `guilds[${guild.id}][middlemanRoleId]`,
            label: "Dispute staff role",
            options: roles,
            selected: guild.coreRoles.middlemanRoleId,
            placeholder: "-- Select Role --",
            hint: "Assigned to dispute staff for protected-deal cases and routing.",
            guildId: guild.id,
            createType: "role",
            createName: `${guildNameForCreate} MM`,
        }),
        renderSetupPickerCard({
            id: classHostRoleInputId,
            name: `guilds[${guild.id}][classHostRoleId]`,
            label: "Class host role",
            options: roles,
            selected: guild.coreRoles.classHostRoleId,
            placeholder: "-- Select Role --",
            hint: "Members with this role can create and manage public classes.",
            guildId: guild.id,
            createType: "role",
            createName: `${guildNameForCreate} Class Host`,
        }),
    ].join("");

    const classHostingCards = `
        <div class="card setup-picker-card setup-voice-toggle">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("voice")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Enable class trial hosting</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][enabled]" ${
                    classHostingEnabled ? "checked" : ""
                } />
                <span>Use this guild for live class trials.</span>
            </label>
            <span class="form-hint">When a host starts a class, the session can open a trial preview before attendees join.</span>
        </div>
        <div class="card setup-picker-card">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("automate")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Start checks</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][botAutoJoin]" ${
                    classBotAutoJoinChecked ? "checked" : ""
                } />
                <span>Bot joins when the host starts.</span>
            </label>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][checkStream]" ${
                    classCheckStreamChecked ? "checked" : ""
                } />
                <span>Check the stream before marking the trial ready.</span>
            </label>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][checkAudio]" ${
                    classCheckAudioChecked ? "checked" : ""
                } />
                <span>Check class audio before attendees join.</span>
            </label>
        </div>
        <div class="card setup-picker-card">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("workspace")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Website display</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][showStreamOnWebsite]" ${
                    classShowStreamChecked ? "checked" : ""
                } />
                <span>Show the trial stream on the class page.</span>
            </label>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][showAttendees]" ${
                    classShowAttendeesChecked ? "checked" : ""
                } />
                <span>Show live attendee snapshots to the host.</span>
            </label>
            <input
                type="url"
                name="guilds[${guild.id}][classHosting][streamPreviewUrl]"
                value="${escapeHtml(classStreamPreviewValue)}"
                placeholder="https://stream.example.com/embed/..."
            />
            <span class="form-hint">Optional embed URL used until the media adapter publishes a live preview URL.</span>
        </div>
        <div class="card setup-picker-card">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("shield")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">End-of-class records</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][collectRatings]" ${
                    classCollectRatingsChecked ? "checked" : ""
                } />
                <span>Unlock attendee ratings after the host ends.</span>
            </label>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][classHosting][autoLogOnEnd]" ${
                    classAutoLogChecked ? "checked" : ""
                } />
                <span>Automatically log attendee/rating summary on end.</span>
            </label>
        </div>
        ${renderSetupPickerCard({
            id: classLogChannelInputId,
            name: `guilds[${guild.id}][classHosting][logChannelId]`,
            label: "Class log channel",
            options: channels,
            selected: classLogChannelValue,
            placeholder: "-- Select Channel --",
            hint: "Destination for class start/end and rating summary logs.",
            guildId: guild.id,
            createType: "channel",
            createName: "class-logs",
        })}
    `;

    const automodCategoryToggles = automod.categories
        .map(
            ({ key: category, label, locked, checked }) => `
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][automod][categories][${category}][enabled]" ${
                    checked ? "checked" : ""
                }${locked ? " disabled" : ""} />
                <span>${escapeHtml(label)}${
                    locked ? ", always on" : ""
                }</span>
            </label>
        `
        )
        .join("");

    const automodUpdatedHint = automod.updatedAt
        ? `Last saved ${automod.updatedAt}${
              automod.updatedBy ? ` by ${automod.updatedBy}` : ""
          }.`
        : "No automod configuration has been saved for this server yet.";

    const automodCards = `
        <div class="card setup-picker-card setup-picker-card--wide">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("shield")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Mode</span>
                </div>
            </div>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Automod mode</span>
                <select name="guilds[${guild.id}][automod][mode]" data-select-panel>
                    ${renderAutomodOptions(
                        automod.modeOptions,
                        automod.mode
                    )}
                </select>
            </label>
            <span class="form-hint"><strong>Shadow</strong> scores every message and records what it <em>would</em> have done, it never deletes, warns, times out, or messages anyone, and members see no change at all. <strong>Enforce</strong> carries out those actions for real. Leave a server in Shadow until the recorded decisions look right; turning on Enforce before reviewing them punishes real members for a mis-tuned rule.</span>
            <span class="form-hint">${escapeHtml(automodUpdatedHint)}</span>
            <p class="form-hint" style="margin:0;">Shadow results, precision stats, per-category thresholds, and the domain lists live in the <a href="/staff/automod">automod tuning dashboard</a>.</p>
        </div>
        <div class="card setup-picker-card setup-picker-card--wide">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("department")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Categories</span>
                </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;">
                ${automodCategoryToggles}
            </div>
            <span class="form-hint">Unchecking a category stops it scoring in this server. <strong>Child safety</strong> and <strong>Self-harm</strong> cannot be disabled anywhere: child safety always removes and escalates, and self-harm never punishes, it only puts the message in front of a human.</span>
        </div>
        <div class="card setup-picker-card setup-picker-card--wide">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("channel")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Exemptions and channel context</span>
                </div>
            </div>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Exempt role IDs</span>
                <input type="text" name="guilds[${guild.id}][automod][exemptRoleIds]" spellcheck="false" placeholder="role-id-1, role-id-2" value="${escapeHtml(
                    automod.exemptRoleIds.join(", ")
                )}" list="guild-${guild.id}-roles" />
                <span class="form-hint">Members holding any of these roles are skipped before scoring, no signals, no decision record.</span>
            </label>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Exempt channel IDs</span>
                <input type="text" name="guilds[${guild.id}][automod][exemptChannelIds]" spellcheck="false" placeholder="channel-id-1, category-id" value="${escapeHtml(
                    automod.exemptChannelIds.join(", ")
                )}" />
                <span class="form-hint">Nothing in these channels is scanned. A category ID exempts everything under it, so listing an archive category covers its threads too.</span>
            </label>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Commerce channel IDs</span>
                <input type="text" name="guilds[${guild.id}][automod][commerceChannelIds]" spellcheck="false" placeholder="deal-room-category-id" value="${escapeHtml(
                    automod.commerceChannelIds.join(", ")
                )}" />
                <span class="form-hint">Deal rooms and marketplace channels. Scoring still happens, but scam-shaped commerce vocabulary (prices, wallets, payment steps) is scored with lower confidence so ordinary trading talk does not read as fraud.</span>
            </label>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Report channel IDs</span>
                <input type="text" name="guilds[${guild.id}][automod][reportChannelIds]" spellcheck="false" placeholder="scam-reports-channel-id" value="${escapeHtml(
                    automod.reportChannelIds.join(", ")
                )}" />
                <span class="form-hint">Where members report scams. Quoted scam text, screenshots, and links are dampened here so the reporter is not punished for the scammer's words.</span>
            </label>
        </div>
        <div class="card setup-picker-card setup-picker-card--wide">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("automate")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Link policy</span>
                </div>
            </div>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Who may post links</span>
                <select name="guilds[${guild.id}][automod][linkPolicy][mode]" data-select-panel>
                    ${renderAutomodOptions(
                        automod.linkPolicy.modeOptions,
                        automod.linkPolicy.mode
                    )}
                </select>
                <span class="form-hint">"Newcomers" gates authors who fail the account-age or tenure floor below. The floors are ignored while this is Off.</span>
            </label>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Link allow role IDs</span>
                <input type="text" name="guilds[${guild.id}][automod][linkPolicy][allowRoleIds]" spellcheck="false" placeholder="role-id-1, role-id-2" value="${escapeHtml(
                    automod.linkPolicy.allowRoleIds.join(", ")
                )}" list="guild-${guild.id}-roles" />
                <span class="form-hint">These roles may always post links, whatever the mode. Unlike exempt roles, the rest of the message is still scanned.</span>
            </label>
            <label class="setup-inline-field">
                <span>Minimum account age (days)</span>
                <input type="number" name="guilds[${guild.id}][automod][linkPolicy][minAccountAgeDays]" value="${escapeHtml(
                    String(automod.linkPolicy.minAccountAgeDays)
                )}" min="0" max="365" step="1" />
                <span class="form-hint">Discord accounts younger than this count as newcomers.</span>
            </label>
            <label class="setup-inline-field">
                <span>Minimum server tenure (hours)</span>
                <input type="number" name="guilds[${guild.id}][automod][linkPolicy][minGuildTenureHours]" value="${escapeHtml(
                    String(automod.linkPolicy.minGuildTenureHours)
                )}" min="0" max="8760" step="1" />
                <span class="form-hint">Members who joined more recently than this count as newcomers.</span>
            </label>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Discord invites</span>
                <select name="guilds[${guild.id}][automod][linkPolicy][allowInvites]" data-select-panel>
                    ${renderAutomodOptions(
                        automod.linkPolicy.inviteOptions,
                        automod.linkPolicy.allowInvites
                    )}
                </select>
                <span class="form-hint">Invites are judged separately from ordinary links. Report channels are exempt so members can still report an advertised server.</span>
            </label>
        </div>
        <div class="card setup-picker-card">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("team")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Member notifications</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][automod][notify][dmUser]" ${
                    automod.notify.dmUser ? "checked" : ""
                } />
                <span>DM the member when automod acts on their message.</span>
            </label>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][automod][notify][quoteContentInDm]" ${
                    automod.notify.quoteContentInDm ? "checked" : ""
                } />
                <span>Include the offending text in that DM.</span>
            </label>
            <span class="form-hint">Quoting the message tells the member exactly which words tripped the filter, which is also a map for evading it. Child-safety content is never quoted regardless of this setting.</span>
        </div>
        <div class="card setup-picker-card">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("spark")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">AI review</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][automod][ai][textEnabled]" ${
                    automod.ai.textEnabled ? "checked" : ""
                } />
                <span>Send borderline text to the AI classifier (OpenRouter).</span>
            </label>
            <label class="toggle-field">
                <input type="checkbox" disabled ${
                    automod.ai.visionEnabled ? "checked" : ""
                } />
                <span>Send images to the AI classifier, not yet available.</span>
            </label>
            <span class="form-hint">Text review runs on OpenRouter <strong>free-tier models only</strong>, no fallback to another provider, and no fallback to a paid model. It needs <code>OPENROUTER_API_KEY</code> set and stays inert without it. It only sees messages the rule layers could not resolve, and its verdict can raise a message to a staff review card but never delete, warn or time anyone out. The vision layer is not implemented, so that control is inert and its stored value is left untouched on save.</span>
            <label class="setup-inline-field">
                <span>Hourly text budget (calls)</span>
                <input type="number" name="guilds[${guild.id}][automod][ai][hourlyTextBudget]" value="${escapeHtml(
                    String(automod.ai.hourlyTextBudget)
                )}" min="0" max="10000" step="1" />
            </label>
            <label class="setup-inline-field">
                <span>Hourly vision budget (calls)</span>
                <input type="number" name="guilds[${guild.id}][automod][ai][hourlyVisionBudget]" value="${escapeHtml(
                    String(automod.ai.hourlyVisionBudget)
                )}" min="0" max="2000" step="1" />
            </label>
            <span class="form-hint">Per-hour ceilings on paid classifier calls for this server. At zero the layer is skipped entirely and scoring falls back to the rule layers.</span>
        </div>
    `;

    const verificationCards = [
        renderSetupPickerCard({
            id: verifiedRoleInputId,
            name: `guilds[${guild.id}][verifiedRoleId]`,
            label: "Verified role",
            options: roles,
            selected: guild.verification.verifiedRoleId,
            placeholder: "-- Select Role --",
            hint: "Main role applied after Roblox linking succeeds.",
            guildId: guild.id,
            createType: "role",
            createName: "Member",
        }),
        renderSetupPickerCard({
            id: unverifiedRoleInputId,
            name: `guilds[${guild.id}][unverifiedRoleId]`,
            label: "Unverified role",
            options: roles,
            selected: guild.verification.unverifiedRoleId,
            placeholder: "-- Select Role --",
            hint: "Fallback role when the member has not linked yet.",
            guildId: guild.id,
            createType: "role",
            createName: "Unverified",
        }),
        renderSetupPickerCard({
            id: verifiedSeparatorRoleInputId,
            name: `guilds[${guild.id}][verifiedSeparatorRoleId]`,
            label: "Verified separator",
            options: roles,
            selected: guild.verification.verifiedSeparatorRoleId,
            placeholder: "-- Select Role --",
            hint: "Optional visual separator above the verified block.",
            guildId: guild.id,
            createType: "role",
            createName: "----- Verified -----",
        }),
        renderSetupPickerCard({
            id: unverifiedSeparatorRoleInputId,
            name: `guilds[${guild.id}][unverifiedSeparatorRoleId]`,
            label: "Unverified separator",
            options: roles,
            selected: guild.verification.unverifiedSeparatorRoleId,
            placeholder: "-- Select Role --",
            hint: "Optional visual separator above the unverified block.",
            guildId: guild.id,
            createType: "role",
            createName: "----- Unverified -----",
        }),
        `<div class="card setup-picker-card setup-picker-card--wide">
            <div class="setup-picker-card__header">
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Always-on separator roles</span>
                </div>
            </div>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Separator role IDs (comma-separated)</span>
                <input type="text" name="guilds[${guild.id}][separatorRoleIds]" spellcheck="false" placeholder="role-id-1, role-id-2" value="${guild.verification.separatorRoleIds.join(", ")}" />
            </label>
            <span class="form-hint">Optional. Any role listed here is handed to <strong>every</strong> member, verified or not, on join and on each sync. Leave blank to disable.</span>
        </div>`,
        renderSetupPickerCard({
            id: handpickedRoleInputId,
            name: `guilds[${guild.id}][handpickedRoleId]`,
            label: "Handpicked reviewer",
            options: roles,
            selected: guild.verification.handpickedRoleId,
            placeholder: "-- Select Role --",
            hint: "HPR role for sensitive review and manual overrides.",
            guildId: guild.id,
            createType: "role",
            createName: "HPR",
        }),
        `<div class="card setup-picker-card setup-picker-card--wide">
            <div class="setup-picker-card__header">
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Onboarding role categories</span>
                </div>
            </div>
            <label class="setup-inline-field setup-inline-field--wide">
                <span>Category configuration (JSON)</span>
                <textarea name="guilds[${guild.id}][roleCategories]" rows="14" spellcheck="false" placeholder='[
  {
    "key": "staff",
    "label": "Staff Roles",
    "separatorName": "&lt;&lt; STAFF ROLES &gt;&gt;",
    "roleIds": ["role-id"],
    "onboardingRoleIds": [],
    "assignSeparator": true
  }
]'>${roleCategoriesValue}</textarea>
            </label>
            <span class="form-hint">Configured separators are created automatically and each roleIds list is ordered below its separator. Every onboardingRoleId is assigned to new members with the matching separator.</span>
        </div>`,
    ].join("");

    const alertChannelCards = [
        renderSetupPickerCard({
            id: staffChannelInputId,
            name: `guilds[${guild.id}][staffChannelId]`,
            label: "Staff updates",
            options: channels,
            selected: guild.alertChannels.staffChannelId,
            placeholder: "-- Select Channel --",
            hint: "DM mirroring and operational broadcasts route here.",
            guildId: guild.id,
            createType: "channel",
            createName: guild.createNames.staffChannelId,
        }),
        renderSetupPickerCard({
            id: scamChannelInputId,
            name: `guilds[${guild.id}][scamLogChannelId]`,
            label: "Scamlog alerts",
            options: channels,
            selected: guild.alertChannels.scamLogChannelId,
            placeholder: "-- Select Channel --",
            hint: "Network scamlog alerts post into this channel.",
            guildId: guild.id,
            createType: "channel",
            createName: guild.createNames.scamLogChannelId,
        }),
    ].join("");

    const marketplaceCoreCards = [
        renderSetupPickerCard({
            id: reviewChannelInputId,
            name: `guilds[${guild.id}][reviewChannelId]`,
            label: "Review channel",
            options: channels,
            selected: guild.marketplaceCore.reviewChannelId,
            placeholder: "-- Select Channel --",
            hint: "Marketplace moderation and review intake.",
            guildId: guild.id,
            createType: "channel",
            createName: guild.createNames.reviewChannelId,
        }),
        renderSetupPickerCard({
            id: loggingChannelInputId,
            name: `guilds[${guild.id}][loggingChannelId]`,
            label: "Logging channel",
            options: channels,
            selected: guild.marketplaceCore.loggingChannelId,
            placeholder: "-- Select Channel --",
            hint: "All marketplace events and audit trails post here.",
            guildId: guild.id,
            createType: "channel",
            createName: guild.createNames.loggingChannelId,
        }),
        renderSetupPickerCard({
            id: assetsChannelInputId,
            name: `guilds[${guild.id}][assetsChannelId]`,
            label: "Asset marketplace forum",
            options: forumChannels,
            selected: guild.marketplaceCore.assetsChannelId,
            placeholder: "-- Select Forum --",
            hint: "Every approved website asset is published and synchronized as a tagged forum post.",
            guildId: guild.id,
            createType: "forum",
            createName: guild.createNames.assetsChannelId,
        }),
    ].join("");

    const marketplaceRouteCards = guild.marketplaceRoutes
        .map((route) => {
            const pickerCards = route.roles
                .map((role) =>
                    renderSetupPickerCard({
                        id: `${guild.id}-route-${route.categoryKey}-${role.roleKey}`,
                        name: `guilds[${guild.id}][categories][${route.categoryKey}][${role.roleKey}]`,
                        label: role.label,
                        options: channels,
                        selected: role.selected,
                        placeholder: "-- Select Channel --",
                        hint: role.hint,
                        guildId: guild.id,
                        className: "setup-picker-card--compact",
                    })
                )
                .join("");

            return `
                <article class="card setup-stack-card marketplace-route-card">
                    <div class="setup-stack-card__header">
                        ${renderSetupHeading({
                            icon: "marketplace",
                            eyebrow: "Marketplace routing",
                            title: route.title,
                            description:
                                "Control where each posting class is restored or published inside this guild.",
                        })}
                        <span class="setup-counter">${route.filled}/${route.total}</span>
                    </div>
                    <div class="setup-picker-grid setup-picker-grid--compact">
                        ${pickerCards}
                    </div>
                </article>
            `;
        })
        .join("");

    const integrationRows = guild.integrations.length
        ? guild.integrations
              .map((integration) => {
                  const { revoked, status } = integration;
                  const webhookControls = revoked
                      ? escapeHtml(integration.webhookUrl ?? "Not configured")
                      : `
                            <label class="setup-inline-field" style="gap:6px;">
                                <span>Webhook URL</span>
                                <input type="url" data-external-integration-row-webhook value="${escapeHtml(
                                    integration.webhookUrl ?? ""
                                )}" placeholder="https://bot.example.com/vindevs/webhook" />
                            </label>
                            <label class="toggle-field" style="margin-top:6px;">
                                <input type="checkbox" data-external-integration-row-webhook-enabled ${
                                    integration.webhookEnabled ? "checked" : ""
                                } />
                                <span>Enabled</span>
                            </label>
                        `;
                  return `
                    <tr data-external-integration-row="${escapeHtml(integration.id)}">
                        <td>
                            <strong>${escapeHtml(integration.name)}</strong>
                            <span class="form-hint" style="display:block;">Prefix ${escapeHtml(
                                integration.keyPrefix
                            )}</span>
                        </td>
                        <td>${escapeHtml(status)}</td>
                        <td>${escapeHtml(integration.lastUsedAt ?? "Never")}</td>
                        <td>${webhookControls}</td>
                        <td>
                            ${
                                revoked
                                    ? `<span class="form-hint">Revoked ${escapeHtml(
                                          integration.revokedAt ?? ""
                                      )}</span>`
                                    : `${renderButton({
                                          label: "Save webhook",
                                          tone: "ghost",
                                          size: "sm",
                                          attributes: {
                                              type: "button",
                                              "data-external-integration-update":
                                                  integration.id,
                                          },
                                      })} ${renderButton({
                                        label: "Revoke",
                                        tone: "danger",
                                        size: "sm",
                                        attributes: {
                                            type: "button",
                                            "data-external-integration-revoke":
                                                integration.id,
                                        },
                                    })}`
                            }
                        </td>
                    </tr>
                `;
              })
              .join("")
        : `<tr><td colspan="5"><span class="form-hint">No external bot API keys have been created for this guild.</span></td></tr>`;

    const externalIntegrationSection = `
        <section class="setup-cluster" id="guild-${guild.id}-integrations">
            <div class="setup-cluster__header">
                ${renderSetupHeading({
                    icon: "automate",
                    eyebrow: "External bots",
                    title: "Marketplace API access",
                    description:
                        "Generate read-only API keys and optional signed webhooks for other bots that need approved marketplace posts and redacted risk summaries.",
                })}
            </div>
            <div class="card setup-stack-card" data-external-integrations="${guild.id}">
                <div class="setup-picker-grid setup-picker-grid--compact">
                    <label class="setup-inline-field">
                        <span>Integration name</span>
                        <input type="text" data-external-integration-name placeholder="Partner bot" autocomplete="off" />
                    </label>
                    <label class="setup-inline-field">
                        <span>Webhook URL</span>
                        <input type="url" data-external-integration-webhook placeholder="https://bot.example.com/vindevs/webhook" autocomplete="off" />
                    </label>
                    <label class="toggle-field" style="align-self:end;min-height:52px;">
                        <input type="checkbox" data-external-integration-webhook-enabled />
                        <span>Enable webhook delivery</span>
                    </label>
                </div>
                <div class="setup-utility-actions">
                    ${renderButton({
                        label: "Generate API key",
                        tone: "primary",
                        size: "sm",
                        attributes: {
                            type: "button",
                            "data-external-integration-create": guild.id,
                        },
                    })}
                </div>
                <p class="form-status" data-external-integration-status style="display:none;margin:0;"></p>
                <div class="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Name</th>
                                <th>Status</th>
                                <th>Last used</th>
                                <th>Webhook</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody data-external-integration-list>
                            ${integrationRows}
                        </tbody>
                    </table>
                </div>
            </div>
        </section>
    `;

    const directoryCards = guild.directoryFields.map((field) =>
        renderSetupPickerCard({
            id: `${guild.id}-directory-${field.key}`,
            name: `guilds[${guild.id}][channels][${field.key}]`,
            label: field.label,
            options: channels,
            selected: field.selected,
            placeholder: "-- Select Channel --",
            hint: field.description,
            guildId: guild.id,
            className: "setup-picker-card--compact",
        })
    ).join("");

    const staffServersSection = `
        <section class="setup-cluster" id="guild-${guild.id}-staff-servers">
            <div class="setup-cluster__header">
                ${renderSetupHeading({
                    icon: "team",
                    eyebrow: "Staff servers",
                    title: "Staff server registration has moved",
                    description:
                        "The VinDevs staff server is now a single network-wide registration with central log routing per category.",
                })}
            </div>
            <div class="setup-picker-grid">
                <article class="card setup-picker-card setup-staff-server-card">
                    <div class="setup-picker-card__header">
                        ${renderSetupIcon("team")}
                        <div class="setup-picker-card__title">
                            <span class="setup-picker-card__label">Managed in the Staff Server console</span>
                        </div>
                    </div>
                    <p class="form-hint" style="margin:0;">
                        Register the staff server with the <code>/staffserver register</code> Discord
                        command (superuser only), then manage the category-to-channel log mappings at
                        <a href="/staff/server">/staff/server</a>. Legacy per-guild staff-server fields
                        saved here are preserved but no longer edited from this page.
                    </p>
                </article>
            </div>
        </section>
    `;

    const premiumVoiceCards = `
        <div class="card setup-picker-card setup-voice-toggle">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("voice")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Enable hosting</span>
                </div>
            </div>
            <label class="toggle-field">
                <input type="checkbox" name="guilds[${guild.id}][premiumVoice][enabled]" ${
                    premiumVoiceEnabled ? "checked" : ""
                } />
                <span>Use this guild for premium voice rooms.</span>
            </label>
            <span class="form-hint">Turn this on only for the guilds that should host premium rooms.</span>
        </div>
        ${renderSetupPickerCard({
            id: premiumVoiceCategoryInputId,
            name: `guilds[${guild.id}][premiumVoice][categoryId]`,
            label: "Active category",
            options: categories,
            selected: premiumVoiceCategoryValue,
            placeholder: "-- Select Category --",
            hint: "Spawn new premium rooms in this category.",
            guildId: guild.id,
        })}
        ${renderSetupPickerCard({
            id: premiumVoiceArchiveInputId,
            name: `guilds[${guild.id}][premiumVoice][archiveCategoryId]`,
            label: "Archive category",
            options: categories,
            selected: premiumVoiceArchiveValue,
            placeholder: "-- Select Category --",
            hint: "Expired or archived rooms move here.",
            guildId: guild.id,
        })}
        ${renderSetupPickerCard({
            id: premiumVoiceCreateInputId,
            name: `guilds[${guild.id}][premiumVoice][createChannelId]`,
            label: "Join-to-create voice",
            options: voiceChannels,
            selected: premiumVoiceCreateValue,
            placeholder: "-- Select Voice Channel --",
            hint: "Joining this voice channel spawns or reopens a premium room.",
            guildId: guild.id,
        })}
        <div class="card setup-picker-card">
            <div class="setup-picker-card__header">
                ${renderSetupIcon("voice")}
                <div class="setup-picker-card__title">
                    <span class="setup-picker-card__label">Default bitrate (kbps)</span>
                </div>
            </div>
            <input
                type="number"
                name="guilds[${guild.id}][premiumVoice][bitrate]"
                value="${escapeHtml(premiumVoiceBitrateValue)}"
                placeholder="64"
                min="8"
                max="96"
            />
            <span class="form-hint">Leave blank to use 64 kbps.</span>
        </div>
    `;

    const skillRoleCards = guild.skillRoles
        .map((role) =>
            renderSetupPickerCard({
                id: `${guild.id}-skill-role-${role.key}`,
                name: `guilds[${guild.id}][skillRoles][${role.key}]`,
                label: role.label,
                options: roles,
                selected: role.selected,
                placeholder: "-- Select Role --",
                hint: role.description,
                guildId: guild.id,
                className: "setup-picker-card--compact",
            })
        )
        .join("");

    const sectionNav = [
        ["overview", "Overview", "spark"],
        ["roles", "Roles", "role"],
        ["class-hosting", "Classes", "voice"],
        ["verification", "Verification", "shield"],
        ["automod", "Automod", "warning"],
        ["channels", "Channels", "channel"],
        ["marketplace", "Marketplace", "marketplace"],
        ["integrations", "Integrations", "automate"],
        ["staff-servers", "Staff Servers", "team"],
        ["voice", "Voice", "voice"],
        ["skills", "Skills", "skills"],
    ]
        .map(
            ([key, label, icon]) =>
                `<a href="#guild-${guild.id}-${key}" class="setup-section-link">
                    ${renderSetupIcon(icon)}
                    <span>${escapeHtml(label)}</span>
                </a>`
        )
        .join("");

    const removalControls = guild.canRemove
            ? `
                <div class="card setup-danger-card">
                    <div>
                        <strong style="display:flex;align-items:center;gap:10px;">${renderSetupIcon(
                            "warning"
                        )}<span>Danger zone</span></strong>
                        <p class="form-hint" style="margin:6px 0 0;">
                            Remove this guild from VinDevs setup and make the bot leave the server.
                        </p>
                    </div>
                    ${renderButton({
                        label: "Remove Guild",
                        tone: "danger",
                        attributes: {
                            type: "button",
                            class: "remove-guild-button",
                            "data-remove-guild": guild.id,
                            "data-remove-guild-name": guild.displayName,
                        },
                    })}
                </div>
              `
            : "";

    return `
        <div class="guild-config" data-guild="${guild.id}">
            ${removalControls}
            <section class="card setup-hero-card" id="guild-${guild.id}-overview">
                <div class="setup-hero-card__header">
                    ${renderSetupHeading({
                        icon: "guild",
                        eyebrow: "server",
                        title: guild.displayName,
                        description:
                            "Configure Discord roles, logs, marketplace routing, and recovery hooks from one workspace. All controls stay bound to the existing save schema.",
                        titleTag: "h2",
                        badgeClass: "setup-badge",
                    })}
                    <div class="setup-hero-card__actions">
                        <span class="setup-identity-chip">Guild ID ${escapeHtml(
                            guild.id
                        )}</span>
                        ${renderButton({
                            label: "Save changes",
                            type: "submit",
                            tone: "primary",
                        })}
                    </div>
                </div>
                <div class="setup-meta-grid">
                    <label class="setup-inline-field">
                        <span>Guild name</span>
                        <input type="text" name="guilds[${guild.id}][name]" value="${safeGuildName}" placeholder="Displayed guild name" required />
                    </label>
                    <label class="setup-inline-field">
                        <span>Slug</span>
                        <input type="text" name="guilds[${guild.id}][slug]" value="${safeGuildSlug}" placeholder="web-friendly-slug" required />
                    </label>
                </div>
                <div class="setup-stat-grid">
                    ${statsMarkup}
                </div>
            </section>
            <section class="card setup-utility-card" data-channel-detector data-guild="${guild.id}">
                <div class="setup-utility-card__top">
                    ${renderSetupHeading({
                        icon: "automate",
                        eyebrow: "Assistant",
                        title: "Quick fill and maintenance",
                        description:
                            "Run the guild detector, refresh skill roles, and keep reviewer access visible without digging through the whole page.",
                    })}
                    <div class="setup-utility-actions">
                        ${renderButton({
                            label: "Auto-fill setup",
                            tone: "secondary",
                            size: "sm",
                            attributes: {
                                type: "button",
                                "data-detect-channels": guild.id,
                            },
                        })}
                        ${renderButton({
                            label: "Run VinSetAI",
                            tone: "secondary",
                            size: "sm",
                            attributes: {
                                type: "button",
                                "data-vinsetai-setup": guild.id,
                            },
                        })}
                        ${renderButton({
                            label: "Reset keywords",
                            tone: "ghost",
                            size: "sm",
                            attributes: {
                                type: "button",
                                "data-reset-keywords": guild.id,
                            },
                        })}
                        ${renderButton({
                            label: "Create skill roles",
                            tone: "ghost",
                            size: "sm",
                            attributes: {
                                type: "button",
                                class: "seed-skill-roles",
                                "data-guild": guild.id,
                            },
                        })}
                    </div>
                </div>
                <div class="setup-meta-grid">
                    <label class="setup-inline-field setup-inline-field--wide">
                        <span>Skill reviewer role IDs</span>
                        <input type="text" name="guilds[${guild.id}][skillReviewerRoleIds]" value="${reviewerRolesValue}" placeholder="Comma-separated Discord role IDs" list="guild-${guild.id}-roles" />
                        <span class="form-hint">Comma separate any roles that should access the skill review queue.</span>
                    </label>
                </div>
                <p class="skill-role-status" data-guild="${guild.id}" style="display:none;margin:0;"></p>
                <p class="form-status" data-detect-status="${guild.id}" style="display:none;margin:0;"></p>
                <details class="setup-keyword-details">
                    <summary>Channel matching keywords</summary>
                    <div class="setup-keyword-grid">
                        ${guild.directoryFields.map(
                            (field) => `
                                <label class="setup-inline-field">
                                    <span>${escapeHtml(field.label)}</span>
                                    <input type="text" data-channel-keywords="${field.key}" value="${escapeHtml(
                                        field.keywords.join(", ")
                                    )}" />
                                </label>
                            `
                        ).join("")}
                    </div>
                </details>
            </section>
            <nav class="setup-section-nav">
                ${sectionNav}
            </nav>
            <section class="setup-cluster" id="guild-${guild.id}-roles">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "role",
                        eyebrow: "Core roles",
                        title: "Staff and access roles",
                        description:
                            "Pick the main staff roles first. These are the fields other VinDevs systems depend on most.",
                    })}
                </div>
                <div class="setup-picker-grid">
                    ${coreRoleCards}
                </div>
            </section>
            <section class="setup-cluster" id="guild-${guild.id}-class-hosting">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "voice",
                        eyebrow: "Classes",
                        title: "Trial hosting",
                        description:
                            "Control what happens when a class host starts a live session: bot join, stream/audio checks, website preview, attendees, ratings, and end logs.",
                    })}
                </div>
                <div class="setup-picker-grid">
                    ${classHostingCards}
                </div>
            </section>
            <section class="setup-cluster" id="guild-${guild.id}-verification">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "shield",
                        eyebrow: "Verification",
                        title: "Linking and member state",
                        description:
                            "Choose the main verified role, optional separators, and manual reviewer fallback for recovered verification history.",
                    })}
                </div>
                <div class="setup-picker-grid">
                    ${verificationCards}
                    <div class="card setup-picker-card">
                        <span class="setup-picker-card__label">Auto-assign unverified</span>
                        <label class="toggle-field">
                            <input type="checkbox" name="guilds[${guild.id}][autoAssignUnverified]" ${
                                autoAssignChecked ? "checked" : ""
                            } />
                            <span>Apply the unverified role when a member is missing verification.</span>
                        </label>
                        <span class="form-hint">Disable this if your server handles temporary newcomer roles elsewhere.</span>
                    </div>
                </div>
            </section>
            <section class="setup-cluster" id="guild-${guild.id}-automod">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "warning",
                        eyebrow: "Automod",
                        title: "Message scanning and enforcement",
                        description:
                            "Start in Shadow: automod scores messages and records what it would have done without touching a single one. Move to Enforce only once those recorded decisions look right for this server.",
                    })}
                </div>
                <div class="setup-picker-grid">
                    ${automodCards}
                </div>
            </section>
            <section class="setup-cluster" id="guild-${guild.id}-channels">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "channel",
                        eyebrow: "Channels",
                        title: "Alerts, logs, and automations",
                        description:
                            "Keep the high-traffic staff channels at the top, then wire the automation directory below.",
                    })}
                </div>
                <div class="setup-picker-grid setup-picker-grid--compact">
                    ${alertChannelCards}
                </div>
                <div class="setup-picker-grid setup-picker-grid--compact">
                    ${directoryCards}
                </div>
            </section>
            <section class="setup-cluster" id="guild-${guild.id}-marketplace">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "marketplace",
                        eyebrow: "Marketplace",
                        title: "Recovery and posting routes",
                        description:
                            "Set the shared marketplace channels, then route each posting class into its own destination.",
                    })}
                </div>
                <div class="setup-picker-grid">
                    ${marketplaceCoreCards}
                </div>
                <div class="setup-stack-grid">
                    ${marketplaceRouteCards}
                </div>
            </section>
            ${externalIntegrationSection}
            ${staffServersSection}
            <section class="setup-cluster" id="guild-${guild.id}-voice">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "voice",
                        eyebrow: "Voice hosting",
                        title: "Premium voice rooms",
                        description:
                            "Enable hosting only in the guilds that should spawn premium rooms, then set the target categories once.",
                    })}
                </div>
                <div class="setup-picker-grid">
                    ${premiumVoiceCards}
                </div>
            </section>
            <section class="setup-cluster" id="guild-${guild.id}-skills">
                <div class="setup-cluster__header">
                    ${renderSetupHeading({
                        icon: "skills",
                        eyebrow: "Skills",
                        title: "Skill role mapping",
                        description:
                            "These roles are granted when a user is approved for a VinDevs skill or reviewer access path.",
                    })}
                </div>
                <div class="setup-picker-grid setup-picker-grid--compact">
                    ${skillRoleCards}
                </div>
            </section>
        <datalist id="guild-${guild.id}-roles">
            ${roles
                .map(
                    (role) =>
                        `<option value="${escapeHtml(role.id)}">${escapeHtml(role.name)}</option>`
                )
                .join("")}
        </datalist>
        </div>
    `;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") {
        const hero = renderHero({
            eyebrow: "Staff",
            title: "VinDevs staff access required",
            description: result.message,
        });
        const body = hero + renderSection({
            tone: "surface",
            body: `<p>If you recently received staff permissions, try refreshing after Discord propagates the new role.</p>`,
        });
        return res.status(result.status).send(renderPage({ ...result.shell, title: result.shell?.title ?? "Staff setup", body }));
    }
    const { shell, data } = result.envelope;
    if (data.state === "syncing") {
        const body =
            renderHero({
                eyebrow: "VinDevs",
                title: "Preparing server setup",
                description:
                    "We’re syncing staff access and selected guild visibility before opening the full setup workspace.",
            }) +
            renderSection({
                tone: "surface",
                body: `
                    <p>Setup access is still syncing.</p>
                    <ul style="margin:12px 0 0;padding-left:18px;display:grid;gap:8px;color:var(--text-primary);">
                        <li>Checking server staff access</li>
                        <li>Checking server role access</li>
                        <li>Loading only the active guild setup panel</li>
                    </ul>
                    <div style="margin-top:16px;display:flex;gap:12px;flex-wrap:wrap;">
                        <button class="apply-button" type="button" data-session-sync-target="/staff/setup">Refresh access</button>
                        <a class="search-button" href="/staff" data-route-loading="staff">Back to staff</a>
                    </div>
                    <script>
                        (() => {
                            const button = document.querySelector("[data-session-sync-target]");
                            const target = button?.getAttribute("data-session-sync-target") || "/staff/setup";
                            let stopped = false;
                            const redirectIfReady = async () => {
                                if (stopped) return;
                                try {
                                    const response = await fetch("/api/session", {
                                        credentials: "same-origin",
                                        cache: "no-store",
                                    });
                                    const payload = await response.json().catch(() => null);
                                    if (payload?.authenticated && payload?.staff) {
                                        if (payload.staff.ready || payload.staff.guildCount > 0 || payload.staff.pending === false) {
                                            stopped = true;
                                            window.location.replace(target);
                                        }
                                    }
                                } catch (error) {
                                    // ignore
                                }
                            };
                            const interval = window.setInterval(redirectIfReady, 2500);
                            button?.addEventListener("click", () => {
                                redirectIfReady().catch(() => {});
                            });
                            window.addEventListener("beforeunload", () => {
                                stopped = true;
                                window.clearInterval(interval);
                            });
                        })();
                    </script>
                `,
            });

        return res.send(renderPage({ ...shell, body }));
    }

    const { activeGuild, activeGuildId, guilds, successMessage, canRegisterGuild } = data;
    const activeGuildSection = activeGuild ? renderGuildSection(activeGuild) : null;

    const hero = renderHero({
        eyebrow: "VinDevs",
        title: "Staff setup",
        description:
            "Configure servers from the same visual language as the live staff site. Roles, recovery channels, and marketplace routing now sit in one guided workspace.",
        actions: [],
    });

    const setupStyles = `
        <style>
            body[data-page="staff"] main > .container.staff-setup-container {
                max-width: min(100vw, 1920px);
                padding-inline: clamp(24px, 4.2vw, 72px);
            }

            .staff-setup-page {
                display: grid;
                gap: 24px;
                width: 100%;
                max-width: none;
                margin: 0;
            }

            .staff-setup-form {
                display: grid;
                gap: 18px;
                width: 100%;
            }

            .staff-setup-shell {
                display: grid;
                grid-template-columns: minmax(280px, 360px) minmax(0, 1.6fr);
                gap: clamp(28px, 3vw, 52px);
                align-items: start;
                width: 100%;
            }

            .setup-sidebar {
                position: sticky;
                top: 104px;
                display: grid;
                gap: 18px;
                min-width: 0;
            }

            .setup-sidebar-card,
            .guild-rail,
            .setup-cluster,
            .setup-hero-card,
            .setup-utility-card,
            .setup-danger-card {
                border: 1px solid rgba(255, 255, 255, 0.1);
                background:
                    linear-gradient(180deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0.02)),
                    radial-gradient(circle at top left, rgba(95, 227, 197, 0.11), transparent 46%),
                    rgba(12, 14, 20, 0.82);
                box-shadow: 0 22px 40px rgba(4, 8, 14, 0.24);
                backdrop-filter: blur(18px);
            }

            .setup-sidebar-card,
            .guild-rail {
                padding: 22px;
                border-radius: 24px;
            }

            .setup-sidebar-card h3,
            .setup-cluster__header h3,
            .setup-utility-card h3,
            .setup-hero-card h2,
            .setup-stack-card__header h3 {
                margin: 0;
                font-family: var(--font-display);
                font-size: 1.28rem;
                letter-spacing: -0.02em;
            }

            .setup-sidebar-card p,
            .setup-cluster__header p,
            .setup-utility-card p,
            .setup-hero-card p,
            .setup-stack-card__header p {
                margin: 0;
                color: rgba(247, 244, 239, 0.68);
                line-height: 1.6;
            }

            .setup-sidebar-card__actions,
            .setup-register-grid {
                display: grid;
                gap: 14px;
            }

            .setup-register-grid {
                grid-template-columns: 1fr;
                margin-top: 14px;
            }

            .guild-rail {
                display: grid;
                gap: 14px;
                padding: 16px;
            }

            .guild-tab {
                display: grid;
                grid-template-columns: auto minmax(0, 1fr);
                align-items: center;
                gap: 14px;
                width: 100%;
                padding: 18px 18px;
                border-radius: 20px;
                border: 1px solid rgba(255, 255, 255, 0.08);
                background: rgba(255, 255, 255, 0.03);
                color: var(--text-strong);
                text-align: left;
                text-decoration: none;
                transition:
                    transform 160ms ease,
                    border-color 160ms ease,
                    background 160ms ease;
            }

            .guild-tab:hover {
                transform: translateY(-1px);
                border-color: rgba(255, 255, 255, 0.16);
            }

            .guild-tab.is-active {
                border-color: rgba(95, 227, 197, 0.38);
                background:
                    linear-gradient(135deg, rgba(95, 227, 197, 0.18), rgba(226, 182, 122, 0.12)),
                    rgba(255, 255, 255, 0.06);
                box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06);
            }

            .guild-tab__name {
                font-weight: 700;
                letter-spacing: -0.01em;
            }

            .guild-tab .setup-icon {
                width: 38px;
                height: 38px;
                border-radius: 12px;
            }

            .guild-tab .setup-icon svg {
                width: 18px;
                height: 18px;
            }

            .guild-tab__content {
                display: grid;
                gap: 6px;
            }

            .guild-tab__meta {
                color: rgba(247, 244, 239, 0.58);
                font-size: 0.88rem;
            }

            .setup-workspace {
                display: grid;
                gap: 28px;
                min-width: 0;
                width: 100%;
            }

            .guild-setup-panel {
                display: none;
            }

            .guild-setup-panel.is-active {
                display: block;
            }

            .guild-config {
                display: grid;
                gap: 28px;
                min-width: 0;
            }

            .setup-danger-card {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 16px;
                padding: 18px 20px;
                border-radius: 20px;
            }

            .setup-danger-card .setup-icon {
                width: 34px;
                height: 34px;
                border-radius: 12px;
            }

            .setup-danger-card .setup-icon svg {
                width: 16px;
                height: 16px;
            }

            .setup-hero-card,
            .setup-utility-card,
            .setup-cluster {
                padding: 30px;
                border-radius: 24px;
            }

            .setup-hero-card {
                display: grid;
                gap: 18px;
            }

            .setup-hero-card__header,
            .setup-utility-card__top,
            .setup-cluster__header,
            .setup-stack-card__header {
                display: flex;
                align-items: flex-start;
                justify-content: space-between;
                gap: 20px;
                flex-wrap: wrap;
            }

            .setup-hero-card__copy,
            .setup-stack-card__header > div,
            .setup-heading-block__copy {
                display: grid;
                gap: 10px;
            }

            .setup-hero-card__actions,
            .setup-utility-actions {
                display: flex;
                flex-wrap: wrap;
                gap: 12px;
                align-items: center;
            }

            .setup-badge,
            .setup-identity-chip,
            .setup-counter,
            .setup-section-link {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                min-height: 38px;
                padding: 0 16px;
                border-radius: var(--ds-radius-sm, 3px);
                border: 1px solid rgba(255, 255, 255, 0.12);
                background: rgba(255, 255, 255, 0.04);
                color: rgba(247, 244, 239, 0.86);
                font-size: 0.88rem;
                letter-spacing: 0.03em;
            }

            .setup-badge {
                width: fit-content;
                text-transform: uppercase;
            }

            .setup-badge--muted {
                color: rgba(247, 244, 239, 0.66);
                background: rgba(255, 255, 255, 0.03);
            }

            .setup-identity-chip,
            .setup-counter {
                background: rgba(255, 255, 255, 0.06);
                font-family: var(--font-mono);
                letter-spacing: 0.02em;
            }

            .setup-icon {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 46px;
                height: 46px;
                border-radius: 16px;
                border: 1px solid rgba(255, 255, 255, 0.12);
                background:
                    linear-gradient(135deg, rgba(95, 227, 197, 0.16), rgba(226, 182, 122, 0.12)),
                    rgba(255, 255, 255, 0.04);
                color: rgba(247, 244, 239, 0.92);
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
                flex: 0 0 auto;
            }

            .setup-icon svg {
                width: 22px;
                height: 22px;
            }

            .setup-heading-block {
                display: grid;
                grid-template-columns: auto minmax(0, 1fr);
                gap: 16px;
                align-items: start;
            }

            .setup-meta-grid,
            .setup-picker-grid,
            .setup-stack-grid,
            .setup-keyword-grid,
            .setup-stat-grid {
                display: grid;
                gap: 18px;
                min-width: 0;
            }

            .setup-meta-grid {
                grid-template-columns: repeat(2, minmax(0, 1fr));
            }

            .setup-inline-field {
                display: grid;
                gap: 8px;
                min-width: 0;
            }

            .setup-inline-field > span {
                color: rgba(247, 244, 239, 0.76);
                font-size: 0.94rem;
                letter-spacing: 0.02em;
            }

            .setup-inline-field input,
            .setup-picker-card input,
            .setup-picker-card select {
                min-height: 52px;
                font-size: 0.98rem;
            }

            .setup-inline-field--wide {
                grid-column: 1 / -1;
            }

            .setup-stat-grid {
                grid-template-columns: repeat(3, minmax(0, 1fr));
            }

            .setup-stat {
                display: grid;
                gap: 10px;
                padding: 20px;
                border-radius: 24px;
                border: 1px solid rgba(255, 255, 255, 0.08);
                background: rgba(255, 255, 255, 0.03);
            }

            .setup-stat__header {
                display: flex;
                align-items: center;
                gap: 12px;
            }

            .setup-stat__header .setup-icon {
                width: 40px;
                height: 40px;
                border-radius: 12px;
            }

            .setup-stat__header .setup-icon svg {
                width: 18px;
                height: 18px;
            }

            .setup-stat__label {
                color: rgba(247, 244, 239, 0.6);
                font-size: 0.86rem;
                text-transform: uppercase;
                letter-spacing: 0.08em;
            }

            .setup-stat__value {
                font-size: 1.62rem;
                letter-spacing: -0.03em;
            }

            .setup-stat__detail {
                color: rgba(247, 244, 239, 0.64);
                font-size: 0.96rem;
                line-height: 1.5;
            }

            .setup-section-nav {
                display: flex;
                flex-wrap: wrap;
                gap: 10px;
                position: sticky;
                top: 72px;
                z-index: 6;
                padding: 12px;
                border-radius: 20px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                background: rgba(9, 11, 16, 0.9);
                backdrop-filter: blur(16px);
                box-shadow: 0 18px 36px rgba(4, 8, 14, 0.4);
            }
            /* Anchored sections clear the sticky nav so headings aren't buried. */
            .setup-cluster {
                scroll-margin-top: 170px;
            }

            .setup-section-link {
                text-decoration: none;
                gap: 10px;
                transition:
                    transform 160ms ease,
                    border-color 160ms ease,
                    background 160ms ease;
            }

            .setup-section-link .setup-icon {
                width: 30px;
                height: 30px;
                border-radius: 10px;
            }

            .setup-section-link .setup-icon svg {
                width: 16px;
                height: 16px;
            }

            .setup-section-link:hover {
                transform: translateY(-1px);
                border-color: rgba(95, 227, 197, 0.28);
                background: rgba(95, 227, 197, 0.08);
            }

            .setup-cluster {
                display: grid;
                gap: 20px;
                min-width: 0;
            }

            .setup-picker-grid {
                grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
            }

            .setup-picker-grid--compact,
            .setup-stack-grid,
            .setup-keyword-grid {
                grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
            }

            .setup-picker-card,
            .setup-stack-card,
            .setup-team-card {
                gap: 14px;
                padding: 22px;
                border-radius: 24px;
                min-width: 0;
                position: relative;
                overflow: visible;
            }

            .setup-picker-card {
                display: grid;
                align-content: start;
            }

            .setup-picker-card:has(.select-panel[data-open="true"]),
            .setup-stack-card:has(.select-panel[data-open="true"]) {
                z-index: calc(var(--layer-popover) + 2);
            }

            .setup-picker-card__header {
                display: grid;
                grid-template-columns: auto minmax(0, 1fr);
                gap: 14px;
                align-items: start;
            }

            .setup-picker-card__title {
                display: grid;
                gap: 4px;
                min-width: 0;
            }

            .setup-picker-card .field-row {
                display: flex;
                flex-direction: column;
                align-items: stretch;
                gap: 12px;
            }

            .setup-picker-card .button {
                align-self: flex-start;
            }

            .setup-picker-card__label,
            .setup-stack-card__eyebrow {
                color: rgba(247, 244, 239, 0.66);
                font-size: 0.82rem;
                letter-spacing: 0.08em;
                text-transform: uppercase;
            }

            .setup-picker-card .form-hint {
                color: rgba(247, 244, 239, 0.72);
                font-size: 0.95rem;
                line-height: 1.65;
                overflow-wrap: anywhere;
            }

            .setup-heading-block,
            .setup-heading-block__copy,
            .setup-cluster__header,
            .setup-stack-card__header,
            .setup-hero-card__actions,
            .setup-utility-actions {
                min-width: 0;
            }

            .setup-stack-card {
                display: grid;
                gap: 20px;
            }

            .setup-team-card,
            .setup-voice-toggle {
                display: grid;
            }

            .setup-keyword-details {
                border-top: 1px solid rgba(255, 255, 255, 0.08);
                padding-top: 14px;
            }

            .setup-keyword-details summary {
                cursor: pointer;
                font-weight: 600;
                color: rgba(247, 244, 239, 0.88);
                list-style: none;
            }

            .setup-keyword-details summary::-webkit-details-marker {
                display: none;
            }

            .setup-keyword-grid {
                margin-top: 14px;
            }

            .setup-empty-state {
                padding: 28px;
                border-radius: 24px;
                border: 1px dashed rgba(255, 255, 255, 0.14);
                color: rgba(247, 244, 239, 0.7);
                background: rgba(255, 255, 255, 0.02);
            }

            #guild-register-preview-card {
                margin-top: 10px;
            }

            @media (max-width: 1240px) {
                body[data-page="staff"] main > .container.staff-setup-container {
                    padding-inline: 20px;
                }

                .staff-setup-shell {
                    grid-template-columns: 1fr;
                }

                .setup-sidebar,
                .setup-section-nav {
                    position: static;
                }
            }

            @media (max-width: 960px) {
                .setup-stat-grid,
                .setup-picker-grid,
                .setup-picker-grid--compact,
                .setup-stack-grid,
                .setup-keyword-grid,
                .setup-meta-grid {
                    grid-template-columns: 1fr;
                }

                .guild-rail {
                    grid-auto-flow: column;
                    grid-auto-columns: minmax(220px, 1fr);
                    overflow-x: auto;
                }
            }

            @media (max-width: 640px) {
                /* 0.98rem (~15.7px) triggers the iOS focus zoom; hold at 16px. */
                .setup-inline-field input,
                .setup-picker-card input,
                .setup-picker-card select {
                    font-size: 16px;
                }
            }

            @media (pointer: coarse) {
                .setup-section-link {
                    min-height: 44px;
                }
            }

            /* ── Light mode ──────────────────────────────────────────────
               /staff/setup measured 76 dark slabs, the highest count of any
               single page. The console is built from raw dark rgba fills
               (rgba(12,14,20,.82) for every card, rgba(9,11,16,.9) for the
               section nav) with white-alpha borders and near-white ink, so on
               the light canvas it rendered as a column of black boxes.

               Each rule below restates the fill AND the ink it carries, so a
               surface can never end up light with light text or dark with dark
               text. Fills come from the shell tokens; the only literals left
               are alpha-on-ink values, which have no token because they are
               relative to whatever they sit on. */
            html[data-color-mode="light"] body :is(.setup-sidebar-card, .guild-rail, .setup-cluster, .setup-hero-card, .setup-utility-card, .setup-danger-card, .setup-stack-card, .setup-picker-card) {
                background: var(--ds-surface);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body .setup-section-nav {
                background: var(--ds-canvas-raised);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            /* The danger card has to keep reading as danger; on dark that came
               from a red-tinted border over a black fill, which on white needs
               the tint carried by the border and heading instead. */
            html[data-color-mode="light"] body .setup-danger-card {
                border-color: rgba(176, 58, 46, 0.35);
            }
            html[data-color-mode="light"] body :is(.setup-sidebar-card p, .setup-cluster__header p, .setup-utility-card p, .setup-hero-card p, .setup-stack-card__header p, .setup-empty-state) {
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body .setup-empty-state {
                background: var(--ds-canvas-raised);
                border-color: var(--ds-border);
            }
            html[data-color-mode="light"] body :is(.setup-picker-card:hover, .setup-stack-card:hover) {
                background: var(--ds-surface-hover);
                border-color: var(--ds-border-strong);
            }
            html[data-color-mode="light"] body .setup-section-link {
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body .setup-section-link:hover,
            html[data-color-mode="light"] body .setup-section-link.is-active {
                background: var(--ds-surface-selected);
                color: var(--ds-text);
            }
            /* Guild tabs were rgba(242,242,242,.82) ink on a near-white pill:
               1.1:1, i.e. blank. Both halves restated. */
            html[data-color-mode="light"] body .guild-tab {
                background: var(--ds-surface);
                border-color: var(--ds-border);
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body .guild-tab:hover {
                background: var(--ds-surface-hover);
                color: var(--ds-text);
            }
            html[data-color-mode="light"] body .guild-tab.is-active {
                background: var(--ds-accent);
                border-color: var(--ds-accent);
                color: var(--ds-accent-ink);
            }
            html[data-color-mode="light"] body .guild-profile-fact {
                background: var(--ds-canvas-raised);
                border-color: var(--ds-border);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body .guild-profile-fact span {
                color: var(--ds-text-muted);
            }
            /* The Roblox key fingerprint and the careers team logo are mint and
               cyan, brand colours picked to glow on black. Both land under
               2:1 on white. */
            html[data-color-mode="light"] body .roblox-key-fingerprint {
                background: var(--ds-canvas-raised);
                color: var(--ds-text);
            }
            html[data-color-mode="light"] body .careers-team-logo {
                background: var(--ds-surface-selected);
                color: var(--ds-accent);
            }
        
            /* The setup console prints its secondary text as
               rgba(247,244,239,α), near-white at eight different alphas,
               and its cards are now white, so every one of those measured
               about 1.07:1. They are all descendants of surfaces this file
               has already repainted light above, so restating the ink here
               is paired by construction. Two steps, matching the role each
               literal was standing in for: label/meta text is muted, the
               strongest of them (α .86–.88, used for chips and summaries)
               is the body step. */
            html[data-color-mode="light"] body :is(.setup-badge, .setup-identity-chip, .setup-counter, .setup-keyword-details summary) {
                background: var(--ds-canvas-raised);
                color: var(--ds-text-body);
            }
            html[data-color-mode="light"] body :is(.setup-stat__label, .setup-stat__detail, .setup-picker-card__label, .setup-stack-card__eyebrow, .setup-picker-card .form-hint, .setup-inline-field > span, .guild-tab__meta, .setup-hint, .form-hint) {
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body :is(.setup-cluster, .setup-hero-card, .setup-utility-card, .setup-danger-card, .setup-stack-card, .setup-picker-card, .setup-sidebar-card, .guild-rail) :is(span, small, em, label, summary) {
                color: var(--ds-text-muted);
            }
            html[data-color-mode="light"] body :is(.setup-cluster, .setup-hero-card, .setup-utility-card, .setup-danger-card, .setup-stack-card, .setup-picker-card, .setup-sidebar-card, .guild-rail) :is(h1, h2, h3, h4, strong, b) {
                color: var(--ds-text);
            }

            /* Stated after the muted-label rule above: on the ACTIVE tab the
               fill is the accent, so its children take the accent ink. Without
               this the label kept the muted step and measured 1.67:1 on teal. */
            html[data-color-mode="light"] body .guild-tab.is-active :is(span, strong, small, em) {
                color: var(--ds-accent-ink);
            }
</style>
    `;

    const successBanner = successMessage
        ? renderSection({
              tone: "surface",
              body: `<p style="color:#16f59b;font-weight:600;margin:0;">${escapeHtml(successMessage)}</p>`,
          })
        : "";

    const newGuildSection = canRegisterGuild
        ? `
            <section class="setup-sidebar-card">
                ${renderSetupHeading({
                    icon: "guild",
                    eyebrow: "Registration",
                    title: "Register a server",
                    description:
                        "Preview the real Discord server first, then approve it explicitly. Saving this page alone cannot create a new guild.",
                    badgeClass: "setup-badge",
                })}
                <div class="setup-register-grid">
                    <label class="setup-inline-field">
                        <span>Discord guild ID</span>
                        <input id="guild-register-id" type="text" placeholder="123456789012345678" autocomplete="off" />
                    </label>
                    <label class="setup-inline-field">
                        <span>Slug</span>
                        <input id="guild-register-slug" type="text" placeholder="partner-slug" autocomplete="off" />
                    </label>
                </div>
                <div class="setup-utility-actions" style="margin-top:14px;">
                    ${renderButton({
                        label: "Preview guild",
                        tone: "secondary",
                        attributes: {
                            type: "button",
                            id: "guild-register-preview",
                        },
                    })}
                    ${renderButton({
                        label: "Approve registration",
                        tone: "ghost",
                        attributes: {
                            type: "button",
                            id: "guild-register-approve",
                            disabled: "disabled",
                        },
                    })}
                </div>
                <div id="guild-register-preview-card" class="card" style="display:none;"></div>
            </section>
        `
        : "";

    const sidebarIntro = `
        <section class="setup-sidebar-card">
            ${renderSetupHeading({
                icon: "workspace",
                eyebrow: "Workspace",
                title: "server directory",
                description:
                    "Open a guild, run Auto-fill Setup, confirm the critical roles, then save once. The active panel keeps the same field names and backend behavior.",
                badgeClass: "setup-badge",
            })}
            <div class="setup-utility-actions" style="margin-top:14px;">
                ${renderButton({
                    label: "Save configuration",
                    type: "submit",
                    tone: "primary",
                    fullWidth: true,
                })}
            </div>
        </section>
    `;

    const tabNav = guilds.length
        ? guilds
              .map(
                  (guild) =>
                      `<a class="guild-tab${
                          guild.id === activeGuildId ? " is-active" : ""
                      }" href="/staff/setup?guild=${encodeURIComponent(
                          guild.id
                      )}#guild-${guild.id}-overview" data-route-loading="staff-setup">
                            ${renderSetupIcon("guild")}
                            <span class="guild-tab__content">
                                <span class="guild-tab__name">${escapeHtml(
                                    guild.name
                                )}</span>
                                <span class="guild-tab__meta">${escapeHtml(
                                    guild.meta
                                )}</span>
                            </span>
                       </a>`
              )
              .join("")
        : `<div class="setup-empty-state">No accessible guilds yet. Register a guild first or confirm your staff access.</div>`;

    const tabsLayout = `
        <div class="staff-setup-shell">
            <aside class="setup-sidebar">
                ${sidebarIntro}
                ${newGuildSection}
                <div class="guild-rail">
                    ${tabNav}
                </div>
            </aside>
            <div class="setup-workspace">
                ${
                    activeGuildSection
                        ? `<div class="guild-setup-panel is-active" data-guild-panel="${escapeHtml(activeGuildId)}">${activeGuildSection}</div>`
                        : `<div class="setup-empty-state">No guilds available for configuration.</div>`
                }
            </div>
        </div>
    `;

    const body = `
        ${setupStyles}
        <div class="staff-setup-page">
        ${hero}
        ${successBanner}
        <form method="POST" class="staff-setup-form">
            <input type="hidden" name="_activeGuildId" value="${escapeHtml(
                activeGuildId
            )}" />
            <p class="form-status" data-setup-toast style="display:none;margin:0 0 18px;"></p>
            ${tabsLayout}
        </form>
        </div>
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                const activeGuildId = ${JSON.stringify(activeGuildId)};
                const handleResponse = (statusEl, message, success) => {
                    statusEl.textContent = message;
                    statusEl.style.color = success ? "#16f59b" : "#ff5c5c";
                    statusEl.style.display = "block";
                };
                const setBusyStatus = (statusEl, steps) => {
                    if (!statusEl) return () => {};
                    let index = 0;
                    const renderStep = () => {
                        statusEl.textContent = steps[Math.min(index, steps.length - 1)];
                        statusEl.style.display = "block";
                        statusEl.style.color = "#f5d216";
                        index += 1;
                    };
                    renderStep();
                    const interval = window.setInterval(renderStep, 1800);
                    return () => window.clearInterval(interval);
                };

                const toastEl = document.querySelector("[data-setup-toast]");
                const showToast = (message, success = true) => {
                    if (!toastEl) return;
                    toastEl.textContent = message;
                    toastEl.style.display = "block";
                    toastEl.style.color = success ? "#16f59b" : "#ff5c5c";
                };
                const buildSetupUrl = (message, guildId = activeGuildId) => {
                    const params = new URLSearchParams();
                    params.set("success", "1");
                    if (message) {
                        params.set("message", message);
                    }
                    if (guildId) {
                        params.set("guild", guildId);
                    }
                    return "/staff/setup?" + params.toString();
                };
                const escapeInline = (value) =>
                    String(value ?? "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/\"/g, "&quot;")
                        .replace(/'/g, "&#039;");

                const registerIdInput = document.getElementById("guild-register-id");
                const registerSlugInput = document.getElementById("guild-register-slug");
                const registerPreviewButton = document.getElementById("guild-register-preview");
                const registerApproveButton = document.getElementById("guild-register-approve");
                const registerPreviewCard = document.getElementById("guild-register-preview-card");
                let registrationPreviewToken = null;

                const renderGuildRegistrationPreview = (preview) => {
                    if (!registerPreviewCard) return;
                    const lines = [
                        preview.iconUrl
                            ? '<img src=\"' + escapeInline(preview.iconUrl) + '\" alt=\"Guild icon\" style=\"width:48px;height:48px;border-radius:12px;object-fit:cover;margin-bottom:12px;\" />'
                            : '',
                        '<strong>' + escapeInline(preview.guildName) + '</strong>',
                        '<div class=\"form-hint\" style=\"margin-top:8px;display:grid;gap:4px;\">' +
                            '<span>Guild ID: ' + escapeInline(preview.guildId) + '</span>' +
                            '<span>Owner ID: ' + escapeInline(preview.ownerId || 'Unknown') + '</span>' +
                            '<span>Members: ' + escapeInline(preview.memberCount ?? 'Unknown') + '</span>' +
                            '<span>Slug: ' + escapeInline(preview.slug || 'Will be auto-generated') + '</span>' +
                            '<span>Status: ' +
                                escapeInline(preview.alreadyRegistered
                                    ? 'Already registered'
                                    : preview.removed
                                      ? 'Previously removed, ready to restore'
                                      : 'Ready to register') +
                            '</span>' +
                        '</div>',
                    ].filter(Boolean);
                    registerPreviewCard.innerHTML = lines.join('');
                    registerPreviewCard.style.display = 'block';
                };

                registerPreviewButton?.addEventListener("click", async () => {
                    const guildId = registerIdInput instanceof HTMLInputElement ? registerIdInput.value.trim() : "";
                    const slug = registerSlugInput instanceof HTMLInputElement ? registerSlugInput.value.trim() : "";
                    if (!guildId) {
                        showToast("Enter a guild ID before previewing.", false);
                        return;
                    }

                    registerPreviewButton.setAttribute("disabled", "disabled");
                    if (registerApproveButton) {
                        registerApproveButton.setAttribute("disabled", "disabled");
                    }
                    registrationPreviewToken = null;

                    try {
                        const response = await fetch("/api/staff/guild/preview", {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                            },
                            body: JSON.stringify({ guildId, slug }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success || !payload?.preview) {
                            throw new Error(payload?.error ?? "Failed to preview guild.");
                        }
                        registrationPreviewToken = payload.preview.token || null;
                        renderGuildRegistrationPreview(payload.preview);
                        if (registerApproveButton && registrationPreviewToken) {
                            registerApproveButton.removeAttribute("disabled");
                        }
                        showToast(
                            payload.preview.alreadyRegistered
                                ? "That guild is already registered."
                                : "Guild preview loaded. Approve to register it.",
                            true
                        );
                    } catch (error) {
                        const message =
                            error && typeof error === "object" && "message" in error
                                ? String(error.message)
                                : String(error);
                        if (registerPreviewCard) {
                            registerPreviewCard.style.display = "none";
                            registerPreviewCard.innerHTML = "";
                        }
                        showToast(message || "Failed to preview guild.", false);
                    } finally {
                        registerPreviewButton.removeAttribute("disabled");
                    }
                });

                registerApproveButton?.addEventListener("click", async () => {
                    if (!registrationPreviewToken) {
                        showToast("Preview a guild before approving it.", false);
                        return;
                    }

                    registerApproveButton.setAttribute("disabled", "disabled");
                    try {
                        const response = await fetch("/api/staff/guild/register", {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                            },
                            body: JSON.stringify({ token: registrationPreviewToken }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success || !payload?.guild) {
                            throw new Error(payload?.error ?? "Failed to register guild.");
                        }
                        const message = "Registered " + payload.guild.name + " successfully.";
                        window.VinDevsPageLoader?.show("staff-setup");
                        window.location.href = buildSetupUrl(message, payload.guild.id);
                    } catch (error) {
                        const message =
                            error && typeof error === "object" && "message" in error
                                ? String(error.message)
                                : String(error);
                        showToast(message || "Failed to register guild.", false);
                        registerApproveButton.removeAttribute("disabled");
                    }
                });

                document.querySelectorAll("[data-remove-guild]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        const guildId = button.getAttribute("data-remove-guild");
                        const guildName = button.getAttribute("data-remove-guild-name") || guildId;
                        if (!guildId) return;
                        const confirmation = await window.VinDialog.prompt({
                            title: "Remove guild",
                            body: "Type the guild ID to remove " + guildName + " from setup:",
                            label: "Guild ID",
                            initial: guildId,
                            confirmLabel: "Remove guild"
                        });
                        if (confirmation === null) return;

                        button.setAttribute("disabled", "disabled");
                        try {
                            const response = await fetch(
                                "/api/staff/guild/" + guildId + "/remove",
                                {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                        confirmGuildId: confirmation.trim(),
                                    }),
                                }
                            );
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error ?? "The guild was not removed and is still in setup. Check that the bot is still in the server, then try again.");
                            }
                            const message =
                                payload.message || ("Removed " + guildName + " from setup.");
                            window.VinDevsPageLoader?.show("staff-setup");
                            window.location.href = buildSetupUrl(message);
                        } catch (error) {
                            const message =
                                error && typeof error === "object" && "message" in error
                                    ? String(error.message)
                                    : String(error);
                            showToast(message || "The guild was not removed and is still in setup. Check that the bot is still in the server, then try again.", false);
                            button.removeAttribute("disabled");
                        }
                    });
                });

                const DEFAULT_CHANNEL_KEYWORDS = ${JSON.stringify(
                    CHANNEL_KEYWORD_PRESETS
                ).replace(/</g, "\\u003c")};
                const FIELD_CHANNEL_CREATE_NAMES = ${JSON.stringify(
                    FIELD_CHANNEL_CREATE_NAMES
                ).replace(/</g, "\\u003c")};
                const DIRECTORY_CHANNEL_CREATE_NAMES = ${JSON.stringify(
                    Object.fromEntries(
                        CHANNEL_FIELD_DEFINITIONS.map((field) => [
                            field.key,
                            FIELD_CHANNEL_CREATE_NAMES[field.key] ??
                                field.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
                        ])
                    )
                ).replace(/</g, "\\u003c")};
                const CHANNEL_KEYWORD_STORAGE = "vindevs_channel_keywords";

                const loadStoredKeywords = () => {
                    try {
                        const raw = localStorage.getItem(CHANNEL_KEYWORD_STORAGE);
                        if (!raw) return { ...DEFAULT_CHANNEL_KEYWORDS };
                        const parsed = JSON.parse(raw);
                        return parsed && typeof parsed === "object"
                            ? { ...DEFAULT_CHANNEL_KEYWORDS, ...parsed }
                            : { ...DEFAULT_CHANNEL_KEYWORDS };
                    } catch {
                        return { ...DEFAULT_CHANNEL_KEYWORDS };
                    }
                };

                const applyKeywordsToInputs = (container, stored) => {
                    container.querySelectorAll("[data-channel-keywords]").forEach((input) => {
                        if (!(input instanceof HTMLInputElement)) return;
                        const key = input.getAttribute("data-channel-keywords");
                        if (!key) return;
                        const keywords = stored[key] ?? DEFAULT_CHANNEL_KEYWORDS[key] ?? [];
                        input.value = Array.isArray(keywords) ? keywords.join(", ") : "";
                    });
                };

                const buildKeywordMap = (container, stored) => {
                    const next = { ...DEFAULT_CHANNEL_KEYWORDS, ...(stored ?? {}) };
                    container.querySelectorAll("[data-channel-keywords]").forEach((input) => {
                        if (!(input instanceof HTMLInputElement)) return;
                        const key = input.getAttribute("data-channel-keywords");
                        if (!key) return;
                        const keywords = input.value
                            .split(/[,|]/)
                            .map((value) => value.trim().toLowerCase())
                            .filter(Boolean);
                        next[key] =
                            keywords.length > 0
                                ? keywords
                                : DEFAULT_CHANNEL_KEYWORDS[key] ?? [];
                    });
                    return next;
                };

                const findBestChannelOption = (select, keywords) => {
                    if (!(select instanceof HTMLSelectElement)) return null;
                    const normalizedKeywords = Array.isArray(keywords)
                        ? keywords.map((kw) => kw.toLowerCase())
                        : [];
                    let bestValue = null;
                    let bestScore = 0;
                    Array.from(select.options).forEach((option) => {
                        if (!option.value || !option.textContent) return;
                        const label = option.textContent.toLowerCase();
                        let score = 0;
                        normalizedKeywords.forEach((keyword) => {
                            if (label.includes(keyword)) {
                                score += keyword.length;
                            }
                        });
                        if (score > bestScore) {
                            bestScore = score;
                            bestValue = option.value;
                        }
                    });
                    return bestValue;
                };

                const runChannelDetection = (container, keywordMap, options = {}) => {
                    const guildId = container.getAttribute("data-guild");
                    const statusEl = container.querySelector("[data-detect-status]");
                    const onlyEmpty = options.onlyEmpty !== false;
                    if (!guildId) {
                        if (statusEl) {
                            statusEl.textContent = "Missing guild identifier.";
                            statusEl.style.display = "block";
                            statusEl.style.color = "#ff5c5c";
                        }
                        return 0;
                    }
                    const panel = container.closest('[data-guild-panel]');
                    const selects = panel
                        ? panel.querySelectorAll(
                              "select[name^='guilds[" + guildId + "][channels]']"
                          )
                        : [];
                    let applied = 0;
                    selects.forEach((select) => {
                        const nameMatch = select.getAttribute("name")?.match(/\[channels\]\[(.+)\]/);
                        const key = nameMatch && nameMatch[1] ? nameMatch[1] : null;
                        if (!key) return;
                        if (select instanceof HTMLSelectElement) {
                            if (onlyEmpty && select.value) return;
                            const keywords = keywordMap[key] ?? DEFAULT_CHANNEL_KEYWORDS[key] ?? [];
                            const best = findBestChannelOption(select, keywords);
                            if (best && select.value !== best) {
                                select.value = best;
                                select.dispatchEvent(new Event("change"));
                                applied += 1;
                            }
                        }
                    });
                    return applied;
                };

                const applySuggestionValue = (field, value) => {
                    if (!field || !value) return 0;
                    if (field instanceof HTMLSelectElement) {
                        if (field.value) return 0;
                        const hasOption = Array.from(field.options).some(
                            (option) => option.value === value
                        );
                        if (!hasOption) return 0;
                        field.value = value;
                        field.dispatchEvent(new Event("change"));
                        return 1;
                    }
                    if (field instanceof HTMLInputElement) {
                        if (field.value.trim().length) return 0;
                        field.value = value;
                        field.dispatchEvent(new Event("input"));
                        field.dispatchEvent(new Event("change"));
                        return 1;
                    }
                    return 0;
                };

                const applyAutofillSuggestions = (container, guildId, suggestions) => {
	                    if (!guildId || !suggestions) return 0;
	                    const panel = container.closest("[data-guild-panel]");
	                    if (!panel) return 0;
	                    let applied = 0;

                    const applyByName = (name, value) => {
                        const field = panel.querySelector('[name="' + name + '"]');
                        applied += applySuggestionValue(field, value);
                    };

                    Object.entries(suggestions.roles || {}).forEach(([key, value]) => {
                        applyByName("guilds[" + guildId + "][" + key + "]", value);
                    });

                    Object.entries(suggestions.verification || {}).forEach(
                        ([key, value]) => {
                            applyByName("guilds[" + guildId + "][" + key + "]", value);
                        }
                    );

	                    Object.entries(suggestions.channels || {}).forEach(([key, value]) => {
	                        applyByName("guilds[" + guildId + "][" + key + "]", value);
	                    });

	                    if (Array.isArray(suggestions.skillReviewerRoleIds)) {
	                        const joined = suggestions.skillReviewerRoleIds
	                            .map((value) => String(value || "").trim())
	                            .filter(Boolean)
	                            .join(", ");
	                        applyByName(
	                            "guilds[" + guildId + "][skillReviewerRoleIds]",
	                            joined
	                        );
	                    }

	                    Object.entries(suggestions.skillRoles || {}).forEach(
	                        ([key, value]) => {
	                            applyByName(
	                                "guilds[" + guildId + "][skillRoles][" + key + "]",
	                                value
	                            );
	                        }
	                    );

                    if (suggestions.staffServers) {
                        applyByName(
                            "guilds[" + guildId + "][staffServers][allStaffServerId]",
                            suggestions.staffServers.allStaffServerId
                        );
                        applyByName(
                            "guilds[" + guildId + "][staffServers][allStaffLogChannelId]",
                            suggestions.staffServers.allStaffLogChannelId
                        );
                        Object.entries(
                            suggestions.staffServers.departmentServers || {}
                        ).forEach(([departmentKey, serverConfig]) => {
                            applyByName(
                                "guilds[" +
                                    guildId +
                                    "][staffServers][departmentServers][" +
                                    departmentKey +
                                    "][serverId]",
                                serverConfig?.serverId
                            );
                            applyByName(
                                "guilds[" +
                                    guildId +
                                    "][staffServers][departmentServers][" +
                                    departmentKey +
                                    "][logChannelId]",
                                serverConfig?.logChannelId
                            );
                        });
                    }

	                    Object.entries(suggestions.channelDirectory || {}).forEach(
	                        ([key, value]) => {
                            applyByName(
                                "guilds[" + guildId + "][channels][" + key + "]",
                                value
                            );
                        }
                    );

                    if (suggestions.marketplace) {
                        applyByName(
                            "guilds[" + guildId + "][reviewChannelId]",
                            suggestions.marketplace.reviewChannelId
                        );
                        applyByName(
                            "guilds[" + guildId + "][loggingChannelId]",
                            suggestions.marketplace.loggingChannelId
                        );
                        applyByName(
                            "guilds[" + guildId + "][assetsChannelId]",
                            suggestions.marketplace.assetsChannelId
                        );

                        Object.entries(suggestions.marketplace.categories || {}).forEach(
                            ([categoryKey, roleMap]) => {
                                Object.entries(roleMap || {}).forEach(
                                    ([roleKey, value]) => {
                                        applyByName(
                                            "guilds[" +
                                                guildId +
                                                "][categories][" +
                                                categoryKey +
                                                "][" +
                                                roleKey +
                                                "]",
                                            value
                                        );
                                    }
                                );
                            }
                        );
                    }

                    if (
                        window.VinDevsSelectPanel &&
                        typeof window.VinDevsSelectPanel.refresh === "function"
                    ) {
                        window.VinDevsSelectPanel.refresh();
                    }

                    return applied;
                };

                const slugifyChannelName = (value) =>
                    String(value || "")
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-+|-+$/g, "")
                        .slice(0, 90);

                const getPickerLabel = (field) =>
                    field
                        ?.closest(".setup-picker-card")
                        ?.querySelector(".setup-picker-card__label")
                        ?.textContent?.trim() || "";

                const findExistingOptionByName = (select, name) => {
                    if (!(select instanceof HTMLSelectElement)) return null;
                    const wanted = slugifyChannelName(name);
                    if (!wanted) return null;
                    return (
                        Array.from(select.options).find((option) => {
                            if (!option.value) return false;
                            const label = slugifyChannelName(option.textContent || "");
                            return label === wanted || label.includes(wanted) || wanted.includes(label);
                        }) ?? null
                    );
                };

                const selectCreatedOption = (input, value, label) => {
                    if (!input || !value) return;
                    if (input instanceof HTMLSelectElement) {
                        let option = Array.from(input.options).find((opt) => opt.value === value);
                        if (!option) {
                            option = document.createElement("option");
                            option.value = value;
                            option.textContent = label;
                            input.appendChild(option);
                        }
                        option.selected = true;
                        input.dispatchEvent(new Event("input", { bubbles: true }));
                        input.dispatchEvent(new Event("change", { bubbles: true }));
                        return;
                    }
                    input.value = value;
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                    input.dispatchEvent(new Event("change", { bubbles: true }));
                };

                const forceSelectOption = (input, value, label) => {
                    if (!(input instanceof HTMLSelectElement) || !value) return 0;
                    let option = Array.from(input.options).find((opt) => opt.value === value);
                    if (!option) {
                        option = document.createElement("option");
                        option.value = value;
                        option.textContent = label || value;
                        input.appendChild(option);
                    }
                    const changed = input.value !== value;
                    option.selected = true;
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                    input.dispatchEvent(new Event("change", { bubbles: true }));
                    return changed ? 1 : 0;
                };

                const applyVinSetAIResult = (panel, guildId, result) => {
                    if (!panel || !guildId || !Array.isArray(result?.targetChannels)) return 0;
                    let applied = 0;
                    result.targetChannels.forEach((channel) => {
                        const selector =
                            'select[name="guilds[' +
                            guildId +
                            '][categories][' +
                            channel.categoryKey +
                            '][' +
                            channel.roleKey +
                            ']"]';
                        applied += forceSelectOption(
                            panel.querySelector(selector),
                            channel.channelId,
                            channel.channelName || "#" + channel.name
                        );
                    });
                    appendCreatedCategory(
                        panel,
                        result.category?.id,
                        result.category?.name
                    );
                    appendCreatedCategory(
                        panel,
                        result.archiveCategory?.id,
                        result.archiveCategory?.name
                    );
                    window.VinDevsSelectPanel?.refresh?.();
                    return applied;
                };

                const inferMissingChannelCreatePlan = (panel, guildId) => {
                    if (!panel || !guildId) return [];
                    const plan = [];
                    const addField = (select, name, type = "channel") => {
                        if (!(select instanceof HTMLSelectElement) || select.value) return;
                        const cleanName = slugifyChannelName(name);
                        if (!cleanName) return;
                        const existing = findExistingOptionByName(select, cleanName);
                        if (existing) {
                            select.value = existing.value;
                            select.dispatchEvent(new Event("input", { bubbles: true }));
                            select.dispatchEvent(new Event("change", { bubbles: true }));
                            return;
                        }
                        plan.push({
                            select,
                            name: cleanName,
                            type,
                            label: getPickerLabel(select) || cleanName,
                        });
                    };

                    Object.entries(FIELD_CHANNEL_CREATE_NAMES).forEach(([key, name]) => {
                        const selector = 'select[name="guilds[' + guildId + '][' + key + ']"]';
                        const type = key === "assetsChannelId" ? "forum" : "channel";
                        addField(panel.querySelector(selector), name, type);
                    });

                    Object.entries(DIRECTORY_CHANNEL_CREATE_NAMES).forEach(([key, name]) => {
                        addField(
                            panel.querySelector(
                                'select[name="guilds[' + guildId + '][channels][' + key + ']"]'
                            ),
                            name,
                            "channel"
                        );
                    });

                    addField(
                        panel.querySelector(
                            'select[name="guilds[' + guildId + '][classHosting][logChannelId]"]'
                        ),
                        "class-logs",
                        "channel"
                    );
                    addField(
                        panel.querySelector(
                            'select[name="guilds[' + guildId + '][staffServers][allStaffLogChannelId]"]'
                        ),
                        "staff-server-logs",
                        "channel"
                    );

                    panel
                        .querySelectorAll(
                            'select[name^="guilds[' + guildId + '][staffServers][departmentServers]"][name$="[logChannelId]"]'
                        )
                        .forEach((select) => {
                            const match = select
                                .getAttribute("name")
                                ?.match(/\\[departmentServers\\]\\[([^\\]]+)\\]/);
                            const departmentKey = match?.[1] || "department";
                            addField(select, departmentKey + "-staff-logs", "channel");
                        });

                    panel
                        .querySelectorAll(
                            'select[name^="guilds[' + guildId + '][categories]"]'
                        )
                        .forEach((select) => {
                            const match = select
                                .getAttribute("name")
                                ?.match(/\\[categories\\]\\[([^\\]]+)\\]\\[([^\\]]+)\\]/);
                            if (!match) return;
                            addField(select, match[1] + "-" + match[2], "channel");
                        });

                    const seen = new Set();
                    return plan.filter((item) => {
                        const key = item.select.name + ":" + item.name;
                        if (seen.has(key)) return false;
                        seen.add(key);
                        return true;
                    });
                };

                const createMissingChannels = async (container, button) => {
                    const guildId = container.getAttribute("data-guild");
                    const statusEl = container.querySelector("[data-detect-status]");
                    const panel = container.closest("[data-guild-panel]");
                    if (!guildId || !panel) return;
                    const stored = loadStoredKeywords();
                    const keywordMap = buildKeywordMap(container, stored);
                    try {
                        localStorage.setItem(
                            CHANNEL_KEYWORD_STORAGE,
                            JSON.stringify(keywordMap)
                        );
                    } catch (error) {
                        console.warn("Unable to persist channel keywords:", error);
                    }
                    const stopBusyStatus = setBusyStatus(statusEl, [
                        "Scanning existing channels...",
                        "Asking the setup assistant for existing matches...",
                        "Selecting channels that already exist...",
                        "Preparing missing channel creation...",
                    ]);
                    let applied = 0;
                    try {
                        const response = await fetch(
                            "/api/staff/guild/" + guildId + "/autofill",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                            }
                        );
                        const payload = await response.json().catch(() => null);
                        if (response.ok && payload?.success && payload?.suggestions) {
                            applied += applyAutofillSuggestions(
                                container,
                                guildId,
                                payload.suggestions
                            );
                        }
                    } catch (error) {
                        console.warn("Staff setup AI channel scan failed:", error);
                    } finally {
                        stopBusyStatus();
                    }

                    applied += runChannelDetection(container, keywordMap, { onlyEmpty: true });
                    let plan = inferMissingChannelCreatePlan(panel, guildId);
                    if (!plan.length) {
                        if (statusEl) {
                            statusEl.textContent =
                                applied > 0
                                    ? "Selected " + applied + " existing channel" + (applied === 1 ? "" : "s") + ". No new channels were needed."
                                    : "No missing channel fields were found.";
                            statusEl.style.display = "block";
                            statusEl.style.color = "#16f59b";
                        }
                        return;
                    }
                    if (
                        !(await window.VinDialog.confirm({
                            title: "Create missing channels",
                            body: "Create " +
                                plan.length +
                                " missing setup channel" +
                                (plan.length === 1 ? "" : "s") +
                                "? Existing selections will not be changed.",
                            confirmLabel: "Create"
                        }))
                    ) {
                        return;
                    }
                    const categoryChoice = await pickChannelCategory(
                        panel,
                        "missing setup channels",
                        "channel"
                    );
                    if (categoryChoice === null) return;
                    const originalText = button?.textContent;
                    button?.setAttribute("disabled", "disabled");
                    if (button) button.textContent = "Creating...";

                    let created = 0;
                    try {
                        for (let index = 0; index < plan.length; index += 1) {
                            const item = plan[index];
                            if (item.select.value) continue;
                            if (statusEl) {
                                statusEl.textContent =
                                    "Creating " +
                                    (index + 1) +
                                    "/" +
                                    plan.length +
                                    ": " +
                                    item.name;
                                statusEl.style.display = "block";
                                statusEl.style.color = "#16f59b";
                            }
                            const response = await fetch(
                                "/api/staff/guild/" + guildId + "/channels",
                                {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                        name: item.name,
                                        type: item.type,
                                        ...(categoryChoice || {}),
                                    }),
                                }
                            );
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success || !payload?.channelId) {
                                throw new Error(
                                    payload?.error ?? "Failed to create " + item.name + "."
                                );
                            }
                            const friendlyName =
                                payload.channelName ||
                                (item.type === "forum" ? "Forum: " : "#") + item.name;
                            selectCreatedOption(item.select, payload.channelId, friendlyName);
                            appendCreatedCategory(panel, payload.categoryId, payload.categoryName);
                            created += 1;
                        }
                        window.VinDevsSelectPanel?.refresh?.();
                        if (statusEl) {
                            statusEl.textContent =
                                "Created " +
                                created +
                                " missing channel" +
                                (created === 1 ? "" : "s") +
                                (applied > 0
                                    ? " and selected " + applied + " existing match" + (applied === 1 ? "" : "es") + "."
                                    : ".") +
                                " Save changes when ready.";
                            statusEl.style.display = "block";
                            statusEl.style.color = "#16f59b";
                        }
                        showToast("Missing setup channels created. Remember to save changes.", true);
                    } catch (error) {
                        const message =
                            error && typeof error === "object" && "message" in error
                                ? error.message
                                : error;
                        if (statusEl) {
                            statusEl.textContent = String(message) || "Failed to create missing channels.";
                            statusEl.style.display = "block";
                            statusEl.style.color = "#ff5c5c";
                        }
                        showToast(String(message) || "Failed to create missing channels.", false);
                    } finally {
                        if (button) {
                            button.textContent = originalText ?? "AI Create Missing Channels";
                            button.removeAttribute("disabled");
                        }
                    }
                };

                const runVinSetAI = async (container, button) => {
                    const guildId = container.getAttribute("data-guild");
                    const statusEl = container.querySelector("[data-detect-status]");
                    const panel = container.closest("[data-guild-panel]");
                    if (!guildId || !panel) return;
                    const originalText = button?.textContent;
                    button?.setAttribute("disabled", "disabled");
                    if (button) button.textContent = "Scanning...";
                    const stopBusyStatus = setBusyStatus(statusEl, [
                        "VinSetAI is scanning marketplace channels...",
                        "Finding fh, for-hire, and hiring legacy channels...",
                        "Planning replacement channels and permissions...",
                    ]);

                    try {
                        const previewResponse = await fetch(
                            "/api/staff/guild/" + guildId + "/vinsetai",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ dryRun: true }),
                            }
                        );
                        const previewPayload = await previewResponse.json().catch(() => null);
                        if (!previewResponse.ok || !previewPayload?.success || !previewPayload?.preview) {
                            throw new Error(previewPayload?.error ?? "VinSetAI could not scan this guild.");
                        }
                        stopBusyStatus();

                        const preview = previewPayload.preview;
                        const candidates = Array.isArray(preview.candidates)
                            ? preview.candidates
                            : [];
                        const sample = candidates
                            .slice(0, 8)
                            .map((channel) => channel.displayName || "#" + channel.name)
                            .join("\\n");
                        const legacySummary = candidates.length
                            ? "Detected " +
                              candidates.length +
                              " legacy hiring channel" +
                              (candidates.length === 1 ? "" : "s") +
                              ":\\n" +
                              sample +
                              (candidates.length > 8 ? "\\n..." : "")
                            : "No legacy fh / for-hire / hiring channels were found.";
                        const proceed = await window.VinDialog.confirm({
                            title: "Run VinSetAI setup",
                            body: "VinSetAI will create or reuse " +
                                preview.routes.length +
                                " marketplace route channels under " +
                                preview.categoryName +
                                ".\\n\\n" +
                                legacySummary +
                                "\\n\\nContinue?",
                            confirmLabel: "Continue"
                        });
                        if (!proceed) return;

                        let legacyAction = "archive";
                        if (candidates.length) {
                            const answer = await window.VinDialog.prompt({
                                title: "Legacy hiring channels",
                                body: "What should VinSetAI do with the detected legacy hiring channels?",
                                label: "Type archive, delete, or keep.",
                                initial: "archive",
                                confirmLabel: "Apply"
                            });
                            if (answer === null) return;
                            const normalized = answer.trim().toLowerCase();
                            if (!["archive", "delete", "keep"].includes(normalized)) {
                                showToast("VinSetAI action must be archive, delete, or keep.", false);
                                return;
                            }
                            legacyAction = normalized;
                            if (
                                legacyAction === "delete" &&
                                !(await window.VinDialog.confirm({
                                    title: "Delete legacy channels",
                                    body: "This deletes the detected legacy hiring channels and their message history. VinSetAI cannot undo it.",
                                    confirmLabel: "Delete channels",
                                    danger: true
                                }))
                            ) {
                                return;
                            }
                        }

                        if (button) button.textContent = "Setting up...";
                        if (statusEl) {
                            statusEl.textContent = "VinSetAI is creating channels and writing marketplace routes...";
                            statusEl.style.display = "block";
                            statusEl.style.color = "#f5d216";
                        }
                        const executeResponse = await fetch(
                            "/api/staff/guild/" + guildId + "/vinsetai",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    dryRun: false,
                                    legacyAction,
                                }),
                            }
                        );
                        const executePayload = await executeResponse.json().catch(() => null);
                        if (!executeResponse.ok || !executePayload?.success) {
                            throw new Error(executePayload?.error ?? "VinSetAI setup failed.");
                        }
                        const applied = applyVinSetAIResult(panel, guildId, executePayload);
                        const message =
                            executePayload.message ||
                            "VinSetAI setup complete. Marketplace routes were updated.";
                        if (statusEl) {
                            statusEl.textContent =
                                message +
                                (applied > 0
                                    ? " Updated " + applied + " visible selector" + (applied === 1 ? "." : "s.")
                                    : "");
                            statusEl.style.display = "block";
                            statusEl.style.color = "#16f59b";
                        }
                        showToast(message, true);
                    } catch (error) {
                        const message =
                            error && typeof error === "object" && "message" in error
                                ? error.message
                                : error;
                        if (statusEl) {
                            statusEl.textContent = String(message) || "VinSetAI setup failed.";
                            statusEl.style.display = "block";
                            statusEl.style.color = "#ff5c5c";
                        }
                        showToast(String(message) || "VinSetAI setup failed.", false);
                    } finally {
                        stopBusyStatus();
                        if (button) {
                            button.textContent = originalText ?? "Run VinSetAI";
                            button.removeAttribute("disabled");
                        }
                    }
                };

                document.querySelectorAll("[data-channel-detector]").forEach((container) => {
                    const stored = loadStoredKeywords();
                    applyKeywordsToInputs(container, stored);

                    const statusEl = container.querySelector("[data-detect-status]");
                    const persistKeywords = () => {
                        const next = buildKeywordMap(container, stored);
                        try {
                            localStorage.setItem(
                                CHANNEL_KEYWORD_STORAGE,
                                JSON.stringify(next)
                            );
                        } catch (error) {
                            console.warn("Unable to persist channel keywords:", error);
                        }
                        return next;
                    };

                    container
                        .querySelector("[data-detect-channels]")
                        ?.addEventListener("click", async () => {
                            const guildId = container.getAttribute("data-guild");
                            const keywordMap = persistKeywords();
                            const stopBusyStatus = setBusyStatus(statusEl, [
                                "Scanning server setup...",
                                "Reading Discord roles and channel names...",
                                "Asking the setup assistant for missing mappings...",
                                "Checking empty fields before applying suggestions...",
                            ]);
                            let applied = 0;
                            let usedAi = false;
                            try {
                                if (!guildId) {
                                    throw new Error("Missing guild identifier.");
                                }
                                const response = await fetch(
                                    "/api/staff/guild/" + guildId + "/autofill",
                                    {
                                        method: "POST",
                                        headers: {
                                            "Content-Type": "application/json",
                                        },
                                    }
                                );
                                const payload = await response.json().catch(() => null);
                                if (!response.ok || !payload?.success || !payload?.suggestions) {
                                    throw new Error(
                                        payload?.error ??
                                            "Failed to generate setup suggestions."
                                    );
                                }
                                usedAi = payload.suggestions.usedAi === true;
                                applied += applyAutofillSuggestions(
                                    container,
                                    guildId,
                                    payload.suggestions
                                );
                            } catch (error) {
                                console.warn("Staff setup autofill request failed:", error);
                            } finally {
                                stopBusyStatus();
                            }
                            applied += runChannelDetection(container, keywordMap, {
                                onlyEmpty: true,
                            });
                            if (statusEl) {
                                statusEl.textContent =
                                    applied > 0
                                        ? "Applied " +
                                          applied +
                                          " suggestion" +
                                          (applied === 1 ? "" : "s") +
                                          (usedAi
                                              ? " with AI-assisted setup detection."
                                              : ".")
                                        : "No empty fields matched the current setup suggestions.";
                                statusEl.style.display = "block";
                                statusEl.style.color = applied > 0 ? "#16f59b" : "#ff5c5c";
                            }
                        });

                    container
                        .querySelector("[data-vinsetai-setup]")
                        ?.addEventListener("click", async (event) => {
                            await runVinSetAI(
                                container,
                                event.currentTarget
                            );
                        });

                    container
                        .querySelector("[data-reset-keywords]")
                        ?.addEventListener("click", () => {
                            applyKeywordsToInputs(container, DEFAULT_CHANNEL_KEYWORDS);
                            try {
                                localStorage.setItem(
                                    CHANNEL_KEYWORD_STORAGE,
                                    JSON.stringify(DEFAULT_CHANNEL_KEYWORDS)
                                );
                            } catch (error) {
                                console.warn("Unable to reset channel keywords:", error);
                            }
                            if (statusEl) {
                                statusEl.textContent = "Keyword presets reset.";
                                statusEl.style.display = "block";
                                statusEl.style.color = "#16f59b";
                            }
                        });
                });

                const getPanelCategories = (panel) => {
                    const categories = new Map();
                    panel
                        ?.querySelectorAll(
                            "select[name*='[categoryId]'], select[name*='[archiveCategoryId]']"
                        )
                        .forEach((select) => {
                            if (!(select instanceof HTMLSelectElement)) return;
                            Array.from(select.options).forEach((option) => {
                                if (!option.value) return;
                                categories.set(option.value, option.textContent?.trim() || option.value);
                            });
                        });
                    return Array.from(categories, ([id, name]) => ({ id, name }));
                };
                const pickChannelCategory = async (panel, name, type) => {
                    const categories = getPanelCategories(panel);
                    const label = type === "forum" ? "forum" : "channel";
                    const lines = categories.map(
                        (category, index) => String(index + 1) + ". " + category.name
                    );
                    const answer = await window.VinDialog.prompt({
                        title: "Pick a category",
                        body: "Pick a category for the new " +
                            label +
                            " " +
                            name +
                            ".\\n\\n" +
                            (lines.length
                                ? lines.join("\\n") + "\\n\\n"
                                : "No categories were found in this guild.\\n\\n") +
                            "Type a number to use an existing category, type a new category name to create one, or leave blank for no category.",
                        label: "Category",
                        required: false,
                        confirmLabel: "Use category"
                    });
                    if (answer === null) return null;
                    const trimmed = answer.trim();
                    if (!trimmed) return {};
                    const numeric = Number.parseInt(trimmed, 10);
                    if (
                        Number.isInteger(numeric) &&
                        numeric >= 1 &&
                        numeric <= categories.length
                    ) {
                        return { parentId: categories[numeric - 1].id };
                    }
                    return { categoryName: trimmed };
                };
                const appendCreatedCategory = (panel, categoryId, categoryName) => {
                    if (!panel || !categoryId || !categoryName) return;
                    panel
                        .querySelectorAll(
                            "select[name*='[categoryId]'], select[name*='[archiveCategoryId]']"
                        )
                        .forEach((select) => {
                            if (!(select instanceof HTMLSelectElement)) return;
                            if (
                                !Array.from(select.options).some(
                                    (option) => option.value === categoryId
                                )
                            ) {
                                const option = document.createElement("option");
                                option.value = categoryId;
                                option.textContent = categoryName;
                                select.appendChild(option);
                            }
                        });
                    window.VinDevsSelectPanel?.refresh?.();
                };

                const createButtons = document.querySelectorAll("[data-create]");
                createButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const type = button.getAttribute("data-create");
                        const guildId = button.getAttribute("data-guild");
                        const targetId = button.getAttribute("data-target");
                        if (!type || !guildId || !targetId) return;
                        const input = document.getElementById(targetId);
                        if (!input) return;
                        const suggestion = button.getAttribute("data-create-name") || (type === "channel" ? "new-channel" : "New Role");
                        const readableType =
                            type === "forum"
                                ? "forum channel"
                                : type === "channel"
                                  ? "channel"
                                  : "role";
                        if (
                            !(await window.VinDialog.confirm({
                                title: "Create " + readableType,
                                body: readableType.charAt(0).toUpperCase() +
                                    readableType.slice(1) +
                                    " is not found. Create new?",
                                confirmLabel: "Create"
                            }))
                        ) {
                            return;
                        }
                        const requestedName = await window.VinDialog.prompt({
                            title: "Create " + readableType,
                            label: "Enter a name for the " + type,
                            initial: suggestion,
                            confirmLabel: "Create"
                        });
                        if (!requestedName) return;
                        const name = requestedName.trim();
                        if (!name.length) {
                            showToast("Enter a valid name to create the " + type + ".", false);
                            return;
                        }
                        const panel = button.closest("[data-guild-panel]");
                        const categoryChoice =
                            type === "channel" || type === "forum"
                                ? await pickChannelCategory(panel, name, type)
                                : {};
                        if (categoryChoice === null) return;
                        const originalText = button.textContent;
                        button.setAttribute("disabled", "disabled");
                        button.textContent = "Creating...";
                        showToast("Creating " + readableType + "...", true);
                        try {
                            const endpoint = type === "channel" || type === "forum"
                                ? "/api/staff/guild/" + guildId + "/channels"
                                : "/api/staff/guild/" + guildId + "/roles";
                            const response = await fetch(endpoint, {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json",
                                },
                                body: JSON.stringify({ name, type, ...(categoryChoice || {}) }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error ?? "Failed to create " + type + ".");
                            }
                            const value = type === "channel" || type === "forum" ? payload.channelId : payload.roleId;
                            if (!value) {
                                throw new Error("Discord did not return an ID for the new " + type + ".");
                            }
                            const friendlyName = type === "channel" || type === "forum"
                                ? payload.channelName || (type === "forum" ? "Forum: " : "#") + name.toLowerCase().replace(/\\s+/g, "-")
                                : payload.roleName || "@" + name;
                            if (input instanceof HTMLSelectElement) {
                                let option = Array.from(input.options).find((opt) => opt.value === value);
                                if (!option) {
                                    option = document.createElement("option");
                                    option.value = value;
                                    option.textContent = friendlyName;
                                    input.appendChild(option);
                                }
                                option.selected = true;
                                input.dispatchEvent(new Event("change", { bubbles: true }));
                            } else {
                                input.value = value;
                                const listId = input.getAttribute("list");
                                if (listId && value) {
                                    const datalist = document.getElementById(listId);
                                    if (datalist && !datalist.querySelector("option[value='" + value + "']")) {
                                        const option = document.createElement("option");
                                        option.value = value;
                                        option.textContent = friendlyName;
                                        datalist.appendChild(option);
                                    }
                                }
                            }
                            appendCreatedCategory(panel, payload.categoryId, payload.categoryName);
                            window.VinDevsSelectPanel?.refresh?.();
                            showToast(friendlyName + " created. Remember to save changes.", true);
                        } catch (error) {
                            const message =
                                error && typeof error === "object" && "message" in error
                                    ? error.message
                                    : error;
                            showToast(String(message) || "Failed to create " + type + ".", false);
                        } finally {
                            button.textContent = originalText ?? "Create";
                            button.removeAttribute("disabled");
                        }
                    });
                });

                document.querySelectorAll(".seed-skill-roles").forEach((button) => {
                    button.addEventListener("click", async () => {
                        const guildId = button.getAttribute("data-guild");
                        if (!guildId) return;
                        const statusEl = document.querySelector('.skill-role-status[data-guild="' + guildId + '"]');
                        if (!statusEl) return;

                        button.setAttribute("disabled", "disabled");
                        const originalText = button.textContent;
                        button.textContent = "Creating...";
                        statusEl.style.display = "none";

                        try {
                            const response = await fetch("/api/skills/seed", {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json",
                                },
                                body: JSON.stringify({ guildId }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error ?? "Failed to create skill roles.");
                            }
                            statusEl.textContent = payload.message ?? "Skill roles refreshed successfully.";
                            statusEl.style.color = "#16f59b";
                            statusEl.style.display = "block";
                        } catch (error) {
                            statusEl.textContent = error?.message ?? "Failed to create skill roles.";
                            statusEl.style.color = "#ff5c5c";
                            statusEl.style.display = "block";
                        } finally {
                            button.removeAttribute("disabled");
                            button.textContent = originalText;
                        }
                    });
                });

                const renderIntegrationRows = (tbody, integrations) => {
                    if (!tbody) return;
                    const escapeCell = (value) =>
                        String(value ?? "")
                            .replace(/&/g, "&amp;")
                            .replace(/</g, "&lt;")
                            .replace(/>/g, "&gt;")
                            .replace(/"/g, "&quot;")
                            .replace(/'/g, "&#039;");
                    if (!Array.isArray(integrations) || integrations.length === 0) {
                        tbody.innerHTML = '<tr><td colspan="5"><span class="form-hint">No external bot API keys have been created for this guild.</span></td></tr>';
                        return;
                    }
                    tbody.innerHTML = integrations.map((integration) => {
                        const revoked = Boolean(integration.revokedAt);
                        const status = revoked
                            ? "Revoked"
                            : integration.webhookEnabled
                              ? "Webhook enabled"
                              : "API key active";
                        const webhookControls = revoked
                            ? escapeCell(integration.webhookUrl || "Not configured")
                            : '<label class="setup-inline-field" style="gap:6px;"><span>Webhook URL</span><input type="url" data-external-integration-row-webhook value="' + escapeCell(integration.webhookUrl || "") + '" placeholder="https://bot.example.com/vindevs/webhook" /></label>' +
                              '<label class="toggle-field" style="margin-top:6px;"><input type="checkbox" data-external-integration-row-webhook-enabled ' + (integration.webhookEnabled ? "checked" : "") + ' /><span>Enabled</span></label>';
                        const action = revoked
                            ? '<span class="form-hint">Revoked ' + escapeCell(integration.revokedAt || "") + '</span>'
                            : '<button type="button" class="button button--ghost button--sm" data-external-integration-update="' + escapeCell(integration.id) + '">Save webhook</button> ' +
                              '<button type="button" class="button button--danger button--sm" data-external-integration-revoke="' + escapeCell(integration.id) + '">Revoke</button>';
                        return '<tr data-external-integration-row="' + escapeCell(integration.id) + '">' +
                            '<td><strong>' + escapeCell(integration.name || "External bot") + '</strong><span class="form-hint" style="display:block;">Prefix ' + escapeCell(integration.keyPrefix || "") + '</span></td>' +
                            '<td>' + escapeCell(status) + '</td>' +
                            '<td>' + escapeCell(integration.lastUsedAt || "Never") + '</td>' +
                            '<td>' + webhookControls + '</td>' +
                            '<td>' + action + '</td>' +
                            '</tr>';
                    }).join("");
                };

                const refreshIntegrations = async (container, guildId) => {
                    const response = await fetch("/api/staff/guild/" + guildId + "/external-integrations", {
                        method: "GET",
                        headers: { "Accept": "application/json" },
                    });
                    const payload = await response.json().catch(() => null);
                    if (!response.ok || !payload?.success) {
                        throw new Error(payload?.error || "Failed to load API integrations.");
                    }
                    renderIntegrationRows(
                        container.querySelector("[data-external-integration-list]"),
                        payload.integrations
                    );
                };

                document.querySelectorAll("[data-external-integrations]").forEach((container) => {
                    const guildId = container.getAttribute("data-external-integrations");
                    const statusEl = container.querySelector("[data-external-integration-status]");
                    const nameInput = container.querySelector("[data-external-integration-name]");
                    const webhookInput = container.querySelector("[data-external-integration-webhook]");
                    const webhookEnabled = container.querySelector("[data-external-integration-webhook-enabled]");
                    const createButton = container.querySelector("[data-external-integration-create]");
                    if (!guildId || !statusEl || !createButton) return;

                    createButton.addEventListener("click", async () => {
                        createButton.setAttribute("disabled", "disabled");
                        try {
                            const response = await fetch("/api/staff/guild/" + guildId + "/external-integrations", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    name: nameInput?.value || "",
                                    webhookUrl: webhookInput?.value || "",
                                    webhookEnabled: Boolean(webhookEnabled?.checked),
                                }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "Failed to generate API key.");
                            }
                            statusEl.innerHTML =
                                '<strong>Copy these now. They will not be shown again.</strong><br />' +
                                '<code>API key: ' + payload.apiKey + '</code><br />' +
                                '<code>Webhook secret: ' + payload.webhookSecret + '</code>';
                            statusEl.style.color = "#16f59b";
                            statusEl.style.display = "block";
                            if (nameInput) nameInput.value = "";
                            await refreshIntegrations(container, guildId);
                        } catch (error) {
                            handleResponse(
                                statusEl,
                                error?.message || "Failed to generate API key.",
                                false
                            );
                        } finally {
                            createButton.removeAttribute("disabled");
                        }
                    });

                    container.addEventListener("click", async (event) => {
                        const updateButton = event.target?.closest?.("[data-external-integration-update]");
                        if (updateButton) {
                            const integrationId = updateButton.getAttribute("data-external-integration-update");
                            const row = updateButton.closest("[data-external-integration-row]");
                            if (!integrationId || !row) return;
                            const rowWebhook = row.querySelector("[data-external-integration-row-webhook]");
                            const rowEnabled = row.querySelector("[data-external-integration-row-webhook-enabled]");
                            updateButton.setAttribute("disabled", "disabled");
                            try {
                                const response = await fetch("/api/staff/guild/" + guildId + "/external-integrations", {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                        integrationId,
                                        webhookUrl: rowWebhook?.value || "",
                                        webhookEnabled: Boolean(rowEnabled?.checked),
                                    }),
                                });
                                const payload = await response.json().catch(() => null);
                                if (!response.ok || !payload?.success) {
                                    throw new Error(payload?.error || "Failed to update webhook.");
                                }
                                handleResponse(statusEl, "Webhook settings saved.", true);
                                await refreshIntegrations(container, guildId);
                            } catch (error) {
                                handleResponse(
                                    statusEl,
                                    error?.message || "Failed to update webhook.",
                                    false
                                );
                            } finally {
                                updateButton.removeAttribute("disabled");
                            }
                            return;
                        }

                        const button = event.target?.closest?.("[data-external-integration-revoke]");
                        if (!button) return;
                        const integrationId = button.getAttribute("data-external-integration-revoke");
                        if (!integrationId) return;
                        if (!(await window.VinDialog.confirm({
                            title: "Revoke API key",
                            body: "Revoke this external bot API key? Existing bots using it will stop working immediately.",
                            confirmLabel: "Revoke",
                            danger: true
                        }))) {
                            return;
                        }
                        button.setAttribute("disabled", "disabled");
                        try {
                            const response = await fetch("/api/staff/guild/" + guildId + "/external-integrations", {
                                method: "DELETE",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ integrationId }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "The key was not revoked and is still active. Try again, and rotate it manually if this keeps failing.");
                            }
                            handleResponse(statusEl, "API key revoked.", true);
                            await refreshIntegrations(container, guildId);
                        } catch (error) {
                            handleResponse(
                                statusEl,
                                error?.message || "The key was not revoked and is still active. Try again, and rotate it manually if this keeps failing.",
                                false
                            );
                        } finally {
                            button.removeAttribute("disabled");
                        }
                    });
                });

            });
        </script>
    `;

    return res.send(renderPage({ ...shell, body }));
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(403).json({
            success: false,
            error: "Unauthorized",
        });
    }
    // src/actions/staff/saveStaffSetup.ts owns the access check and every
    // per-guild write; /api/staff/setup calls the same action.
    respondToPage(
        await saveStaffSetup(buildActionContext(req, session)),
        req,
        res,
    );
}
