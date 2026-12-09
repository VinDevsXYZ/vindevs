import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";

const asErrno = (error: unknown) => error as NodeJS.ErrnoException | null;
const writeQueues = new Map<string, Promise<void>>();

export const isMissingJsonFileError = (error: unknown) => {
    const code = asErrno(error)?.code;
    return code === "ENOENT" || code === "ENOTDIR";
};

export const writeTextFileAtomic = async (filePath: string, payload: string) => {
    const previous = writeQueues.get(filePath) ?? Promise.resolve();

    const next = previous
        .catch(() => undefined)
        .then(async () => {
            const dir = path.dirname(filePath);
            const tempPath = path.join(
                dir,
                `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`
            );

            await fs.mkdir(dir, { recursive: true }).catch(() => undefined);

            try {
                await fs.writeFile(tempPath, payload, "utf-8");
                await fs.rename(tempPath, filePath);
            } finally {
                await fs.unlink(tempPath).catch(() => undefined);
            }
        });

    writeQueues.set(filePath, next);

    try {
        await next;
    } finally {
        if (writeQueues.get(filePath) === next) {
            writeQueues.delete(filePath);
        }
    }
};

export const writeJsonFileAtomic = async (
    filePath: string,
    value: unknown,
    options?: { compact?: boolean }
) => {
    const payload = options?.compact
        ? JSON.stringify(value)
        : JSON.stringify(value, null, 2);
    await writeTextFileAtomic(filePath, payload);
};
