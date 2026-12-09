import Colours from "@utils/Colours";
import Configuration from "@/Configuration";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    SectionBuilder,
    SeparatorBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextDisplayBuilder,
} from "discord.js";
import {
    getMarketplaceDashboardData,
    type MarketplaceDashboardData,
} from "../userData";

const normalizeBaseUrl = (value: string) => value.replace(/\/$/, "");

const buildRepostRow = (data: MarketplaceDashboardData) => {
    const repostOptions = data.posts
        .filter((post) => post.status === "Approved" || post.status === "Expired")
        .slice(0, 25);
    if (!repostOptions.length) return null;

    const select = new StringSelectMenuBuilder()
        .setCustomId("MARKETPLACE_REPOST_SELECT")
        .setPlaceholder("Repost an approved or expired listing")
        .addOptions(
            repostOptions.map((post) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(
                        `${post.title?.slice(0, 90) ?? "Untitled Listing"}`
                    )
                    .setDescription(`Status: ${post.status}`)
                    .setValue(post.id)
            )
        );
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        select
    );
};

const buildBookmarkRow = (data: MarketplaceDashboardData) => {
    if (!data.bookmarks.length) return null;
    const select = new StringSelectMenuBuilder()
        .setCustomId("MARKETPLACE_BOOKMARK_REMOVE")
        .setPlaceholder("Remove a bookmarked post")
        .addOptions(
            data.bookmarks.slice(0, 25).map((bookmark) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(`${bookmark.title?.slice(0, 90) ?? "Untitled"}`)
                    .setDescription(`Status: ${bookmark.status}`)
                    .setValue(bookmark.postId)
            )
        );
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        select
    );
};

export type MarketplaceDashboardView = {
    container: ContainerBuilder;
    components: ContainerBuilder[];
    draftExists: boolean;
    draftReady: boolean;
    draftContentIssues: number;
    draftPaymentIssues: number;
    postsCount: number;
    bookmarkCount: number;
    historyCount: number;
};

type DraftRecord = MarketplaceDashboardData["draft"];

const analyseDraftReadiness = (draft: DraftRecord) => {
    if (!draft) {
        return {
            missingContent: [] as string[],
            missingPayment: [] as string[],
            isReady: false,
        };
    }

    const missingContent: string[] = [];
    const missingPayment: string[] = [];

    if (!draft.post_title || draft.post_title.trim().length < 6) {
        missingContent.push("title");
    }
    if (!draft.post_description || draft.post_description.trim().length < 20) {
        missingContent.push("description");
    }
    if (!draft.post_category) {
        missingContent.push("category");
    }
    if (!draft.post_role) {
        missingContent.push("role");
    }
    if (!draft.payment_method) {
        missingPayment.push("method");
    }
    if (
        !draft.payment_usd &&
        !draft.payment_robux &&
        !draft.payment_percentage
    ) {
        missingPayment.push("amount");
    }

    const isReady = missingContent.length === 0 && missingPayment.length === 0;
    return { missingContent, missingPayment, isReady };
};

type SimplifiedBookmark = MarketplaceDashboardData["bookmarks"][number];

const MISSING_LABELS: Record<string, string> = {
    title: "Title",
    description: "Description",
    category: "Category",
    role: "Role",
    method: "Payment method",
    amount: "Payment amount",
};

export const buildMarketplaceDashboard = async (options: {
    userId: string;
    guildId: string;
    profile?: {
        premiumAccess?: boolean | null;
        premiumExpiresAt?: Date | null;
    } | null;
    cachePolicy?: "default" | "bypass";
}) => {
    const baseUrl = normalizeBaseUrl(Configuration.webApp.baseUrl);
    const dashboard = await getMarketplaceDashboardData(
        options.userId,
        options.guildId,
        {
            profile: options.profile,
            cachePolicy: options.cachePolicy,
        }
    );
    const draft = dashboard.draft ?? null;
    const draftReadiness = analyseDraftReadiness(draft);

    const container = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );

    const webDashboardUrl = `${baseUrl}/marketplace`;
    const draftTitle = draft?.post_title ?? "Untitled";
    const readinessCopy = draft
        ? draft.post_status === "RevisionsRequired"
            ? draftReadiness.isReady
                ? `Status: Revisions requested, ready to resubmit`
                : `Status: Revisions requested, updates still missing`
            : draftReadiness.isReady
            ? `Status: ✅ Ready to submit`
            : `Status: ⚠️ Needs a few updates`
        : "Status: Start a draft to begin";
    const missingContent = draftReadiness.missingContent.map(
        (key) => MISSING_LABELS[key] ?? key
    );
    const missingPayment = draftReadiness.missingPayment.map(
        (key) => MISSING_LABELS[key] ?? key
    );
    const missingLines = [
        draft?.post_status === "RevisionsRequired" && draft.reviewFeedback
            ? `Staff note: ${draft.reviewFeedback}`
            : "",
        missingContent.length
            ? `Missing content: ${missingContent.join(", ")}`
            : "",
        missingPayment.length
            ? `Missing payment: ${missingPayment.join(", ")}`
            : "",
    ].filter(Boolean);

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                "## Marketplace Dashboard",
                draft
                    ? "Continue your listing from the exact step that needs attention."
                    : "Start a listing, add payment details, then submit it for review.",
            ].join("\n")
        )
    );

    container.addSeparatorComponents(new SeparatorBuilder());

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Draft",
                        draft ? `**${draftTitle}**` : "**None yet**",
                        readinessCopy,
                    ].join("\n")
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId("MARKETPLACE_CREATE")
                    .setLabel(
                        draft
                            ? draft.post_status === "RevisionsRequired"
                                ? "Resume"
                                : "Continue"
                            : "Start"
                    )
                    .setStyle(ButtonStyle.Primary)
            )
    );

    container.addSeparatorComponents(new SeparatorBuilder());

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Review",
                        draftReadiness.isReady
                            ? "Ready for staff review."
                            : draft
                            ? "Complete the missing items before submitting."
                            : "Create a draft before review opens.",
                    ].join("\n")
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId("MARKETPLACE_SUBMIT")
                    .setLabel(
                        draft?.post_status === "RevisionsRequired"
                            ? "Resubmit"
                            : "Submit"
                    )
                    .setStyle(ButtonStyle.Success)
                    .setDisabled(!draft || !draftReadiness.isReady)
            )
    );

    container.addSeparatorComponents(new SeparatorBuilder());

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Web Dashboard",
                        "Track messages, delivery, history, and listing activity.",
                        `Listings: **${dashboard.posts.length}**  •  Bookmarks: **${dashboard.bookmarks.length}**  •  History: **${dashboard.historyCount}**`,
                    ].join("\n")
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setStyle(ButtonStyle.Link)
                    .setLabel("Open")
                    .setURL(webDashboardUrl)
            )
    );

    if (draft && missingLines.length) {
        container.addSeparatorComponents(new SeparatorBuilder());
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                ["**Missing items**", ...missingLines].join("\n")
            )
        );
    }

    const bookmarkRow = buildBookmarkRow(dashboard);
    const repostRow = buildRepostRow(dashboard);
    const components = [container];
    if (bookmarkRow || repostRow) {
        const controls = new ContainerBuilder()
            .setAccentColor(Colours.Discord.Blurple)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    "### Listing Controls\nUse the menus below to manage saved or approved listings."
                )
            );
        if (bookmarkRow) {
            controls.addActionRowComponents(bookmarkRow);
        }
        if (repostRow) {
            controls.addActionRowComponents(repostRow);
        }
        components.push(controls);
    }

    return {
        container,
        components,
        draftExists: Boolean(draft),
        draftReady: draftReadiness.isReady,
        draftContentIssues: draftReadiness.missingContent.length,
        draftPaymentIssues: draftReadiness.missingPayment.length,
        postsCount: dashboard.posts.length,
        bookmarkCount: dashboard.bookmarks.length,
        historyCount: dashboard.historyCount,
    } satisfies MarketplaceDashboardView;
};

export const buildMarketplaceRepostPrompt = async (options: {
    userId: string;
    guildId: string;
}) => {
    const baseUrl = normalizeBaseUrl(Configuration.webApp.baseUrl);
    const dashboard = await getMarketplaceDashboardData(
        options.userId,
        options.guildId
    );
    const repostableCount = dashboard.posts.filter(
        (post) => post.status === "Approved" || post.status === "Expired"
    ).length;
    const repostRow = buildRepostRow(dashboard);

    const container = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );
    const summaryText = [
        "### Marketplace Repost",
        repostableCount
            ? "Select an approved or expired listing to create a new draft."
            : "No approved or expired listings are available for reposting yet.",
        "",
        `Repostable listings: ${repostableCount}`,
        `Open your web dashboard for history and delivery links: <${baseUrl}/marketplace>`,
    ].join("\n");
    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(summaryText)
    );
    if (repostRow) {
        container.addActionRowComponents(repostRow);
    }

    return {
        container,
        approvedCount: repostableCount,
        hasOptions: Boolean(repostRow),
    };
};

export const buildMarketplaceTermsPrompt = (options: {
    termsUrl?: string;
}) => {
    const baseUrl = normalizeBaseUrl(Configuration.webApp.baseUrl);
    const termsHref = options.termsUrl ?? `${baseUrl}/legal/terms`;

    const container = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                "### Agree to Marketplace Rules",
                "Before you can publish, please accept the marketplace rules.",
            ].join("\n")
        ),
        new TextDisplayBuilder().setContent(
            [
                "**Quick rules**",
                "- Only post work you own.",
                "- Be clear about pricing, payment, and availability.",
                "- Every listing is reviewed and may need edits.",
                "- Staff can pause listings that break policy.",
                "- Repeat issues can pause your access.",
            ].join("\n")
        )
    );

    container.addSeparatorComponents((sep) => sep.setSpacing(1));

    const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setLabel("Read Full Terms")
            .setStyle(ButtonStyle.Link)
            .setURL(termsHref),
        new ButtonBuilder()
            .setCustomId("MARKETPLACE_TERMS_ACCEPT")
            .setLabel("I Agree & Continue")
            .setStyle(ButtonStyle.Success)
    );

    container.addActionRowComponents(actionRow);

    return container;
};
