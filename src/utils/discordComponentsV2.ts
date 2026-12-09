import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    MessageFlags,
    type APIEmbed,
    type APIMessageComponent,
} from "discord.js";
import {
    ContainerBuilder,
    SectionBuilder,
    SeparatorBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from "@discordjs/builders";
import Colours from "@utils/Colours";
import { logMessage } from "@utils/logger";

type ButtonInput = {
    label: string;
    customId?: string;
    url?: string;
    style?: ButtonStyle;
    disabled?: boolean;
};

type ComponentsV2CardOptions = {
    title?: string;
    text?: string | Array<string | null | undefined>;
    accentColor?: number;
    buttons?: ButtonInput[];
    includeDefaultControls?: boolean;
    confirmCustomId?: string;
    nextCustomId?: string;
};

type MessagePayloadLike = {
    content?: string | null;
    embeds?: readonly unknown[] | null;
    components?: readonly unknown[] | null;
    flags?: unknown;
};

const URL_PATTERN = /https?:\/\/[^\s<>)\]]+/gi;

const trimTrailingUrlPunctuation = (value: string) => {
    let url = value;
    let suffix = "";
    while (/[.,!?;:]$/.test(url)) {
        suffix = `${url.at(-1)}${suffix}`;
        url = url.slice(0, -1);
    }
    return { url, suffix };
};

const labelForUrl = (rawUrl: string) => {
    try {
        const parsed = new URL(rawUrl);
        const path = parsed.pathname === "/" ? "" : parsed.pathname;
        const label = `${parsed.hostname}${path}`.replace(/\/$/, "");
        return label.length > 54 ? `${label.slice(0, 51)}...` : label;
    } catch {
        return "Open link";
    }
};

export const maskRawLinks = (value: string) =>
    value.replace(URL_PATTERN, (match, offset, source) => {
        const previous = source.slice(Math.max(0, offset - 2), offset);
        if (previous === "](" || previous.endsWith("<")) return match;

        const { url, suffix } = trimTrailingUrlPunctuation(match);
        return `[${labelForUrl(url)}](${url})${suffix}`;
    });

const removePersonalNames = (value: string) =>
    value.replace(/\bAhmad\b/gi, "the user");

export const normalizeV2Text = (value: string) =>
    maskRawLinks(removePersonalNames(value)).trim();

const linesToText = (text: ComponentsV2CardOptions["text"]) => {
    if (Array.isArray(text)) {
        return text
            .filter((line): line is string => Boolean(line && line.trim()))
            .join("\n");
    }
    return text ?? "";
};

const coerceEmbed = (embed: unknown): APIEmbed | null => {
    if (!embed) return null;
    if (typeof (embed as { toJSON?: unknown }).toJSON === "function") {
        return (embed as { toJSON: () => APIEmbed }).toJSON();
    }
    if (typeof embed === "object") return embed as APIEmbed;
    return null;
};

const safeHttpUrl = (value: string | null | undefined) => {
    if (!value) return null;
    const candidate = value.trim();
    if (!candidate) return null;

    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.toString();
    } catch {
        return null;
    }
};

const embedTitle = (data: APIEmbed) => {
    if (!data.title) return null;
    const href = safeHttpUrl(data.url);
    return href ? `[${data.title}](${href})` : data.title;
};

const embedToComponents = (embed: unknown) => {
    const data = coerceEmbed(embed);
    if (!data) return [];

    const container = new ContainerBuilder().setAccentColor(
        data.color ?? Colours.Brand.Mint,
    );
    const headerLines = [
        embedTitle(data) ? `## ${embedTitle(data)}` : null,
        data.description ?? null,
    ].filter((line): line is string => Boolean(line));
    const thumbnailUrl = safeHttpUrl(data.thumbnail?.url);

    if (headerLines.length && thumbnailUrl) {
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        normalizeV2Text(headerLines.join("\n")),
                    ),
                )
                .setThumbnailAccessory(
                    new ThumbnailBuilder().setURL(thumbnailUrl),
                ),
        );
    } else if (headerLines.length) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                normalizeV2Text(headerLines.join("\n")),
            ),
        );
    }

    const fields = Array.isArray(data.fields) ? data.fields.slice(0, 6) : [];
    if (fields.length) {
        if (headerLines.length) {
            container.addSeparatorComponents(new SeparatorBuilder());
        }
        fields.forEach((field, index) => {
            if (!field?.name || !field?.value) return;
            if (index > 0) {
                container.addSeparatorComponents(new SeparatorBuilder());
            }
            container.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    normalizeV2Text(`### ${field.name}\n${field.value}`),
                ),
            );
        });
    }

    const imageUrl = safeHttpUrl(data.image?.url);
    if (imageUrl) {
        container.addSeparatorComponents(new SeparatorBuilder());
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `Image: [Open image](${imageUrl})`,
            ),
        );
    }

    if (data.footer?.text) {
        container.addSeparatorComponents(new SeparatorBuilder());
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                normalizeV2Text(`-# ${data.footer.text}`),
            ),
        );
    }

    if (!container.toJSON().components.length) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent("No details available."),
        );
    }

    return [container];
};

const chunkButtons = (buttons: ButtonInput[]) => {
    const chunks: ButtonInput[][] = [];
    for (let index = 0; index < buttons.length; index += 5) {
        chunks.push(buttons.slice(index, index + 5));
    }
    return chunks;
};

const isActionableButton = (button: ButtonInput) =>
    Boolean(button.url || button.customId);

// Discord's link-button validation is stricter than `new URL`: dotless
// hostnames (e.g. internal container/service names leaking in via
// WEB_BASEURL) come back as 50035 URL_TYPE_INVALID_URL and kill the whole
// message. Require http(s) plus a dotted hostname or localhost.
export const safeDiscordButtonUrl = (value: string | null | undefined) => {
    const parsed = safeHttpUrl(value);
    if (!parsed) return null;
    const hostname = new URL(parsed).hostname;
    if (!hostname.includes(".") && hostname !== "localhost") return null;
    return parsed;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value && typeof value === "object" && !Array.isArray(value));

const jsonComponent = (component: unknown) =>
    typeof (component as { toJSON?: unknown }).toJSON === "function"
        ? (component as { toJSON: () => APIMessageComponent }).toJSON()
        : component;

const sanitizeDiscordComponent = (component: unknown): unknown | null => {
    const data = jsonComponent(component);
    if (!isRecord(data)) return data;

    const normalized: Record<string, unknown> = { ...data };

    if (
        normalized.type === ComponentType.Button &&
        normalized.style === ButtonStyle.Link
    ) {
        const safeUrl = safeDiscordButtonUrl(
            typeof normalized.url === "string" ? normalized.url : null,
        );
        if (!safeUrl) {
            logMessage(
                `Skipped Components V2 link button "${String(
                    normalized.label ?? "Open link",
                )}" because its url is not a valid Discord link-button URL: ${JSON.stringify(
                    normalized.url,
                )}`,
                "error",
            );
            return null;
        }
        normalized.url = safeUrl;
    }

    if (Array.isArray(normalized.components)) {
        const components = normalized.components
            .map((entry) => sanitizeDiscordComponent(entry))
            .filter((entry): entry is unknown => entry !== null);
        if (
            normalized.type === ComponentType.ActionRow &&
            components.length === 0
        ) {
            return null;
        }
        normalized.components = components;
    }

    return normalized;
};

const buildButton = (button: ButtonInput) => {
    const builder = new ButtonBuilder()
        .setLabel(button.label.slice(0, 80))
        .setStyle(
            button.url
                ? ButtonStyle.Link
                : (button.style ?? ButtonStyle.Secondary),
        )
        .setDisabled(Boolean(button.disabled));

    if (button.url) {
        builder.setURL(button.url);
    } else {
        builder.setCustomId(button.customId!);
    }

    return builder;
};

const buildDefaultControls = (
    options: ComponentsV2CardOptions,
): ButtonInput[] => [
    ...(options.confirmCustomId
        ? [
              {
                  label: "Confirm",
                  customId: options.confirmCustomId,
                  style: ButtonStyle.Success,
              },
          ]
        : []),
    ...(options.nextCustomId
        ? [
              {
                  label: "Next page",
                  customId: options.nextCustomId,
                  style: ButtonStyle.Secondary,
              },
          ]
        : []),
];

export const buildComponentsV2Card = (options: ComponentsV2CardOptions) => {
    const rawText = [
        options.title ? `### ${options.title}` : null,
        linesToText(options.text),
    ]
        .filter(Boolean)
        .join("\n\n");
    const content = normalizeV2Text(rawText || "No details available.");
    const container = new ContainerBuilder()
        .setAccentColor(options.accentColor ?? Colours.Brand.Mint)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));

    const buttons = [
        ...(options.buttons ?? []),
        ...(options.includeDefaultControls === false
            ? []
            : buildDefaultControls(options)),
    ];
    const actionableButtons = buttons
        .filter((button) => {
            const actionable = isActionableButton(button);
            if (!actionable) {
                logMessage(
                    `Skipped Components V2 button "${button.label}" because it has no customId or url.`,
                    "error",
                );
            }
            return actionable;
        })
        // Discord rejects the ENTIRE message (50035 URL_TYPE_INVALID_URL)
        // when any link button carries a URL it considers malformed, drop
        // the button instead so the notification still delivers.
        .filter((button) => {
            if (!button.url) return true;
            const safeUrl = safeDiscordButtonUrl(button.url);
            if (!safeUrl) {
                logMessage(
                    `Skipped Components V2 link button "${button.label}" because its url is not a valid http(s) URL: ${JSON.stringify(button.url)}`,
                    "error",
                );
                return false;
            }
            button.url = safeUrl;
            return true;
        });
    const rows = chunkButtons(actionableButtons).map((chunk) =>
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            chunk.map((button) => buildButton(button)),
        ),
    );

    return [container, ...rows];
};

export const componentsV2Payload = (options: ComponentsV2CardOptions) => ({
    content: undefined,
    embeds: [],
    components: buildComponentsV2Card(options),
    flags: ["IsComponentsV2"] as const,
});

const flagsWithComponentsV2 = (flags: unknown) => {
    if (Array.isArray(flags)) {
        return flags.includes("IsComponentsV2")
            ? flags
            : [...flags, "IsComponentsV2"];
    }
    if (typeof flags === "number") return flags | MessageFlags.IsComponentsV2;
    if (flags) return [flags, "IsComponentsV2"];
    return ["IsComponentsV2"];
};

export const hasComponentsV2Flag = (flags: unknown) => {
    if (Array.isArray(flags)) {
        return (
            flags.includes("IsComponentsV2") ||
            flags.includes(MessageFlags.IsComponentsV2)
        );
    }
    if (typeof flags === "number") {
        return Boolean(flags & MessageFlags.IsComponentsV2);
    }
    return flags === "IsComponentsV2";
};

export const normalizeMessagePayloadToComponentsV2 = <
    T extends MessagePayloadLike,
>(
    payload: T,
) => {
    const contentText =
        typeof payload.content === "string" ? payload.content.trim() : "";
    const embedComponents = (payload.embeds ?? []).flatMap((embed) =>
        embedToComponents(embed),
    );
    const existingComponents = Array.isArray(payload.components)
        ? payload.components
        : [];

    if (!contentText && !embedComponents.length) {
        return {
            ...payload,
            content: undefined,
            embeds: [],
            components: existingComponents,
            flags: flagsWithComponentsV2(payload.flags),
        };
    }

    const card = contentText
        ? buildComponentsV2Card({
              text: contentText,
          })
        : [];

    return {
        ...payload,
        content: undefined,
        embeds: [],
        components: [...card, ...embedComponents, ...existingComponents],
        flags: flagsWithComponentsV2(payload.flags),
    };
};

export const componentsToJSON = (components: unknown[]) =>
    components
        .map((component) => sanitizeDiscordComponent(component))
        .filter(
            (component): component is APIMessageComponent => component !== null,
        );

export const COMPONENTS_V2_FLAG = MessageFlags.IsComponentsV2;
