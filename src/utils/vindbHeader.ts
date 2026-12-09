import { promises as fs } from "node:fs";

// VinDB collection files are encoded with alphabetically-sorted keys (see
// `stableValue` in packages/vindb), so the envelope `checksum` is always the
// first key and the payload `recordCount` always precedes the large `records`
// array. That lets us read an exact collection summary from a small header
// slice instead of parsing the entire (potentially 75MB+) file just to list it
// on the dashboard overview.
export const COLLECTION_HEADER_READ_BYTES = 16 * 1024;

export const readFileHeaderText = async (
    filePath: string,
    length = COLLECTION_HEADER_READ_BYTES
) => {
    const handle = await fs.open(filePath, "r");
    try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        return buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
        await handle.close();
    }
};

export const extractVindbHeaderString = (header: string, key: string) => {
    const match = header.match(new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]*)"`));
    return match ? match[1]! : null;
};

export const extractVindbHeaderNumber = (header: string, key: string) => {
    const match = header.match(new RegExp(`"${key}"\\s*:\\s*(-?\\d+)`));
    return match ? Number(match[1]) : null;
};
