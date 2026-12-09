/**
 * Discord message layout (components v3).
 *
 * The rule this module exists to enforce: **a call site describes content, this
 * module owns layout.** Nothing outside here decides a heading level, a
 * separator, where the footnote goes, which accent a success card carries, or
 * how a key/value pair is punctuated — so every outgoing message reads as the
 * same product instead of as the file it was written in.
 *
 * Vocabulary (one card = one accented container):
 *
 *   header    eyebrow + title + summary, optional thumbnail
 *   body      authored prose
 *   facts     label/value pairs, the replacement for embed fields
 *   list      bullets or steps
 *   quote     untrusted prose (a reason, a note) held inside a blockquote
 *   media     images
 *   divider   an explicit section break (the quiet gaps are automatic)
 *   actions   buttons, always last
 *   footnote  `-#` subtext: ids, attribution, provenance
 *
 * House rules this encodes, from DESIGN.md and the log-embed conventions:
 *  - no decorative emoji, ever: tone is carried by the accent and by words;
 *  - no raw one-liners: even a one-sentence confirmation gets a toned card;
 *  - attribution and ids are subtext, never a fact row;
 *  - one accent per card, from a named tone, never a hex literal at a call site;
 *  - ids and amounts are data, so they set in mono.
 *
 * Every builder here comes from `@discordjs/builders`. discord.js re-exports
 * the layout builders but keeps its own `ActionRowBuilder` subclass, and the
 * standalone `ContainerBuilder` rejects that subclass when the two package
 * copies differ — mixing sources is what broke the notification DMs once.
 * Enums (`ButtonStyle`, `MessageFlags`) are not builders and come from
 * discord.js as usual.
 */
import {
    ActionRowBuilder,
    ButtonBuilder,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    SectionBuilder,
    SeparatorBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from "@discordjs/builders";
import { ButtonStyle, MessageFlags, SeparatorSpacingSize } from "discord.js";
import Colours from "@utils/Colours";
import { logMessage } from "@utils/logger";
import {
    maskRawLinks,
    safeDiscordButtonUrl,
} from "@utils/discordComponentsV2";

/* ── tone ─────────────────────────────────────────────────────────────────── */

/** Semantic accent. `premium` is gold and is reserved for premium surfaces. */
export type MessageTone =
    | "brand"
    | "neutral"
    | "info"
    | "success"
    | "warning"
    | "danger"
    | "premium";

const TONE_ACCENT: Record<MessageTone, number> = {
    brand: Colours.Brand.Mint,
    info: Colours.Brand.Mint,
    neutral: Colours.Brand.Slate,
    success: Colours.Brand.Success,
    warning: Colours.Brand.Warn,
    danger: Colours.Brand.Danger,
    premium: Colours.Brand.Gold,
};

export const toneAccent = (tone: MessageTone = "brand") => TONE_ACCENT[tone];

/* ── content types ────────────────────────────────────────────────────────── */

type Line = string | number | null | undefined | false;

export type CardFact = {
    label: string;
    value: Line;
    /** Render the value as inline code. Ids, keys, counts and amounts. */
    mono?: boolean;
    /** Keep the row with an em dash when the value is empty. Default: drop it. */
    keepEmpty?: boolean;
};

export type CardAction = {
    label: string;
    customId?: string;
    url?: string;
    /**
     * `primary` is the one filled action in a card, `confirm` is the filled
     * action of a confirmation step, `danger` is destructive. Everything else
     * is `secondary`, which is the default.
     */
    intent?: "primary" | "secondary" | "confirm" | "danger";
    disabled?: boolean;
};

type BodyBlock = { kind: "body"; lines: Line[] };
type FactsBlock = { kind: "facts"; title?: string; facts: CardFact[] };
type ListBlock = {
    kind: "list";
    title?: string;
    items: Line[];
    ordered?: boolean;
};
type QuoteBlock = { kind: "quote"; title?: string; text: Line };
type MediaBlock = { kind: "media"; urls: Line[] };
type DividerBlock = { kind: "divider"; strong?: boolean };
type ActionsBlock = { kind: "actions"; actions: CardAction[] };
type FootnoteBlock = { kind: "footnote"; parts: Line[] };

export type CardBlock =
    | BodyBlock
    | FactsBlock
    | ListBlock
    | QuoteBlock
    | MediaBlock
    | DividerBlock
    | ActionsBlock
    | FootnoteBlock;

export type CardInput = {
    tone?: MessageTone;
    /** Escape hatch for a themed surface (a decoration accent, say). */
    accentColor?: number | null;
    /** Small subtext line above the title: a category, a status, a source. */
    eyebrow?: Line;
    title?: Line;
    titleUrl?: string | null;
    /** `primary` titles set at `##`, `section` at `###`. Default: primary. */
    level?: "primary" | "section";
    /** One sentence under the title. Say the consequence, not the mechanism. */
    summary?: Line;
    thumbnailUrl?: string | null;
    blocks?: Array<CardBlock | null | undefined | false>;
    /** Shorthands, equivalent to the matching trailing blocks. */
    footnote?: Line | Line[];
    actions?: CardAction[];
};

/* ── block helpers ────────────────────────────────────────────────────────── */

export const body = (...lines: Array<Line | Line[]>): BodyBlock => ({
    kind: "body",
    lines: lines.flat(),
});

export const facts = (
    rows: Array<CardFact | null | undefined | false>,
    options: { title?: string } = {},
): FactsBlock => ({
    kind: "facts",
    title: options.title,
    facts: rows.filter((row): row is CardFact => Boolean(row)),
});

export const list = (
    items: Array<Line | Line[]>,
    options: { title?: string; ordered?: boolean } = {},
): ListBlock => ({
    kind: "list",
    title: options.title,
    items: items.flat(),
    ordered: options.ordered,
});

export const quote = (
    text: Line,
    options: { title?: string } = {},
): QuoteBlock => ({ kind: "quote", title: options.title, text });

export const media = (...urls: Array<Line | Line[]>): MediaBlock => ({
    kind: "media",
    urls: urls.flat(),
});

export const divider = (options: { strong?: boolean } = {}): DividerBlock => ({
    kind: "divider",
    strong: options.strong,
});

export const actions = (
    rows: Array<CardAction | null | undefined | false>,
): ActionsBlock => ({
    kind: "actions",
    actions: rows.filter((row): row is CardAction => Boolean(row)),
});

export const footnote = (...parts: Array<Line | Line[]>): FootnoteBlock => ({
    kind: "footnote",
    parts: parts.flat(),
});

/* ── text ─────────────────────────────────────────────────────────────────── */

const TEXT_DISPLAY_LIMIT = 3800;
const MAX_FACTS = 14;
const MAX_LIST_ITEMS = 24;
const MAX_MEDIA_ITEMS = 4;
const MAX_ACTION_ROWS = 5;
const ACTIONS_PER_ROW = 5;

const text = (value: Line): string =>
    value === null || value === undefined || value === false
        ? ""
        : String(value);

const present = (value: Line) => text(value).trim().length > 0;

const clamp = (value: string, limit = TEXT_DISPLAY_LIMIT) =>
    value.length > limit ? `${value.slice(0, limit - 1).trimEnd()}…` : value;

/**
 * Interpolated values arrive from users (a rejection reason, a listing title, a
 * leave note). A value that starts a line with `#`, `-#` or `>` would forge a
 * heading, a subtext line or a quote inside the card, so those markers are
 * neutralised where untrusted prose lands: fact values, list items and quotes.
 */
const escapeStructure = (value: string) =>
    value
        .split("\n")
        .map((line) => line.replace(/^(\s*)(-#\s|#{1,3}\s|>\s)/, "$1\\$2"))
        .join("\n");

/** Shared outbound pass: raw URLs become labelled links, as everywhere else. */
const render = (value: string) => maskRawLinks(value).trim();

const section = (lines: Array<string | null>) =>
    lines.filter((line): line is string => Boolean(line && line.length)).join("\n");

/* ── block rendering ──────────────────────────────────────────────────────── */

const renderFact = (fact: CardFact): string | null => {
    const label = text(fact.label).trim();
    if (!label) return null;
    const raw = text(fact.value).trim();
    if (!raw && !fact.keepEmpty) return null;
    const value = raw ? escapeStructure(raw) : "—";
    const shown = fact.mono && raw ? `\`${value.replace(/`/g, "ʼ")}\`` : value;
    // A value that wrapped onto its own lines keeps the label on top of it, so
    // the pair still reads as one unit instead of as a run-on sentence.
    return shown.includes("\n")
        ? `**${label}:**\n${shown}`
        : `**${label}:** ${shown}`;
};

const renderBlockText = (block: CardBlock): string | null => {
    switch (block.kind) {
        case "body":
            return section(block.lines.filter(present).map((line) => text(line)));
        case "facts": {
            const rows = block.facts
                .slice(0, MAX_FACTS)
                .map((fact) => renderFact(fact))
                .filter((row): row is string => Boolean(row));
            if (!rows.length) return null;
            return section([
                block.title ? `### ${text(block.title)}` : null,
                rows.join("\n"),
            ]);
        }
        case "list": {
            const items = block.items
                .filter(present)
                .slice(0, MAX_LIST_ITEMS)
                .map((item, index) =>
                    block.ordered
                        ? `${index + 1}. ${escapeStructure(text(item).trim())}`
                        : `- ${escapeStructure(text(item).trim())}`,
                );
            if (!items.length) return null;
            return section([
                block.title ? `### ${text(block.title)}` : null,
                items.join("\n"),
            ]);
        }
        case "quote": {
            const value = text(block.text).trim();
            if (!value) return null;
            const quoted = escapeStructure(value)
                .split("\n")
                .map((line) => `> ${line}`)
                .join("\n");
            return section([
                block.title ? `### ${text(block.title)}` : null,
                quoted,
            ]);
        }
        default:
            return null;
    }
};

/* ── buttons ──────────────────────────────────────────────────────────────── */

const INTENT_STYLE = {
    primary: ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    confirm: ButtonStyle.Success,
    danger: ButtonStyle.Danger,
} as const;

const buildButton = (action: CardAction, url: string | null) => {
    const button = new ButtonBuilder()
        .setLabel(text(action.label).slice(0, 80))
        .setDisabled(Boolean(action.disabled));
    if (url) {
        button.setStyle(ButtonStyle.Link).setURL(url);
    } else {
        button
            .setStyle(INTENT_STYLE[action.intent ?? "secondary"])
            .setCustomId(action.customId!);
    }
    return button;
};

const buildActionRows = (input: CardAction[]) => {
    const usable: ButtonBuilder[] = [];
    for (const action of input) {
        if (!action || !present(action.label)) continue;
        if (action.url) {
            // Discord rejects the whole message (50035 URL_TYPE_INVALID_URL)
            // when one link button carries a URL it considers malformed, so an
            // unusable button is dropped and the message still delivers.
            const url = safeDiscordButtonUrl(action.url);
            if (!url) {
                logMessage(
                    `Dropped card action "${action.label}": ${JSON.stringify(
                        action.url,
                    )} is not a valid Discord link-button URL.`,
                    "error",
                );
                continue;
            }
            usable.push(buildButton(action, url));
            continue;
        }
        if (!action.customId) {
            logMessage(
                `Dropped card action "${action.label}": no customId and no url.`,
                "error",
            );
            continue;
        }
        usable.push(buildButton(action, null));
    }

    const rows: ActionRowBuilder<ButtonBuilder>[] = [];
    for (
        let index = 0;
        index < usable.length && rows.length < MAX_ACTION_ROWS;
        index += ACTIONS_PER_ROW
    ) {
        rows.push(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                usable.slice(index, index + ACTIONS_PER_ROW),
            ),
        );
    }
    return rows;
};

/* ── the card ─────────────────────────────────────────────────────────────── */

const quietGap = () =>
    new SeparatorBuilder()
        .setSpacing(SeparatorSpacingSize.Small)
        .setDivider(false);

const hairline = () =>
    new SeparatorBuilder()
        .setSpacing(SeparatorSpacingSize.Small)
        .setDivider(true);

const strongBreak = () =>
    new SeparatorBuilder()
        .setSpacing(SeparatorSpacingSize.Large)
        .setDivider(true);

const headerText = (input: CardInput) => {
    const title = text(input.title).trim();
    const url = input.titleUrl ? safeDiscordButtonUrl(input.titleUrl) : null;
    const heading = title
        ? `${input.level === "section" ? "###" : "##"} ${
              url ? `[${title}](${url})` : title
          }`
        : null;
    return section([
        present(input.eyebrow) ? `-# ${text(input.eyebrow).trim()}` : null,
        heading,
        present(input.summary) ? text(input.summary).trim() : null,
    ]);
};

/**
 * Build one accented container. Separators, heading levels and the position of
 * the footnote and the buttons are decided here, not by the caller: `footnote`
 * and `actions` blocks are hoisted to the end wherever they were declared.
 */
export const buildCard = (input: CardInput): ContainerBuilder => {
    const container = new ContainerBuilder().setAccentColor(
        input.accentColor ?? toneAccent(input.tone),
    );

    const declared = (input.blocks ?? []).filter(
        (block): block is CardBlock => Boolean(block),
    );
    const contentBlocks = declared.filter(
        (block) => block.kind !== "footnote" && block.kind !== "actions",
    );
    const footnoteParts = [
        ...declared.flatMap((block) =>
            block.kind === "footnote" ? block.parts : [],
        ),
        ...(Array.isArray(input.footnote)
            ? input.footnote
            : input.footnote
              ? [input.footnote]
              : []),
    ].filter(present);
    const actionList = [
        ...declared.flatMap((block) =>
            block.kind === "actions" ? block.actions : [],
        ),
        ...(input.actions ?? []),
    ];

    // Header
    const header = headerText(input);
    const thumbnailUrl = input.thumbnailUrl
        ? safeDiscordButtonUrl(input.thumbnailUrl)
        : null;
    let wroteBlock = false;
    if (header && thumbnailUrl) {
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        clamp(render(header)),
                    ),
                )
                .setThumbnailAccessory(
                    new ThumbnailBuilder().setURL(thumbnailUrl),
                ),
        );
        wroteBlock = true;
    } else if (header) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(clamp(render(header))),
        );
        wroteBlock = true;
    }

    // Content. Consecutive blocks are separated by a gap; the hairline is kept
    // for the footnote and for an explicit break, so a card has at most a
    // couple of rules in it rather than one per block.
    for (const block of contentBlocks) {
        if (block.kind === "divider") {
            if (!wroteBlock) continue;
            container.addSeparatorComponents(
                block.strong ? strongBreak() : hairline(),
            );
            continue;
        }
        if (block.kind === "media") {
            const items = block.urls
                .filter(present)
                .map((url) => safeDiscordButtonUrl(text(url)))
                .filter((url): url is string => Boolean(url))
                .slice(0, MAX_MEDIA_ITEMS);
            if (!items.length) continue;
            if (wroteBlock) container.addSeparatorComponents(quietGap());
            container.addMediaGalleryComponents(
                new MediaGalleryBuilder().addItems(
                    items.map((url) =>
                        new MediaGalleryItemBuilder().setURL(url),
                    ),
                ),
            );
            wroteBlock = true;
            continue;
        }
        const rendered = renderBlockText(block);
        if (!rendered) continue;
        if (wroteBlock) container.addSeparatorComponents(quietGap());
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(clamp(render(rendered))),
        );
        wroteBlock = true;
    }

    if (!wroteBlock) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent("No details available."),
        );
        wroteBlock = true;
    }

    // Footnote: one subtext line, always last, never a fact row.
    if (footnoteParts.length) {
        container.addSeparatorComponents(hairline());
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                clamp(
                    render(
                        `-# ${footnoteParts
                            .map((part) => text(part).trim())
                            .join(" · ")}`,
                    ),
                    512,
                ),
            ),
        );
    }

    // Actions: inside the container, so the buttons belong to the card.
    for (const row of buildActionRows(actionList)) {
        container.addActionRowComponents(row);
    }

    return container;
};

/** A card description, or a container already built from one. */
export type CardLike = CardInput | ContainerBuilder;

export const buildCards = (inputs: Array<CardLike | null | undefined | false>) =>
    inputs
        .filter((input): input is CardLike => Boolean(input))
        .map((input) =>
            input instanceof ContainerBuilder ? input : buildCard(input),
        );

/* ── payloads ─────────────────────────────────────────────────────────────── */

const asArray = (input: CardLike | CardLike[]) =>
    Array.isArray(input) ? input : [input];

/**
 * Message payload for `channel.send` / `user.send` and anything that takes a
 * numeric flag.
 */
export const cardMessage = (input: CardLike | CardLike[]) => ({
    content: undefined,
    embeds: [],
    components: buildCards(asArray(input)),
    flags: MessageFlags.IsComponentsV2 as const,
});

/**
 * Edit payload. Discord only accepts `IsComponentsV2` on an edit when content
 * and embeds are cleared in the same request, which `null`/`[]` do.
 */
export const cardEdit = (input: CardLike | CardLike[]) => ({
    content: null,
    embeds: [],
    components: buildCards(asArray(input)),
    flags: MessageFlags.IsComponentsV2 as const,
});

/**
 * Interaction payload for `respondToInteraction`, `reply` and `followUp`.
 *
 * The flags are the string array form on purpose: `respondToInteraction`
 * destructures `flags` out of the payload and only re-applies it when it is an
 * array, so a numeric flag is silently dropped on the edit path and Discord
 * then rejects the V2 components.
 */
export const cardReply = (
    input: CardLike | CardLike[],
    options: { ephemeral?: boolean } = {},
) => ({
    content: null,
    components: buildCards(asArray(input)),
    flags: (options.ephemeral
        ? (["IsComponentsV2", "Ephemeral"] as const)
        : (["IsComponentsV2"] as const)) as unknown as ["IsComponentsV2"],
});

/** Payload shape `sendStaffLog` expects (it checks the string flag form). */
export const cardStaffLog = (input: CardLike | CardLike[]) => ({
    components: buildCards(asArray(input)),
    flags: "IsComponentsV2" as const,
});

/* ── notices ──────────────────────────────────────────────────────────────── */

export type NoticeInput = {
    tone?: MessageTone;
    /** Optional: a notice is one short statement, a title is often noise. */
    title?: Line;
    text: Line | Line[];
    facts?: Array<CardFact | null | undefined | false>;
    footnote?: Line | Line[];
    actions?: CardAction[];
};

/**
 * The replacement for a raw one-line reply. Same sentence, but it arrives on an
 * accented card, so a confirmation, a refusal and a failure are told apart
 * before the text is read.
 */
export const noticeCard = (input: NoticeInput): CardInput => ({
    tone: input.tone ?? "neutral",
    level: "section",
    title: input.title,
    summary: input.title
        ? undefined
        : (Array.isArray(input.text) ? input.text : [input.text])
              .filter(present)
              .map((line) => text(line))
              .join("\n"),
    blocks: [
        input.title
            ? body(Array.isArray(input.text) ? input.text : [input.text])
            : null,
        input.facts?.length ? facts(input.facts) : null,
    ],
    footnote: input.footnote,
    actions: input.actions,
});

export const noticeReply = (
    input: NoticeInput,
    options: { ephemeral?: boolean } = {},
) => cardReply(noticeCard(input), options);

export const noticeMessage = (input: NoticeInput) =>
    cardMessage(noticeCard(input));
