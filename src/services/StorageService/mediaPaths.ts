import path from "node:path";
import Configuration from "@/Configuration";

const configuredRoot = Configuration.storage?.media?.rootDir?.trim();

export const MEDIA_STORAGE_ROOT = path.resolve(
    configuredRoot || path.join("data", "media")
);

export const getMediaStoragePath = (...parts: string[]) =>
    path.join(MEDIA_STORAGE_ROOT, ...parts);
