import path from "node:path";
import Configuration from "@/Configuration";
import { resolveVindbRootDir } from "@/utils/vindbPaths";

export const DEFAULT_VINDB_CACHE_ROOT_DIR = path.join(
    resolveVindbRootDir(),
    "cache",
);

export const resolveVindbCacheRootDir = () =>
    Configuration.storage.vindb.cacheDir ?? DEFAULT_VINDB_CACHE_ROOT_DIR;

export const resolveVindbCacheLiveDir = () =>
    path.join(resolveVindbCacheRootDir(), "live");
