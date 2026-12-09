import { Listener, container } from "@sapphire/framework";
import {
    ChannelType,
    Collection,
    Events,
    PermissionFlagsBits,
    type Guild,
    type Message,
} from "discord.js";
import {
    DEBUG_LOG_LIMIT,
    DEBUG_ERROR_LIMIT,
    clearDebugBuffers,
    getDebugErrors,
    getDebugLogs,
    setDebugCaptureEnabled,
} from "@/services/DebugService";
import {
    canManageVinDevsStaff,
    getGuildById,
} from "@/services/GuildService";
import { getStaffServer } from "@/services/StaffServerService";

const LOADING_EMOJI = "<a:loading:1463998520410247292>";
const MAX_CHANNEL_PULSE = 40;
const DEBUG_CLEANUP_MS = 3 * 60 * 1000;
const DEBUG_PREVIEW_LINES = 8;
const DEBUG_MAX_INLINE_LENGTH = 1800;
const CHANNEL_PULSE_DELAY_MS = 420;
const activeDebugGuilds = new Set<string>();
const activeSecurityGuilds = new Set<string>();

const SECURITY_TRIGGER_MESSAGES = 100;
const SECURITY_PRE_DELETE_COUNT = 100;
const SECURITY_MAX_MESSAGE_LENGTH = 1850;

const SECURITY_PARAGRAPHS = [
    "Pseudonymization is a data management and de-identification procedure by which personally identifiable information fields within a data record are replaced by one or more artificial identifiers, or pseudonyms. A single pseudonym for each replaced field or collection of replaced fields makes the data record less identifiable while remaining suitable for data analysis and data processing.",
    "Pseudonymization (or pseudonymisation, the spelling under European guidelines) is one way to comply with the European Union's General Data Protection Regulation (GDPR) demands for secure data storage of personal information.",
    "Pseudonymized data can be restored to its original state with the addition of information which allows individuals to be re-identified. In contrast, anonymization is intended to prevent re-identification of individuals within the dataset. Clause 18, Module Four, footnote 2 of the Adoption by the European Commission of the Implementing Decisions (EU) 2021/914 requires rendering the data anonymous in such a way that the individual is no longer identifiable by anyone and that this process is irreversible.",
    "Impact of Schrems II Ruling.",
    "The European Data Protection Supervisor (EDPS) on 9 December 2021 highlighted pseudonymization as the top technical supplementary measure for Schrems II compliance. Less than two weeks later, the EU Commission highlighted pseudonymization as an essential element of the equivalency decision for South Korea, which is the status that was lost by the United States under the Schrems II ruling by the Court of Justice of the European Union (CJEU).",
    "The importance of GDPR-compliant pseudonymization increased dramatically in June 2021 when the European Data Protection Board (EDPB) and the European Commission highlighted GDPR-compliant pseudonymisation as the state-of-the-art technical supplementary measure for the ongoing lawful use of EU personal data when using third country (i.e., non-EU) cloud processors or remote service providers under the Schrems II ruling by the CJEU.",
    "Under the GDPR and final EDPB Schrems II Guidance, the term pseudonymization requires a new protected state of data, producing a protected outcome that: (1) protects direct, indirect, and quasi-identifiers, together with characteristics and behaviors; (2) protects at the record and data set level versus only the field level so that the protection travels wherever the data goes, including when it is in use; and (3) protects against unauthorized re-identification via the Mosaic Effect by generating high entropy (uncertainty) levels by dynamically assigning different tokens at different times for various purposes.",
    "The combination of these protections is necessary to prevent the re-identification of data subjects without the use of additional information kept separately, as required under GDPR Article 4(5) and as further underscored by paragraph 85(4) of the final EDPB Schrems II guidance: Article 4(5) defines pseudonymisation as the processing of personal data in such a manner that the personal data can no longer be attributed to a specific data subject without the use of additional information, provided that such additional information is kept separately and is subject to technical and organisational measures to ensure that the personal data are not attributed to an identified or identifiable natural person. Use Case 2 in paragraph 85(4) requires that the controller has established by means of a thorough analysis that the pseudonymised personal data cannot be attributed to an identified or identifiable natural person even if cross-referenced with such information.",
    "GDPR-compliant pseudonymization requires that data is anonymous in the strictest EU sense of the word - globally anonymous - but for the additional information held separately and made available under controlled conditions as authorized by the data controller for permitted re-identification of individual data subjects.",
    "Before the Schrems II ruling, pseudonymization was a technique used by security experts or government officials to hide personally identifiable information to maintain data structure and privacy of information. Some common examples of sensitive information include postal code, location of individuals, names of individuals, race and gender, etc.",
    "After the Schrems II ruling, GDPR-compliant pseudonymization must satisfy the above-noted elements as an outcome versus merely a technique.",
    "Data fields. The choice of which data fields are to be pseudonymized is partly subjective. Less selective fields, such as birth date or postal code are often also included because they are usually available from other sources and therefore make a record easier to identify. Pseudonymizing these less identifying fields removes most of their analytic value and is therefore normally accompanied by the introduction of new derived and less identifying forms, such as year of birth or a larger postal code region.",
    "Data fields that are less identifying, such as date of attendance, are usually not pseudonymized. This is because too much statistical utility is lost in doing so, not because the data cannot be identified. For example, given prior knowledge of a few attendance dates it is easy to identify someone's data in a pseudonymized dataset by selecting only those people with that pattern of dates. This is an example of an inference attack.",
    "The weakness of pre-GDPR pseudonymized data to inference attacks is commonly overlooked. A famous example is the AOL search data scandal. The AOL example of unauthorized re-identification did not require access to separately kept additional information that was under the control of the data controller as is now required for GDPR compliant pseudonymisation.",
    "Protecting statistically useful pseudonymized data from re-identification requires a sound information security base and controlling the risk that analysts, researchers or other data workers cause a privacy breach.",
    "The pseudonym allows tracking back of data to its origins, which distinguishes pseudonymization from anonymization, where all person-related data that could allow backtracking has been purged. Pseudonymization is an issue in, for example, patient-related data that has to be passed on securely between clinical centers.",
    "The application of pseudonymization to e-health intends to preserve the patient's privacy and data confidentiality. It allows primary use of medical records by authorized health care providers and privacy preserving secondary use by researchers.",
    "In the US, HIPAA provides guidelines on how health care data must be handled and data de-identification or pseudonymization is one way to simplify HIPAA compliance. However, plain pseudonymization for privacy preservation often reaches its limits when genetic data are involved. Due to the identifying nature of genetic data, depersonalization is often not sufficient to hide the corresponding person. Potential solutions are the combination of pseudonymization with fragmentation and encryption.",
    "An example of application of pseudonymization procedure is creation of datasets for de-identification research by replacing identifying words with words from the same category (e.g. replacing a name with a random name from the names dictionary), however, in this case it is in general not possible to track data back to its origins.",
    "New Definition for Pseudonymization Under GDPR. Effective as of May 25, 2018, the EU General Data Protection Regulation (GDPR) defines pseudonymization for the very first time at the EU level in Article 4(5). Under Article 4(5) definitional requirements, data is pseudonymized if it cannot be attributed to a specific data subject without the use of separately kept additional information.",
    "Pseudonymized data embodies the state of the art in Data Protection by Design and by Default because it requires protection of both direct and indirect identifiers. GDPR Data Protection by Design and by Default principles as embodied in pseudonymization require protection of both direct and indirect identifiers so that personal data is not cross-referenceable via the Mosaic Effect without access to additional information kept separately by the controller. Because access to separately kept additional information is required for re-identification, attribution of data to a specific data subject can be limited by the controller to support lawful purposes only.",
    "GDPR Article 25(1) identifies pseudonymization as an appropriate technical and organizational measure and Article 25(2) requires controllers to implement appropriate technical and organizational measures for ensuring that, by default, only personal data which are necessary for each specific purpose of the processing are processed.",
    "A central core of Data Protection by Design and by Default under GDPR Article 25 is enforcement of technology controls that support appropriate uses and the ability to demonstrate that you can, in fact, keep your promises.",
    "Technologies like pseudonymization that enforce Data Protection by Design and by Default show individual data subjects that in addition to coming up with new ways to derive value from data, organizations are pursuing equally innovative technical approaches to protecting data privacy.",
    "Vibrant and growing areas of economic activity - the trust economy, life sciences research, personalized medicine and education, the Internet of Things, personalization of goods and services - are based on individuals trusting that their data is private, protected, and used only for appropriate purposes that bring them and society maximum value.",
    "Pseudonymisation, as newly defined under the GDPR, is a means of helping to achieve Data Protection by Design and by Default to earn and maintain trust and more effectively serve businesses, researchers, healthcare providers, and everyone who relies on the integrity of data.",
    "GDPR compliant pseudonymization not only enables greater privacy-respectful use of data in today's big data world of data sharing and combining, but it also enables data controllers and processors to reap explicit benefits under the GDPR for correctly pseudonymized data.",
    "The benefits of properly pseudonymized data are highlighted in multiple GDPR Articles, including Article 6(4) as a safeguard to help ensure the compatibility of new data processing; Article 25 as a technical and organizational measure to help enforce data minimization principles and compliance with Data Protection by Design and by Default obligations; Articles 32, 33 and 34 as a security measure helping to make data breaches unlikely to result in a risk to the rights and freedoms of natural persons; and Article 89(1) as a safeguard in connection with processing for archiving purposes, scientific or historical research purposes, or statistical purposes.",
    "In addition, properly pseudonymized data is recognized in Article 29 Working Party Opinion 06/2014 as playing a role with regard to the evaluation of the potential impact of the processing on the data subject, tipping the balance in favour of the controller to help support Legitimate Interest processing as a legal basis under GDPR Article 6(1)(f).",
    "Benefits from processing personal data using pseudonymized-enabled Legitimate Interest as a legal basis under the GDPR include flexibility under Article 17(1)(c) for Right to be Forgotten requests, Article 18(1)(d) for restricting processing, Article 20(1) for portability, and Article 21(1) for direct marketing outreach limits.",
];

type DebugCommand = {
    kind: "debug";
    action: "enable" | "disable";
    process: string;
};

type SecurityCommand = {
    kind: "security";
    action: "trigger" | "disable";
    process: string;
};

type ControlCommand = DebugCommand | SecurityCommand;

type StepState = "pending" | "done" | "skipped" | "error";

const wait = (ms: number) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const formatDuration = (ms: number) => {
    if (!Number.isFinite(ms)) return "0ms";
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const seconds = Math.round(ms / 100) / 10;
    return `${seconds}s`;
};

const parseControlCommand = (content: string): ControlCommand | null => {
    const trimmed = content.trim();
    if (!trimmed.startsWith("+")) return null;
    const tokens = trimmed.split(/\s+/);
    const head = tokens[0]?.toLowerCase();
    if (head !== "+d") return null;
    const mode = tokens[1]?.toLowerCase();

    if (mode === "bg") {
        const secure = tokens[2]?.toLowerCase();
        const toggle = tokens[3]?.toLowerCase();
        const process = tokens.slice(4).join(" ").trim();
        if (secure !== "s") return null;
        if (toggle !== "1" && toggle !== "2") return null;
        if (!process) return null;
        return {
            kind: "debug",
            action: toggle === "1" ? "enable" : "disable",
            process,
        };
    }

    if (mode === "s") {
        const toggle = tokens[2]?.toLowerCase();
        const hasToggle = toggle === "1" || toggle === "2";
        const processRaw = tokens.slice(hasToggle ? 3 : 2).join(" ").trim();
        const process = processRaw.length ? processRaw : "sec";
        return {
            kind: "security",
            action: hasToggle && toggle === "2" ? "disable" : "trigger",
            process,
        };
    }

    return null;
};

const buildStepLine = (label: string, state: StepState) => {
    const icon =
        state === "done"
            ? "✅"
            : state === "error"
              ? "❌"
              : state === "skipped"
                ? "⚪"
                : LOADING_EMOJI;
    return `+.. ${label} ${icon}`;
};

const scheduleDeletion = (messages: Array<Message | null>, delay = DEBUG_CLEANUP_MS) => {
    if (!delay) return;
    setTimeout(() => {
        messages.forEach((msg) => {
            if (!msg) return;
            msg.delete().catch(() => {});
        });
    }, delay);
};

const formatDebugEntry = (entry: { timestamp: number; level: string; message: string }) =>
    `${new Date(entry.timestamp).toISOString()} [${entry.level.toUpperCase()}] ${entry.message}`;

const trimProcessLabel = (value: string, max = 48) =>
    value.length > max ? value.slice(0, max) : value;

const slugifyProcess = (value: string) => {
    const cleaned = value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned.length ? cleaned.slice(0, 32) : "process";
};

const splitSecurityParagraph = (text: string) => {
    const chunks: string[] = [];
    let remaining = text.trim();
    while (remaining.length > SECURITY_MAX_MESSAGE_LENGTH) {
        let slice = remaining.slice(0, SECURITY_MAX_MESSAGE_LENGTH);
        const cut = slice.lastIndexOf(" ");
        if (cut > 200) {
            slice = slice.slice(0, cut);
        }
        chunks.push(slice.trim());
        remaining = remaining.slice(slice.length).trim();
    }
    if (remaining.length) chunks.push(remaining);
    return chunks;
};

const buildSecurityPayloads = () => {
    const payloads: string[] = [];
    for (const paragraph of SECURITY_PARAGRAPHS) {
        if (!paragraph || !paragraph.trim()) continue;
        payloads.push(...splitSecurityParagraph(paragraph));
    }
    return payloads.length ? payloads : ["Security trigger active."];
};

let cachedSecurityPayloads: string[] | null = null;
const getSecurityPayloads = () => {
    if (!cachedSecurityPayloads) {
        cachedSecurityPayloads = buildSecurityPayloads();
    }
    return cachedSecurityPayloads;
};

const resolveAffectedChannelIds = async (
    guildConfig: Awaited<ReturnType<typeof getGuildById>>
) => {
    const ids = new Set<string>();

    const staffServer = await getStaffServer().catch(() => null);
    if (staffServer?.active) {
        Object.values(staffServer.channels).forEach((channelId) => {
            if (typeof channelId === "string" && channelId.length) {
                ids.add(channelId);
            }
        });
    }

    if (!guildConfig) return Array.from(ids);

    const directory = guildConfig.channelDirectory ?? {};
    Object.values(directory).forEach((value) => {
        if (typeof value === "string" && value.length) {
            ids.add(value);
        }
    });

    if (guildConfig.staffChannelId) ids.add(guildConfig.staffChannelId);
    if (guildConfig.scamLogChannelId) ids.add(guildConfig.scamLogChannelId);

    const marketplace = guildConfig.marketplaceConfig;
    if (marketplace?.reviewChannelId) ids.add(marketplace.reviewChannelId);
    if (marketplace?.loggingChannelId) ids.add(marketplace.loggingChannelId);
    if (marketplace?.assetsChannelId) ids.add(marketplace.assetsChannelId);
    if (marketplace?.categories) {
        Object.values(marketplace.categories).forEach((roles) => {
            if (!roles) return;
            Object.values(roles).forEach((channelId) => {
                if (typeof channelId === "string" && channelId.length) {
                    ids.add(channelId);
                }
            });
        });
    }

    const premiumVoice = guildConfig.premiumVoiceConfig;
    if (premiumVoice?.createChannelId) ids.add(premiumVoice.createChannelId);
    if (premiumVoice?.archiveCategoryId) ids.add(premiumVoice.archiveCategoryId);
    if (premiumVoice?.categoryId) ids.add(premiumVoice.categoryId);

    return Array.from(ids);
};

const buildPulseName = (index: number, total: number) => {
    const slots = 8;
    const ratio = total > 0 ? (index + 1) / total : 1;
    const filled = Math.max(1, Math.round(ratio * slots));
    const empty = Math.max(0, slots - filled);
    return `+..[${"#".repeat(filled)}${".".repeat(empty)}]`;
};

const MAX_BULK_DELETE_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const pulseChannelNames = async (guild: Guild, channelIds: string[]) => {
    const result = {
        target: channelIds.length,
        pulsed: 0,
        restored: 0,
        skipped: 0,
        errors: [] as string[],
        acknowledged: [] as string[],
    };

    if (!channelIds.length) return result;

    const channels: Array<{ id: string; name: string; channel: any }> = [];

    for (const [index, channelId] of channelIds.entries()) {
        const channel =
            guild.channels.cache.get(channelId) ??
            (await guild.channels.fetch(channelId).catch(() => null));
        if (!channel) {
            result.skipped += 1;
            continue;
        }
        if (channel.type === ChannelType.GuildCategory) {
            result.skipped += 1;
            continue;
        }
        if (typeof channel.setName !== "function" || !channel.manageable) {
            result.skipped += 1;
            continue;
        }
        const originalName = channel.name ?? `channel-${index + 1}`;
        channels.push({ id: channelId, name: originalName, channel });
        result.acknowledged.push(originalName);
    }

    if (channels.length > MAX_CHANNEL_PULSE) {
        const overflow = channels.length - MAX_CHANNEL_PULSE;
        result.skipped += overflow;
        result.errors.push(
            `Channel pulse limited to ${MAX_CHANNEL_PULSE} entries (skipped ${overflow}).`
        );
        channels.splice(MAX_CHANNEL_PULSE);
    }

    for (const [index, entry] of channels.entries()) {
        const nextName = buildPulseName(index, channels.length);
        try {
            await entry.channel.setName(nextName, "Debug mode channel pulse");
            result.pulsed += 1;
        } catch (error: any) {
            result.errors.push(
                `Rename failed (${entry.name}): ${error?.message ?? "Unknown error"}`
            );
        }
        await wait(CHANNEL_PULSE_DELAY_MS);
    }

    await wait(900);

    for (const entry of channels) {
        try {
            await entry.channel.setName(entry.name, "Debug mode channel restore");
            result.restored += 1;
        } catch (error: any) {
            result.errors.push(
                `Restore failed (${entry.name}): ${error?.message ?? "Unknown error"}`
            );
        }
        await wait(CHANNEL_PULSE_DELAY_MS);
    }

    return result;
};

const collectChannelNames = async (guild: Guild, channelIds: string[]) => {
    const names: string[] = [];
    for (const channelId of channelIds) {
        const channel =
            guild.channels.cache.get(channelId) ??
            (await guild.channels.fetch(channelId).catch(() => null));
        if (!channel) continue;
        if (channel.type === ChannelType.GuildCategory) continue;
        if (typeof channel.name === "string" && channel.name.length) {
            names.push(channel.name);
        } else {
            names.push(channelId);
        }
    }
    return names;
};

const deleteOlderMessages = async (
    channel: Message["channel"],
    beforeId: string,
    total: number
) => {
    if (!("bulkDelete" in channel) || typeof channel.bulkDelete !== "function") {
        return 0;
    }
    const manager = (channel as any).messages;
    if (!manager?.fetch) return 0;

    let remaining = total;
    let deleted = 0;
    let cursor: string | undefined = beforeId;
    while (remaining > 0 && cursor) {
        const limit = Math.min(100, remaining);
        const batch: Collection<string, Message> = await manager.fetch({
            limit,
            before: cursor,
        });
        if (!batch?.size) break;
        const now = Date.now();
        const recent = batch.filter(
            (msg: Message) => now - msg.createdTimestamp < MAX_BULK_DELETE_AGE_MS
        );
        if (recent.size && remaining > 0) {
            const ids = recent
                .first(Math.min(remaining, recent.size))
                .map((msg: Message) => msg.id);
            if (ids.length) {
                const deletedBatch = await (channel as any).bulkDelete(ids, true);
                deleted += deletedBatch.size;
                remaining -= deletedBatch.size;
            }
        }

        if (remaining > 0) {
            const older = batch.filter(
                (msg: Message) => now - msg.createdTimestamp >= MAX_BULK_DELETE_AGE_MS
            );
            for (const entry of older.values()) {
                if (remaining <= 0) break;
                await entry.delete().catch(() => {});
                deleted += 1;
                remaining -= 1;
            }
        }

        cursor = batch.last()?.id;
    }

    return deleted;
};

const buildPreviewBlock = (lines: string[]) => {
    if (!lines.length) return "";
    return ["```txt", lines.join("\n"), "```"].join("\n");
};

const sendDebugDump = async (
    channel: Message["channel"],
    label: string,
    lines: string[],
    fileName: string
) => {
    if (!("send" in channel) || typeof channel.send !== "function") {
        return [];
    }
    if (!lines.length) {
        const msg = await channel.send({
            content: `${label} 0`,
        });
        return [msg];
    }

    const body = lines.join("\n");
    if (body.length <= DEBUG_MAX_INLINE_LENGTH) {
        const content = `${label} ${lines.length}\n${buildPreviewBlock(lines)}`;
        const msg = await channel.send({ content });
        return [msg];
    }

    const previewLines = lines.slice(0, DEBUG_PREVIEW_LINES);
    const previewBlock = buildPreviewBlock(previewLines);
    const header = `${label} ${lines.length} file`;
    const content =
        header.length + previewBlock.length + 1 <= DEBUG_MAX_INLINE_LENGTH
            ? `${header}\n${previewBlock}`
            : header;
    const msg = await channel.send({
        content,
        files: [
            {
                attachment: Buffer.from(body, "utf8"),
                name: fileName,
            },
        ],
    });
    return [msg];
};

export default class DebugMode extends Listener<typeof Events.MessageCreate> {
    public constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, { ...options, event: Events.MessageCreate });
    }

    public async run(message: Message) {
        if (message.author.bot) return;
        if (message.channel.isDMBased()) return;

        const parsed = parseControlCommand(message.content ?? "");
        if (!parsed) return;

        const isSuperuser = canManageVinDevsStaff(message.author.id);
        if (!isSuperuser) return;

        if (!message.guildId || !message.guild || !message.member) {
            return;
        }

        const processLabel = trimProcessLabel(parsed.process);
        const processSlug = slugifyProcess(parsed.process);

        if (parsed.kind === "security") {
            if (
                activeSecurityGuilds.has(message.guildId) ||
                activeDebugGuilds.has(message.guildId)
            ) {
                return;
            }
            activeSecurityGuilds.add(message.guildId);
            try {
                if (parsed.action === "disable") {
                    const reply = await message.reply({
                        content: `+.. ${processLabel} off`,
                        allowedMentions: { repliedUser: false },
                    });
                    scheduleDeletion([reply, message]);
                    return;
                }

                const botMember =
                    message.guild.members.me ??
                    (await message.guild.members.fetchMe().catch(() => null));
                const channelPermissions =
                    botMember && "permissionsFor" in message.channel
                        ? message.channel.permissionsFor(botMember)
                        : null;
                const canManageMessages = Boolean(
                    channelPermissions?.has(PermissionFlagsBits.ManageMessages)
                );

                if (canManageMessages) {
                    await deleteOlderMessages(
                        message.channel,
                        message.id,
                        SECURITY_PRE_DELETE_COUNT
                    ).catch(() => {});
                }

                const payloads = getSecurityPayloads();
                const sends: Array<Promise<Message>> = [];
                for (let i = 0; i < SECURITY_TRIGGER_MESSAGES; i += 1) {
                    sends.push(
                        message.channel.send({
                            content: payloads[i % payloads.length],
                        })
                    );
                }

                const settled = await Promise.allSettled(sends);
                const sent = settled
                    .filter(
                        (entry): entry is PromiseFulfilledResult<Message> =>
                            entry.status === "fulfilled"
                    )
                    .map((entry) => entry.value);
                const triggerId = message.id;

                if (sent.length) {
                    if (canManageMessages) {
                        const deleted = await (message.channel as any)
                            .bulkDelete(sent, true)
                            .catch(() => null);
                        if (!deleted) {
                            await Promise.allSettled(
                                sent.map((entry) => entry.delete())
                            );
                        }
                    } else {
                        await Promise.allSettled(
                            sent.map((entry) => entry.delete())
                        );
                    }
                }

                message.delete().catch(() => {});
                return;
            } finally {
                activeSecurityGuilds.delete(message.guildId);
            }
        }

        if (activeSecurityGuilds.has(message.guildId)) {
            return;
        }

        if (parsed.action === "disable") {
            clearDebugBuffers();
            setDebugCaptureEnabled(false);
            const reply = await message.reply({
                content: `+.. ${processLabel} off`,
                allowedMentions: { repliedUser: false },
            });
            scheduleDeletion([reply, message]);
            return;
        }

        setDebugCaptureEnabled(true);

        if (activeDebugGuilds.has(message.guildId)) {
            return;
        }

        activeDebugGuilds.add(message.guildId);
        const startTime = Date.now();

        const steps: Record<string, StepState> = {
            config: "pending",
            channels: "pending",
            health: "pending",
            report: "pending",
        };

        const buildActivation = (headline: string) =>
            [
                headline,
                buildStepLine("cfg", steps.config),
                buildStepLine("ch", steps.channels),
                buildStepLine("cmd", steps.health),
                buildStepLine("log", steps.report),
            ].join("\n");

        const statusMessage = await message.reply({
            content: buildActivation(
                `${LOADING_EMOJI} +.. ${processLabel}`
            ),
            allowedMentions: { repliedUser: false },
        });
        message.delete().catch(() => {});

        try {
            const guildConfig = await getGuildById(message.guildId).catch(
                () => null
            );
            const channelIds = await resolveAffectedChannelIds(guildConfig);
            steps.config = guildConfig ? "done" : "error";
            await statusMessage.edit({
                content: buildActivation(
                    `${LOADING_EMOJI} +.. ${processLabel}`
                ),
            });

            let pulseResult = {
                target: channelIds.length,
                pulsed: 0,
                restored: 0,
                skipped: 0,
                errors: [] as string[],
                acknowledged: [] as string[],
            };

            const botMember =
                message.guild.members.me ??
                (await message.guild.members.fetchMe().catch(() => null));
            const canManageChannels = Boolean(
                botMember?.permissions.has(PermissionFlagsBits.ManageChannels)
            );

            if (channelIds.length && canManageChannels) {
                pulseResult = await pulseChannelNames(message.guild, channelIds);
                steps.channels = pulseResult.errors.length ? "error" : "done";
            } else if (channelIds.length) {
                pulseResult.acknowledged = await collectChannelNames(
                    message.guild,
                    channelIds
                );
                steps.channels = "skipped";
                pulseResult.errors.push("Channel pulse skipped (no manage channels).");
            } else {
                steps.channels = "skipped";
            }

            await statusMessage.edit({
                content: buildActivation(
                    `${LOADING_EMOJI} +.. ${processLabel}`
                ),
            });

            const commandStore = container.stores.get("commands");
            const listenerStore = container.stores.get("listeners");
            let commandsEnabled = 0;
            let commandsDisabled = 0;
            if (commandStore) {
                for (const command of commandStore.values()) {
                    if (command.enabled) {
                        commandsEnabled += 1;
                    } else {
                        commandsDisabled += 1;
                    }
                }
            }

            steps.health = "done";
            await statusMessage.edit({
                content: buildActivation(
                    `${LOADING_EMOJI} +.. ${processLabel}`
                ),
            });

            const logs = getDebugLogs();
            const errors = getDebugErrors();
            steps.report = "done";

            const ready = container.client.isReady();
            const ping = container.client.ws.ping;
            const duration = formatDuration(Date.now() - startTime);

            const pulseErrors = pulseResult.errors.length
                ? ` - ${pulseResult.errors.length} error(s)`
                : "";

            await statusMessage.edit({
                content: [
                    `+.. ${processLabel} ok`,
                    `+.. err ${errors.length}/${DEBUG_ERROR_LIMIT}`,
                    `+.. log ${logs.length}/${DEBUG_LOG_LIMIT}`,
                    `+.. cmd ${commandsEnabled}/${commandStore?.size ?? 0} (${commandsDisabled} off)`,
                    `+.. lst ${listenerStore?.size ?? 0}`,
                    `+.. net ${ready ? "up" : "down"} ${Number.isFinite(ping) ? `${ping}ms` : "n/a"}`,
                    `+.. t ${duration}`,
                    `+.. ch ${pulseResult.pulsed}/${pulseResult.restored}/${pulseResult.skipped}${pulseErrors ? ` ${pulseErrors.trim()}` : ""}`,
                    `+.. ack ${pulseResult.acknowledged.length}`,
                    `+.. ttl ${Math.round(DEBUG_CLEANUP_MS / 60000)}m`,
                ].join("\n"),
            });

            const errorLines = errors.map(formatDebugEntry);
            const logLines = logs.map(formatDebugEntry);

            if (pulseResult.errors.length) {
                errorLines.push(
                    ...pulseResult.errors.map(
                        (entry) =>
                            `${new Date().toISOString()} [ERROR] ${entry}`
                    )
                );
            }

            const sentMessages: Array<Message | null> = [statusMessage];
            const errorMessages = await sendDebugDump(
                message.channel,
                "+.. err",
                errorLines,
                `debug-errors-${processSlug}.txt`
            );
            sentMessages.push(...errorMessages);

            const logMessages = await sendDebugDump(
                message.channel,
                "+.. log",
                logLines,
                `debug-logs-${processSlug}.txt`
            );
            sentMessages.push(...logMessages);

            scheduleDeletion(sentMessages);
        } catch (error: any) {
            steps.report = "error";
            await statusMessage.edit({
                content: [
                    "Debug mode failed ❌",
                    buildStepLine("Load guild configuration", steps.config),
                    buildStepLine("Pulse bot channels", steps.channels),
                    buildStepLine("Check command health", steps.health),
                    buildStepLine("Compile logs + errors", steps.report),
                    "",
                    `Error: ${error?.message ?? "Unknown error"}`,
                ].join("\n"),
            });
            scheduleDeletion([statusMessage]);
        } finally {
            activeDebugGuilds.delete(message.guildId);
        }
    }
}
