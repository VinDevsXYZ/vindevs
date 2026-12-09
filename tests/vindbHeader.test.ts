import { describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
    createVindbCollectionFile,
    encodeVindbFile,
} from "../packages/vindb/src/index.ts";
import {
    COLLECTION_HEADER_READ_BYTES,
    extractVindbHeaderNumber,
    extractVindbHeaderString,
    readFileHeaderText,
} from "../src/utils/vindbHeader.ts";

describe("vindbHeader extractors", () => {
    test("reads checksum and recordCount from the header of a large collection file", async () => {
        // Build a collection big enough that the records array would never fit
        // in the header slice, proving the summary is derived without a full
        // parse of the records.
        const records = Array.from({ length: 5000 }, (_, index) => ({
            id: `user_${index}`,
            note: "x".repeat(64),
        }));
        const encoded = encodeVindbFile(
            createVindbCollectionFile({ collection: "UserProfile", records })
        );
        expect(encoded.length).toBeGreaterThan(COLLECTION_HEADER_READ_BYTES);

        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vindb-header-"));
        const filePath = path.join(dir, "UserProfile.vindb");
        await fs.writeFile(filePath, encoded, "utf8");

        try {
            const header = await readFileHeaderText(filePath);
            // The header slice must be bounded, not the whole file.
            expect(header.length).toBeLessThanOrEqual(COLLECTION_HEADER_READ_BYTES);

            expect(extractVindbHeaderNumber(header, "recordCount")).toBe(5000);
            expect(extractVindbHeaderString(header, "checksum")).toMatch(
                /^sha256:[0-9a-f]+$/
            );
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("returns null when a key is absent from the header", () => {
        expect(extractVindbHeaderNumber("{}", "recordCount")).toBeNull();
        expect(extractVindbHeaderString("{}", "checksum")).toBeNull();
    });
});
