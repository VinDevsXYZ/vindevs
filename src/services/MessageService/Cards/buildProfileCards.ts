/* Dependencies */
import {
    ActionRowBuilder,
    type APIActionRowComponent,
    type APIComponentInMessageActionRow,
    ContainerBuilder,
    SectionBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
    type MessageActionRowComponentBuilder,
} from "discord.js";

/**
 * Profile cards render a single logical message as a vertical stack of fully
 * separate Components V2 containers, no internal separators, no shared accent
 * strip across unrelated content. Each card owns one concern:
 *
 *   1. Header , the title (and thumbnail accessory).
 *   2. Body   , the description, fields and a subtle footer line.
 *   3. Controls, any interactive action rows.
 *
 * Empty cards are dropped, so a body-less or button-less message simply renders
 * fewer containers. Keep callers declarative: build the `body` array with the
 * `field` helper and raw strings, hand the rest to `buildProfileCards`.
 */

export interface HeaderCardOptions {
    accentColor: number;
    title: string;
    /** Small muted line rendered beneath the title. */
    subtitle?: string;
    thumbnailUrl?: string;
    thumbnailDescription?: string;
}

export interface BodyCardOptions {
    accentColor: number;
    /** Each entry becomes its own text display, stacked in order. */
    body: string[];
    /** Subtle line pinned to the bottom of the card. */
    footer?: string;
}

export interface ControlsCardOptions {
    accentColor: number;
    rows: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

export interface ProfileCardSpec
    extends Omit<HeaderCardOptions, "accentColor"> {
    accentColor: number;
    body?: string[];
    footer?: string;
    controls?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

/** Formats a labelled field as a bold heading above its value. */
export const field = (label: string, value: string) => `**${label}**\n${value}`;

/** Header card: title + optional thumbnail accessory. */
export const buildHeaderCard = (options: HeaderCardOptions) => {
    const heading = new TextDisplayBuilder().setContent(
        options.subtitle
            ? `## ${options.title}\n-# ${options.subtitle}`
            : `## ${options.title}`
    );

    const card = new ContainerBuilder().setAccentColor(options.accentColor);

    if (options.thumbnailUrl) {
        card.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(heading)
                .setThumbnailAccessory(
                    new ThumbnailBuilder({
                        description: options.thumbnailDescription ?? "Thumbnail",
                        media: { url: options.thumbnailUrl },
                    })
                )
        );
    } else {
        card.addTextDisplayComponents(heading);
    }

    return card;
};

/** Body card: description / fields followed by an optional muted footer. */
export const buildBodyCard = (options: BodyCardOptions) => {
    const blocks = options.body
        .filter((entry) => entry.length > 0)
        .map((entry) => new TextDisplayBuilder().setContent(entry));

    if (options.footer) {
        blocks.push(
            new TextDisplayBuilder().setContent(`-# ${options.footer}`)
        );
    }

    return new ContainerBuilder()
        .setAccentColor(options.accentColor)
        .addTextDisplayComponents(...blocks);
};

/** Controls card: one container holding every interactive action row. */
export const buildControlsCard = (options: ControlsCardOptions) => {
    const card = new ContainerBuilder().setAccentColor(options.accentColor);
    for (const row of options.rows) {
        card.addActionRowComponents(
            row.toJSON() as APIActionRowComponent<APIComponentInMessageActionRow>
        );
    }
    return card;
};

/**
 * Composes the full header → body → controls stack, skipping any card that has
 * no content. The returned array goes straight into `components` alongside the
 * `IsComponentsV2` flag.
 */
export const buildProfileCards = (spec: ProfileCardSpec): ContainerBuilder[] => {
    const cards: ContainerBuilder[] = [
        buildHeaderCard({
            accentColor: spec.accentColor,
            title: spec.title,
            subtitle: spec.subtitle,
            thumbnailUrl: spec.thumbnailUrl,
            thumbnailDescription: spec.thumbnailDescription,
        }),
    ];

    const body = (spec.body ?? []).filter((entry) => entry.length > 0);
    if (body.length || spec.footer) {
        cards.push(
            buildBodyCard({
                accentColor: spec.accentColor,
                body,
                footer: spec.footer,
            })
        );
    }

    if (spec.controls?.length) {
        cards.push(
            buildControlsCard({
                accentColor: spec.accentColor,
                rows: spec.controls,
            })
        );
    }

    return cards;
};
