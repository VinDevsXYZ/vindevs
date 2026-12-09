import { describe, expect, test } from "bun:test";
import {
    buildGuildInitials,
    formatGuildMemberCount,
    resolveGuildMemberCount,
} from "../src/utils/guildPresentation";

describe("guild presentation", () => {
    test("formats member counts with Discord-style compact precision", () => {
        expect(formatGuildMemberCount(31_199)).toBe("31.2K");
        expect(formatGuildMemberCount(3_581)).toBe("3.58K");
        expect(formatGuildMemberCount(717)).toBe("717");
    });

    test("uses the first valid live or fallback count", () => {
        expect(resolveGuildMemberCount(undefined, 0, "23315", 12)).toBe(23_315);
        expect(resolveGuildMemberCount(undefined, null, 0)).toBeNull();
    });

    test("builds short server icon fallbacks", () => {
        expect(buildGuildInitials("Shark Tank")).toBe("ST");
        expect(buildGuildInitials("VinDevs")).toBe("V");
        expect(buildGuildInitials("VinDevs (Local Test)")).toBe("VL");
        expect(buildGuildInitials("")).toBe("G");
    });
});
