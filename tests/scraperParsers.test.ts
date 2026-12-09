import { describe, expect, test } from "bun:test";
import { parseDynoModlog } from "../src/services/InfractionService/Infractions/modules/ParseDynoModlog";
import { parseTicketToolTranscript } from "../src/services/TicketTranscriptService";
import { extractHistoricalVerificationRecord } from "../src/services/VerificationLogService";

const makeRoverMessage = (fields: Array<{ name: string; value: string }>) =>
    ({
        content: "",
        embeds: [{ author: { name: "User updated" }, title: null, fields }],
    }) as any;

// Builds a minimal object with the shape parseDynoModlog reads off a Message.
const makeDynoMessage = (
    embed: Record<string, unknown>,
    createdTimestamp = Date.parse("2026-10-07T02:09:00.000Z"),
) =>
    ({
        id: "msg-" + Math.round(createdTimestamp),
        content: "",
        createdTimestamp,
        embeds: [embed],
    }) as any;

describe("parseDynoModlog", () => {
    test("parses a Warn case (recipient from footer, moderator handle preserved)", () => {
        const parsed = parseDynoModlog(
            makeDynoMessage({
                author: { name: "Case 12197 | Warn | steadvb" },
                title: null,
                fields: [
                    { name: "User", value: "<@990000000000000100>" },
                    { name: "Moderator", value: "@Stunny | UTC +3" },
                    {
                        name: "Reason",
                        value: "Misuse of channels. Second offense.",
                    },
                ],
                footer: { text: "ID: 990000000000000100" },
                timestamp: "2026-10-07T02:09:00.000Z",
            }),
        );
        expect(parsed).not.toBeNull();
        expect(parsed!.caseNumber).toBe("12197");
        expect(parsed!.infractionType).toBe("WARN");
        expect(parsed!.recipientId).toBe("990000000000000100");
        expect(parsed!.moderatorId).toBeNull();
        expect(parsed!.moderatorLabel).toBe("Stunny | UTC +3");
        expect(parsed!.reason).toBe("Misuse of channels. Second offense.");
        expect(parsed!.durationMs).toBeNull();
        expect(parsed!.isReversal).toBe(false);
    });

    test("parses a Mute case with a length into an end timestamp", () => {
        const issued = Date.parse("2026-10-07T02:09:00.000Z");
        const parsed = parseDynoModlog(
            makeDynoMessage(
                {
                    author: { name: "Case 12198 | Mute | steadvb" },
                    fields: [
                        { name: "User", value: "<@990000000000000100>" },
                        { name: "Moderator", value: "@Stunny | UTC +3" },
                        { name: "Length", value: "30 minutes" },
                        {
                            name: "Reason",
                            value: "Warning threshold reached (3 warnings)",
                        },
                    ],
                    footer: { text: "ID: 990000000000000100" },
                    timestamp: "2026-10-07T02:09:00.000Z",
                },
                issued,
            ),
        );
        expect(parsed!.infractionType).toBe("MUTE");
        expect(parsed!.durationMs).toBe(30 * 60 * 1000);
        expect(parsed!.issuedTimestampMs).toBe(issued);
    });

    test("parses a Softban and takes the recipient id from the footer when the User field is a plain handle", () => {
        const parsed = parseDynoModlog(
            makeDynoMessage({
                author: { name: "Case 12199 | Softban | tce829_99334" },
                fields: [
                    { name: "User", value: "@TCE" },
                    {
                        name: "Moderator",
                        value: "@Pablo security333. | GMT+5.5",
                    },
                    {
                        name: "Reason",
                        value: "Comprised account. You may join when you regain access",
                    },
                ],
                footer: { text: "ID: 990000000000000101" },
                timestamp: "2026-10-11T20:24:00.000Z",
            }),
        );
        expect(parsed!.infractionType).toBe("SOFTBAN");
        expect(parsed!.recipientId).toBe("990000000000000101");
        expect(parsed!.moderatorLabel).toBe("Pablo security333. | GMT+5.5");
    });

    test("flags Unban as a reversal (no stored infraction type)", () => {
        const parsed = parseDynoModlog(
            makeDynoMessage({
                author: { name: "Case 12201 | Unban | someone" },
                fields: [
                    { name: "User", value: "<@111111111111111111>" },
                    { name: "Moderator", value: "@Mod" },
                ],
                footer: { text: "ID: 111111111111111111" },
                timestamp: "2026-10-12T00:00:00.000Z",
            }),
        );
        expect(parsed!.isReversal).toBe(true);
        expect(parsed!.infractionType).toBeNull();
    });

    test("returns null for a non-modlog embed", () => {
        expect(
            parseDynoModlog(
                makeDynoMessage({
                    title: "Welcome!",
                    fields: [{ name: "Info", value: "hello" }],
                }),
            ),
        ).toBeNull();
    });
});

describe("parseTicketToolTranscript", () => {
    // Synthetic headers and participant data exercise the real export format.
    const channelB64 = Buffer.from(
        JSON.stringify({ name: "closed-0683", id: "990000000000000011" }),
    ).toString("base64");
    const serverB64 = Buffer.from(
        JSON.stringify({
            name: "Fixture Server",
            id: "990000000000000010",
            icon: null,
        }),
    ).toString("base64");

    const messages = [
        {
            content: "<@990000000000000013> Welcome.",
            user_id: "990000000000000012",
            bot: true,
            username: "Fixture Bot",
            tag: "4843",
            avatar: null,
            id: "990000000000000107",
            created: 1783858063132,
            edited: null,
        },
        {
            content: "How can I post a message?",
            user_id: "990000000000000013",
            bot: false,
            username: "fixture-alex",
            tag: "0",
            avatar: null,
            id: "990000000000000108",
            created: 1783858102863,
            edited: null,
        },
        {
            content: "Hello, I'll be your support staff for today!",
            user_id: "990000000000000014",
            bot: false,
            username: "fixture-taylor",
            tag: "0",
            avatar: null,
            id: "990000000000000110",
            created: 1783859117111,
            edited: null,
        },
        {
            embeds: [
                {
                    description: "Ticket Closed by <@990000000000000014>",
                    color: "#fbfe32",
                    fields: [],
                },
            ],
            user_id: "990000000000000012",
            bot: true,
            username: "Fixture Bot",
            tag: "4843",
            id: "990000000000000111",
            created: 1783870021267,
            edited: null,
        },
    ];
    const messagesB64 = Buffer.from(JSON.stringify(messages), "utf-8").toString(
        "base64",
    );

    const transcript = `<Server-Info>
    Server: Fixture Server (990000000000000010)
    Channel: closed-0683 (990000000000000011)
    Messages: 4

<User-Info>
    4 - Fixture Bot#4843 (990000000000000012)
    3 - fixture-alex#0 (990000000000000013)
    2 - fixture-taylor#0 (990000000000000014)

<Base-Transcript>
    <script>let channel = "${channelB64}";let server = "${serverB64}";let messages = "${messagesB64}";window.Convert(messages, channel, server)</script>`;

    test("decodes channel + server headers exactly", () => {
        const parsed = parseTicketToolTranscript(transcript);
        expect(parsed).not.toBeNull();
        expect(parsed!.channel).toEqual({
            name: "closed-0683",
            id: "990000000000000011",
        });
        expect(parsed!.server.name).toBe("Fixture Server");
        expect(parsed!.server.id).toBe("990000000000000010");
    });

    test("decodes all messages", () => {
        const parsed = parseTicketToolTranscript(transcript);
        expect(parsed!.messages).toHaveLength(4);
        expect(parsed!.messages[1].username).toBe("fixture-alex");
        expect(parsed!.messages[1].bot).toBe(false);
    });

    test("parses the User-Info participant roster", () => {
        const parsed = parseTicketToolTranscript(transcript);
        const ids = parsed!.participants.map((p) => p.discordId);
        expect(ids).toContain("990000000000000012");
        expect(ids).toContain("990000000000000013");
        expect(ids).toContain("990000000000000014");
        const participant = parsed!.participants.find(
            (p) => p.discordId === "990000000000000013",
        );
        expect(participant?.username).toBe("fixture-alex");
        expect(participant?.discriminator).toBeNull(); // "#0" -> new username system
    });

    test("returns null for junk input", () => {
        expect(parseTicketToolTranscript("not a transcript")).toBeNull();
        expect(parseTicketToolTranscript("")).toBeNull();
    });
});

describe("extractHistoricalVerificationRecord (RoVer)", () => {
    test("extracts a verified RoVer link (bare id form)", () => {
        const record = extractHistoricalVerificationRecord(
            makeRoverMessage([
                {
                    name: "Discord user",
                    value: "990000000000000112 / KITT CHAD (kittchad)",
                },
                {
                    name: "Roblox user",
                    value: "126843755 / builderman (builderman)",
                },
            ]),
        );
        expect(record).not.toBeNull();
        expect(record!.discordId).toBe("990000000000000112");
        expect(record!.robloxId).toBe("126843755");
        expect(record!.robloxUsername).toBe("builderman");
    });

    test("prefers the profile-URL id over stray numbers", () => {
        const record = extractHistoricalVerificationRecord(
            makeRoverMessage([
                { name: "Discord user", value: "990000000000000113 / koszan" },
                {
                    name: "Roblox user",
                    value: "[builderman](https://www.roblox.com/users/156/profile)",
                },
            ]),
        );
        expect(record!.robloxId).toBe("156");
    });

    test("skips unverified / em-dash Roblox fields", () => {
        expect(
            extractHistoricalVerificationRecord(
                makeRoverMessage([
                    {
                        name: "Discord user",
                        value: "990000000000000113 / koszan",
                    },
                    { name: "Roblox user", value: "not verified" },
                ]),
            ),
        ).toBeNull();
        expect(
            extractHistoricalVerificationRecord(
                makeRoverMessage([
                    {
                        name: "Discord user",
                        value: "990000000000000114 / Louh (ermiterikudo)",
                    },
                    { name: "Roblox user", value: "—" },
                ]),
            ),
        ).toBeNull();
    });
});
