/**
 * The automod review card buttons.
 *
 * These cards are posted into the staff server, where every member of that
 * server can see them and click them. Authorization is therefore re-resolved
 * inside `run()` on every single click: a visible button proves that a card was
 * delivered to a *channel*, never that the person pressing it is staff.
 *
 * Dismiss is deliberately the cheapest thing on the card. Precision stats, the
 * repeat-offence counter and the gate that promotes a guild out of shadow mode
 * all read `reviewOutcome`, so reporting a false positive has to cost less than
 * ignoring one; anything that makes staff hesitate before dismissing corrupts
 * the only training signal this system has.
 *
 * THE BOT STILL NEVER BANS AND NEVER KICKS. `AUTOMOD_HUMAN_BAN_` /
 * `AUTOMOD_HUMAN_KICK_` are handoffs, not actions, see `handleHumanHandoff`
 * for why a button cannot honestly stand in for `/ban`.
 */

import { container, InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ComponentType,
    DiscordAPIError,
    EmbedBuilder,
    MessageFlags,
    RESTJSONErrorCodes,
    SnowflakeUtil,
    type ButtonInteraction,
    type GuildMember,
    type Message,
    type User,
} from "discord.js";
import { executeAction } from "@/services/AutomodService/actions";
import { buildDecisionCard } from "@/services/AutomodService/cards";
import {
    getAutomodConfig,
    saveAutomodConfig,
} from "@/services/AutomodService/config";
import {
    countPriorDecisions,
    getDecision,
    setReviewOutcome,
} from "@/services/AutomodService/decisions";
import {
    isSeedAllowed,
    normalizeDomainKey,
    upsertDomain,
} from "@/services/AutomodService/domains";
import { isPriorFlaggedUser } from "@/services/AutomodService/engine";
import {
    isCategoryEnforced,
    resolveTimeoutMs,
} from "@/services/AutomodService/scoring";
import {
    actionRank,
    ALWAYS_REMOVE_CATEGORIES,
    AUTOMOD_ACTIONS,
    AUTOMOD_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
    type AutomodAction,
    type AutomodCategory,
    type AutomodMessageInput,
    type DetectorSignal,
    type GuildAutomodConfig,
} from "@/services/AutomodService/types";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

/** Mirrors the id scheme built in `AutomodService/cards.ts`. */
const PREFIXES = {
    confirm: "AUTOMOD_CONFIRM_",
    dismiss: "AUTOMOD_DISMISS_",
    allowTerm: "AUTOMOD_ALLOW_TERM_",
    blockDomain: "AUTOMOD_BLOCK_DOMAIN_",
    escalate: "AUTOMOD_ESCALATE_",
    humanBan: "AUTOMOD_HUMAN_BAN_",
    humanKick: "AUTOMOD_HUMAN_KICK_",
} as const;

type ReviewKind = keyof typeof PREFIXES;

/** Longest prefix first. None of the current ids is a prefix of another, but id
 *  schemes grow, and a shorter match silently shadowing a longer one would route
 *  a ban button to the confirm branch. */
const PREFIX_ENTRIES = (
    Object.entries(PREFIXES) as Array<[ReviewKind, string]>
).sort((a, b) => b[1].length - a[1].length);

/** Buttons that write a verdict onto the decision row. These are the ones a
 *  second moderator must not be able to re-apply. */
const OUTCOME_KINDS = new Set<ReviewKind>([
    "confirm",
    "dismiss",
    "allowTerm",
    "blockDomain",
    "escalate",
]);

const OUTCOME_LABELS = {
    confirmed: "confirmed",
    false_positive: "false positive",
} as const;

const asCategory = (value: unknown): AutomodCategory | null =>
    typeof value === "string" &&
    (AUTOMOD_CATEGORIES as readonly string[]).includes(value)
        ? (value as AutomodCategory)
        : null;

const asAction = (value: unknown): AutomodAction | null =>
    typeof value === "string" &&
    (AUTOMOD_ACTIONS as readonly string[]).includes(value)
        ? (value as AutomodAction)
        : null;

/** The signals column is `Json?`, so it can be anything at all by the time it
 *  comes back. Only the fields this file reads are validated. */
const parseSignals = (value: unknown): DetectorSignal[] => {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is DetectorSignal => {
        if (!entry || typeof entry !== "object") return false;
        const signal = entry as Partial<DetectorSignal>;
        return (
            typeof signal.detector === "string" &&
            typeof signal.family === "string"
        );
    });
};

/**
 * Lexicon terms staff are declaring benign.
 *
 * ONLY the `text` detector is consulted. `scam`, `threat` and `media` also fill
 * `match`, but with a regex fragment or an attachment filename, `allowTerms`
 * compiles into masking patterns applied to message text before deny matching,
 * so feeding it a filename is meaningless and feeding it a regex fragment can
 * blind the lexicon far beyond what the reviewer intended. Child-safety rows
 * are stored with `match` stripped, so this correctly finds nothing there;
 * there is no such thing as allowlisting that category.
 */
const collectMatchedTerms = (signals: DetectorSignal[]): string[] => {
    const terms = new Set<string>();
    for (const signal of signals) {
        if (signal.detector !== "text") continue;
        const term = typeof signal.match === "string" ? signal.match.trim() : "";
        if (term.length) terms.add(term);
    }
    return Array.from(terms);
};

type CollectedDomains = {
    blockable: string[];
    /** Named in the signals but refused, blocking these would be a self-DoS. */
    protected: string[];
};

/**
 * Domains named by the link detector.
 *
 * Two exclusions, both load-bearing:
 *  - `links:invite` carries the invite HOST (`discord.gg`). Domain verdicts are
 *    global, so blocking it would kill every Discord invite in every guild.
 *    Whether invites are allowed is a link-policy setting, not a domain verdict.
 *  - `links:mask` carries "claimed -> actual". The claimed half is the brand
 *    being impersonated, frequently `roblox.com`, so only the destination is
 *    ever taken.
 */
const collectDomains = (signals: DetectorSignal[]): CollectedDomains => {
    const blockable = new Set<string>();
    const guarded = new Set<string>();

    for (const signal of signals) {
        if (signal.detector !== "links") continue;
        if (signal.family === "links:invite") continue;
        if (typeof signal.match !== "string" || !signal.match.length) continue;

        const raw = signal.match.includes("->")
            ? (signal.match.split("->").pop() ?? "")
            : signal.match;
        const domain = normalizeDomainKey(raw);
        // `upsertDomain` rejects dot-less keys anyway; filtering here keeps them
        // out of the "nothing was blocked" count so the reply stays truthful.
        if (!domain.length || !domain.includes(".")) continue;

        if (isSeedAllowed(domain)) guarded.add(domain);
        else blockable.add(domain);
    }

    return { blockable: Array.from(blockable), protected: Array.from(guarded) };
};

/**
 * Why this guild is not enforcing this category *right now*, in one clause.
 *
 * Returns null when it is. A review card can outlive the settings that produced
 * it by the whole 90-day retention window, so Confirm has to ask the live config
 * rather than trusting what the decision row was planned against, see
 * `handleConfirm`. The order is "most likely thing staff just changed" first,
 * because this string only ever exists to explain a refusal.
 */
const enforcementBlockReason = (
    config: GuildAutomodConfig,
    category: AutomodCategory,
    now: number = Date.now(),
): string | null => {
    if (isCategoryEnforced(config, category, now)) return null;
    if (config.mode === "off") {
        return "automod is switched **off** in that server";
    }
    if (config.mode === "shadow") {
        return "that server is back in **shadow** mode";
    }
    if (
        config.enforceAfter &&
        Number.isFinite(Date.parse(config.enforceAfter)) &&
        Date.parse(config.enforceAfter) > now
    ) {
        return `enforcement in that server does not begin until ${config.enforceAfter}`;
    }
    if (
        config.enforceCategories?.length &&
        !config.enforceCategories.includes(category)
    ) {
        return `**${AUTOMOD_CATEGORY_LABELS[category]}** is not one of that server's enforcing categories`;
    }
    return `**${AUTOMOD_CATEGORY_LABELS[category]}** is switched off in that server`;
};

type DecisionRow = NonNullable<Awaited<ReturnType<typeof getDecision>>>;

type RebuiltMessage = {
    input: AutomodMessageInput;
    user: User | null;
};

/**
 * Rebuild the engine's message input from a stored decision.
 *
 * Both `executeAction` and `buildDecisionCard` want an `AutomodMessageInput`,
 * and by the time a human clicks a button the gateway `Message` that produced
 * the decision is long out of memory. Every value below is either stored on the
 * row or read live from Discord, nothing is guessed. Account age comes from the
 * snowflake rather than a user fetch so it is exact even for an uncacheable,
 * already-deleted account.
 *
 * The fields that only matter to *detection* (channel chain, mentions, embeds)
 * are left empty on purpose: detection already happened, and neither consumer
 * reads them.
 */
const rebuildMessageInput = async (
    decision: DecisionRow,
    category: AutomodCategory,
): Promise<RebuiltMessage> => {
    const now = Date.now();

    const guild = container.client.guilds.cache.get(decision.guildId) ?? null;
    const member: GuildMember | null = guild
        ? (guild.members.cache.get(decision.authorId) ??
          (await guild.members.fetch(decision.authorId).catch(() => null)))
        : null;
    const user: User | null =
        member?.user ??
        container.client.users.cache.get(decision.authorId) ??
        (await container.client.users
            .fetch(decision.authorId)
            .catch(() => null));

    const [priorFlagged, priorDecisions] = await Promise.all([
        isPriorFlaggedUser(decision.authorId).catch(() => false),
        countPriorDecisions(
            decision.authorId,
            decision.guildId,
            category,
        ).catch(() => 0),
    ]);

    return {
        user,
        input: {
            messageId: decision.messageId,
            guildId: decision.guildId,
            channelId: decision.channelId,
            channelChain: [decision.channelId],
            channelNsfw: false,
            content: decision.content ?? "",
            authorId: decision.authorId,
            author: {
                userId: decision.authorId,
                accountAgeMs: Math.max(
                    0,
                    now -
                        Number(
                            SnowflakeUtil.timestampFrom(decision.authorId),
                        ),
                ),
                guildTenureMs: member?.joinedTimestamp
                    ? now - member.joinedTimestamp
                    : null,
                roleIds: member ? Array.from(member.roles.cache.keys()) : [],
                priorFlagged,
                priorDecisions,
                // Matches the engine, which also hardcodes false here: staff
                // immunity is decided before evaluation, not read off this flag.
                isStaff: false,
            },
            mentionedUserIds: [],
            mentionsEveryone: false,
            isReply: false,
            // Only the URLs survive on the decision row. `url` is what the
            // executor forwards to the safety ledger and `name` is what the card
            // prints, so the URL fills both; nothing reads the rest.
            attachments: decision.attachments.map((url) => ({
                id: "",
                url,
                proxyUrl: null,
                name: url,
                contentType: null,
                size: 0,
                width: null,
                height: null,
                spoiler: false,
            })),
            embeds: [],
            jumpUrl: decision.jumpUrl ?? null,
        },
    };
};

/**
 * Write the verdict and say whether it landed.
 *
 * `setReviewOutcome` swallows datastore errors and returns null. Reporting
 * "marked as a false positive" over a failed write would quietly poison the one
 * signal the precision dashboard is built on, so every caller checks.
 */
const recordOutcome = async (
    decisionId: string,
    outcome: "confirmed" | "false_positive",
    reviewedById: string,
): Promise<boolean> =>
    Boolean(await setReviewOutcome(decisionId, outcome, reviewedById));

/** Appended when the side effect landed but the ledger write did not. The card
 *  is still closed in that case: a repeatable action is worse than a missing
 *  stat. */
const LEDGER_FAILED_NOTE =
    "The verdict could NOT be written to the decision ledger, this decision will still read as pending in the precision stats.";

/** Rebuild the card's rows with everything disabled, so the next moderator can
 *  see what the card offered without being able to re-fire it. */
const disabledRows = (message: Message) =>
    message.components.flatMap((row) => {
        if (row.type !== ComponentType.ActionRow) return [];
        const buttons = row.components.flatMap((component) =>
            component.type === ComponentType.Button
                ? [ButtonBuilder.from(component.toJSON()).setDisabled(true)]
                : [],
        );
        return buttons.length
            ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)]
            : [];
    });

/**
 * Close the card out.
 *
 * `line` is appended to the first embed as a resolution field; pass null to only
 * disable the buttons (used when the row was already ruled on, so the field is
 * not written twice). Failures are logged, never thrown: the verdict is already
 * in the ledger by this point and losing the interaction over a cosmetic edit
 * would tell the reviewer their click did nothing.
 */
const finaliseCard = async (
    interaction: ButtonInteraction,
    line: string | null,
) => {
    const components = disabledRows(interaction.message);
    const embeds = interaction.message.embeds.map((embed, index) => {
        const builder = EmbedBuilder.from(embed);
        if (index === 0 && line) {
            builder.addFields({ name: "Resolution", value: line });
        }
        return builder;
    });

    try {
        await interaction.message.edit({ embeds, components });
    } catch (error) {
        if (
            !(
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownMessage
            )
        ) {
            console.warn("[automod] failed to resolve review card:", error);
        }
    }
};

export class AutomodReviewHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options,
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        for (const [kind, prefix] of PREFIX_ENTRIES) {
            if (!interaction.customId.startsWith(prefix)) continue;
            const decisionId = interaction.customId.slice(prefix.length);
            if (!decisionId) return this.none();
            return this.some({ kind, decisionId });
        }
        return this.none();
    }

    public async run(
        interaction: ButtonInteraction,
        data: { kind: ReviewKind; decisionId: string },
    ) {
        try {
            await interaction.deferUpdate();
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownInteraction
            ) {
                return;
            }
            throw error;
        }

        const reply = async (content: string) => {
            try {
                await interaction.followUp({
                    content,
                    flags: MessageFlags.Ephemeral,
                });
            } catch (error) {
                if (
                    !(
                        error instanceof DiscordAPIError &&
                        (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                            error.code ===
                                RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
                    )
                ) {
                    throw error;
                }
            }
        };

        // ── Authorization, part 1: on the moderation team at all? ────────────
        // Re-resolved per click, never inferred from the button being visible.
        // The guild scope is where the CLICK happened: inside the staff server
        // (or a department server) `resolveStaffAccessSnapshot` lifts guild
        // scoping itself, because assignments are stored against the guild the
        // moderator was enrolled in, not the server the card was routed to.
        // `memberRoleIds` is deliberately not gathered, the option is
        // documented as ignored and grants nothing.
        //
        // Because scoping IS lifted there, passing this proves only that the
        // actor is enrolled SOMEWHERE, never that they cover the guild the
        // decision belongs to. Part 2 below re-checks that, once the row is
        // loaded and the guild is known. This first pass still earns its place:
        // it keeps a non-staff member of the staff server from learning whether
        // a decision id exists.
        const access = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: interaction.guildId,
        });
        const scope = { guildId: interaction.guildId };
        if (
            !hasDepartment(access, "moderation", scope) &&
            !hasDepartment(access, "administration", scope)
        ) {
            await reply(
                "Only the moderation team can act on automod review cards.",
            );
            return;
        }

        const decision = await getDecision(data.decisionId);
        if (!decision) {
            await finaliseCard(interaction, null);
            await reply(
                `Decision \`${data.decisionId}\` is no longer in the ledger, decisions are swept after the retention window. The buttons on this card have been disabled.`,
            );
            return;
        }

        // ── Authorization, part 2: do they cover THIS decision's guild? ──────
        // Every button below acts on the offending guild, deleting a message
        // there, timing a member out there, editing that guild's allow list,
        // so enrollment has to be resolved against `decision.guildId`, not
        // against the staff server the card happened to be routed to. The
        // snapshot is re-resolved for that guild so the assignment filter and
        // `entryAppliesToGuild` do their normal guild-scoped work; global
        // (guild-less) assignments and superusers still pass, exactly as they
        // do everywhere else. This is the same rule the web route already
        // enforces (src/routes/api/staff/automod/review.ts).
        const decisionAccess = await resolveStaffAccessSnapshot(
            interaction.user.id,
            { guildId: decision.guildId },
        );
        const decisionScope = { guildId: decision.guildId };
        if (
            !hasDepartment(decisionAccess, "moderation", decisionScope) &&
            !hasDepartment(decisionAccess, "administration", decisionScope)
        ) {
            await reply(
                `This decision belongs to a server your staff enrollment does not cover (\`${decision.guildId}\`), so it cannot be actioned from here. Nothing was changed.`,
            );
            return;
        }

        // Two moderators reading the same channel will click the same card. The
        // window between this read and the write below is not locked (the
        // datastore has no conditional update), but it narrows double-action to
        // a genuine same-second race rather than the routine case of a card
        // nobody edited.
        if (OUTCOME_KINDS.has(data.kind) && decision.reviewOutcome) {
            const outcome =
                OUTCOME_LABELS[
                    decision.reviewOutcome as keyof typeof OUTCOME_LABELS
                ] ?? decision.reviewOutcome;
            const when = decision.reviewedAt
                ? ` <t:${Math.floor(new Date(decision.reviewedAt).getTime() / 1000)}:R>`
                : "";
            await finaliseCard(interaction, null);
            await reply(
                `Already ruled on as **${outcome}**${
                    decision.reviewedById ? ` by <@${decision.reviewedById}>` : ""
                }${when}. Nothing was changed.`,
            );
            return;
        }

        const category = asCategory(decision.category);
        if (!category) {
            await reply(
                `This decision is stored under an unknown category (\`${decision.category}\`), so it cannot be actioned from here.`,
            );
            return;
        }

        const signals = parseSignals(decision.signals);
        const actor = `<@${interaction.user.id}>`;

        switch (data.kind) {
            case "confirm":
                await this.handleConfirm(
                    interaction,
                    decision,
                    category,
                    signals,
                    reply,
                    actor,
                );
                return;
            case "dismiss": {
                // Nothing else happens on a dismiss, so a failed write leaves
                // the card open rather than closing it over a lost verdict.
                const recorded = await recordOutcome(
                    decision.id,
                    "false_positive",
                    interaction.user.id,
                );
                if (!recorded) {
                    await reply(
                        "The false-positive verdict could not be written to the ledger. Nothing was recorded and the card is still open, try again.",
                    );
                    return;
                }
                await finaliseCard(
                    interaction,
                    `Dismissed as a false positive by ${actor}.`,
                );
                await reply(
                    "Marked as a false positive. It no longer counts toward this author's repeat offences and it now weighs against this category's precision score.",
                );
                return;
            }
            case "allowTerm":
                await this.handleAllowTerm(
                    interaction,
                    decision,
                    signals,
                    reply,
                    actor,
                );
                return;
            case "blockDomain":
                await this.handleBlockDomain(
                    interaction,
                    decision,
                    category,
                    signals,
                    reply,
                    actor,
                );
                return;
            case "escalate":
                await this.handleEscalate(
                    interaction,
                    decision,
                    category,
                    signals,
                    reply,
                    actor,
                );
                return;
            case "humanBan":
            case "humanKick":
                await this.handleHumanHandoff(
                    data.kind,
                    decision,
                    category,
                    reply,
                );
                return;
        }
    }

    /**
     * Staff agree with the call.
     *
     * A shadow decision watched but did nothing, so confirming it is the moment
     * the planned action is actually applied, with `shadow: false`, which
     * deliberately overrides the guild still being in shadow mode. A human just
     * said this one was right; that outranks the guild-wide "not trusted yet"
     * setting for this decision alone.
     *
     * That override is scoped to a guild that is STILL ENFORCING the category.
     * The live config is re-read on every click: cards survive for the whole
     * retention window, and staff drop a guild back to shadow or off precisely
     * because a rollout is going wrong, a pile of live Confirm buttons that
     * still punish is exactly what that kill switch has to stop.
     *
     * Only rungs at or above `delete` are worth applying. `log` and `flag` have
     * nothing left to do, re-running them would post a duplicate review card
     * and change nothing about the offending message.
     */
    private async handleConfirm(
        interaction: ButtonInteraction,
        decision: DecisionRow,
        category: AutomodCategory,
        signals: DetectorSignal[],
        reply: (content: string) => Promise<void>,
        actor: string,
    ) {
        const planned = asAction(decision.plannedAction) ?? "none";
        const applicable =
            decision.shadow === true &&
            actionRank(planned) >= actionRank("delete");

        if (!applicable) {
            const recorded = await recordOutcome(
                decision.id,
                "confirmed",
                interaction.user.id,
            );
            if (!recorded) {
                await reply(
                    "The verdict could not be written to the ledger. Nothing was recorded and the card is still open, try again.",
                );
                return;
            }
            await finaliseCard(interaction, `Confirmed by ${actor}.`);
            await reply(
                decision.shadow === true
                    ? `Confirmed. The planned action was \`${planned}\`, which has nothing left to apply, so only the verdict was recorded.`
                    : "Confirmed. The action was already applied when the decision was made.",
            );
            return;
        }

        const config = await getAutomodConfig(decision.guildId);

        // The one thing that survives a stopped rollout: a category the product
        // may never leave standing. Its planned action removes the message and
        // hands it to a human, it issues no warning, no infraction and no
        // timeout, so honouring it cannot punish anyone the kill switch was
        // meant to protect, while refusing it would leave child-safety material
        // in a public channel.
        const removalOnly =
            ALWAYS_REMOVE_CATEGORIES.includes(category) &&
            (planned === "delete" || planned === "escalate");
        const blocked = enforcementBlockReason(config, category);

        if (blocked && !removalOnly) {
            await reply(
                `Not applied, ${blocked}, so this card can no longer enforce. Nothing was recorded and the card is still open: re-enable enforcement and confirm again, or handle the message by hand.`,
            );
            return;
        }

        const { input } = await rebuildMessageInput(decision, category);

        const result = await executeAction({
            action: planned,
            plannedAction: planned,
            shadow: false,
            category,
            score: decision.score,
            confidence: decision.confidence,
            signals,
            decisionId: decision.id,
            message: input,
            config,
            timeoutMs: resolveTimeoutMs(
                config,
                category,
                input.author.priorDecisions,
            ),
        });

        // The action has already happened. Whatever the ledger says, this card
        // must close, or the next click re-applies the punishment.
        const recorded = await recordOutcome(
            decision.id,
            "confirmed",
            interaction.user.id,
        );
        await finaliseCard(
            interaction,
            `Confirmed by ${actor}, shadow decision applied as \`${result.executed}\`.${
                recorded ? "" : " (verdict not recorded)"
            }`,
        );

        const notes = [
            `Confirmed. The shadow decision was applied: **${result.executed}**.`,
        ];
        if (blocked) {
            notes.push(
                `Note: ${blocked}. This was applied anyway because **${AUTOMOD_CATEGORY_LABELS[category]}** is always removed and escalated to a human; no warning, infraction or timeout was issued.`,
            );
        }
        if (!recorded) notes.push(LEDGER_FAILED_NOTE);
        if (result.downgradedFrom) {
            notes.push(
                `Downgraded from \`${result.downgradedFrom}\`: ${result.downgradeReason}`,
            );
        }
        if (result.infractionId) {
            notes.push(`Infraction: \`${result.infractionId}\``);
        }
        if (result.errors.length) {
            notes.push(`Problems: ${result.errors.join("; ")}`);
        }
        notes.push(
            "A fresh review card reporting what actually happened has been posted.",
        );
        await reply(notes.join("\n"));
    }

    /** Allow the matched term(s) for this guild and record the false positive. */
    private async handleAllowTerm(
        interaction: ButtonInteraction,
        decision: DecisionRow,
        signals: DetectorSignal[],
        reply: (content: string) => Promise<void>,
        actor: string,
    ) {
        const terms = collectMatchedTerms(signals);
        if (!terms.length) {
            await reply(
                "This decision recorded no lexicon term, so there is nothing to allow. Use **Dismiss** if it is still a false positive.",
            );
            return;
        }

        const config = await getAutomodConfig(decision.guildId);
        const existing = new Set(
            config.allowTerms.map((term) => term.toLowerCase()),
        );
        const added = terms.filter(
            (term) => !existing.has(term.toLowerCase()),
        );

        if (added.length) {
            // `allowTerms` is replaced wholesale by the config merge, so the
            // current list has to be resent with the additions appended.
            const saved = await saveAutomodConfig(
                decision.guildId,
                { allowTerms: [...config.allowTerms, ...added] },
                interaction.user.id,
            );
            // `saveAutomodConfig` swallows write failures and hands back the
            // pre-edit config, and the normalizer caps the list length, so
            // success is verified by reading the result rather than assumed,
            // telling staff a term is allowed when it is not would send them
            // back to the same false positive tomorrow.
            const savedTerms = new Set(
                saved.allowTerms.map((term) => term.toLowerCase()),
            );
            const missing = added.filter(
                (term) => !savedTerms.has(term.toLowerCase()),
            );
            if (missing.length) {
                await reply(
                    `Could not save ${missing
                        .map((term) => `\`${term}\``)
                        .join(", ")} to this guild's allow list (the write failed or the list is full). Nothing was recorded, use **Dismiss** to at least log the false positive.`,
                );
                return;
            }
        }

        // The allow list is already written, so the card closes either way.
        const recorded = await recordOutcome(
            decision.id,
            "false_positive",
            interaction.user.id,
        );
        await finaliseCard(
            interaction,
            `Dismissed by ${actor}; ${added.length || terms.length} term(s) added to the guild allow list.${
                recorded ? "" : " (verdict not recorded)"
            }`,
        );
        await reply(
            [
                added.length
                    ? `Allowed in this guild: ${added
                          .map((term) => `\`${term}\``)
                          .join(", ")}`
                    : "Every matched term was already on this guild's allow list.",
                recorded
                    ? "Recorded as a false positive."
                    : LEDGER_FAILED_NOTE,
            ].join("\n"),
        );
    }

    /**
     * Block every domain the link detector named.
     *
     * Domain verdicts are GLOBAL, the lookup cache is keyed on the domain
     * alone, and `guildId` is stored as provenance only. The guarded-domain
     * filter in `collectDomains` exists precisely because of that.
     */
    private async handleBlockDomain(
        interaction: ButtonInteraction,
        decision: DecisionRow,
        category: AutomodCategory,
        signals: DetectorSignal[],
        reply: (content: string) => Promise<void>,
        actor: string,
    ) {
        const { blockable, protected: guarded } = collectDomains(signals);

        if (!blockable.length) {
            await reply(
                guarded.length
                    ? `The only domains on this decision are on the seed allow list (${guarded
                          .map((domain) => `\`${domain}\``)
                          .join(
                              ", ",
                          )}). Blocking them applies to every guild, so they are refused here.`
                    : "This decision recorded no link signal, so there is no domain to block.",
            );
            return;
        }

        const notes = `Blocked from automod decision ${decision.id} by ${interaction.user.id}`;
        const outcomes = await Promise.all(
            blockable.map((domain) =>
                upsertDomain({
                    domain,
                    verdict: "block",
                    category,
                    notes,
                    createdById: interaction.user.id,
                    guildId: decision.guildId,
                }),
            ),
        );

        const blocked = blockable.filter((_, index) => outcomes[index]);
        const failed = blockable.filter((_, index) => !outcomes[index]);

        if (!blocked.length) {
            await reply(
                `Could not block ${failed
                    .map((domain) => `\`${domain}\``)
                    .join(", ")}. Nothing was recorded.`,
            );
            return;
        }

        // The domains are already blocked, so the card closes either way.
        const recorded = await recordOutcome(
            decision.id,
            "confirmed",
            interaction.user.id,
        );
        await finaliseCard(
            interaction,
            `Confirmed by ${actor}; blocked ${blocked
                .map((domain) => `\`${domain}\``)
                .join(", ")}.${recorded ? "" : " (verdict not recorded)"}`,
        );

        const lines = [
            `Blocked globally: ${blocked
                .map((domain) => `\`${domain}\``)
                .join(", ")}.${
                recorded ? " Recorded as confirmed." : ` ${LEDGER_FAILED_NOTE}`
            }`,
        ];
        if (failed.length) {
            lines.push(
                `Failed to block: ${failed
                    .map((domain) => `\`${domain}\``)
                    .join(", ")}.`,
            );
        }
        if (guarded.length) {
            lines.push(
                `Skipped (seed allow list): ${guarded
                    .map((domain) => `\`${domain}\``)
                    .join(", ")}.`,
            );
        }
        await reply(lines.join("\n"));
    }

    /**
     * Put the case in front of a human.
     *
     * The escalation card is rebuilt rather than copied because that variant is
     * what carries the ban/kick buttons, and `buildDecisionCard` is the only
     * place the id scheme for those is written down. The staff log post happens
     * BEFORE the verdict is recorded: a card that says "escalated" when the
     * escalation never left the building is worse than no card.
     */
    private async handleEscalate(
        interaction: ButtonInteraction,
        decision: DecisionRow,
        category: AutomodCategory,
        signals: DetectorSignal[],
        reply: (content: string) => Promise<void>,
        actor: string,
    ) {
        const { input, user } = await rebuildMessageInput(decision, category);

        const card = buildDecisionCard({
            decisionId: decision.id,
            category,
            score: decision.score,
            confidence: decision.confidence,
            action: asAction(decision.action) ?? "none",
            plannedAction: asAction(decision.plannedAction) ?? "none",
            shadow: decision.shadow === true,
            signals,
            message: input,
            author: user
                ? { tag: user.tag, avatarUrl: user.displayAvatarURL() }
                : null,
            variant: "escalation",
        });

        const sent = await sendStaffLog(
            "moderation",
            {
                // Attribution rides in `content`, not in `downgradeNote`: that
                // field means "the executor could not perform the planned rung"
                // and reusing it here would misreport the decision. Plain text
                // rather than a mention so escalating does not ping the
                // escalator.
                content: `Escalated from the automod review queue by ${interaction.user.tag} (${interaction.user.id}).`,
                embeds: card.embeds,
                components: card.components,
            },
            {
                sourceGuildId: decision.guildId,
                sourceChannelId: decision.channelId,
            },
        );

        if (!sent.delivered) {
            await reply(
                `Could not post the escalation to the moderation log (${
                    sent.reason ?? "unknown"
                }). Nothing was recorded, the card is still open.`,
            );
            return;
        }

        // The escalation card is already in the moderation channel, so this card
        // closes either way, a second escalation would just duplicate it.
        const recorded = await recordOutcome(
            decision.id,
            "confirmed",
            interaction.user.id,
        );
        await finaliseCard(
            interaction,
            `Confirmed and escalated by ${actor}.${
                recorded ? "" : " (verdict not recorded)"
            }`,
        );
        await reply(
            recorded
                ? "Escalated to the moderation log for a human decision, and recorded as confirmed."
                : `Escalated to the moderation log for a human decision. ${LEDGER_FAILED_NOTE}`,
        );
    }

    /**
     * Ban / kick handoff.
     *
     * These are NOT performed here, and the shortfall is deliberate rather than
     * lazy. Both `/ban` and `/kick` gate on `validateModerationAction`, which
     * checks the *clicking moderator's* Discord permissions and role position
     * against the target inside the offending guild, and both then require the
     * confirmation preview (`/ban` refuses outright without a duration chosen
     * there). A button pressed in the staff server supplies none of that: the
     * interaction's guild is the staff server, not the guild the offender is in,
     * so the hierarchy check has nothing to check and the actor may not even be
     * a member there.
     *
     * Reimplementing those checks against a second guild would mean a second,
     * subtly different safety path for the single most destructive action the
     * product has. Handing over the exact command is the honest alternative: run
     * through the real path, the infraction is attributed to whoever ran it.
     */
    private async handleHumanHandoff(
        kind: "humanBan" | "humanKick",
        decision: DecisionRow,
        category: AutomodCategory,
        reply: (content: string) => Promise<void>,
    ) {
        const guild = container.client.guilds.cache.get(decision.guildId);
        const where = guild
            ? `**${guild.name}** (\`${decision.guildId}\`)`
            : `guild \`${decision.guildId}\``;
        const reason = `Automod ${AUTOMOD_CATEGORY_LABELS[category]}, decision ${decision.id}`;
        const invocation =
            kind === "humanBan"
                ? `/ban user:${decision.authorId} length:permanent reason:${reason}`
                : `/kick user:${decision.authorId} reason:${reason}`;

        await reply(
            [
                `Run this in ${where}:`,
                "```",
                invocation,
                "```",
                `${
                    kind === "humanBan" ? "Bans" : "Kicks"
                } are not applied from this button: the command checks *your* permissions and role position against the member inside that server and asks you to confirm, and a button pressed here can do neither. Running it yourself keeps the infraction attributed to you.`,
                decision.jumpUrl
                    ? `Original message: ${decision.jumpUrl}`
                    : `Author: <@${decision.authorId}> (\`${decision.authorId}\`)`,
                "This card is still open, use **Confirm** or **Dismiss** to record the verdict.",
            ].join("\n"),
        );
    }
}
