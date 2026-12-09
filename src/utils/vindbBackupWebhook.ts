import { promises as fs } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import Configuration from "@/Configuration";
import { resolveVindbBackupDir } from "@/utils/vindbPaths";

const DISCORD_ATTACHMENT_SOFT_LIMIT = 24 * 1024 * 1024;

const resolveBackupDir = () => resolveVindbBackupDir();

type SnapshotBackupDispatchInput = {
    snapshotKey: string;
    snapshotDir: string;
};

type SnapshotBundleResult = {
    archivePath: string;
    archiveSizeBytes: number;
    fileCount: number;
};

const formatBytes = (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let size = value;
    let unitIndex = 0;
    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024;
        unitIndex += 1;
    }
    return `${size.toFixed(size >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
};

const listSnapshotFiles = async (snapshotDir: string) => {
    const entries = await fs.readdir(snapshotDir, { withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right));
};

const buildSnapshotBundleLocally = async (
    snapshotKey: string,
    snapshotDir: string,
): Promise<SnapshotBundleResult> => {
    const fileNames = await listSnapshotFiles(snapshotDir);
    const files = await Promise.all(
        fileNames.map(async (fileName) => {
            const filePath = path.join(snapshotDir, fileName);
            const content = await fs.readFile(filePath, "utf8");
            return {
                name: fileName,
                content,
                sizeBytes: Buffer.byteLength(content),
            };
        }),
    );

    const payload = {
        snapshotKey,
        createdAt: new Date().toISOString(),
        sourceDirectory: snapshotDir,
        fileCount: files.length,
        files,
    };

    const compressed = gzipSync(Buffer.from(JSON.stringify(payload)), {
        level: 9,
    });

    const backupDir = resolveBackupDir();
    await fs.mkdir(backupDir, { recursive: true });
    const archivePath = path.join(
        backupDir,
        `vindb-snapshot-${snapshotKey}.json.gz`,
    );
    await fs.writeFile(archivePath, compressed);

    return {
        archivePath,
        archiveSizeBytes: compressed.byteLength,
        fileCount: files.length,
    };
};

export const dispatchVindbSnapshotBackup = async (
    input: SnapshotBackupDispatchInput,
) => {
    const webhookUrl = Configuration.storage.backups.webhookUrl;
    const bundle = await buildSnapshotBundleLocally(
        input.snapshotKey,
        input.snapshotDir,
    );

    if (!webhookUrl) {
        return bundle;
    }

    const contentLines = [
        `VinDB snapshot backup created: \`${input.snapshotKey}\``,
        `Files: ${bundle.fileCount}`,
        `Archive size: ${formatBytes(bundle.archiveSizeBytes)}`,
    ];

    if (bundle.archiveSizeBytes > DISCORD_ATTACHMENT_SOFT_LIMIT) {
        const response = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "VinDB Backup",
                content: [
                    ...contentLines,
                    `Archive stored locally at: \`${bundle.archivePath}\``,
                    "Attachment skipped because the archive is larger than the Discord webhook soft limit.",
                ].join("\n"),
                allowed_mentions: { parse: [] },
            }),
        });
        if (!response.ok) {
            const reason = await response.text().catch(() => "");
            throw new Error(
                `Backup webhook request failed (${response.status}): ${reason || "Unknown error"}`,
            );
        }
        return bundle;
    }

    const form = new FormData();
    const archiveBytes = new Uint8Array(await fs.readFile(bundle.archivePath));
    form.append(
        "payload_json",
        JSON.stringify({
            username: "VinDB Backup",
            content: contentLines.join("\n"),
            allowed_mentions: { parse: [] },
        }),
    );
    form.append(
        "files[0]",
        new Blob([archiveBytes], {
            type: "application/gzip",
        }),
        path.basename(bundle.archivePath),
    );

    const response = await fetch(webhookUrl, {
        method: "POST",
        body: form,
    });
    if (!response.ok) {
        const reason = await response.text().catch(() => "");
        throw new Error(
            `Backup webhook request failed (${response.status}): ${reason || "Unknown error"}`,
        );
    }

    return bundle;
};
