import path from "node:path";
import Configuration from "@/Configuration";

export const DEFAULT_VINDB_ROOT_DIR =
    process.env.NODE_ENV === "production"
        ? "/var/lib/astralbot/vindb"
        : path.join(process.cwd(), "data", "fallback-db");

export const resolveVindbRootDir = () =>
    Configuration.storage.vindb.rootDir ?? DEFAULT_VINDB_ROOT_DIR;

export const resolveVindbLiveDir = () =>
    path.join(resolveVindbRootDir(), "live");

export const resolveVindbSnapshotDir = () =>
    path.join(resolveVindbRootDir(), "snapshots");

export const resolveVindbBackupDir = () =>
    Configuration.storage.backups.localDir ??
    path.join(resolveVindbRootDir(), "backups");
